"""Render elapsed-time soccer footage, optionally showing the active defender's plans.

Example: python match_film.py Game.npz --out Game.mp4
         python match_film.py Game.npz --paths --start 0 --end 20 --out Defense.mp4
"""

from __future__ import annotations

import argparse
from bisect import bisect_right
from pathlib import Path
import shutil
import subprocess
import time

import mujoco as mj
import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import gaussian_filter1d, maximum_filter1d

from effects import soundtrack
from engine import create
from graphics import Renderer, normalize
from render import Run, Shot, font, lunar_badge


INK = (11, 24, 36)
PAPER = (248, 251, 250)
RED = (247, 40, 62)
BLUE = (67, 143, 253)
CYAN = (100, 233, 255)
LEMON = (239, 255, 120)


def _track(q, dt, paths):
    """Fit one smooth shot to both robots and the ball on each side of a restart."""
    ground = np.stack([q[:, :2], q[:, 36:38], q[:, -7:-5]], axis=1)
    lo, hi = ground.min(axis=1), ground.max(axis=1)

    def smooth(x, seconds):
        return gaussian_filter1d(x, seconds / dt, axis=0, mode="nearest")

    center = smooth(0.44 * (lo + hi) + 0.12 * ground[:, 2], 0.24)
    x, y = center.T
    target = np.column_stack([x, y, np.full(len(x), 0.70)])
    # As the play approaches either net, look along the attacking lane.
    yaw = -0.29 * np.tanh(x * 0.48) + 0.075
    pitch = np.radians(
        22
        + 12 * np.clip(smooth(hi[:, 1] - lo[:, 1], 0.38) / 3.5, 0, 1)
        + 13 * np.clip((-y - 0.6) / 2.25, 0, 1)
    )
    if paths:
        pitch = np.maximum(pitch, np.radians(49.0))
    vfov = np.radians(33)
    back = np.column_stack(
        [np.sin(yaw) * np.cos(pitch), -np.cos(yaw) * np.cos(pitch), np.sin(pitch)]
    )
    right = normalize(np.cross((0, 0, 1), back))
    up = np.cross(back, right)
    # Compute the distance required to enclose the players and ball inside
    # a 16:9 frustum. Leave the scoreboard clear at the top of the image.
    points = np.concatenate(
        [
            ground,
            np.column_stack((np.full(len(q), 0.70), np.full(len(q), 0.70), q[:, -5]))[:, :, None],
        ],
        axis=-1,
    )
    padding = np.array([[0.39, 0.35, 0.73], [0.39, 0.35, 0.73], [0.19, 0.19, 0.16]])

    def plane(direction, fill):
        n = back + direction / (np.tan(vfov / 2) * fill)
        return (
            np.einsum("ijk,ik->ij", points - target[:, None, :], n) + np.abs(n) @ padding.T
        ).max(axis=1)

    required = np.maximum.reduce(
        [
            plane(right, 1.57),
            plane(-right, 1.57),
            plane(up, 0.73),
            plane(-up, 0.75 if paths else 0.87),
        ]
    )
    if paths:
        required = np.maximum(required, 7.5)
    # Smooth the upper envelope, anticipating a fast clearance. Position and
    # lens use separate limits to keep the lens out of the trees behind the rail.
    distance = np.maximum(
        required,
        smooth(maximum_filter1d(required, max(1, round(0.40 / dt)), mode="nearest"), 0.275),
    )
    actual = np.minimum(distance, (12.55 + y) / np.maximum(0.1, -back[:, 1]))
    fov = np.degrees(2 * np.arctan(np.tan(vfov / 2) * distance / actual))
    eye = target + actual[:, None] * back
    return np.column_stack([eye, target, fov])


