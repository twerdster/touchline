"""Edit lists for the 50 fps physical soccer recordings. No pose edits or motion retiming in full plays."""

from pathlib import Path
import argparse
from render import Run, Shot, render


def shots(root, edit):
    def load(name):
        return Run(root / (name + ".npz"))

    if edit == "Full-play":
        match = load("stream")
        return [Shot(match, 0, match.duration, "duelcam")], "match"
    if edit == "Online-goal":
        match = load("stream_goal")
        return [Shot(match, 0, match.duration, "duelcam")], "match"
    if edit == "Rebound":
        match = load("volley")
        return [Shot(match, 0, match.duration, "duelcam")], "match"
    if edit == "Chase":
        match = load("break")
        return [Shot(match, 0, match.duration, "duelcam")], "match"
    if edit == "Run-and-strike":
        a, b, c, d = map(load, ("stream", "power", "volley", "stream_goal"))
        return [
            Shot(a, 0.30, 1.80, "track", 1.0, "01    PRESS"),
            Shot(a, 1.80, 3.70, "duelcam", 1.0, "01    PRESS"),
            Shot(a, 1.83, 2.80, "low", 0.40, "01    BLOCK"),
            Shot(b, 0.04, 1.15, "rail", 1.0, "02    DRIVE"),
            Shot(b, 1.15, 2.04, "track", 1.0, "02    DRIVE"),
            Shot(b, 2.04, 2.62, "low", 1.0, "02    DRIVE"),
            Shot(b, 2.62, 3.89, "box", 1.0, "02    DRIVE"),
            Shot(b, 2.14, 2.54, "detail", 0.25, "02    IMPACT"),
            Shot(b, 2.54, 3.40, "box", 0.50, "02    FINISH"),
            Shot(c, 0.92, 1.93, "trackblue", 1.0, "03    DUEL"),
            Shot(c, 1.93, 3.00, "duelcam", 1.0, "03    DUEL"),
            Shot(c, 3.0, 5.50, "box", 1.0, "03    DUEL"),
            Shot(c, 2.26, 2.98, "low", 0.35, "03    REPLAY"),
            Shot(d, 0.46, 2.76, "duelcam", 1.0, "04    BREAK"),
            Shot(d, 2.76, 4.06, "box", 1.0, "04    BREAK"),
            Shot(d, 4.06, 5.45, "goalcam", 1.0, "04    FINISH"),
        ], "film"
    raise ValueError(edit)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("input", type=Path)
    p.add_argument("out", type=Path)
    p.add_argument("edits", nargs="+")
    p.add_argument("--sheet", action="store_true")
    p.add_argument("--width", type=int, default=1920)
    args = p.parse_args()
    for edit in args.edits:
        seq, style = shots(args.input, edit)
        render(
            seq,
            args.out / (edit + (".jpg" if args.sheet else ".mp4")),
            style,
            size=(args.width, args.width * 9 // 16),
            sheet=args.sheet,
        )
