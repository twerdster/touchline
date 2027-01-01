"""Audit pre-contact running from 200 Hz MuJoCo contact pairs and saved actuator commands."""

from pathlib import Path
import json
import argparse
import numpy as np
import mujoco as mj
from engine import create


def measure(path):
    path = Path(path)
    log = json.loads(path.with_suffix(".json").read_text())
    with np.load(path) as data:
        q, v, u = data["qpos"], data["qvel"], data["ctrl"]
    end = log["first_contact"] or log["seconds"]
    m, d, players = create()
    d.qpos[:] = q[0]
    mj.mj_forward(m, d)
    floor = m.geom("floor").id
    player_for_geom = np.array(
        [
            0 if name.startswith("a_") else 1 if name.startswith("d_") else -1
            for name in (m.body(int(b)).name for b in m.geom_bodyid)
        ]
    )
    airtime = [[], []]
    step = m.opt.timestep
    n = int(round(end / step))
    for k in range(n):
        d.ctrl[:] = u[k // 4]
        mj.mj_step(m, d)
        if k % 4 == 3:
            if not (
                np.array_equal(q[1 + k // 4], d.qpos) and np.array_equal(v[1 + k // 4], d.qvel)
            ):
                raise ValueError("Actuator-only replay diverged")
        grounded = set()
        for a, b in d.contact.geom:
            if a == floor or b == floor:
                grounded.add(player_for_geom[b if a == floor else a])
        for i, p in enumerate(players):
            moving = np.linalg.norm(d.qvel[p.v0 : p.v0 + 2]) > 1.4
            airtime[i].append(i not in grounded and moving and d.time > 0.25)
    report = dict(
        first_contact_s=log["first_contact"],
        duration_s=log["seconds"],
        peak_ball_m_s=log["max_ball_speed"],
        goal=log["goals"],
        players=[],
    )
    for i, p in enumerate(players):
        vel = v[: n // 4 + 1, p.v0 : p.v0 + 2]
        angles = q[: n // 4 + 1, p.qadr]
        speeds = np.linalg.norm(vel, axis=1)
        changes = np.diff(np.r_[0, np.asarray(airtime[i], int), 0])
        bouts = (np.flatnonzero(changes == -1) - np.flatnonzero(changes == 1)) * step
        # Ignore a solver-step or two of intermittent contact around takeoff.
        bouts = bouts[bouts >= 0.025]
        report["players"].append(
            dict(
                peak_pelvis_m_s=round(float(speeds.max()), 3),
                flight_bouts_ms=np.rint(bouts * 1000).astype(int).tolist(),
                knee_range_deg=np.rad2deg(np.ptp(angles[:, [3, 9]], axis=0)).round(1).tolist(),
                shoulder_pitch_range_deg=np.rad2deg(np.ptp(angles[:, [15, 22]], axis=0))
                .round(1)
                .tolist(),
            )
        )
    return report


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("paths", type=Path, nargs="+")
    args = ap.parse_args()
    print(json.dumps({p.stem: measure(p) for p in args.paths}, indent=2))
