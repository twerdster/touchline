"""Offline running regression for the bundled MotionBricks cycles and BONES policy."""
from pathlib import Path
import sys

import mujoco as mj
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from cycle_stream import Cyclic
from engine import create
from tracker import _torso_orientation


def check():
    model, data, players = create()
    data.qpos[:2] = [-4.2, -1.]
    data.qpos[36:38] = [4.2, 1.]
    mj.mj_forward(model, data)
    streams = [Cyclic(model, p) for p in players]
    controls = []
    poses, speeds = [data.qpos.copy()], [data.qvel.copy()]
    airborne = np.zeros(2, dtype=int)
    feet = [[model.body(p.prefix + s + "_ankle_roll_link").id for s in ("left", "right")]
            for p in players]
    for _ in range(120):
        for p, stream, sign in zip(players, streams, (1., -1.)):
            face = np.array([sign, 0.])
            window = stream.advance(3.15*face, face)
            target = stream.action(window)
            p.apply(target)
        # The entire moving world must still be identical before physics.
        np.testing.assert_array_equal(data.qpos, poses[-1])
        np.testing.assert_array_equal(data.qvel, speeds[-1])
        controls.append(data.ctrl.copy())
        mj.mj_step(model, data, nstep=4)
        contacts = set(model.geom_bodyid[data.contact.geom].ravel())
        for i, foot_ids in enumerate(feet):
            airborne[i] += contacts.isdisjoint(foot_ids)
        poses.append(data.qpos.copy())
        speeds.append(data.qvel.copy())

    poses, speeds = np.asarray(poses), np.asarray(speeds)
    peak = np.max(speeds[:, [0, 35]]*[1., -1.], axis=0)
    low = poses[:, [2, 38]].min(axis=0)
    if min(low) < .60 or min(peak) < 1.8 or min(airborne) < 3:
        raise AssertionError(f"Running check failed: {low=}, {peak=}, {airborne=}")
    if any(w.number for w in data.warning):
        raise AssertionError("MuJoCo raised a warning")

    replay = mj.MjData(model)
    replay.qpos[:] = poses[0]
    mj.mj_forward(model, replay)
    for i, target in enumerate(controls, 1):
        replay.ctrl[:] = target
        mj.mj_step(model, replay, nstep=4)
        np.testing.assert_array_equal(replay.qpos, poses[i])
        np.testing.assert_array_equal(replay.qvel, speeds[i])
    mj.mj_forward(model, replay)
    for p in players:
        q = replay.qpos[p.q0:p.q0+36]
        anchor = np.empty(4)
        _torso_orientation(anchor, q[3:7], q[19:22], np.empty(4))
        np.testing.assert_allclose(anchor, replay.body(p.prefix+"torso_link").xquat, atol=1.e-12)
    print("PASS  2.4 s, exact controls-only replay, torso FK matched")
    print("Peak forward speed (m/s)", peak.round(3), "minimum pelvis z (m)", low.round(3))
    print("Samples with both feet clear of all contacts (50 Hz)", airborne)


if __name__ == "__main__":
    check()