class Match:
    def __init__(self, path, paths=False):
        self.run = Run(path)
        self.duration = self.run.duration
        self.paths = paths
        report = self.run.report
        self.gravity_edits = report.get("gravity_changes", [])
        self.gravity_times = [row["t"] for row in self.gravity_edits]
        self.events = sorted(
            [e for e in report.get("restarts", []) if e["t"] > 0], key=lambda e: e["t"]
        )
        self.restart = [e["t"] for e in self.events]
        self.goals = sorted(report.get("goals", []), key=lambda e: e["t"])
        self.samples = sorted(report.get("defense", []), key=lambda e: e["t"])
        self.times = [e["t"] for e in self.samples]
        if paths and not self.samples:
            raise ValueError("A --paths render needs the defense log in the matching JSON")
        cuts = [0] + [round(t / self.run.dt) for t in self.restart] + [len(self.run.q)]
        self.cuts = set(cuts)
        self.camera = np.vstack(
            [_track(self.run.q[a:b], self.run.dt, paths) for a, b in zip(cuts, cuts[1:]) if b > a]
        )

    def frame(self, t):
        # Never blend a ball, a robot or a camera across a reset.
        idx = min(len(self.run.q) - 1, t / self.run.dt)
        k = int(idx + 1e-8)
        # Decimal times like 31.08 can land a fraction below an integer tick.
        # Read that state directly so even quaternion signs match the kickoff.
        if k + 1 in self.cuts or abs(idx - k) < 1e-8:
            pose = self.run.q[k]
            cam = self.camera[k]
        else:
            pose = self.run.pose(t)
            cam = self.camera[k] + (idx - k) * (self.camera[k + 1] - self.camera[k])
        return pose, (cam[:3], cam[3:6], float(cam[6]), 3.5 if self.paths else 9.0)

    def jets(self, t):
        j = bisect_right(self.gravity_times, t + 1e-8) - 1
        enabled = self.gravity_edits[j]["lunar"] if j >= 0 else self.run.report.get("lunar")
        if not enabled:
            return None
        k = int(t / self.run.dt + 1e-8)
        if k in self.cuts or (j >= 0 and abs(t - self.gravity_times[j]) < 1e-8):
            return (False, False)
        return tuple(bool(x) for x in self.run.data["jets"][k - 1])

    def plan(self, t):
        j = bisect_right(self.times, t + 1e-8) - 1
        r = bisect_right(self.restart, t + 1e-8) - 1
        if j < 0 or t - self.times[j] > 0.5 or (r >= 0 and self.times[j] + 1e-8 < self.restart[r]):
            return None
        return self.samples[j]


def _project(vp, a, w, h):
    a = np.asarray(a, float)
    if a.shape[1] == 2:
        a = np.column_stack([a, np.full(len(a), 0.026)])
    p = np.column_stack([a, np.ones(len(a))]) @ vp.T
    p = p[p[:, 3] > 0.12]
    return [tuple(x) for x in ((p[:, :2] / p[:, 3:]) * [w * 0.5, -h * 0.5] + [w * 0.5, h * 0.5])]


def _palette(plan):
    # Legacy recordings lack a defender index and always used Blue.
    if plan.get("defender", 1) == 0:
        return RED, (255, 205, 211)
    return CYAN, (182, 211, 240)


def _routes(draw, vp, plan, w, h, scale):
    """Use logged world positions only. Dashes denote potential future shots."""

    def path(a, color, width, dashes=False, dot=False):
        p = _project(vp, a, w, h)
        if len(p) < 2:
            return
        line = max(1, round(width * scale))
        if dashes:
            for j in range(0, len(p) - 1, 3):
                draw.line(p[j : j + 3], color, line, joint="curve")
        else:
            draw.line(p, color, line, joint="curve")
        if dot:
            x, y = p[-1]
            r = 5 * scale
            draw.ellipse(
                (x - r, y - r, x + r, y + r),
                fill=color,
                outline=INK,
                width=max(1, round(1.4 * scale)),
            )

    chosen, other = _palette(plan)
    routes = plan.get("routes", [])
    selected = int(plan.get("index", -1))
    for j, a in enumerate(routes):
        if j != selected:
            path(a, (*INK, 115), 4.8)
            path(a, (*other, 218), 2.8)
    for j, b in enumerate(plan.get("ball_paths", [])):
        if j == 0:
            continue
        path(b, (*INK, 150), 5.3, True)
        path(b, (*LEMON, 235), 3.0, True)
    if 0 <= selected < len(routes):
        path(routes[selected], (*INK, 235), 8.4)
        path(routes[selected], chosen, 5.0, dot=True)
    if len(plan.get("ball_paths", [])):
        path(plan["ball_paths"][0], (*INK, 180), 6.0)
        path(plan["ball_paths"][0], LEMON, 3.6, dot=True)


