"""Run closed-loop matches with the planner in real time or as fast as possible."""

import argparse
import json
import time
from pathlib import Path

import mujoco as mj
import numpy as np

from engine import create
from planner import DT, Planner


def play(
    duration=15.0,
    *,
    start=2.0,
    width=0.0,
    defense=2.0,
    cover=0.0,
    lane=1,
    pace=1.0,
    press=0.6,
    strength=1.0,
    verbose=False,
    live=None,
    pool=None,
    controller="classic",
    compensate=None,
    lean=True,
    match=False,
    adaptive=True,
    two_way=True,
    attacker=0,
    lunar=False,
    boosters=True,
):
    m, d, players = create(match=match)
    if lunar:
        if not match:
            raise ValueError("Lunar gravity requires the full-match controller")
        from lunar import select_gravity
        select_gravity(m, True)
    d.qpos[0:2] = [-start, width]
    d.qpos[36:38] = [defense, cover]
    mj.mj_forward(m, d)
    if match:
        from defense import MatchBrain as policy
    elif controller in ("motionbricks", "cycles"):
        from athletic import Athletic as policy
    elif controller == "classic":
        policy = Planner
    else:
        raise ValueError(controller)
    settings = dict(lane=lane, pace=pace, press=press, strength=strength)
    if match:
        settings.update(
            adaptive=adaptive, two_way=two_way, attacker=attacker, compensate=compensate, lean=lean, lunar=lunar, boosters=boosters
        )
    elif controller != "classic":
        settings.update(online=controller == "motionbricks", compensate=compensate, lean=lean)
    brain = policy(m, d, players, **settings)
    brain.pool = pool
    frames, velocities, commands, states, targets, toes, ctrls = [], [], [], [], [], [], []
    contacts, goals = [], []
    jet_log = []
    ball, floor = m.geom("ball").id, m.geom("floor").id
    prev = {}
    peak_start = time.perf_counter()
    n = round(duration / DT)
    crossing = None
    tick_ms = []
    sim_start = d.time
    touched = False
    anchor = np.zeros(2)
    last_motion = 0.0
    reason = "time"
    # A live WebSocket may pause between planning and committing the action.
    # An edit there can redo the routes without advancing the recurrent tracker.
    interactive = match and getattr(live, "on_plan", False)
    for k in range(n + 1):
        if interactive and k < n:
            tick_start = time.perf_counter()
            brain.prepare()
            prepare_ms = 1000 * (time.perf_counter() - tick_start)
            count = len(brain.continuity.events)
            live(m, d, brain, k, peak_start)
            if count != len(brain.continuity.events):
                crossing = None
        frames.append(d.qpos.copy())
        velocities.append(d.qvel.copy())
        if k == n:
            break
        if not interactive and live is not None and live(m, d, brain, k, peak_start) is False:
            break
        tick_start = time.perf_counter()
        if interactive:
            brain.actuate()
        else:
            brain.control()
            prepare_ms = 0.0
        tick_ms.append(prepare_ms + 1000 * (time.perf_counter() - tick_start))
        commands.append(brain.last.copy())
        ctrls.append(d.ctrl.copy())
        states.append(brain.intent.copy())
        targets.append(brain.desired.copy())
        toes.append([a.toe if a else [np.nan] * 3 for a in brain.swing])
        if verbose and k % 25 == 0:
            print(
                f"{d.time:5.2f}",
                "  ".join(
                    str(v.round(2))
                    for v in (d.qpos[:3], d.qpos[36:39], d.qpos[-7:-4], d.qvel[-6:-3])
                ),
                brain.intent,
            )
        if match:
            if brain.lunar and brain.boosters:
                brain.jets.advance(d, brain.recovery)
            jet_log.append(brain.jets.level.copy())
        for sub in range(brain.substeps):
            before = d.qpos[-7:-4].copy()
            mj.mj_step(m, d)
            for g1, g2 in d.contact.geom:
                if g1 != ball and g2 != ball:
                    continue
                other = int(g1 if g2 == ball else g2)
                if other == floor:
                    continue
                name = m.geom(other).name
                body = m.body(m.geom_bodyid[other]).name
                key = body if body != "world" else name
                if d.time - prev.get(key, -2) > 0.08:
                    contacts.append(
                        dict(
                            t=round(d.time, 4),
                            geom=name,
                            body=body,
                            xyz=d.qpos[-7:-4].round(5).tolist(),
                            v=d.qvel[-6:-3].round(5).tolist(),
                        )
                    )
                prev[key] = d.time
                if body != "world":
                    touched = True
            # Test front-to-back passage through the opening, then require
            # the whole sphere to cross instead of scoring on centre contact.
            after = d.qpos[-7:-4]
            if abs(after[0]) < 7.5:
                crossing = None
            elif abs(before[0]) < 7.5:
                direction = 1 if after[0] > 0 else -1
                line = before + (after - before) * (
                    (direction * 7.5 - before[0]) / (after[0] - before[0])
                )
                if abs(line[1]) <= 1.35 and 0.0 < line[2] <= 1.70:
                    crossing = direction
            if not goals and crossing and crossing * after[0] >= 7.61:
                if match:
                    brain.scored = True
                    brain.goal_side = crossing
                goals.append(
                    dict(
                        t=round(d.time, 4), goal="+X" if crossing > 0 else "-X", xyz=after.tolist()
                    )
                )
        if match:
            # Limit the force to this control interval. Forecasts compute
            # their own pulse trains from branch states on the next tick.
            if brain.lunar:
                d.qfrc_applied[2] = d.qfrc_applied[37] = 0.0
            if brain.two_way:
                brain.post_step()
                if brain.continuity.returned:
                    crossing = None
            if np.linalg.norm(d.qpos[-7:-5] - anchor) > 0.28:
                last_motion = d.time
                anchor = d.qpos[-7:-5].copy()
            reason = "time"
            if goals:
                if d.time + 1e-8 >= goals[0]["t"] + 0.8:
                    reason = "goal"
            elif brain.two_way:
                continue
            elif np.min(d.qpos[[2, 38]]) < 0.41:
                reason = "fall"
            elif abs(d.qpos[-7]) >= 7.61 or abs(d.qpos[-6]) >= 5.21:
                reason = "escape"
            elif d.time + 1e-8 >= 5.0 and d.time - last_motion + 1e-8 >= 4.0:
                reason = "stalled"
            if reason != "time":
                frames.append(d.qpos.copy())
                velocities.append(d.qvel.copy())
                break
            continue
        if goals and d.time - goals[0]["t"] > 1.1:
            frames.append(d.qpos.copy())
            velocities.append(d.qvel.copy())
            break
        if np.min(d.qpos[[2, 38]]) < 0.4:
            frames.append(d.qpos.copy())
            velocities.append(d.qvel.copy())
            break
    elapsed = time.perf_counter() - peak_start
    qs = np.asarray(frames)
    vs = np.asarray(velocities)
    report = dict(
        seconds=round(float(d.time - sim_start), 4),
        wall_seconds=round(elapsed, 4),
        realtime_factor=round(d.time / elapsed, 2),
        min_pelvis_z=qs[:, [2, 38]].min(0).round(4).tolist(),
        max_ball_speed=round(float(np.linalg.norm(vs[:, -6:-3], axis=1).max()), 4),
        ball_path=round(float(np.linalg.norm(np.diff(qs[:, -7:-4], axis=0), axis=1).sum()), 3),
        first_contact=contacts[0]["t"] if contacts else None,
        searches=brain.searches,
        rollouts=brain.rollouts,
        goals=goals,
        contacts=contacts,
        plans=brain.log,
        warnings=[int(w.number) for w in d.warning],
        touched=touched,
    )
    report["control_ms"] = {
        key: round(float(val), 3)
        for key, val in zip(
            ("p50", "p95", "p99", "max"), np.percentile(tick_ms or [0.0], [50, 95, 99, 100])
        )
    }
    report["control_over_20ms"] = int(np.count_nonzero(np.asarray(tick_ms) > 20.0))
    arrays = dict(
        qpos=qs,
        qvel=vs,
        cmd=np.asarray(commands),
        states=np.asarray(states),
        targets=np.asarray(targets),
        toe=np.asarray(toes),
        ctrl=np.asarray(ctrls),
        dt=DT,
    )
    report["controller"] = controller
    if match:
        arrays["jets"] = np.asarray(jet_log, dtype=np.float64)
        report["gravity_changes"] = brain.gravity_changes
        report["lunar"] = brain.lunar
        report["boosters"] = brain.boosters
        report["stop"] = reason
        report["interventions"] = brain.continuity.events if brain.two_way else []
        report["defense"] = brain.defense.history if brain.defense else []
        arrays["control_ms"] = np.asarray(tick_ms)
        report["turnovers"] = brain.turnovers
        report["attack_ticks"] = brain.attack_ticks
        report["defender_searches"] = brain.defender_searches
    if controller in ("motionbricks", "cycles"):
        report["generations" if controller == "motionbricks" else "blends"] = [
            s.count for s in brain.streams
        ]
        report["candidates"] = brain.candidates
        arrays["reference"] = np.array(brain.hist)
    return arrays, report


