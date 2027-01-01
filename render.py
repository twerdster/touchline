"""Render the match from raw physics states or run a paced OpenGL viewer."""

from __future__ import annotations

import argparse
from bisect import bisect_right
import json
import shutil
import subprocess
import time
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import mujoco as mj
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy.ndimage import gaussian_filter1d

from engine import create
from graphics import Renderer

RED = (247, 40, 62)
BLUE = (59, 129, 255)
DARK = (14, 24, 32)
LIGHT = (239, 245, 244)
LIME = (206, 250, 109)


def view(q, mode="sideline", t=0.0):
    a = q[:2]
    b = q[36:38]
    ball = q[-7:-5]
    centre = 0.255 * (a + b) + 0.49 * ball
    spread = max(np.linalg.norm(v - centre) for v in (a, b, ball))
    x, y = centre
    if mode == "track":
        return [a[0] + 0.68, a[1] - 3.23, 1.03], [a[0] + 0.25, a[1], 0.70], 32.0, 15.0
    if mode == "duelcam":
        # Bound the subject on both axes so the ball stays in frame on a fast clearance.
        low, high = np.min([a, b, ball], axis=0), np.max([a, b, ball], axis=0)
        x, y = (high + low) * 0.5
        f = max(
            3.88,
            1.13 * (high[0] - low[0]) + 1.23 + 0.42 * (high[1] - low[1]),
            1.34 * (high[1] - low[1]) + 2.0,
        )
        dist = min(f, 12.6 + y)
        return [x + 0.12 * dist, y - dist, 1.00 + 0.156 * dist], [x, y, 0.62], 32.8 * f / dist, 11.0
    if mode == "trackblue":
        return [b[0] - 0.56, b[1] - 3.19, 1.08], [b[0] - 0.25, b[1], 0.68], 33.0, 16.0
    if mode == "low":
        return (
            [x + 0.16, y - max(4.12, 1.17 * abs(b[0] - a[0]) + 1.14), 0.87],
            [x + 0.08, y, 0.65],
            29.9,
            14.0,
        )
    if mode == "rail":
        return [-0.98, -11.92, 5.0], [0.05, 0, 0.55], 35.5, 7.0
    if mode == "box":
        return [3.56, -6.35, 2.80], [5.42, 0.06, 0.54], 33.5, 8.0
    if mode == "goalcam":
        return [5.95, -4.42, 1.15], [6.95, -0.18, 0.53], 34.0, 16.0
    if mode == "wide":
        return [0.0, -15.15, 12.81], [0, 0, 0.48], 37.0, 0.0
    if mode == "tactical":
        return [0.0, -9.45, 17.52], [0, 0, 0.36], 37.0, 0.0
    if mode == "sideline":
        f = max(3.76, 2.28 * spread + 0.65)
        eye = [x + f * (0.33 - 0.05 * t), y - f, 1.29 + 0.187 * f + 0.08 * t]
        return eye, [x + 0.09, y, 0.60], 32.0, 10.0
    if mode == "reverse":
        return [x - 2.7, y - 2.82, 1.48], [x + 0.07, y, 0.57], 31.0, 14.0
    if mode == "detail":
        return [ball[0] + 0.50, ball[1] - 1.74, 0.39], [*ball, 0.31], 29.0, 17.0
    if mode == "touch":
        return [x + 1.08, y - 3.52, 1.06], [x, y, 0.64], 31.0, 16.0
    if mode == "end":
        return [4.63, -4.61, 2.65], [5.68, 0.0, 0.62], 38.0, 9.0
    if mode == "press":
        return [1.95, -3.18, 1.51], [0.37, 0, 0.64], 32.0, 12.0
    if mode == "open":
        return [-1.41 + 2.77 * t, -15.3 + 1.35 * t, 12.37 - 2.1 * t], [0, 0, 0.46], 38.8, 1.0
    if mode == "finish":
        return [-1.73, -2.5, 1.45], [0.66, 0.03, 0.54], 35.0, 10.0
    if mode == "net":
        return [4.94, -3.28, 1.13], [7.19, -0.62, 0.62], 34.5, 10.0
    if mode == "duel":
        return [0.76, -3.56, 1.23], [0.61, 0.055, 0.68], 33.0, 16.0
    if mode == "angle":
        return [3.85, -3.87, 1.06], [0.47, 0.04, 0.66], 29.0, 19.0
    raise ValueError(mode)


