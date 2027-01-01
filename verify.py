"""Replay one or more .npz/.json pairs without a policy or state corrections.

Use the MuJoCo build and architecture that produced the recording. This is a
strict deterministic replay check. Small solver differences can accumulate in
long open-loop runs. All paired numbers are attacker then defender.
"""

import argparse
import json
import sys
from pathlib import Path

import mujoco as mj
import numpy as np

from engine import create


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def verify(path):
    path = Path(path)
    log = json.loads(path.with_suffix(".json").read_text())
    with np.load(path, allow_pickle=False) as rec:
        q, v, u, dt = (rec[key] for key in ("qpos", "qvel", "ctrl", "dt"))
    m, d, players = create()
    h, n = m.opt.timestep, len(u)
    steps = round(float(dt) / h)
    require(steps == 4 and abs(steps * h - dt) < 1e-12, "wrong control period")
    require(
        n and u.shape == (n, m.nu) and q.shape == (n + 1, m.nq) and v.shape == (n + 1, m.nv),
        "bad recording dimensions",
    )
    require(all(np.isfinite(a).all() for a in (q, v, u)), "nonfinite recording")
    require(abs(log["seconds"] - n * dt) < 1e-6, "wrong duration")
    require(np.all(v[0] == 0) and np.allclose(q[0, -7:-4], [0, 0, 0.11]), "bad kickoff")
    require(q[0, 0] < 0 < q[0, 36], "both players on same side at kickoff")
    require(not m.neq and m.actuator_forcelimited.all(), "unchecked actuator or constraint")
    d.qpos[:] = q[0]
    mj.mj_forward(m, d)

    ball = m.geom("ball").id
    floor = m.geom("floor").id
    mass = m.body("ball").mass.item()
    radius = m.geom_size[ball, 0]
    feet = {
        m.body(p.prefix + side + "_ankle_roll_link").id: i
        for i, p in enumerate(players)
        for side in ("left", "right")
    }
    bodies = [m.body(b).name for b in m.geom_bodyid]
    names = [m.geom(i).name for i in range(m.ngeom)]
    free = [j for p in players for j in range(p.v0, p.v0 + 6)] + list(range(m.nv - 6, m.nv))
    limits = m.actuator_forcerange
    support = np.zeros(2)
    slip = [[], []]
    near = np.zeros(2)
    impulse = np.zeros(2)
    max_q = max_v = max_dp = peak_torque = 0.0
    wrench, vel = np.empty(6), np.empty(6)
    touches, seen, goals = [], {}, []
    crossed = None
    for tick, ctrl in enumerate(u, start=1):
        d.ctrl[:] = ctrl
        for _ in range(steps):
            before = d.qpos[-7:-4].copy()
            previous_v = d.qvel[-6:-3].copy()
            mj.mj_step(m, d)
            after = d.qpos[-7:-4]
            tau = d.actuator_force
            peak_torque = max(peak_torque, np.abs(tau).max())
            require(
                np.all((tau >= limits[:, 0] - 1e-8) & (tau <= limits[:, 1] + 1e-8)),
                "actuator outside torque limit",
            )
            require(
                not (d.qfrc_applied.any() or d.xfrc_applied.any() or d.qfrc_actuator[free].any()),
                "external assistance or directly actuated base",
            )
            for i, p in enumerate(players):
                xy = d.qpos[p.q0 : p.q0 + 2] - after[:2]
                near[i] += h * (xy @ xy < 0.75**2)

            # Sum contact impulses in world coordinates, including turf and nets.
            # MuJoCo reports the force applied to the second geometry.
            expected = mass * h * m.opt.gravity
            load = {}
            for j, (a, b) in enumerate(d.contact.geom):
                if ball in (a, b):
                    other = b if a == ball else a
                    mj.mj_contactForce(m, d, j, wrench)
                    dp = h * (wrench[:3] @ d.contact[j].frame.reshape(3, 3))
                    expected += dp if b == ball else -dp
                    if other == floor:
                        continue
                    body = bodies[other]
                    if body != "world":
                        impulse[int(body.startswith("d_"))] += np.linalg.norm(dp)
                    key = body if body != "world" else names[other]
                    if d.time - seen.get(key, -1.0) > 0.08:
                        touches.append(
                            (round(d.time, 4), names[other], body, after.copy(), d.qvel[-6:-3].copy())
                        )
                    seen[key] = d.time
                elif floor in (a, b):
                    foot = m.geom_bodyid[b if a == floor else a]
                    if foot in feet:
                        mj.mj_contactForce(m, d, j, wrench)
                        force, moment = load.get(foot, (0.0, 0.0))
                        load[foot] = (force + wrench[0], moment + wrench[0] * d.contact[j].pos)
            error = mass * (d.qvel[-6:-3] - previous_v) - expected
            max_dp = max(max_dp, np.linalg.norm(error))

            # Pre-integration world velocity at the center of pressure of each
            # sole carrying >25 N. This estimates sliding, excluding foot swing.
            grounded = set()
            for foot, (force, moment) in load.items():
                if force > 25.0:
                    i = feet[foot]
                    grounded.add(i)
                    mj.mj_objectVelocity(m, d, mj.mjtObj.mjOBJ_BODY, foot, vel, 0)
                    point_v = vel[3:] + np.cross(vel[:3], moment / force - d.xipos[foot])
                    slip[i].append(np.linalg.norm(point_v[:2]))
            for i in grounded:
                support[i] += h

            # First interpolate the center-plane crossing to check the actual
            # opening, then require the trailing edge to pass in the same direction.
            if abs(after[0]) < 5.0:
                crossed = None
            elif abs(before[0]) < 5.0:
                direction = 1 if after[0] > 0 else -1
                f = (direction * 5.0 - before[0]) / (after[0] - before[0])
                _, y, z = before + f * (after - before)
                if abs(y) + radius <= 1.46 and 0 < z <= 1.81 - radius:
                    crossed = direction
            if crossed and crossed * before[0] < 5.0 + radius <= crossed * after[0]:
                goals.append((round(d.time, 4), "+X" if crossed == 1 else "-X", after.copy()))
                crossed = None
        max_q = max(max_q, np.abs(q[tick] - d.qpos).max())
        max_v = max(max_v, np.abs(v[tick] - d.qvel).max())
        require(
            max_q < 1e-8 and max_v < 1e-8,
            f"replay diverged at {d.time:.3f}s (pose {max_q:.2g}, velocity {max_v:.2g})",
        )

    require(not any(w.number for w in d.warning) and not any(log["warnings"]), "MuJoCo warning")
    # Finite iterative solver tolerance leaves small contact-force residuals.
    # 1e-4 N·s is less than 0.24 mm/s of unexplained ball velocity per step.
    require(max_dp < 1e-4, f"unexplained ball momentum change {max_dp:g} N s")
    require(np.all(support > 0.65 * d.time), "insufficient ground support")
    low = q[:, [2, 38]].min(axis=0)
    require(low.min() > 0.50, "player fell")
    require(np.allclose(low, log["min_pelvis_z"], atol=5.1e-5), "wrong pelvis height report")
    speed = np.linalg.norm(v[:, -6:-3], axis=1).max()
    require(abs(speed - log["max_ball_speed"]) < 5.1e-5, "wrong speed report")
    require(len(touches) == len(log["contacts"]), "wrong number of ball contacts")
    for row, (t, geom, body, pos, velocity) in zip(log["contacts"], touches):
        require(
            (row["t"], row["geom"], row["body"]) == (t, geom, body)
            and np.allclose(row["xyz"], pos, atol=5.1e-6, rtol=0)
            and np.allclose(row["v"], velocity, atol=5.1e-6, rtol=0),
            f"wrong contact report at {t}s",
        )
    require(bool(impulse.sum() > 1e-5) == log["touched"], "missing player impulse evidence")
    require(len(goals) == len(log["goals"]), "wrong goal count or incomplete crossing")
    for row, (t, direction, pos) in zip(log["goals"], goals):
        require(
            (row["t"], row["goal"]) == (t, direction)
            and np.allclose(row["xyz"], pos, atol=1e-8, rtol=0),
            "incorrect goal record",
        )

    active = [(np.ptp(q[:, p.qadr], axis=0) > np.deg2rad(3)).sum() for p in players]

    def pair(values):
        return "/".join(f"{x:.2f}" for x in values)

    slip_cm = np.array([np.percentile(x, [50, 95]) for x in slip]).T * 100
    events = sum(body != "world" for _, _, body, _, _ in touches)
    score = (
        ", ".join(f"{sgn} at {t:.3f}s (y={pos[1]:.2f}, z={pos[2]:.2f})" for t, sgn, pos in goals)
        or "none"
    )
    print(
        f"PASS {path.name}  {d.time:.2f}s  max errors q={max_q:.2g}, v={max_v:.2g}, "
        f"ball momentum={max_dp:.2g} N·s  peak torque {peak_torque:.1f} N·m"
    )
    print(
        f"  Ball peak (50 Hz) {speed:.2f} m/s  {events} player contacts  "
        f"impulse magnitudes {pair(impulse)} N·s  goals {score}"
    )
    print(
        f"  A/D  within 0.75 m {pair(near)} s  min pelvis {pair(low)} m  "
        f"support {pair(100 * support / d.time)}%  slip median {pair(slip_cm[0])}, "
        f"p95 {pair(slip_cm[1])} cm/s  "
        f"joints moving >3° {active[0]}/{active[1]} of 29"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("recordings", nargs="+", type=Path)
    failures = 0
    for file in parser.parse_args().recordings:
        try:
            verify(file)
        except (OSError, KeyError, IndexError, ValueError, TypeError) as error:
            print(f"FAIL {file.name}  {error}", file=sys.stderr)
            failures += 1
    sys.exit(int(failures > 0))