def _overlay(im, match, t, vp, last_frame):
    w, h = im.size
    scale = w / 1280

    def s(x):
        return round(x * scale)

    d = ImageDraw.Draw(im, "RGBA")
    k = bisect_right(match.restart, t + 1e-8)
    event = match.events[k - 1] if k else None
    # Keep the clock and scoreboard visible through each short kickoff dip.
    gap = min((abs(t - x) for x in match.restart[max(0, k - 1) : k + 1]), default=100.0)
    if gap < 0.12:
        d.rectangle((0, 0, w, h), fill=(*INK, round(115 * (1.0 - gap / 0.12) ** 2)))

    def box(a, b, c, f, color, r=0):
        coords = tuple(map(s, (a, b, c, f)))
        if r:
            d.rounded_rectangle(coords, radius=s(r), fill=color)
        else:
            d.rectangle(coords, fill=color)

    def text(x, y, label, size=22, color=PAPER, face="heavy", anchor="mm"):
        d.text((s(x), s(y)), label, fill=color, font=font(max(8, s(size)), face), anchor=anchor)

    plan = match.plan(t) if match.paths else None
    if plan is not None:
        _routes(d, vp, plan, w, h, scale)
        box(893, 23, 1251, 65, (*INK, 234), 5)
        chosen, other = _palette(plan)
        defender = plan.get("defender", 1)
        text(912, 44, ("RED", "BLUE")[defender], 17, chosen, "heavy", "lm")
        text(1232, 44, str(plan["choice"]).replace("_", " ").upper(), 18, PAPER, "bold", "rm")
        box(266, 653, 1014, 696, (*INK, 224), 5)
        for x, label, col in (
            (290, "Selected", chosen),
            (449, "Other routes", other),
            (636, "Ball", LEMON),
            (750, "Possible shots", LEMON),
        ):
            for i in range(0, 32, 12) if x == 750 else (0,):
                box(x + i, 673, x + i + (6 if x == 750 else 31), 676, col)
            text(x + 42, 675, label, 17, PAPER, "bold", "lm")

    goals = [e for e in match.goals if e["t"] <= t + 1e-8]
    red = sum(e["goal"] == "+X" for e in goals)
    blue = len(goals) - red
    elapsed = (
        int(match.duration + 0.5) if last_frame or match.duration - t < 0.45 else int(t + 1e-7)
    )
    box(27, 22, 427, 69, (*INK, 239), 6)
    box(27, 22, 34, 69, RED, 3)
    text(95, 46, "RED", 20)
    box(154, 22, 205, 69, RED)
    text(179, 46, str(red), 26)
    box(206, 22, 257, 69, BLUE)
    text(232, 46, str(blue), 26)
    text(298, 46, "BLUE", 20)
    box(339, 32, 340, 59, (86, 105, 120))
    text(384, 46, f"{elapsed // 60:02d}:{elapsed % 60:02d}", 20, PAPER, "mono")
    jets = match.jets(t)
    if jets is not None:
        badge = lunar_badge(w, *jets)
        im.paste(badge, (s(27), s(76)), badge)
    # Final label joins the clock on the final display interval. No extra frames.
    if match.duration - t < 0.45:
        box(435, 22, 579, 69, PAPER, 5)
        text(507, 46, "FULL TIME", 19, INK)
    elif goals and t - goals[-1]["t"] < 1.35 and (not event or event["t"] < goals[-1]["t"]):
        box(435, 22, 539, 69, RED if goals[-1]["goal"] == "+X" else BLUE, 5)
        text(487, 46, "GOAL", 21)
    elif event and t - event["t"] < 1.05:
        reason = event["reason"]
        label = {
            "goal": "KICKOFF",
            "fall": "RESTART  /  FALL",
            "stalled": "RESTART  /  DEAD BALL",
            "escape": "RESTART  /  OUT",
        }.get(reason, "RESTART  /  " + str(reason).replace("_", " ").upper())
        width = round(font(17, "bold").getlength(label)) + 32
        box(435, 22, 435 + width, 69, (*INK, 234), 5)
        text(435 + width * 0.5, 46, label, 17, PAPER, "bold")


def _renderer(model, size):
    # Cut the camera-side rail down to its sill for the broadcast view, as
    # the regulation-height timber would hide the ball along the touchline.
    # This only affects the visual mesh uploaded to OpenGL.
    import pitch

    build = pitch.build

    def visible():
        groups = build()
        for name in ("wood", "trim"):
            arr = groups[name].copy()
            tri = arr.reshape(-1, 3, arr.shape[-1])
            rail = (tri[:, :, 1] < -pitch.WALL_Y + 0.02).all(axis=1) & (
                np.abs(tri[:, :, 0]) < pitch.WALL_X + 0.08
            ).all(axis=1)
            tri[rail, :, 2] *= 0.085
            groups[name] = arr
        return groups

    pitch.build = visible
    try:
        return Renderer(model, size, shadow=3072)
    finally:
        pitch.build = build