class Viewer:
    """Window with camera hotkeys, escape to stop and space to pause."""

    def __init__(self):
        import glfw as w
        import moderngl as gl

        if not w.init():
            raise RuntimeError(
                "GLFW could not find a desktop. Use headless recording without --live."
            )
        self.w = w
        for key, val in (
            (w.CONTEXT_VERSION_MAJOR, 3),
            (w.CONTEXT_VERSION_MINOR, 3),
            (w.OPENGL_PROFILE, w.OPENGL_CORE_PROFILE),
            (w.OPENGL_FORWARD_COMPAT, True),
            (w.RESIZABLE, False),
        ):
            w.window_hint(key, val)
        if hasattr(w, "COCOA_RETINA_FRAMEBUFFER"):
            w.window_hint(w.COCOA_RETINA_FRAMEBUFFER, False)
        self.window = w.create_window(
            1120,
            630,
            "Humanoid soccer  |  1 Follow    2 Wide    3 Overhead    Space Pause    Esc Exit",
            None,
            None,
        )
        if not self.window:
            raise RuntimeError("OpenGL window creation failed")
        w.make_context_current(self.window)
        w.swap_interval(0)
        self.context = gl.create_context()
        self.r = None
        self.mode = "sideline"
        self.paused = False
        self.toggle_gravity = None
        self.toggle_boosters = None
        self.smoothed = None

        def keyboard(window, key, scancode, action, mods):
            if action != w.PRESS:
                return
            if key in (w.KEY_1, w.KEY_2, w.KEY_3):
                self.mode = ["sideline", "wide", "tactical"][key - w.KEY_1]
            if key == w.KEY_ESCAPE:
                w.set_window_should_close(window, True)
            if key == w.KEY_G and self.toggle_gravity:
                self.toggle_gravity()
            if key == w.KEY_B and self.toggle_boosters:
                self.toggle_boosters()
            if key == w.KEY_SPACE:
                self.paused = not self.paused

        w.set_key_callback(self.window, keyboard)

    def __call__(self, m, d, brain, k, start):
        w = self.w
        if self.r is None:
            self.follow = "duelcam" if hasattr(brain, "streams") else "sideline"
            self.r = Renderer(
                m, w.get_framebuffer_size(self.window), self.context, samples=2, shadow=2048
            )
            self.smoothed = d.qpos.copy()
            # Compile the shaders before starting the wall clock.
            mj.mj_kinematics(m, d)
            self.r.draw(d, *view(self.smoothed, self.follow, 0.0))
            self.context.finish()
            self.start = time.perf_counter()
        w.poll_events()
        if self.paused:
            before = time.perf_counter()
            while self.paused and not w.window_should_close(self.window):
                w.wait_events_timeout(0.1)
            self.start += time.perf_counter() - before
        if w.window_should_close(self.window):
            return False
        self.smoothed += 0.125 * (d.qpos - self.smoothed)
        due = self.start + d.time
        wait = due - time.perf_counter()
        if wait > 0:
            time.sleep(wait)
        # Drop only render frames while catching up after a planning burst.
        if wait < -0.034 and k % 4:
            return True
        mj.mj_kinematics(m, d)
        fb = self.r.draw(
            d,
            *view(
                self.smoothed,
                self.follow if self.mode == "sideline" else self.mode,
                min(9.0, d.time),
            ),
        )
        if getattr(brain, "lunar", False):
            if not hasattr(self, "lunar_panel"):
                self.lunar_panel = LunarPanel(self.context, self.r.size[0])
            self.lunar_panel.draw(fb, brain.jets.level)
        self.context.copy_framebuffer(self.context.screen, fb)
        w.swap_buffers(self.window)
        return True

    def close(self):
        self.w.destroy_window(self.window)
        self.w.terminate()


