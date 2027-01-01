"""Play 180 seconds of 1v1 using the same world for every possession between whistles."""

from pathlib import Path
import argparse
import time
import numpy as np

from simulate import play, save
from engine import TRACTION_VERSION
from planner import DT
from team_names import TEAMS


def kickoff(rng, index, prior=None):
    """The same RNG yields the same initial formations. No outcomes are prescribed."""
    lane = int(rng.choice([-1, 1]))
    start = float(rng.uniform(3.25, 4.25))
    defense = float(rng.uniform(3.65, 4.60))
    if prior == "-X":
        start -= 0.28
    elif prior == "+X":
        defense -= 0.45
    return dict(
        start=round(start, 3),
        width=round(float(rng.uniform(-0.42, 0.42)), 3),
        defense=round(defense, 3),
        cover=round(float(rng.uniform(-0.97, 0.97)), 3),
        lane=lane,
        pace=3.15,
        press=0.58,
        strength=1.0,
        lean=True,
    )


def opening(rng, index, prior=None):
    """Alternate the first run at a loose kickoff. A conceded goal has priority."""
    attacker = index % 2 if prior is None else int(prior == "+X")
    config = kickoff(rng, index)
    if attacker:
        config.update(
            start=config["defense"],
            width=-config["cover"],
            defense=config["start"],
            cover=-config["width"],
        )
    return attacker, config


class Stadium:
    def __init__(self):
        from render import Viewer

        self.view = Viewer()
        self.view.toggle_gravity = self.toggle_gravity
        self.view.toggle_boosters = self.toggle_boosters
        self.stopped = False
        self.clock = 0.0
        self.score = [0, 0]

    def toggle_gravity(self):
        self.brain.set_lunar(not self.brain.lunar, replan=False)
        self.title()

    def toggle_boosters(self):
        if self.brain.lunar:
            self.brain.set_lunar(True, not self.brain.boosters, replan=False)
            self.title()

    def title(self):
        brain = self.brain
        s = int(self.clock + brain.d.time)
        team = TEAMS[brain.attacker]
        gravity = "Moon 1.62" if brain.lunar else "Earth 9.81"
        if brain.lunar:
            gravity += " · B  Boosters " + ("on" if brain.boosters else "off")
        self.view.w.set_window_title(
            self.view.window,
            f"Red {self.score[0]} – {self.score[1]} Blue    |    {s // 60}:{s % 60:02d}"
            f"    •    {team} attack · {brain.intent[brain.attacker]}"
            f"    |    G  Gravity · {gravity}    1–3  Camera    Space  Pause    Esc  Exit",
        )

    def __call__(self, m, d, brain, k, start):
        self.brain = brain
        if k == 0:
            self.view.smoothed = d.qpos.copy()
            if self.view.r is not None:
                self.view.start = time.perf_counter()
        if k % 10 == 0:
            self.title()
        if not self.view(m, d, brain, k, start):
            self.stopped = True
            return False
        return True


