"""Portrait A/B cut from synchronized kicks. The same lens and tracking offset are used on both."""

import argparse
from pathlib import Path
import shutil
import subprocess

import mujoco as mj
import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import gaussian_filter1d
from effects import soundtrack
from engine import create
from graphics import Renderer
from render import Run, Shot, font, LIME, LIGHT, DARK


def comparison(inputs, output):
    W, H = 720, 1280
    m, d, _ = create()
    camera = Renderer(m, (W, 560), shadow=3072)
    runs = [Run(inputs / (n + ".npz")) for n in ("stream", "baseline")]
    if not np.array_equal(runs[0].q[0], runs[1].q[0]):
        raise ValueError("The initial state must be the same on both sides.")
    trackers = [gaussian_filter1d(r.q[:, :2], 3, axis=0, mode="nearest") for r in runs]
    edits = [Shot(runs[0], 0.0, 4.9, "track"), Shot(runs[0], 0.58, 2.32, "track", 0.4)]
    output.parent.mkdir(exist_ok=True, parents=True)
    wav = output.with_suffix(".wav")
    soundtrack(edits, 50, wav)
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        import imageio_ffmpeg

        ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    pipe = subprocess.Popen(
        [
            ffmpeg,
            "-y",
            "-loglevel",
            "error",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgb24",
            "-s",
            f"{W}x{H}",
            "-r",
            "50",
            "-i",
            "pipe:0",
            "-i",
            str(wav),
            "-c:v",
            "libx264",
            "-profile:v",
            "high",
            "-level:v",
            "4.0",
            "-preset",
            "fast",
            "-threads",
            "5",
            "-crf",
            "17",
            "-g",
            "50",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-b:a",
            "128k",
            "-movflags",
            "+faststart",
            str(output),
        ],
        stdin=subprocess.PIPE,
    )
    for shot in edits:
        for n in range(round(50 * shot.seconds)):
            t = shot.start + n / 50 * shot.rate
            k = int(t * 50)
            image = Image.new("RGB", (W, H), DARK)
            draw = ImageDraw.Draw(image, "RGBA")
            for row, (run, track) in enumerate(zip(runs, trackers)):
                top = row * 640
                d.qpos[:] = run.pose(t)
                mj.mj_kinematics(m, d)
                x, y = track[k] + (track[k + 1] - track[k]) * (50 * t - k)
                camera.draw(d, [x + 0.45, y - 3.23, 1.03], [x + 0.16, y, 0.68], 33.4, 14.0)
                image.paste(camera.image(), (0, top + 80))

                def text(pos, s, sz, col=LIGHT, face="bold", anchor="lm"):
                    draw.text(
                        (pos[0], pos[1] + top), s, fill=col, font=font(sz, face), anchor=anchor
                    )

                col = LIME if not row else (206, 217, 229)
                draw.rectangle((0, top, 8, top + 80), fill=col)
                text((29, 42), ("MotionBricks", "Original gait")[row], 32, col, "heavy")
                speed = np.linalg.norm(run.data["qvel"][k, :2])
                text((691, 42), f"{speed:.2f} m/s", 28, LIGHT, "mono", "rm")
                draw.rounded_rectangle((22, top + 101, 203, top + 145), 7, fill=(*DARK, 218))
                text(
                    (112, 123),
                    ("1×   SPEED" if shot.rate == 1.0 else "0.4×   REPLAY"),
                    20,
                    LIGHT,
                    "bold",
                    "mm",
                )
                hit = run.report["first_contact"]
                if t >= hit:
                    draw.rounded_rectangle((22, top + 563, 335, top + 618), 6, fill=(*DARK, 225))
                    text((43, 590), f"First touch   {hit:.2f} s", 25, col, "heavy")
                else:
                    draw.rounded_rectangle((22, top + 563, 169, top + 618), 6, fill=(*DARK, 215))
                    text((95, 590), f"{t:.2f} s", 23, LIGHT, "mono", "mm")
                draw.rectangle((0, top + 635, int(W * t / 4.9), top + 639), fill=col)
            pipe.stdin.write(image.tobytes())
    pipe.stdin.close()
    if pipe.wait():
        raise RuntimeError("Video encoding failed.")
    wav.unlink()


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("inputs", type=Path)
    ap.add_argument("output", type=Path)
    args = ap.parse_args()
    comparison(args.inputs, args.output)
