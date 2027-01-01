"""Re-run the twelve fixed kickoffs and a longer counterattack, then audit every trajectory."""

import argparse
import json
from pathlib import Path

from shooting import ShootPool
from simulate import play, save
from verify import verify


def run_suite(folder, workers):
    root = Path(__file__).resolve().parent
    configs = json.loads((root / "tests/kickoffs.json").read_text())
    presets = json.loads((root / "presets.json").read_text())
    for name in ("match", "challenge", "direct", "rebound"):
        if configs[name] != presets[name]:
            raise ValueError(f"Preset {name} and test matrix disagree")
    configs["counter"] = presets["counter"]
    pool = ShootPool(workers) if workers > 1 else None
    results = {}
    try:
        for name, params in configs.items():
            arrays, report = play(**params, pool=pool)
            report.update(config=params, workers=workers)
            output = folder / name
            save(output, arrays, report)
            verify(output.with_suffix(".npz"))
            results[name] = {
                key: report[key]
                for key in (
                    "seconds",
                    "max_ball_speed",
                    "min_pelvis_z",
                    "rollouts",
                    "goals",
                    "control_ms",
                    "control_over_20ms",
                    "ball_path",
                    "realtime_factor",
                )
            }
            results[name]["player_contacts"] = sum(c["body"] != "world" for c in report["contacts"])
            results[name]["ticks"] = len(arrays["ctrl"])
    finally:
        if pool:
            pool.close()
    (folder / "metrics.json").write_text(json.dumps(results, indent=2) + "\n")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--out", type=Path, default=Path("runs/benchmark"))
    ap.add_argument("--workers", type=int, choices=range(8), default=7)
    opt = ap.parse_args()
    run_suite(opt.out, opt.workers)
