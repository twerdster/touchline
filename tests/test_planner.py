"""Planner may sample the world, but only physics may change positions and speeds."""

import json
import unittest
from pathlib import Path

import mujoco as mj
import numpy as np

from engine import create
from planner import Planner, predict
from shooting import ShootPool
from simulate import play


class SoccerPlanner(unittest.TestCase):
    def test_interception(self):
        # Two small boundary checks. A ball rolling through the centre of the goal
        # must not see the rebound board. A ball on the wing should bounce back.
        v = np.array([2.0, 0.0])
        self.assertGreater(predict(np.array([4.9, 0.0]), v, 0.4)[0], 5.15)
        self.assertLess(predict(np.array([4.9, 2.0]), v, 0.4)[0], 5.15)
        np.testing.assert_allclose(predict(np.zeros(2), np.zeros(2), 0.4), np.zeros(2))

    def test_no_state_writes_during_search(self):
        m, d, p = create()
        planner = Planner(m, d, p)
        for _ in range(151):
            before = np.r_[d.qpos, d.qvel, d.time]
            planner.control()
            np.testing.assert_array_equal(np.r_[d.qpos, d.qvel, d.time], before)
            self.assertFalse(d.xfrc_applied.any() or d.qfrc_applied.any())
            mj.mj_step(m, d, nstep=4)
        self.assertGreater(planner.rollouts, 0)
        self.assertTrue(planner.log)

    def test_parallel_parity(self):
        # Use the same model/integration state and observation history in each worker.
        config = json.loads((Path(__file__).parents[1] / "presets.json").read_text())["rebound"]
        config["duration"] = 4.4
        serial, r = play(**config)
        pool = ShootPool(3)
        try:
            parallel, pr = play(**config, pool=pool)
        finally:
            pool.close()
        for key in ("ctrl", "qpos", "qvel", "toe"):
            np.testing.assert_allclose(serial[key], parallel[key], atol=1.0e-10, rtol=0)
        self.assertEqual(pr["rollouts"], r["rollouts"])
        self.assertEqual(pr["contacts"], r["contacts"])
        self.assertTrue(any(e["geom"].startswith("a_") for e in r["contacts"]))
        self.assertTrue(any(e["geom"].startswith("d_") for e in r["contacts"]))


if __name__ == "__main__":
    unittest.main()
