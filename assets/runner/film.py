"""Render the standalone SONIC running drill and a labelled half-speed replay."""

from __future__ import annotations

import argparse
from pathlib import Path
import sys

import numpy as np
from PIL import ImageDraw
from scipy.ndimage import gaussian_filter1d

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
import render  # noqa: E402


def ramp(t, start, end):
    a = np.clip((t - start) / (end - start), 0, 1)
    return a * a * (3 - 2 * a)


class Drill(render.Run):
    def __init__(self, path):
        super().__init__(path)
        # Track the players, since the ball is parked beyond the touchline.
        self.xy = gaussian_filter1d(self.q[:, :2], 6, axis=0, mode="nearest")
        ticks = np.arange(len(self.q)) * self.dt
        self.axes = []
        distance = []
        for t, q in zip(ticks, self.q):
            # Rise over the cut so one body cannot hide the other's feet.
            lift = ramp(t, 1.2, 2.55) * (1 - ramp(t, 2.85, 4.35))
            pitch = np.deg2rad(23 + 35 * lift)
            az = np.deg2rad(-9 + 22 * ramp(t, 0, 5.4))
            outward = np.array(
                [np.sin(az) * np.cos(pitch), -np.cos(az) * np.cos(pitch), np.sin(pitch)]
            )
            right = np.array([np.cos(az), np.sin(az), 0])
            up = np.cross(outward, right)
            self.axes.append(outward)
            # Bounding boxes include the toe extension and swinging forearms.
            extents = np.array(
                [
                    [x + dx, y + dy, z]
                    for x, y in [q[:2], q[36:38]]
                    for dx in (-0.38, 0.38)
                    for dy in (-0.26, 0.26)
                    for z in (-0.69, 0.79)
                ]
            )
            depth = extents @ outward
            h = np.tan(np.deg2rad(17))
            distance.append(
                max(
                    4.1,
                    np.max(depth + abs(extents @ up) / (0.81 * h)),
                    np.max(depth + abs(extents @ right) / (0.9 * h * 16 / 9)),
                )
            )
        self.distance = gaussian_filter1d(distance, 11, mode="nearest")
        self.axes = np.array(self.axes)

    def camera(self, t, mode, progress):
        k = min(round(t / self.dt), len(self.q) - 1)
        if mode == "pair":
            center = np.array([0.0, 0.0, 0.675])
            return center + self.axes[k] * self.distance[k], center, 34.0, 3.0
        # Film from outside the turn with a low, moving side view. Interpolate
        # the camera at the 100 Hz replay sample times to avoid stepping.
        frame = t / self.dt
        base = int(frame)
        xy = self.xy[base] + (frame - base) * (
            self.xy[min(base + 1, len(self.xy) - 1)] - self.xy[base]
        )
        turn = ramp(t, 1.25, 3.25)
        phi = 0.23 + 0.97 * turn
        eye = [*(xy + 3.15 * np.array([np.sin(phi), np.cos(phi)])), 0.97 + 0.32 * turn]
        return eye, [*xy, 0.68], 33.5, 11.0


def overlay(image, shot, t, vp, style):
    canvas = ImageDraw.Draw(image, "RGBA")
    bg = (*render.DARK, 235)

    def label(x, y, text, size, color=render.LIGHT, face="heavy", anchor="lm"):
        canvas.text((x, y), text, font=render.font(size, face), fill=color, anchor=anchor)

    def box(coords, color):
        canvas.rounded_rectangle(coords, 6, fill=color)

    box((34, 30, 422, 80), bg)
    canvas.rectangle((34, 34, 39, 76), fill=render.LIME)
    label(55, 56, "GEAR-SONIC", 22, render.LIME)
    canvas.line((202, 41, 202, 69), fill=(255, 255, 255, 104), width=1)
    label(220, 56, "NO-BALL DRILL", 22)
    if shot.mode == "pair":
        box((1080, 30, 1246, 80), bg)
        label(1163, 56, "REAL TIME", 21, anchor="mm")
    else:
        box((1018, 30, 1246, 80), bg)
        label(1132, 56, "0.5×   REPLAY", 22, render.LIME, anchor="mm")
        box((34, 587, 276, 686), bg)
        canvas.ellipse((50, 603, 62, 615), fill=render.RED)
        label(74, 610, "PELVIS SPEED", 16, face="bold")
        # Hold the sample for four recorded frames to keep the number legible.
        k = min(4 * round(t / (4 * shot.run.dt)), len(shot.run.q) - 1)
        speed = np.linalg.norm(shot.run.data["qvel"][k, :2])
        label(50, 653, f"{speed:.2f}", 36, face="mono")
        label(150, 652, "m/s", 22)
        bar = 34 + 242 * np.clip(speed / 3, 0, 1)
        canvas.rectangle((34, 681, bar, 685), fill=render.RED)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run", type=Path)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--sheet", action="store_true")
    args = parser.parse_args()
    drill = Drill(args.run)
    if not drill.report.get("passed"):
        raise SystemExit("Render requires a successful run of runner_policy.py")
    shots = [
        render.Shot(drill, 0, drill.duration, "pair"),
        render.Shot(drill, 0.4, 3.6, "side", 0.5),
    ]
    original = render.overlay
    try:
        render.overlay = overlay
        render.render(shots, args.out, "clean", (1280, 720), 50, args.sheet, True)
    finally:
        render.overlay = original


if __name__ == "__main__":
    main()
