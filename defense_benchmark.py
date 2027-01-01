"""Paired short kickoffs with and without Blue's independent defensive route search."""

import argparse
import json
from pathlib import Path

import numpy as np

from full_match import kickoff
from planner import DT
from simulate import play


RULES = {
    "pairing": "Same formation, controller settings and starting state. No previous scoring side. Each run ends at the first whistle or the specified limit.",
    "goals_allowed": "Whole ball crossed Blue's goal at +X.",
    "dangerous": "At least one +X crossing of x=3.50 m, |y| <= 1.50 m and z <= 1.70 m, interpolated on the 50 Hz trace.",
    "leg_contact": "At least one Blue foot, ankle or shin contact with the ball.",
    "blue_touches": "All Blue ball contact events grouped by body using the simulator's 80 ms gap.",
    "clearance": "Following a Blue touch, ball moved at least 0.50 m toward -X within 0.80 s, before the next Red touch or whistle.",
    "fall": "Either pelvis dropped below 0.41 m. Per-side indicators are separate.",
    "comparison": "Counts are descriptive of the paired cases. A touch need not prevent a shot and these trials do not estimate a match win rate.",
}


def metrics(arrays, report):
    q = arrays["qpos"]
    ball = q[:, -7:-4]
    dt = float(arrays["dt"])
    start, end = ball[:-1], ball[1:]
    indices = np.flatnonzero((start[:, 0] < 3.5) & (end[:, 0] >= 3.5))
    danger = []
    for i in indices:
        f = (3.5 - start[i, 0]) / (end[i, 0] - start[i, 0])
        _, y, z = start[i] + f * (end[i] - start[i])
        if abs(y) <= 1.5 and z <= 1.7:
            danger.append(round(float((i + f) * dt), 4))
    touches = [e for e in report["contacts"] if e["body"].startswith("d_")]
    red = [e["t"] for e in report["contacts"] if e["body"].startswith("a_")]
    legs = [e for e in touches if "ankle" in e["body"] or "shin" in e["geom"]]
    clears = []
    for event in touches:
        t = event["t"]
        stop = min(t + 0.80, next((s for s in red if s >= t), np.inf))
        live = ball[int(t / dt) + 1 : int(np.floor(stop / dt + 1e-8)) + 1, 0]
        if len(live) and np.min(live) <= event["xyz"][0] - 0.50:
            clears.append(t)
    fallen = np.min(q[:, [2, 38]], axis=0) < 0.41
    return {
        "seconds": report["seconds"],
        "stop": report["stop"],
        "goals_allowed": sum(g["goal"] == "+X" for g in report["goals"]),
        "blue_goals": sum(g["goal"] == "-X" for g in report["goals"]),
        "dangerous": bool(danger),
        "dangerous_crossings": len(danger),
        "blue_contact": bool(touches),
        "leg_contact": bool(legs),
        "blue_touches": len(touches),
        "clearance": bool(clears),
        "fall": bool(fallen.any()),
        "blue_fall": bool(fallen[1]),
        "red_fall": bool(fallen[0]),
        "solver_warnings": sum(report["warnings"]),
        "route_decisions": len(report["defense"]),
        "evidence": {
            "goals": report["goals"],
            "dangerous_crossing_times": danger,
            "blue_touch_times": [e["t"] for e in touches],
            "leg_touch_times": [e["t"] for e in legs],
            "clearance_touch_times": clears,
        },
    }


def summarize(cases):
    keys = [k for k in cases[0]["baseline"] if k not in ("evidence", "stop")]
    aggregate = {}
    for mode in ("baseline", "adaptive"):
        record = {key: sum(c[mode][key] for c in cases) for key in keys}
        record["seconds"] = round(record["seconds"], 4)
        record["cases"] = len(cases)
        aggregate[mode] = record
    paired = {}
    for key in (
        "goals_allowed",
        "dangerous",
        "leg_contact",
        "blue_contact",
        "blue_touches",
        "clearance",
        "fall",
    ):
        delta = [int(c["adaptive"][key]) - int(c["baseline"][key]) for c in cases]
        paired[key] = {
            "adaptive_higher": sum(d > 0 for d in delta),
            "equal": delta.count(0),
            "adaptive_lower": sum(d < 0 for d in delta),
        }
    return aggregate, paired


def benchmark(out, seed=318, cases=16, duration=6.0):
    if cases < 1 or not np.isfinite(duration) or duration < DT:
        raise ValueError("Need at least one case and one control interval")
    out = Path(out)
    out.parent.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(seed)
    results = {
        "seed": seed,
        "limit_s": round(duration / DT) * DT,
        "requested_pairs": cases,
        "definitions": RULES,
        "cases": [],
    }
    for i in range(cases):
        config = kickoff(rng, i)
        row = {"index": i, "formation": config}
        for mode in ("baseline", "adaptive"):
            a, r = play(
                two_way=False,
                controller="cycles",
                match=True,
                adaptive=(mode == "adaptive"),
                duration=duration,
                **config,
            )
            if mode == "baseline":
                q0, v0 = a["qpos"][0].copy(), a["qvel"][0].copy()
            elif not np.array_equal(a["qpos"][0], q0) or not np.array_equal(a["qvel"][0], v0):
                raise ValueError(f"Kickoff {i} states differ")
            row[mode] = metrics(a, r)
        results["cases"].append(row)
        results["aggregate"], results["paired"] = summarize(results["cases"])
        out.write_text(json.dumps(results, indent=2) + "\n")
        print(
            f"{i + 1}/{cases} pairs",
            *(
                f"{m} allowed {row[m]['goals_allowed']}, Blue touches {row[m]['blue_touches']}"
                for m in ("baseline", "adaptive")
            ),
            flush=True,
        )
    print(json.dumps(results["aggregate"], indent=2))
    return results


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--seed", type=int, default=318)
    ap.add_argument("--cases", type=int, default=16)
    ap.add_argument("--duration", type=float, default=6.0)
    ap.add_argument("--out", type=Path, default=Path("runs/defense-benchmark.json"))
    benchmark(**vars(ap.parse_args()))
