"""Audit a match by replaying motor targets and declared ball and gravity edits.

Recovery motor gains, thrust pulses and ball returns are reconstructed from the evolving
world. Their event logs and every following measured state must match exactly.

The state at a restart index is the new kickoff. The prior play's terminal
state lives in ends/end_velocities, so there is a measured state after every
control interval even when a restart immediately follows it. No gait policy,
rendered frame, reference pose or planner prediction is used for replay.
"""

import argparse
from collections import Counter
import json
from pathlib import Path

import mujoco as mj
import numpy as np

from continuity import Continuity
from engine import TRACTION_VERSION, create
from verify import require
from team_names import team_index
from lunar import DescentJets, MAX_ACCEL, select_gravity


def _crossing(before, after, pending):
    """First test the opening, then require the entire sphere to pass the line."""
    if abs(after[0]) < 7.5:
        pending = 0
    elif abs(before[0]) < 7.5:
        direction = 1 if after[0] > 0 else -1
        f = (direction * 7.5 - before[0]) / (after[0] - before[0])
        _, y, z = before + f * (after - before)
        if abs(y) <= 1.35 and 0 < z <= 1.70:
            pending = direction
    if pending and pending * before[0] < 7.61 <= pending * after[0]:
        return 0, pending
    return pending, 0


def _kickoff(m, d, pose, velocity, at):
    require(np.all(velocity == 0), f"kickoff in motion at {at:.3f}s")
    require(
        -7.5 <= pose[0] < 0 < pose[36] <= 7.5 and max(abs(pose[1]), abs(pose[37])) <= 5.1,
        f"incorrect kickoff sides or field position at {at:.3f}s",
    )
    # Only player XY is free to change. In particular the ball is stationary at centre.
    d.qpos[[0, 1, 36, 37]] = pose[[0, 1, 36, 37]]
    require(np.array_equal(pose, d.qpos), f"illegal kickoff pose at {at:.3f}s")
    mj.mj_forward(m, d)


def _matches(row, t, position):
    return abs(row["t"] - t) < 1e-6 and np.allclose(row["xyz"], position, atol=5.1e-6, rtol=0)


def _assignments(log, starts, ticks, dt):
    """Build the attack timeline from whistle and mid-play handovers."""
    if not log.get("two_way"):
        return None
    events = {}
    goals = log["goals"]
    for index, (tick, kickoff) in enumerate(zip(starts, log["kickoffs"])):
        attacker = index % 2
        if index and log["restarts"][index - 1]["reason"] == "goal":
            prior = next(g for g in reversed(goals) if g["t"] < tick * dt)
            attacker = int(prior["goal"] == "+X")
        require(kickoff["attacker"] == attacker, "wrong opening attack")
        events[tick] = attacker
    previous = -1
    for event in log["turnovers"]:
        k = round(event["t"] / dt)
        require(
            previous < k < ticks and k not in events and abs(event["t"] - k * dt) < 1e-6,
            "invalid turnover time",
        )
        previous = k
        events[k] = event["attacker"]
    play = np.empty(ticks, dtype=np.int8)
    last = -1
    for tick, side in sorted(events.items()):
        if tick not in starts:
            require(tick - last >= 26 and side == 1 - events[last], "invalid role reversal")
        if last >= 0:
            play[last:tick] = events[last]
        last = tick
    require(last >= 0, "missing opening assignment")
    play[last:] = events[last]
    require(
        set(events).issubset(round(e["t"] / dt) for e in log["defense"]),
        "missing immediate replan for role change",
    )
    durations = np.bincount(play, minlength=2) * dt
    require(
        np.allclose(durations, log["attack_seconds"], atol=1e-6, rtol=0), "incorrect attack times"
    )
    for plan in log["plans"]:
        player = team_index(plan["player"])
        role = "Attack" if play[round(plan["t"] / dt)] == player else "Defend"
        require(plan["role"] == role, "wrong role recorded for kick")
    return play