class Run:
    def __init__(self, path):
        with np.load(path, allow_pickle=False) as f:
            self.data = dict(f)
        self.path = Path(path)
        self.report = json.loads(self.path.with_suffix(".json").read_text())
        plans = self.report.get("defense", [])
        self.plan_times = [p["t"] for p in plans]
        self.defenders = [p.get("defender", 1) for p in plans]
        self.q = self.data["qpos"]
        self.dt = float(self.data["dt"])
        self.duration = (len(self.q) - 1) * self.dt
        self.smooth = gaussian_filter1d(self.q, 0.19 / self.dt, axis=0, mode="nearest")

    def defender(self, t):
        index = bisect_right(self.plan_times, t + 1e-8) - 1
        return self.defenders[index] if index >= 0 else 1

    def pose(self, t):
        idx = np.clip(t / self.dt, 0, len(self.q) - 1)
        k = int(idx)
        if idx - k < 1e-7:
            return self.q[k]
        a, b = self.q[k], self.q[min(k + 1, len(self.q) - 1)]
        f = idx - k
        result = (1.0 - f) * a + f * b
        for j in (3, 39, 75):
            A = a[j : j + 4]
            B = b[j : j + 4]
            quat = A * (1.0 - f) + np.sign(A @ B) * B * f
            result[j : j + 4] = quat / np.linalg.norm(quat)
        return result

    def camera(self, t, mode, progress):
        t_idx = np.clip(t / self.dt, 0, len(self.q) - 1)
        k = int(t_idx)
        f = t_idx - k
        if mode == "detail":
            if not hasattr(self, "detail"):
                self.detail = gaussian_filter1d(self.q, 4.0, axis=0, mode="nearest")
            track = self.detail
        else:
            track = self.smooth
        pt = (1.0 - f) * track[k] + f * track[min(k + 1, len(track) - 1)]
        return view(pt, mode, progress if mode == "open" else t)


@lru_cache(None)
def font(size, variant="bold"):
    family, index = {
        "bold": ("Avenir Next", 0),
        "med": ("Avenir Next", 2),
        "italic": ("Avenir Next", 9),
        "mono": ("Menlo", 1),
        "heavy": ("Avenir Next", 8),
    }[variant]
    try:
        return ImageFont.truetype("/System/Library/Fonts/" + family + ".ttc", size, index=index)
    except OSError:
        return ImageFont.truetype(
            "DejaVuSansMono-Bold.ttf" if variant == "mono" else "DejaVuSans-Bold.ttf", size
        )


@lru_cache(maxsize=12)
def lunar_badge(width, red, blue):
    """One light per measured jet pair. Cache all four possible states."""
    scale = width / 1280
    def s(x):
        return round(x * scale)

    badge = Image.new("RGBA", (s(400), s(37)))
    draw = ImageDraw.Draw(badge)
    draw.rounded_rectangle((0, 0, s(400)-1, s(37)-1), radius=s(6), fill=(*DARK, 239))
    draw.text((s(14), s(19)), "MOON    1.62 m/s²", font=font(s(16), "heavy"), fill=LIGHT, anchor="lm")
    for x, team, color, active in [(208, "RED", RED, red), (303, "BLUE", BLUE, blue)]:
        draw.rounded_rectangle((s(x), s(6), s(x+84), s(31)), radius=s(4),
                               fill=color if active else (44, 57, 66))
        draw.text((s(x + 42), s(19)), team + " JETS", font=font(s(13), "heavy"),
                  fill=LIGHT if active else (158, 176, 192), anchor="mm")
    return badge


class LunarPanel:
    """Draw the gravity and firing indicators directly into the desktop framebuffer."""

    def __init__(self, ctx, width):
        import moderngl
        self.ctx, self.width, self.gl = ctx, width, moderngl
        self.program = ctx.program(
            vertex_shader=(Path(__file__).parent / "shaders/screen.vert").read_text(),
            fragment_shader="""#version 330
                in vec2 uv;
                uniform sampler2D badge;
                out vec4 color;
                void main() { color=texture(badge,vec2(uv.x, 1.-uv.y)); }
            """,
        )
        self.program["badge"].value = 3
        self.quad = ctx.vertex_array(self.program, [])
        self.states = {}

    def draw(self, fb, levels):
        state = tuple(bool(x) for x in levels)
        if state not in self.states:
            image = lunar_badge(self.width, *state)
            self.states[state] = self.ctx.texture(image.size, 4, image.tobytes())
        tex = self.states[state]
        fb.use()
        previous = self.ctx.viewport
        margin = round(self.width * .02)
        self.ctx.viewport = (margin, fb.size[1] - margin - tex.height, *tex.size)
        self.ctx.enable_only(self.gl.BLEND)
        self.ctx.blend_func = self.gl.SRC_ALPHA, self.gl.ONE_MINUS_SRC_ALPHA
        tex.use(3)
        self.quad.render(vertices=3)
        self.ctx.disable(self.gl.BLEND)
        self.ctx.viewport = previous


