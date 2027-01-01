"""Reproduce the cycle-controller kickoff sweep, including misses and falls."""

import argparse
import json
from pathlib import Path

from simulate import play, save


def sweep(cases, root):
    root.mkdir(exist_ok=True, parents=True)
    results = {}
    for name, config in cases.items():
        arrays, report = play(**config)
        report["config"] = config
        save(root / name, arrays, report)
        summary = {
            k: report[k]
            for k in (
                "seconds",
                "min_pelvis_z",
                "max_ball_speed",
                "first_contact",
                "goals",
                "warnings",
                "searches",
                "rollouts",
                "control_over_20ms",
                "control_ms",
            )
        }
        summary["fall"] = min(report["min_pelvis_z"]) < 0.50
        results[name] = summary
        print(
            name,
            summary["seconds"],
            "fall" if summary["fall"] else "goal" if report["goals"] else "no goal",
            flush=True,
        )
        (root / "sweep.json").write_text(json.dumps(results, indent=2) + "\n")
    print(
        len(results),
        "plays",
        sum(x["seconds"] for x in results.values()),
        "simulated seconds",
        sum(x["fall"] for x in results.values()),
        "falls",
        sum(bool(x["goals"]) for x in results.values()),
        "goals",
    )


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--cases", type=Path, default=Path(__file__).parent / "tests/athletic.json")
    ap.add_argument("--out", type=Path, default=Path("runs/sweep"))
    args = ap.parse_args()
    sweep(json.loads(args.cases.read_text()), args.out)