def _defense(log, q, targets, starts, dt):
    """Cross-check forecasts against the recorded *current* state, never the future."""
    rows = log.get("defense", [])
    require(bool(rows) == log.get("adaptive", False), "missing or unexpected defensive search")
    attacks = _assignments(log, starts, len(q) - 1, dt)
    routes = pairs = overrides = 0
    if rows:
        require(
            targets is not None
            and targets.shape == (len(q) - 1, 2, 2)
            and np.isfinite(targets).all(),
            "missing or invalid approach targets",
        )
    histogram = Counter()
    names = {}
    ticks = []
    for row in rows:
        time = row["t"]
        k = round(time / dt)
        require(
            0 <= k < len(q) - 1 and abs(k * dt - time) < 1e-6 and (not ticks or k > ticks[-1]),
            "defensive searches off clock or out of order",
        )
        ticks.append(k)
        defender = row.get("defender", 1)
        require(type(defender) is int and defender in (0, 1), "invalid defending player")
        if attacks is not None:
            require(defender == 1 - attacks[k], "forecast belongs to the wrong defender")
        base = 36 * defender
        paths, ball, costs, weights, options = (
            np.asarray(row[key], float)
            for key in ("routes", "ball_paths", "scores", "weights", "targets")
        )
        require(
            paths.shape == (7, 25, 2)
            and ball.shape == (4, 25, 3)
            and costs.shape == (7,)
            and weights.shape == (4,)
            and options.shape == (7, 2)
            and all(np.isfinite(a).all() for a in (paths, ball, costs, weights, options)),
            f"invalid defensive route data at {time}s",
        )
        require(
            np.all(weights >= 0) and abs(weights.sum() - 1) < 0.00021,
            f"invalid scenario probabilities at {time}s",
        )
        require(
            np.max(np.abs(paths[:, 0] - q[k, base : base + 2])) <= 5.1e-5
            and np.max(np.abs(ball[:, 0] - q[k, -7:-4])) <= 5.1e-5,
            f"forecast starts away from observed state at {time}s",
        )
        best = row["index"]
        require(
            type(best) is int and 0 <= best < len(costs) and costs[best] >= costs.max() - 1.1e-5,
            f"wrong defensive winner at {time}s",
        )
        require(
            row["choice"] == names.setdefault(best, row["choice"])
            or (best == 6 and row["choice"] in ("Release", "Recover")),
            f"defensive label changed at {time}s",
        )
        # The joint planner clamps waypoints that approach a pitch boundary.
        dest = np.clip(options[best], [-7.25, -4.98], [7.25, 4.98])
        # In a scrum a short unpinning move may supersede the selected waypoint.
        if np.max(np.abs(targets[k, defender] - dest)) > 5.1e-5:
            overrides += 1
        histogram[row["choice"]] += 1
        routes += len(paths)
        pairs += len(paths) * len(ball)
    if ticks:
        require(
            set(starts).issubset(ticks) and np.max(np.diff([*ticks, len(q) - 1])) <= 10,
            "defense missed a kickoff or a 200 ms replan",
        )
    require(
        routes == log.get("route_evaluations", 0) and pairs == log.get("scenario_pairs", 0),
        "wrong defensive rollout counts",
    )
    if attacks is not None:
        counts = [sum(e["defender"] == i for e in rows) for i in range(2)]
        require(counts == log["defense_by_player"], "incorrect search totals by player")
    return dict(
        decisions=len(rows),
        routes=routes,
        scenario_pairs=pairs,
        target_overrides=overrides,
        choices=dict(histogram),
    )


