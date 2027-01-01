"""Synchronize paired defensive trials for phone playback. Audio follows the top view."""

import argparse
from pathlib import Path
from math import atan, degrees, radians, tan
import shutil
import subprocess

import mujoco as mj
import numpy as np
from PIL import Image, ImageDraw

from effects import soundtrack
from engine import create
from match_film import Match, _renderer, _routes, CYAN, INK, PAPER, RED
from render import Shot, font


def compare(inputs, output):
    W, H, view, fps = 720, 1280, 500, 50
    rows = [Match(inputs / "Routes.npz"), Match(inputs / "Waypoint.npz")]
    if any(m.duration < 5.46 or m.events for m in rows):
        raise ValueError("Use the 5.46 s paired trial without any restart.")
    for key in ("qpos", "qvel"):
        if not np.array_equal(rows[0].run.data[key][0], rows[1].run.data[key][0]):
            raise ValueError("Starting states differ")
    model, data, _ = create(match=True)
    renderer = _renderer(model, (W, view))
    edits = [Shot(rows[0].run, 0, 5.46, "sideline"), Shot(rows[0].run, 1.70, 3.90, "sideline", 0.4)]
    output.parent.mkdir(exist_ok=True, parents=True)
    wav = output.with_suffix(".wav")
    soundtrack(edits, fps, wav)
    exe = shutil.which("ffmpeg")
    if not exe:
        import imageio_ffmpeg

        exe = imageio_ffmpeg.get_ffmpeg_exe()
    cmd = [
        exe,
        "-v",
        "error",
        "-y",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-s",
        "720x1280",
        "-framerate",
        str(fps),
        "-i",
        "pipe:0",
        "-i",
        str(wav),
        "-c:v",
        "libx264",
        "-b:v",
        "4600k",
        "-preset",
        "fast",
        "-threads",
        "5",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-movflags",
        "+faststart",
        str(output),
    ]
    pipe = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    try:
        for shot in edits:
            for index in range(round(shot.seconds * fps)):
                t = shot.start + index * shot.rate / fps
                screen = Image.new("RGB", (W, H), INK)
                draw = ImageDraw.Draw(screen, "RGBA")

                def label(x, y, msg, size, col=PAPER, face="bold", align="lm"):
                    draw.text((x, y), msg, fill=col, font=font(size, face), anchor=align)

                for j, match in enumerate(rows):
                    top = j * 584
                    pose, (eye, target, fov, blur) = match.frame(t)
                    fov = degrees(2 * atan(tan(radians(0.5 * fov)) * view / (W * 9 / 16)))
                    data.qpos[:] = pose
                    mj.mj_kinematics(model, data)
                    renderer.draw(data, eye, target, fov, blur)
                    frame = renderer.image()
                    plan = match.plan(t) if j == 0 else None
                    if plan and shot.rate < 1:
                        _routes(ImageDraw.Draw(frame, "RGBA"), renderer.vp, plan, W, view, 0.77)
                    screen.paste(frame, (0, top + 84))
                    tone = CYAN if j == 0 else (205, 215, 225)
                    draw.rectangle((0, top, 8, top + 83), fill=tone)
                    label(28, top + 43, ("Seven routes", "Previous defender")[j], 31, tone, "heavy")
                    blue_hit = next(
                        (
                            e["t"]
                            for e in match.run.report["contacts"]
                            if e["body"].startswith("d_")
                        ),
                        np.inf,
                    )
                    goal = next((e["t"] for e in match.goals if e["goal"] == "+X"), np.inf)
                    message = (
                        "Red scores"
                        if t >= goal
                        else (
                            "Blue touch"
                            if t >= blue_hit
                            else (plan["choice"] if plan else "Single target")
                        )
                    )
                    label(692, top + 43, message, 24, RED if t >= goal else PAPER, "bold", "rm")
                label(28, 1210, "Same kickoff", 28, PAPER, "heavy")
                label(28, 1250, "0.4× REPLAY" if shot.rate < 1 else "NORMAL SPEED", 18, CYAN)
                label(690, 1226, f"{t:.2f} s", 33, PAPER, "mono", "rm")
                draw.rectangle(
                    (0, 1274, round(720 * (t - shot.start) / (shot.end - shot.start)), 1279),
                    fill=CYAN,
                )
                pipe.stdin.write(screen.tobytes())
    finally:
        pipe.stdin.close()
        status = pipe.wait()
    if status:
        raise RuntimeError("Comparison encoding failed")
    wav.unlink()


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("inputs", type=Path)
    ap.add_argument("output", type=Path)
    args = ap.parse_args()
    compare(args.inputs, args.output)
