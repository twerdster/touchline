"""Measure chances and passivity in saved two-way matches, independent of policy labels.

An open lane is a geometric opportunity, not a guarantee a joint trajectory exists.
A goal-directed foot impact is a contact followed by a faster ball on a horizontal
line through the mouth. It need not score or even reach the net. See the summary
and the time-stamped examples together, because the number of opportunities changes
when a different policy produces a different game.
"""

import argparse
import json
from pathlib import Path

import numpy as np

from team_names import TEAMS, team_index


def spans(mask):
    """Start and exclusive end of each uninterrupted true interval."""
    edges = np.flatnonzero(np.diff(np.r_[False, mask, False]))
    return edges.reshape(-1, 2)


def lanes(ball, pos, opponent, sign):
    """Is there a clear stroke through centre or either corner, in attack direction?"""
    to_ball = ball - pos
    defender = opponent - ball
    ahead = np.linalg.norm(to_ball, axis=1)
    result = np.zeros(len(ball), dtype=bool)
    for y in (-0.95, 0, 0.95):
        axis = [7.5 * sign, y] - ball
        d2 = np.sum(axis * axis, axis=1)
        t = np.clip(np.sum(axis * defender, axis=1) / np.maximum(1e-8, d2), 0, 1)
        clearance = np.linalg.norm(defender - t[:, None] * axis, axis=1)
        aligned = np.sum(to_ball * axis, axis=1) > 0.20 * np.sqrt(d2) * ahead
        result |= (clearance > 0.48) & aligned
    return result