@dataclass
class Shot:
    run: Run
    start: float
    end: float
    mode: str
    rate: float = 1.0
    label: str = ""

    @property
    def seconds(self):
        return (self.end - self.start) / self.rate


def overlay(image, shot, t, vp, style):
    """Geometry is projected using the exact render camera. Times are simulation seconds."""
    w, h = image.size
    factor = w / 1920.0

    def U(x):
        return round(x * factor)

    draw = ImageDraw.Draw(image, "RGBA")

    def box(x, y, r, b, color, radius=0):
        draw.rounded_rectangle(tuple(map(U, (x, y, r, b))), radius=U(radius), fill=color)

    def txt(x, y, text, size, face="bold", color=LIGHT, anchor="lm"):
        draw.text((U(x), U(y)), text, font=font(U(size), face), fill=color, anchor=anchor)

    def xy(p):
        pt = vp @ np.r_[p, 1.0]
        return (int((1.0 + pt[0] / pt[3]) * w * 0.5), int((1.0 - pt[1] / pt[3]) * h * 0.5))

    run = shot.run
    k = min(int(t / run.dt + 1e-8), len(run.q) - 2)
    marks = [e for e in run.report["goals"] if t >= e["t"]]
    red = sum(e["goal"] == "+X" for e in marks)
    blue = len(marks) - red
    goal = marks and ("restarts" not in run.report or t - marks[-1]["t"] < 0.8)
    defender = run.defender(t)
    if style == "clean":
        return
    if style == "film":
        # A small, consistent identifier keeps independent trials distinguishable.
        box(56, 52, 312, 105, (*DARK, 220), 5)
        box(56, 52, 63, 105, LIME)
        txt(82, 79, shot.label, 22, "bold")
        if shot.rate < 1:
            box(320, 52, 470, 105, (*DARK, 225), 5)
            txt(395, 79, f"{shot.rate:.2f}×", 23, "mono", LIME, "mm")
        if goal:
            box(56, 114, 187, 166, LIME, 4)
            txt(121, 141, "GOAL", 26, "heavy", DARK, "mm")
        return
    # Broadcast score strip. The displayed clock follows simulation time even in replay.
    box(54, 47, 554, 109, (*DARK, 237), 6)
    box(56, 47, 64, 109, RED, 2)
    box(430, 47, 438, 109, BLUE, 2)
    txt(136, 79, "RED", 24, "heavy", LIGHT, "mm")
    box(209, 47, 285, 109, LIGHT)
    txt(247, 78, str(red), 31, "heavy", DARK, "mm")
    txt(315, 78, str(blue), 31, "heavy", LIGHT, "mm")
    txt(388, 79, "BLUE", 24, "heavy", LIGHT, "mm")
    txt(496, 79, f"{int(t) // 60:02d}:{int(t) % 60:02d}", 24, "mono", LIGHT, "mm")
    if goal:
        box(54, 117, 202, 168, LIME, 4)
        txt(128, 144, "GOAL", 27, "heavy", DARK, "mm")
    if style == "match":
        box(1564, 47, 1864, 104, (*DARK, 211), 5)
        txt(1714, 76, "MUJOCO   /   1 v 1", 23, "bold", LIGHT, "mm")
        return
    # Tactical overlay: recent path only. No future ground truth is used.
    restart = max((e["t"] for e in run.report.get("restarts", []) if e["t"] <= t), default=0)
    path = run.q[max(round(restart / run.dt), k - 37) : k + 1, -7:-4]
    for i in range(1, len(path)):
        alpha = int(212 * (i / len(path)) ** 1.1)
        draw.line((xy(path[i - 1]), xy(path[i])), fill=(*LIME, alpha), width=U(4))
    if style == "tactical":
        # Short dashes point to the live approach waypoint, never a future measured pose.
        for idx, (pos, color) in enumerate(((run.q[k, :2], RED), (run.q[k, 36:38], BLUE))):
            waypoint = run.data["targets"][k, idx]
            delta = waypoint - pos
            steps = int(np.linalg.norm(delta) / 0.083)
            for j in range(2, steps, 2):
                a = xy([*(pos + delta * j / steps), 0.008])
                b = xy([*(pos + delta * (j + 1) / steps), 0.008])
                draw.line((a, b), fill=(*color, 195), width=U(5))
            if steps > 4:
                x, y = xy([*waypoint, 0.008])
                r = U(9)
                draw.ellipse((x - r, y - r, x + r, y + r), outline=(*color, 230), width=U(3))
    for i, col in enumerate((RED, BLUE)):
        target = run.data["toe"][k, i]
        if np.isfinite(target).all():
            centre = xy(target)
            r = U(14)
            x, y = centre
            draw.ellipse((x - r, y - r, x + r, y + r), outline=col, width=U(4))
            draw.line((x - r // 2, y, x + r // 2, y), fill="white", width=U(2))
            draw.line((x, y - r // 2, x, y + r // 2), fill="white", width=U(2))
    # Use the contact log for timestamps. Planner state alone cannot tell
    # whether a selected swing actually reached its target.
    hits = [e for e in run.report["contacts"] if e["body"] != "world" and e["t"] <= t]
    if hits and t - hits[-1]["t"] < 0.32 / max(1.0, 1.0 / shot.rate * 0.58):
        event = hits[-1]
        geom = event["geom"]
        role, side, part = geom.split("_", 2)
        part = part.replace("_collision", "")
        if part.startswith("foot"):
            part = "sole"
        color = RED if role == "a" else BLUE
        box(721, 930, 1199, 1030, (*DARK, 233), 6)
        box(721, 930, 730, 1030, color, 2)
        txt(751, 959, "BALL CONTACT", 18, "bold", color)
        txt(751, 998, f"{side} {part}".upper(), 26, "heavy")
        txt(1168, 996, f"{event['t']:.3f} s", 23, "mono", LIGHT, "rm")
    elif shot.rate < 0.5:
        box(715, 953, 1205, 1030, (*DARK, 212), 6)
        txt(751, 993, "+", 31, "mono", LIGHT, "mm")
        txt(779, 993, "Toe target", 22, "med")
        draw.line(((U(937), U(993)), (U(978), U(993))), fill=LIME, width=U(4))
        txt(998, 993, "Ball path", 22, "med")
    box(1458, 47, 1865, 109, (*DARK, 223), 5)
    txt(1480, 79, shot.label or "FULL PITCH", 21, "bold")
    txt(1843, 79, f"{shot.rate:.2f}×", 23, "mono", LIME, "rm")
    box(54, 930, 605, 1030, (*DARK, 228), 6)
    box(54, 930, 61, 1030, RED, 2)
    box(324, 930, 331, 1030, BLUE, 2)
    for x, i, col in ((82, 0, RED), (354, 1, BLUE)):
        txt(x, 959, "DEFENDER" if i == defender else "ATTACKER", 18, "bold", col)
        txt(x, 998, run.data["states"][k, i].upper(), 26, "heavy")
    box(1542, 930, 1865, 1030, (*DARK, 228), 6)
    txt(1567, 959, "BALL SPEED", 18, "bold", LIME)
    speed = float(np.linalg.norm(run.data["qvel"][k, -6:-3]))
    txt(1567, 998, f"{speed:.2f} m/s", 29, "mono")
    x = 1810
    for j in range(8):
        box(
            x - 54 + j * 11,
            1009 - j * 4,
            x - 47 + j * 11,
            1012,
            LIME if speed > 0.62 * j else (77, 93, 97),
        )


def program(style, run, others=None):
    if style == "film":
        direct, battle, rebound = others
        return [
            Shot(direct, 0, 1.2, "open", 1.0, "01   DIRECT SHOT"),
            Shot(direct, 1.2, 2.22, "angle", 1.0, "01   DIRECT SHOT"),
            Shot(direct, 2.22, 2.99, "touch", 0.40, "01   DIRECT SHOT"),
            Shot(direct, 2.99, 5.70, "end", 1.0, "01   DIRECT SHOT"),
            Shot(battle, 1.25, 2.25, "press", 1.0, "02   CHALLENGE"),
            Shot(battle, 2.25, 3.18, "detail", 0.40, "02   CHALLENGE"),
            Shot(battle, 3.18, 6.85, "touch", 1.0, "02   CHALLENGE"),
            Shot(rebound, 0, 2.68, "sideline", 1.0, "03   REBOUND"),
            Shot(rebound, 2.68, 3.93, "angle", 0.65, "03   REBOUND"),
            Shot(rebound, 3.93, 4.5, "detail", 0.35, "03   REBOUND"),
            Shot(rebound, 4.5, 7.02, "end", 1.0, "03   REBOUND"),
        ]
    if style == "tactical":
        return [Shot(run, 0, run.duration, "tactical", 1.0, "FULL PITCH")]
    if style == "analysis":
        return [
            Shot(run, 0, run.duration, "tactical", 1.0, "FULL PITCH"),
            Shot(run, 2.70, 3.92, "duel", 0.25, "CONTACT REPLAY"),
            Shot(run, 3.92, 4.46, "detail", 0.25, "CONTACT REPLAY"),
            Shot(run, 4.46, run.duration, "end", 0.70, "FINISH REPLAY"),
        ]
    return [Shot(run, 0, run.duration, "sideline")]


def frames(shots, fps):
    for shot in shots:
        n = round(shot.seconds * fps)
        for i in range(n):
            yield shot, shot.start + i * shot.rate / fps, i / max(1, n - 1)


def render(shots, path, style="match", size=(1920, 1080), fps=50, sheet=False, sound=True):
    m, d, _ = create()
    r = Renderer(m, size, shadow=4096)
    path = Path(path)
    path.parent.mkdir(exist_ok=True, parents=True)
    total = sum(round(shot.seconds * fps) for shot in shots)
    clock = time.perf_counter()
    if not sheet:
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
            "-video_size",
            f"{size[0]}x{size[1]}",
            "-framerate",
            str(fps),
            "-i",
            "pipe:0",
        ]
        if sound:
            from effects import soundtrack

            audio = path.with_suffix(".sound.wav")
            soundtrack(shots, fps, audio)
            cmd += ["-i", str(audio), "-c:a", "aac", "-b:a", "192k"]
        cmd += [
            "-c:v",
            "libx264",
            "-threads",
            "6",
            "-preset",
            "fast",
            "-crf",
            "16",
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
            "-movflags",
            "+faststart",
            str(path),
        ]
        pipe = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    else:
        picks = []
    for i, (shot, t, progress) in enumerate(frames(shots, fps)):
        if sheet:
            n = round(shot.seconds * fps)
            if round(progress * (n - 1)) not in (0, n // 2, n - 1) and not (
                len(shots) == 1 and i % fps == 0
            ):
                continue
        d.qpos[:] = shot.run.pose(t)
        mj.mj_kinematics(m, d)
        r.draw(d, *shot.run.camera(t, shot.mode, progress))
        im = r.image()
        overlay(im, shot, t, r.vp, style)
        if sheet:
            picks.append(im.resize((480, 270), Image.Resampling.LANCZOS))
        else:
            pipe.stdin.write(im.tobytes())
            if i % 200 == 0:
                print(
                    f"{path.name}: {i}/{total} frames, {time.perf_counter() - clock:.1f} s",
                    flush=True,
                )
    if sheet:
        grid = Image.new("RGB", (1440, 270 * ((len(picks) + 2) // 3)))
        for i, im in enumerate(picks):
            grid.paste(im, ((i % 3) * 480, (i // 3) * 270))
        grid.save(path, quality=93)
    else:
        pipe.stdin.close()
        if pipe.wait():
            raise RuntimeError("Encoding failed")
        if sound:
            audio.unlink()
    print(f"{path}: {total} frames in {time.perf_counter() - clock:.1f} seconds")


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("run", type=Path)
    ap.add_argument(
        "--style", choices=["match", "film", "analysis", "clean", "tactical"], default="match"
    )
    ap.add_argument(
        "--others", type=Path, nargs=2, help="Direct shot and challenge runs for the film"
    )
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--width", type=int, default=1920)
    ap.add_argument("--fps", type=int, default=50)
    ap.add_argument("--sheet", action="store_true")
    ap.add_argument("--silent", action="store_true")
    args = ap.parse_args()
    run = Run(args.run)
    if args.style == "film" and not args.others:
        ap.error("Film requires --others DIRECT.npz CHALLENGE.npz")
    if args.style == "analysis" and run.duration < 4.5:
        ap.error("Use the rebound recording for analysis.")
    shots = program(
        args.style, run, ([Run(p) for p in args.others] + [run]) if args.others else None
    )
    render(
        shots,
        args.out,
        args.style,
        (args.width, args.width * 9 // 16),
        args.fps,
        args.sheet,
        not args.silent,
    )


if __name__ == "__main__":
    main()
