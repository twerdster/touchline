"""Contact regressions. Run PYTHONPATH=. python tests/test_traction.py --audit for all seeds."""

import json
from math import hypot
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import mujoco as mj
import numpy as np

from engine import create, has_traction
from full_match import game
import simulate


def measure(seed, seconds, lunar, boosters, traction):
    """Sample loaded sole speeds at 200 Hz, excluding the first 30 ms of impact."""
    speeds = []
    age = {}
    soles = {}
    wrench = np.empty(6)
    velocity = np.empty(6)

    def make(**kwargs):
        age.clear()
        model, data, players = create(traction=traction, **kwargs)
        soles.clear()
        for p in ("a", "d"):
            for side in ("left", "right"):
                for i in range(1, 8):
                    shoe = model.geom(f"{p}_{side}_foot{i}_collision").id
                    soles[shoe] = model.geom_bodyid[shoe]
        return model, data, players

    def step(m, d):
        mj.mj_step(m, d)
        # MuJoCo's post-step contact forces, transforms and velocity cache all
        # refer to the same solver evaluation. Don't mix in integrated qvel.
        floor = m.geom("floor").id
        loads = {}
        for j, (a, b) in enumerate(d.contact.geom):
            if floor not in (a, b):
                continue
            shoe = b if a == floor else a
            if shoe not in soles:
                continue
            foot = soles[shoe]
            mj.mj_contactForce(m, d, j, wrench)
            force, moment = loads.get(foot, (0.0, 0.0))
            loads[foot] = force + wrench[0], moment + wrench[0] * d.contact[j].pos
        for foot in set(age) | set(loads):
            force, moment = loads.get(foot, (0.0, 0.0))
            if force < 25:
                age.pop(foot, None)
                continue
            age[foot] = age.get(foot, 0) + 1
            if (age[foot] - 1) * m.opt.timestep < 0.030:
                continue
            # Speed of the shoe at its centre of pressure, including rotation.
            mj.mj_objectVelocity(m, d, mj.mjtObj.mjOBJ_BODY, foot, velocity, 0)
            x, y, z = moment / force - d.xipos[foot]
            wx, wy, wz, vx, vy, _ = velocity
            speeds.append(hypot(vx + wy * z - wz * y, vy + wz * x - wx * z))

    # Instrument only live substeps. Candidate kick trials are separate worlds.
    physics = SimpleNamespace(mj_step=step, mj_forward=mj.mj_forward)
    with patch.object(simulate, "mj", physics), patch.object(simulate, "create", make):
        _, log = game(seconds=seconds, seed=seed, lunar=lunar, boosters=boosters, verbose=False)
    return dict(
        seed=seed, seconds=seconds, lunar=lunar, boosters=boosters, traction=traction,
        samples=len(speeds), p95_cm_s=float(np.percentile(speeds, 95) * 100),
        falls=sum(event["event"] == "down" for event in log["interventions"]),
        score=log["score"], warnings=sum(log["warnings"]),
    )


class Traction(unittest.TestCase):
    def test_material_scope(self):
        self.assertFalse(has_traction(create()[0]))
        legacy = create(match=True, traction=False)[0]
        self.assertFalse(has_traction(legacy))
        model = create(match=True)[0]
        self.assertTrue(has_traction(model))
        self.assertEqual(model.npair, legacy.npair + 28)
        np.testing.assert_array_equal(model.geom_friction, legacy.geom_friction)
        pairs = {frozenset((model.geom(a).name, model.geom(b).name))
                 for a, b in zip(model.pair_geom1, model.pair_geom2)}
        soles = {frozenset(("floor", f"{p}_{s}_foot{i}_collision"))
                 for p in ("a", "d") for s in ("left", "right") for i in range(1, 8)}
        self.assertEqual(pairs, soles | {frozenset(("floor", "ball"))})

    def test_ball_bounce_and_roll(self):
        def trace(traction):
            m, d, _ = create(match=True, traction=traction)
            d.qpos[-7:-4] = [0, 1.5, 0.75]
            d.qvel[-6:-3] = [0.75, 0.24, -0.3]
            samples = []
            for _ in range(275):
                mj.mj_step(m, d)
                samples.append(np.r_[d.qpos[-7:], d.qvel[-6:]])
            return np.array(samples)

        # The coupled solver can stop on a different iteration after landing.
        old, new = trace(False), trace(True)
        np.testing.assert_allclose(old[:, :7], new[:, :7], rtol=0, atol=1e-7)
        np.testing.assert_allclose(old[:, 7:], new[:, 7:], rtol=0, atol=2e-6)

    def test_loaded_foot_slip(self):
        old, new = [measure(43, 1.8, False, False, enabled) for enabled in (False, True)]
        self.assertGreater(new["samples"], 200)
        self.assertLess(new["p95_cm_s"], old["p95_cm_s"] * 0.8)
        self.assertEqual(new["falls"] + new["warnings"], 0)


if __name__ == "__main__":
    if "--audit" in sys.argv:
        for seed in (43, 318, 2027):
            for moon, assist in ((False, False), (True, True), (True, False)):
                for grip in (False, True):
                    print(json.dumps(measure(seed, 16, moon, assist, grip)), flush=True)
    else:
        unittest.main()
