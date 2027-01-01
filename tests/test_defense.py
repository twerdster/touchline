"""Regression tests for Blue's path search and the game clock."""

from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import mujoco as mj
import numpy as np

from engine import create
from defense import MatchBrain, live_paths
from full_match import game
from simulate import save
from match_verify import verify


class DefensivePlanning(unittest.TestCase):
    def test_exit_ends_reachability_even_after_a_rebound(self):
        paths = np.zeros((4, 25, 3))
        paths[:, 2, :2] = [[7.61, 0], [-7.61, 0], [0, 5.21], [0, -5.21]]
        paths[:, 1] = paths[:, 2] * 0.999
        active = live_paths(paths)
        self.assertTrue(active[:, :2].all())
        self.assertFalse(active[:, 2:].any())
        np.testing.assert_array_equal(paths[:, 2], paths[:, -1])

    def test_independent_paths_and_lane_response(self):
        m, d, players = create()
        d.qpos[0:2] = [-1.7, 0.0]
        d.qpos[36:38] = [2.25, 0.0]
        winners = []
        for sign in [-1, 1]:
            d.qvel[-6:-4] = [3.95, sign * 1.40]
            mj.mj_forward(m, d)
            brain = MatchBrain(m, d, players, pace=3.15, press=0.58)
            state = np.r_[d.qpos, d.qvel, d.ctrl, d.time].copy()
            brain.steer(0)
            brain.steer(1)
            record = brain.defense.history[-1]
            trajectories = np.asarray(record["routes"])
            self.assertEqual(trajectories.shape, (7, 25, 2))
            self.assertGreater(np.ptp(trajectories[:, -1, 1]), 0.25)
            self.assertEqual(np.asarray(record["ball_paths"]).shape, (4, 25, 3))
            self.assertTrue(np.isclose(sum(record["weights"]), 1, atol=0.00021))
            self.assertLess(abs(record["scores"][record["index"]] - max(record["scores"])), 1.1e-5)
            winners.append(brain.desired[1, 1])
            np.testing.assert_array_equal(state, np.r_[d.qpos, d.qvel, d.ctrl, d.time])
        self.assertLess(winners[0], -0.1)
        self.assertGreater(winners[1], 0.1)

    def test_clock_and_audit(self):
        frames, report = game(0.62, verbose=False)
        self.assertEqual(len(frames["ctrl"]), 31)
        self.assertEqual(len(report["defense"]), 4)
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "match.npz"
            save(path, frames, report)
            result = verify(path, seconds=0.62)
            self.assertEqual(result["defense"]["routes"], 28)
            self.assertEqual(result["max_velocity_error"], 0.0)
            report["defense"][0]["routes"][0][0][0] += 0.8
            save(path, frames, report)
            with self.assertRaisesRegex(ValueError, "forecast starts"):
                verify(path, seconds=0.62)


if __name__ == "__main__":
    unittest.main()