def verify(path, seconds=180.0):
    """Check the duration, physical steps, declared interventions and restarts."""
    path = Path(path)
    log = json.loads(path.with_suffix(".json").read_text())
    # Earlier full-match recordings used the unmodified G1 shoe material.
    traction = log.get("traction")
    require(traction in (None, TRACTION_VERSION), "unsupported traction model")
    with np.load(path, allow_pickle=False) as data:
        q, v, u, ends, end_v = (data[k] for k in ("qpos", "qvel", "ctrl", "ends", "end_velocities"))
        dt = float(data["dt"])
        targets = data["targets"] if "targets" in data else None
        thrust = data["jets"] if "jets" in data else None
    n = len(u)
    restarts, goals, contacts = (log[k] for k in ("restarts", "goals", "contacts"))
    count = len(restarts)
    require(n > 0 and abs(dt - 0.02) < 1e-12, "expected 50 Hz control")
    require(
        abs(n * dt - seconds) < 1e-6 and abs(log["seconds"] - seconds) < 1e-6,
        "unexpected match duration",
    )
    require(
        q.shape == (n + 1, 79) and v.shape == (n + 1, 76) and u.shape == (n, 58),
        "incorrect pose, velocity or control shape",
    )
    require(
        (ends.shape == (count, 79) and end_v.shape == (count, 76))
        or (count == 0 and ends.size == end_v.size == 0),
        "missing terminal states",
    )
    require(all(np.isfinite(a).all() for a in (q, v, u, ends, end_v)), "nonfinite recording")
    require(not np.any(log.get("warnings", [])), "recorded simulation warning")
    boundaries = [0]
    for row in restarts:
        tick = round(row["t"] / dt)
        require(
            abs(row["t"] - tick * dt) < 1e-6 and boundaries[-1] < tick < n,
            "restarts must be strictly ordered, interior control boundaries",
        )
        boundaries.append(tick)
    boundaries.append(n)

    defense = _defense(log, q, targets, boundaries[:-1], dt)
    if "kickoffs" in log:
        require(len(log["kickoffs"]) == count + 1, "wrong number of formations")
        for tick, row in zip(boundaries[:-1], log["kickoffs"]):
            cfg = row["config"]
            formation = [-cfg["start"], cfg["width"], cfg["defense"], cfg["cover"]]
            require(
                abs(row["t"] - tick * dt) < 1e-6
                and np.array_equal(q[tick, [0, 1, 36, 37]], formation),
                f"wrong kickoff formation at {tick * dt}s",
            )
    score, events = [0, 0], [0, 0]
    impulse = np.zeros(2)
    max_dp = peak_torque = max_q = max_v = max_speed = 0.0
    min_z = np.full(2, np.inf)
    ci = gi = 0
    falls = []
    wrench = np.empty(6)
    continuous = log.get("continuous", False)
    boosters = log.get("boosters", True)
    require(type(boosters) is bool, "invalid booster selection")
    lunar = log.get("lunar", False)
    require(type(lunar) is bool, "invalid starting gravity")
    if thrust is not None:
        require(
            thrust.shape == (n, 2) and np.all((thrust >= 0) & (thrust <= 1)),
            "invalid jet samples",
        )
    require(thrust is not None or not (lunar or log.get("gravity_changes")), "missing jet record")
    changes = {}
    last_change = 0
    for row in log.get("gravity_changes", []):
        k = round(row["t"] / dt)
        require(
            last_change <= k < n and abs(k * dt - row["t"]) < 1e-6 and type(row["lunar"]) is bool,
            "gravity edit off clock",
        )
        last_change = k
        require(type(row.get("boosters", True)) is bool, "invalid booster edit")
        changes.setdefault(k, []).append((row["lunar"], row.get("boosters", True)))
    lunar_ticks = 0
    jet_starts = np.zeros(2, dtype=int)
    observed = []
    edits = {}
    for row in log.get("interventions", []):
        if row["event"] == "placement":
            edits.setdefault(round(row["t"] / dt), []).append(row)

    def apply_edits(tick):
        for edit in edits.get(tick, []):
            require(continuous and goal_at is None, "illegal ball edit")
            require(court.place(*edit["requested"]), "invalid ball placement")

    for play, (start, stop) in enumerate(zip(boundaries, boundaries[1:])):
        m, d, players = create(match="kickoffs" in log, traction=traction == TRACTION_VERSION)
        if "kickoffs" in log:
            require(log["kickoffs"][play].get("lunar", False) is lunar, "wrong kickoff gravity")
            require(log["kickoffs"][play].get("boosters", True) is boosters, "wrong kickoff boosters")
        select_gravity(m, lunar)
        jets = DescentJets(m)
        permitted = np.zeros(m.nv)
        goal_at = None
        opening = q[start].copy()
        if start in edits:
            opening[-7:] = d.qpos[-7:]
        _kickoff(m, d, opening, v[start], start * dt)
        if continuous:
            court = Continuity(m, d, players)
            apply_edits(start)
            require(np.array_equal(q[start], d.qpos), "incorrect edited kickoff")
        require(
            not m.neq and m.actuator_forcelimited.all(), "unconstrained motors or equality assist"
        )
        h = m.opt.timestep
        require(abs(h * 4 - dt) < 1e-12, "expected four physics steps per tick")
        ball, floor = m.geom("ball").id, m.geom("floor").id
        mass = float(m.body("ball").mass[0])
        bodies = [m.body(b).name for b in m.geom_bodyid]
        names = [m.geom(i).name for i in range(m.ngeom)]
        free = [j for p in players for j in range(p.v0, p.v0 + 6)] + list(range(m.nv - 6, m.nv))
        limits = m.actuator_forcerange
        seen = {}
        goal_at = None
        pending = 0
        anchor, anchor_at = d.qpos[-7:-5].copy(), 0.0
        fell = False
        for tick in range(start + 1, stop + 1):
            for enabled, thrust_enabled in changes.get(tick - 1, ()):
                require((enabled, thrust_enabled) != (lunar, boosters), "redundant field change")
                lunar, boosters = enabled, thrust_enabled
                select_gravity(m, lunar)
                if continuous:
                    court.gravity_changed()
                jets.reset()
            gravity = mass * h * m.opt.gravity
            d.ctrl[:] = u[tick - 1]
            if lunar:
                lunar_ticks += 1
            if lunar and boosters:
                previous = np.array(jets.level)
                jets.advance(d, court.stage if continuous else (None, None))
                jet_starts += (previous == 0) & (np.asarray(jets.level) > 0)
            if thrust is not None:
                require(np.array_equal(thrust[tick - 1], jets.level), "incorrect jet firing")
            # Only a declared descent jet can apply a force to a free base.
            # Independently check direction, magnitude and all untouched DOFs.
            for i, player in enumerate(players):
                permitted[player.v0 + 2] = -float(m.body_subtreemass[30 * i + 1]) * (
                    jets.level[i] * MAX_ACCEL
                )
            for sub in range(4):
                before = d.qpos[-7:-4].copy()
                previous_v = d.qvel[-6:-3].copy()
                mj.mj_step(m, d)
                after, velocity = d.qpos[-7:-4], d.qvel[-6:-3]
                t = round((tick - 1) * dt + h * (sub + 1), 5)
                force = d.actuator_force
                peak_torque = max(peak_torque, float(np.max(np.abs(force))))
                require(
                    np.all((force >= limits[:, 0] - 1e-8) & (force <= limits[:, 1] + 1e-8)),
                    f"motor outside limits at {t:.3f}s",
                )
                require(
                    not (
                        not np.array_equal(d.qfrc_applied, permitted)
                        or d.xfrc_applied.any()
                        or d.qfrc_actuator[free].any()
                    ),
                    f"external or directly actuated base force at {t:.3f}s",
                )

                # The contact wrench acts on geom 2 in local contact coordinates.
                expected = gravity.copy()
                for j, (a, b) in enumerate(d.contact.geom):
                    if a != ball and b != ball:
                        continue
                    other = b if a == ball else a
                    mj.mj_contactForce(m, d, j, wrench)
                    dp = h * (wrench[:3] @ d.contact[j].frame.reshape(3, 3))
                    expected += dp if b == ball else -dp
                    if other == floor:
                        continue
                    body = bodies[other]
                    player = int(body.startswith("d_"))
                    if body != "world":
                        impulse[player] += np.linalg.norm(dp)
                    key = names[other] if body == "world" else body
                    if d.time - seen.get(key, -1) > 0.08:
                        require(ci < len(contacts), f"missing contact at {t:.3f}s")
                        row = contacts[ci]
                        require(
                            (row["body"], row["geom"]) == (body, names[other])
                            and _matches(row, t, after)
                            and np.allclose(row["v"], velocity, atol=5.1e-6, rtol=0),
                            f"incorrect contact {ci} at {t:.3f}s",
                        )
                        ci += 1
                        if body != "world":
                            events[player] += 1
                    seen[key] = d.time
                residual = np.linalg.norm(mass * (velocity - previous_v) - expected)
                max_dp = max(max_dp, float(residual))
                max_speed = max(max_speed, float(np.linalg.norm(velocity)))

                # A scored ball remains dead until the next kickoff.
                if goal_at is None:
                    pending, direction = _crossing(before, after, pending)
                    if direction:
                        require(gi < len(goals), f"missing goal at {t:.3f}s")
                        row = goals[gi]
                        require(
                            row["goal"] == ("+X" if direction == 1 else "-X")
                            and _matches(row, t, after),
                            f"incorrect goal at {t:.3f}s",
                        )
                        score[int(direction < 0)] += 1
                        gi += 1
                        goal_at = t

            if lunar:
                d.qfrc_applied[2] = d.qfrc_applied[37] = 0.0
            restart = tick == stop and stop < n
            if continuous:
                court.advance(goal_at is not None)
                if tick in edits and not restart:
                    require(tick < n, "post-game ball edit")
                    apply_edits(tick)
                    pending = 0
                if court.returned:
                    pending = 0
            target_q, target_v = (ends[play], end_v[play]) if restart else (q[tick], v[tick])
            max_q = max(max_q, float(np.max(np.abs(target_q - d.qpos))))
            max_v = max(max_v, float(np.max(np.abs(target_v - d.qvel))))
            require(
                np.array_equal(target_q, d.qpos) and np.array_equal(target_v, d.qvel),
                f"state diverged at {tick * dt:.3f}s, pose {max_q:.3g}, velocity {max_v:.3g}",
            )

            xy = d.qpos[-7:-5]
            elapsed = (tick - start) * dt
            if np.linalg.norm(xy - anchor) > 0.28:
                anchor, anchor_at = xy.copy(), elapsed
            z = d.qpos[[2, 38]]
            min_z = np.minimum(min_z, z)
            fallen = bool(z.min() < 0.41)
            if fallen and not fell:
                falls.append(round(tick * dt, 4))
                fell = True
            reason = None
            if goal_at is not None:
                if tick * dt - goal_at >= 0.8 - 1e-8:
                    reason = "goal"
            elif continuous:
                pass
            elif fallen:
                reason = "fall"
            elif abs(xy[1]) >= 5.21 or abs(xy[0]) >= 7.61:
                reason = "escape"
            elif elapsed >= 5 - 1e-8 and elapsed - anchor_at >= 4 - 1e-8:
                reason = "stalled"

            if restart:
                row = restarts[play]
                require(
                    reason is not None and row["reason"] == reason,
                    f"unjustified {row['reason']} restart at {tick * dt:.3f}s, expected {reason}",
                )
                require(row["score"] == score, f"wrong running score at {tick * dt:.3f}s")
            elif tick < n:
                require(reason is None, f"unresolved {reason} stoppage at {tick * dt:.3f}s")
        if continuous:
            observed.extend(
                {**event, "t": round(event["t"] + start * dt, 4)} for event in court.events
            )
        require(not any(w.number for w in d.warning), f"MuJoCo warning during play {play + 1}")

    require(observed == log.get("interventions", []), "incorrect intervention log")
    if continuous:
        falls = [row["t"] for row in observed if row["event"] == "down"]
    require(ci == len(contacts), "extra contacts in log")
    require(gi == len(goals) and score == log["score"], "incorrect goal count or final score")
    # Finite iterative solver residuals can grow in a contested, multi-body impact.
    require(max_dp < 0.005, f"unexplained ball impulse {max_dp:.5g} N s")
    return dict(
        seconds=round(n * dt, 4),
        ticks=n,
        physics_steps=4 * n,
        lunar_seconds=round(lunar_ticks * dt, 4),
        jet_seconds=(np.count_nonzero(thrust, axis=0) * dt).round(4).tolist()
        if thrust is not None else [0.0, 0.0],
        bursts=jet_starts.tolist(),
        score=score,
        goals=gi,
        plays=len(boundaries) - 1,
        defense=defense,
        restarts=dict(Counter(x["reason"] for x in restarts)),
        fall_times_s=falls,
        interventions=dict(Counter(row["event"] for row in observed)),
        contacts=ci,
        player_contacts=events,
        impulse_Ns=impulse.round(4).tolist(),
        max_pose_error=max_q,
        max_velocity_error=max_v,
        max_ball_impulse_error_Ns=max_dp,
        peak_torque_Nm=peak_torque,
        peak_ball_speed_m_s=max_speed,
        min_pelvis_height_m=min_z.tolist(),
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("recording", type=Path)
    parser.add_argument("--seconds", type=float, default=180.0)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    try:
        result = verify(args.recording, args.seconds)
    except (ValueError, KeyError, TypeError, IndexError, OSError) as exc:
        parser.exit(1, f"FAIL {args.recording.name}  {exc}\n")
    text = json.dumps(result, indent=2)
    if args.out:
        args.out.write_text(text + "\n")
    print(f"PASS {args.recording.name}")
    print(text)