def game(seconds=180.0, seed=2027, adaptive=True, viewer=None, verbose=True, two_way=True, lunar=False, boosters=True):
    two_way = bool(adaptive and two_way)
    ticks = round(seconds / DT)
    if ticks <= 0:
        raise ValueError("Need a positive match duration")
    rng = np.random.default_rng(seed)
    done = 0
    score = [0, 0]
    parts = []
    ends = []
    end_vel = []
    starts = []

    log = dict(
        score=score,
        goals=[],
        contacts=[],
        defense=[],
        restarts=[],
        kickoffs=starts,
        traction=TRACTION_VERSION,
        plans=[],
        seed=seed,
        controller="cycles",
        adaptive=adaptive,
        lunar=lunar,
        boosters=boosters,
        gravity_changes=[],
        two_way=two_way,
        continuous=two_way,
        interventions=[],
        turnovers=[],
        rollouts=0,
        searches=0,
        defender_searches=0,
        warnings=[],
        requested_seconds=ticks * DT,
    )
    attack_ticks = np.zeros(2, dtype=int)
    previous = None
    last_reason = None
    t0 = time.perf_counter()
    while done < ticks:
        now = round(done * DT, 4)
        if two_way:
            attacker, config = opening(rng, len(starts), previous)
        else:
            attacker, config = 0, kickoff(rng, len(starts), previous)
        if viewer:
            viewer.clock = now
            viewer.score = score
        a, r = play(
            duration=(ticks - done) * DT,
            controller="cycles",
            adaptive=adaptive,
            two_way=two_way,
            attacker=attacker,
            match=True,
            lunar=lunar,
            boosters=boosters,
            live=viewer,
            **config,
        )
        length = len(a["ctrl"])
        if not length:
            if viewer and viewer.stopped:
                break
            raise RuntimeError("Empty possession")
        if parts:
            ends.append(parts[-1]["qpos"][-1].copy())
            end_vel.append(parts[-1]["qvel"][-1].copy())
            log["restarts"].append(dict(t=now, reason=last_reason, score=score.copy()))
        parts.append(a)
        starts.append(dict(t=now, config=config, attacker=attacker, lunar=lunar, boosters=boosters))
        lunar, boosters = r["lunar"], r["boosters"]
        attack_ticks += r["attack_ticks"]
        for key in ("goals", "contacts", "defense", "plans", "turnovers", "interventions", "gravity_changes"):
            for event in r[key]:
                entry = {**event, "t": round(event["t"] + now, 4)}
                if "t_hit" in event:
                    entry["t_hit"] = round(now + event["t_hit"], 4)
                log[key].append(entry)
        for key in ("rollouts", "searches", "defender_searches"):
            log[key] += r[key]
        log["warnings"] = [
            sum(pair) for pair in zip(log["warnings"] or [0] * len(r["warnings"]), r["warnings"])
        ]
        previous = r["goals"][0]["goal"] if r["goals"] else None
        if previous:
            score[0 if previous == "+X" else 1] += 1
        last_reason = r["stop"]
        done += length
        if verbose:
            print(
                f"{done * DT:6.2f}/{seconds:.2f}s  {score[0]}-{score[1]}  {last_reason:7s}  "
                f"{r['seconds']:5.2f}s play, {sum(e['body'] != 'world' for e in r['contacts'])} touches, "
                f"{len(r['defense'])} defensive route decisions",
                flush=True,
            )
        if viewer and viewer.stopped:
            break
        if last_reason == "time" and done < ticks:
            raise RuntimeError("Unexpected interruption")
    if not parts:
        raise KeyboardInterrupt
    data = {}
    for key in parts[0]:
        if key == "dt":
            continue
        values = [a[key] for a in parts]
        if key in ("qpos", "qvel"):
            values = [v[:-1] for v in values[:-1]] + [values[-1]]
        data[key] = np.concatenate(values)
    data.update(
        dt=DT,
        ends=np.asarray(ends).reshape(-1, 79),
        end_velocities=np.asarray(end_vel).reshape(-1, 76),
    )
    log.update(
        seconds=round(done * DT, 4),
        wall_seconds=round(time.perf_counter() - t0, 3),
        max_ball_speed=round(float(np.linalg.norm(data["qvel"][:, -6:-3], axis=1).max()), 4),
        control_over_20ms=int(np.count_nonzero(data["control_ms"] > 20)),
        control_ms={
            key: round(float(val), 3)
            for key, val in zip(
                ("median", "p95", "p99", "max"),
                np.percentile(data["control_ms"], [50, 95, 99, 100]),
            )
        },
        attack_seconds=(attack_ticks * DT).round(2).tolist(),
        defense_by_player=[sum(row["defender"] == i for row in log["defense"]) for i in range(2)],
        route_evaluations=7 * len(log["defense"]),
        scenario_pairs=28 * len(log["defense"]),
    )
    return data, log


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--duration", type=float, default=180.0)
    ap.add_argument("--seed", type=int, default=2027)
    ap.add_argument("--out", type=Path, default=Path("runs/Game"))
    ap.add_argument("--live", action="store_true")
    ap.add_argument("--no-boosters", action="store_true", help="Disable descent jets while keeping lunar gravity")
    ap.add_argument("--lunar", action="store_true", help="Use 1.62 m/s² gravity and descent jets")
    ap.add_argument(
        "--baseline", action="store_true", help="Use the previous single defensive waypoint"
    )
    ap.add_argument(
        "--fixed-roles",
        action="store_true",
        help="Reproduce the previous Red attacker and Blue defender",
    )
    args = ap.parse_args()
    viewer = Stadium() if args.live else None
    try:
        data, log = game(
            args.duration, args.seed, not args.baseline, viewer, two_way=not args.fixed_roles, lunar=args.lunar, boosters=not args.no_boosters
        )
        save(args.out, data, log)
        print("Final", log["score"], log["seconds"], "s", log["route_evaluations"], "routes")
    finally:
        if viewer:
            viewer.view.close()