def audit(qpos, qvel, dt, log):
    """Use control-boundary poses, velocities and the 200 Hz contact event log."""
    q, v = qpos[:-1], qvel[:-1]
    if q.shape != (len(v), 79) or v.shape[1:] != (76,) or dt <= 0:
        raise ValueError("Expected a two-player match with positive sample interval")
    now = np.arange(len(q)) * dt
    ball, velocity = q[:, 72:74], v[:, 70:72]
    speed = np.linalg.norm(velocity, axis=1)
    live = (abs(ball[:, 0]) < 7.5) & (abs(ball[:, 1]) < 5.1) & (q[:, 74] <= 0.20)
    up = np.stack([q[:, 2] > 0.61, q[:, 38] > 0.61])
    kickoffs = [event["t"] for event in log.get("kickoffs", [])]
    barriers = list(kickoffs)
    for goal in log.get("goals", []):
        t = goal["t"]
        until = min((b for b in kickoffs if b > t), default=np.inf)
        live[(now >= t) & (now < until)] = False
        barriers.append(t)
    for event in log.get("interventions", []):
        t, kind = event["t"], event["event"]
        if kind in ("return", "kick-in", "placement"):
            barriers.append(t)
        elif kind == "down":
            i = event["player"]
            stop = next(
                (e["t"] for e in log["interventions"]
                 if e["t"] > t and e["event"] == "up" and e["player"] == i),
                np.inf,
            )
            stop = min(stop, min((b for b in kickoffs if b > t), default=np.inf))
            up[i, (now >= t) & (now < stop)] = False
    # Each discontinuity splits windows. Exclude one sample at manual/drop-in placements.
    boundaries = np.searchsorted(now, sorted(barriers))
    live[boundaries[boundaries < len(now)]] = False
    events = log["contacts"]
    foot = [[], []]
    directed = [[], []]
    for j, event in enumerate(events):
        body = event["body"]
        if not body.startswith(("a_", "d_")) or "ankle" not in body:
            continue
        i = int(body.startswith("d_"))
        t = event["t"]
        k = max(0, int(np.searchsorted(now, t)) - 1)
        if not live[k] or not up[i, k]:
            continue
        foot[i].append(t)
        # Some impulses span multiple solver steps. Never credit a later rebound
        # from another body, or any acceleration across an artificial ball edit.
        next_hit = events[j + 1]["t"] if j + 1 < len(events) else np.inf
        until = min(next_hit, min((b for b in barriers if b >= t), default=np.inf), t + 0.081)
        if until <= t or (j and events[j - 1]["t"] == t):
            continue
        sign = 1 - 2 * i
        x, y = event["xyz"][:2]
        for vx, vy in [event["v"][:2], *velocity[k + 1:np.searchsorted(now, until)]]:
            norm = np.hypot(vx, vy)
            if sign * vx <= 0 or norm < 1.2:
                continue
            gain = norm - (velocity[k] @ [vx, vy]) / norm
            if gain >= 0.4 and abs(y + (7.5 * sign - x) * vy / vx) <= 1.35:
                directed[i].append(t)
                break
    planned = [[], []]
    for plan in log.get("plans", []):
        try:
            player = team_index(plan["player"])
        except ValueError:
            # Fixed-role traces predate team labels and identify a role only.
            continue
        planned[player].append(plan["t"])
    close = np.zeros(len(q), dtype=bool)
    chances = []
    for i in range(2):
        sign = 1 - 2 * i
        pos, opp = [q[:, j:j + 2] for j in (36 * i, 36 * (1 - i))]
        near = live & up[i] & (np.linalg.norm(ball - pos, axis=1) <= 0.9)
        close |= near
        # Restrict to the attacking half, at least 5 cm from the end line.
        open_lane = near & (speed <= 1.3) & (sign * ball[:, 0] >= 0)
        open_lane &= (sign * ball[:, 0] < 7.45) & lanes(ball, pos, opp, sign)
        for lo, hi in spans(open_lane):
            if (hi - lo) * dt < 0.30:
                continue
            # Include impacts inside the final control step of this opportunity.
            start, stop = lo * dt, hi * dt
            touches = [t for t in foot[i] if start < t <= stop + 1e-8]
            shots = [t for t in directed[i] if start < t <= stop + 1e-8]
            plans = [t for t in planned[i] if start <= t < stop]
            chances.append(dict(player=TEAMS[i], start=round(start, 3), end=round(stop, 3),
                                ball=ball[lo].round(3).tolist(), selected_swings=len(plans),
                                touches=len(touches), directed_hits=len(shots),
                                wait_s=round((touches[0] if touches else stop) - start, 3)))
    # Give the robots a second to take a step. Count only the excess, and
    # require a nearby upright player, no long kick-off run or out-of-play wait.
    slow = spans(close & (speed <= 0.30))
    lengths = (slow[:, 1] - slow[:, 0]) * dt
    return dict(seed=log.get("seed"), score=log.get("score"), seconds=round(len(q) * dt, 3),
                near_slow_over_1s=round(float(np.maximum(0, lengths - 1).sum()), 3),
                longest_near_slow_s=round(float(lengths.max(initial=0)), 3),
                foot_contacts=[len(row) for row in foot],
                goal_directed_contacts=[len(row) for row in directed],
                opportunities=len(chances), opportunities_touched=sum(c["touches"] > 0 for c in chances),
                opportunities_directed=sum(c["directed_hits"] > 0 for c in chances),
                open_wait_over_1s=round(sum(max(0, c["wait_s"] - 1) for c in chances), 3),
                examples=sorted(chances, key=lambda c: -c["wait_s"]), directed_times=directed)


def analyze(source):
    path = Path(source)
    log = json.loads(path.with_suffix(".json").read_text())
    with np.load(path.with_suffix(".npz"), allow_pickle=False) as trace:
        return audit(trace["qpos"], trace["qvel"], float(trace["dt"]), log)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("matches", nargs="+", type=Path, help="One or more saved .npz matches")
    parser.add_argument("--out", type=Path, help="Write full JSON including timed examples")
    args = parser.parse_args()
    rows = []
    for path in args.matches:
        row = analyze(path)
        rows.append(dict(source=path.name, **row))
        print(path, json.dumps({k: v for k, v in row.items() if k not in ("examples", "directed_times")}))
    if args.out:
        args.out.write_text(json.dumps(rows, indent=2) + "\n")