def save(base, arrays, report):
    path = Path(base)
    path.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(path.with_suffix(".npz"), **arrays)
    path.with_suffix(".json").write_text(json.dumps(report, indent=2) + "\n")


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument(
        "--controller", choices=["classic", "motionbricks", "cycles"], default=argparse.SUPPRESS
    )
    for name in ("lean", "compensate"):
        ap.add_argument(
            "--" + name, action=argparse.BooleanOptionalAction, default=argparse.SUPPRESS
        )
    ap.add_argument("--out", default="runs/match")
    ap.add_argument(
        "--workers", type=int, help="Parallel rollout workers. Live defaults to 7, headless to 0."
    )
    ap.add_argument(
        "--preset",
        choices=list(json.loads((Path(__file__).parent / "presets.json").read_text())),
        help="Start from a featured kickoff",
    )
    for name, default in [
        ("duration", 15.0),
        ("start", 2.0),
        ("width", 0.0),
        ("defense", 2.0),
        ("cover", 0.0),
        ("lane", 1),
        ("pace", 1.0),
        ("press", 0.6),
        ("strength", 1.0),
    ]:
        ap.add_argument("--" + name, type=type(default), default=argparse.SUPPRESS)
    ap.add_argument("-v", "--verbose", action="store_true")
    ap.add_argument("--live", action="store_true", help="Open the interactive 3D viewer")
    args = vars(ap.parse_args())
    path = args.pop("out")
    live = args.pop("live")
    workers = args.pop("workers")
    preset = args.pop("preset")
    if not preset and not (args.keys() - {"verbose"}):
        preset = "volley"
    if preset:
        config = json.loads((Path(__file__).parent / "presets.json").read_text())[preset]
        args = {**config, **args}
    if args.get("controller", "classic") != "classic":
        args.setdefault("pace", 3.2 if args["controller"] == "cycles" else 2.65)
        if workers and workers > 1:
            ap.error("Rollout processes are only used by --controller classic.")
        workers = 0
    if workers is None:
        workers = 7 if live else 0
    if args.get("duration", 15.0) < DT:
        ap.error("Duration must be at least one control interval.")
    if args.get("lane", 1) not in (-1, 1):
        ap.error("Use --lane -1 or --lane 1")
    if not 0 <= workers <= 7:
        ap.error("Choose between 0 and 7 rollout workers.")
    viewer = pool = None
    try:
        if workers > 1:
            from shooting import ShootPool

            pool = ShootPool(workers)
        if live:
            from render import Viewer

            viewer = Viewer()
        arrays, report = play(**args, live=viewer, pool=pool)
    finally:
        if viewer is not None:
            viewer.close()
        if pool is not None:
            pool.close()
    report["workers"] = workers
    report["config"] = args
    save(path, arrays, report)
    print(
        json.dumps(
            {
                k: v
                for k, v in report.items()
                if k not in ("plans", "contacts", "config", "candidates")
            },
            indent=2,
        )
    )
    print("Strikes", [(p["t"], p["player"], p["foot"], p["power"]) for p in report["plans"]])
    print("Contacts", [(e["t"], e["geom"]) for e in report["contacts"]])


if __name__ == "__main__":
    main()