def _encode(args, match, first, n, fps):
    exe = shutil.which("ffmpeg")
    if not exe:
        import imageio_ffmpeg

        exe = imageio_ffmpeg.get_ffmpeg_exe()
    out = args.out
    out.parent.mkdir(parents=True, exist_ok=True)
    wav = out.with_suffix(".sound.wav")
    soundtrack([Shot(match.run, first, first + n / fps, "sideline")], fps, wav)
    command = [
        exe,
        "-v",
        "error",
        "-y",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-s",
        f"{args.width}x{args.width * 9 // 16}",
        "-framerate",
        str(fps),
        "-i",
        "pipe:0",
        "-i",
        str(wav),
        "-c:v",
        "libx264",
        "-preset",
        "fast",
        "-threads",
        "6",
        "-b:v",
        args.bitrate,
        "-maxrate",
        args.bitrate,
        "-bufsize",
        "6000k",
        "-g",
        str(2 * fps),
        "-pix_fmt",
        "yuv420p",
        "-vf",
        "scale=out_color_matrix=bt709",
        "-color_primaries",
        "bt709",
        "-colorspace",
        "bt709",
        "-color_trc",
        "bt709",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-movflags",
        "+faststart",
        str(out),
    ]
    return subprocess.Popen(command, stdin=subprocess.PIPE), wav


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("input", type=Path)
    p.add_argument("--out", type=Path)
    p.add_argument(
        "--sheet", type=Path, help="Write a contact sheet. Omit --out for a fast preview only."
    )
    p.add_argument("--width", type=int, default=1280)
    p.add_argument("--fps", type=int, default=30)
    p.add_argument("--bitrate", default="3600k")
    p.add_argument("--paths", action="store_true")
    p.add_argument("--start", type=float, default=0.0)
    p.add_argument("--end", type=float)
    args = p.parse_args()
    if not args.out and not args.sheet:
        p.error("Specify --out or --sheet.")
    if args.width % 32 or args.fps <= 0:
        p.error("Width must be a multiple of 32, fps must be positive.")
    match = Match(args.input, args.paths)
    start = args.start
    end = match.duration if args.end is None else args.end
    if not 0 <= start < end <= match.duration + 0.0001:
        p.error("Requested interval falls outside the match.")
    n = round((end - start) * args.fps)
    if n < 1:
        p.error("Need at least one frame.")
    m, d, _ = create()
    r = _renderer(m, (args.width, args.width * 9 // 16))
    pipe = None
    if args.out:
        pipe, wav = _encode(args, match, start, n, args.fps)
    chosen = set(np.rint(np.linspace(0, n - 1, 18)).astype(int))
    grid = Image.new("RGB", (1440, 1620)) if args.sheet else None
    t0 = time.perf_counter()
    tile = 0
    try:
        for j in range(n) if pipe else sorted(chosen):
            t = start + j / args.fps
            pose, camera = match.frame(t)
            d.qpos[:] = pose
            mj.mj_kinematics(m, d)
            r.draw(d, *camera)
            image = r.image()
            _overlay(image, match, t, r.vp, t + 1.0 / args.fps >= match.duration - 1.0e-7)
            if grid and j in chosen:
                grid.paste(
                    image.resize((480, 270), Image.Resampling.LANCZOS),
                    (tile % 3 * 480, tile // 3 * 270),
                )
                tile += 1
            if pipe:
                pipe.stdin.write(image.tobytes())
                if j % 300 == 0:
                    print(f"{args.out.name}  {j}/{n}  {time.perf_counter() - t0:.1f} s", flush=True)
    finally:
        if pipe:
            pipe.stdin.close()
            if pipe.wait():
                raise RuntimeError("Video encoding failed")
            wav.unlink()
    if grid:
        args.sheet.parent.mkdir(parents=True, exist_ok=True)
        grid.save(args.sheet, quality=92)
    print(f"{n} frames over {n / args.fps:.3f} s", flush=True)


if __name__ == "__main__":
    main()
