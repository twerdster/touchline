"""The two-way planner can commit to a goal without touching the physics state."""

import unittest

import mujoco as mj
import numpy as np

from defense import MatchBrain, shooting_lane
from engine import create
from simulate import play


class ShootingTest(unittest.TestCase):
    @staticmethod
    def prepare(i, opponent=(1.2, 1.2)):
        model, data, players = create(match=True)
        brain = MatchBrain(model, data, players, pace=3.15, press=0.58, attacker=i)
        sign = 1 - 2 * i
        data.qpos[36 * i : 36 * i + 2] = np.array([1.48, -0.01]) * sign
        data.qpos[36 * (1 - i) : 36 * (1 - i) + 2] = np.array(opponent) * sign
        data.qpos[-7:-5] = np.array([2.0, 0.0]) * sign
        mj.mj_forward(model, data)
        return brain

    def test_lane_goes_around_defender_and_mirrors(self):
        for i in (0, 1):
            sign = 1 - 2 * i
            for side in (-1, 1):
                y, _, clearance, alignment = shooting_lane(
                    i,
                    np.array([5.5, 0.0]) * sign,
                    np.array([5.04, 0]) * sign,
                    np.array([6.8, 0.18 * side]) * sign,
                    np.zeros(2),
                    1,
                )
                self.assertLess(y * side * sign, 0)
                self.assertLess(abs(y), 1.35)
                self.assertGreater(clearance, 0.48)
                self.assertGreater(alignment, 0.7)

    def test_direct_shot_past_ball_does_not_change_physics(self):
        for i in (0, 1):
            brain = self.prepare(i)
            d = brain.d
            before = np.r_[d.time, d.qpos, d.qvel, d.ctrl]
            brain.prepare()
            np.testing.assert_array_equal(before, np.r_[d.time, d.qpos, d.qvel, d.ctrl])
            self.assertEqual(brain.intent[i], "shoot")
            self.assertEqual(brain.aim[i, 0], 7.5 * (1 - 2 * i))
            self.assertGreater((brain.desired[i, 0] - d.qpos[-7]) * (1 - 2 * i), 0.09)
            self.assertGreater(brain.last[i, 0] * (1 - 2 * i), 1)
            self.assertGreater(brain.finish_to[i], brain.nframe)

    def test_replan_cancels_commitment(self):
        brain = self.prepare(0)
        brain.prepare()
        self.assertIsNotNone(brain.shot_y[0])
        self.assertTrue(brain.place_ball(-3.0, -1.8))
        self.assertLess(brain.finish_to[0], 0)
        self.assertIsNone(brain.shot_y[0])
        self.assertNotEqual(brain.intent[0], "shoot")

    def test_each_player_drives_an_open_ball_with_a_foot(self):
        for i in (0, 1):
            with self.subTest(player=i):
                formation = (
                    dict(start=0.7, defense=2.5, cover=2.1)
                    if not i
                    else dict(start=2.5, width=-2.1, defense=0.7)
                )
                trace, log = play(
                    1.4,
                    match=True,
                    attacker=i,
                    controller="cycles",
                    pace=3.15,
                    press=0.58,
                    **formation,
                )
                self.assertEqual(trace["states"][0, i], "shoot")
                self.assertTrue(log["contacts"])
                first = log["contacts"][0]
                self.assertTrue(first["body"].startswith(("a_", "d_")[i]))
                self.assertIn("ankle", first["body"])
                self.assertLess(first["t"], 1.4)
                self.assertGreater(max((1 - 2 * i) * trace["qvel"][:, -6]), 1.2)
                self.assertFalse(log["interventions"])

    def test_crowded_lane_is_not_an_open_shot(self):
        for i in (0, 1):
            brain = self.prepare(i, opponent=(2.25, 0.0))
            brain.prepare()
            self.assertNotEqual(brain.intent[i], "shoot")
            self.assertLess(brain.finish_to[i], 0)

    def test_committed_shot_reaches_stream(self):
        try:
            from browser_server import Stream
        except ImportError:
            self.skipTest("Install browser-requirements.txt to test the browser host")
        for i in (0, 1):
            brain = self.prepare(i)
            brain.prepare()
            stream = Stream(lambda event: None)
            stream.last_world = brain.m, brain.d, brain
            stream.fk = mj.MjData(brain.m)
            stream.last_plan = None
            packet = stream.frame(0, [0, 0])
            self.assertEqual(packet["shotTarget"], brain.aim[i].tolist())
            self.assertIsNone(stream.frame(0, [0, 0], True)["shotTarget"])
            brain.place_ball(-3.5, 2.0)
            self.assertIsNone(stream.frame(0, [0, 0])["shotTarget"])


if __name__ == "__main__":
    unittest.main()
