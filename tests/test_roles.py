"""Check the same scoring and defensive decisions from either end of the pitch."""

from copy import deepcopy
import unittest

import mujoco as mj
import numpy as np

from defense import MatchBrain
from engine import create
from full_match import kickoff, opening
from match_verify import _assignments


class TwoWayMatch(unittest.TestCase):
    @staticmethod
    def ready(attacker=0, **kwargs):
        m, d, players = create(match=True)
        return MatchBrain(m, d, players, pace=3.15, press=0.58, attacker=attacker, **kwargs)

    def test_kickoff_approach_is_not_a_scrum(self):
        brain = self.ready(lunar=True)
        brain.d.qpos[-7:-5] = [0, 0]
        brain.d.qpos[:2] = [-2.2, 0]
        brain.d.qpos[36:38] = [1.62, 0]
        brain.d.time = 3.74
        move = brain.tactics(0, np.zeros(2), np.array([1, 0]), "pursue", 2.5)
        self.assertEqual(move[2], "pursue")
        self.assertFalse(brain.reached)
        self.assertEqual(brain.last_move, brain.d.time)
        brain.d.qpos[36] = 0.72
        brain.tactics(0, np.zeros(2), np.array([1, 0]), "pursue", 2.5)
        self.assertTrue(brain.reached)

    def test_corner_taker_survives_clock_change_and_yields_on_fall(self):
        brain = self.ready(lunar=True)
        brain.mark = np.array([4.37, 2.71])
        brain.d.qpos[-7:-5] = brain.mark
        brain.d.qpos[:2] = [3.7, 2.60]
        brain.d.qpos[36:38] = [2, 2.18]
        brain.d.time = 4.2
        args = (0, np.zeros(2), np.array([1, 0]), "pursue", 2.5)
        self.assertEqual(brain.tactics(*args)[2], "unpin")
        brain.d.time = 6.5
        brain.d.qpos[36:38] = [3.95, 2.68]
        self.assertEqual(brain.tactics(*args)[2], "unpin")
        brain.recovery[0] = {"stage": "down"}
        self.assertEqual(brain.tactics(*args)[2], "make room")

    def test_board_clearance_is_a_plan_not_a_physics_edit(self):
        for i in (0, 1):
            brain = self.ready(attacker=1 - i)
            sign = 1 - 2 * i
            d = brain.d
            d.qpos[-7:-4] = [7.25 * sign, 4.9 * sign, 0.11]
            d.qpos[36 * i : 36 * i + 2] = [6.70 * sign, 4.68 * sign]
            offset = 36 * (1 - i)
            d.qpos[offset : offset + 2] = [6.28 * sign, 3.98 * sign]
            mj.mj_forward(brain.m, d)
            before = np.r_[d.qpos, d.qvel, d.time, d.ctrl]
            brain.nframe = 30
            brain.prepare()
            self.assertEqual(brain.attacker, i)
            self.assertEqual(brain.intent[i], "wall escape")
            self.assertEqual(brain.intent[1 - i], "wall screen")
            self.assertTrue(np.all(sign * brain.aim[i] < sign * d.qpos[-7:-5]))
            np.testing.assert_array_equal(before, np.r_[d.qpos, d.qvel, d.time, d.ctrl])
            brain.recovery[i] = {"stage": "down"}
            brain.assign()
            self.assertEqual(brain.wall["owner"], 1 - i)
            d.qpos[-7:-5] = [7.45 * sign, 0.56]
            brain.assign()
            self.assertIsNone(brain.wall)

    def test_rotated_live_plans(self):
        """A rotated play must yield the same race, goal target and defense."""
        records = []
        for i in (0, 1):
            brain = self.ready(attacker=i)
            d = brain.d
            sign = 1 - 2 * i
            for j, xy in ((i, [-1.45, 0.17]), (1 - i, [1.91, -0.22])):
                d.qpos[36 * j : 36 * j + 2] = sign * np.array(xy)
            d.qpos[-7:-5] = sign * np.array([0.15, 0.04])
            d.qvel[-6:-4] = sign * np.array([1.23, 0.55])
            mj.mj_forward(brain.m, d)
            state = np.r_[d.qpos, d.qvel, d.ctrl, d.time]
            brain.steer(0)
            brain.steer(1)
            plan = brain.defense.history[-1]
            self.assertEqual(plan["defender"], 1 - i)
            self.assertEqual(brain.roles[i], "Attack")
            self.assertEqual(brain.roles[1 - i], "Defend")
            self.assertEqual(brain.aim[i, 0], sign * 7.5)
            np.testing.assert_allclose(
                brain.desired[1 - i], plan["targets"][plan["index"]], atol=5.1e-5
            )
            np.testing.assert_array_equal(state, np.r_[d.qpos, d.qvel, d.ctrl, d.time])
            records.append((brain.last[i, :2], brain.aim[i], plan))
        np.testing.assert_allclose(records[0][0], -records[1][0], atol=1e-9)
        np.testing.assert_allclose(records[0][1], -records[1][1], atol=1e-9)
        a, b = (r[2] for r in records)
        self.assertEqual(a["index"], b["index"])
        for name in ("routes", "targets"):
            np.testing.assert_allclose(a[name], -np.asarray(b[name]), atol=1e-4)
        np.testing.assert_allclose(
            a["ball_paths"], np.asarray(b["ball_paths"]) * [-1, -1, 1], atol=1e-4
        )

    def test_recovery_requires_sustained_advantage_and_new_search(self):
        for i in (0, 1):
            brain = self.ready(attacker=i)
            d = brain.d
            sign = 1 - 2 * i
            d.qpos[-7:-5] = d.qpos[36 * (1 - i) : 36 * (1 - i) + 2] - [sign * 0.2, 0]
            brain.steer(1 - i)
            # First hold the defender on an incoming shot, even at close range.
            d.qvel[-6] = sign * 2
            for k in range(36):
                brain.nframe = k
                brain.assign()
            self.assertEqual(brain.attacker, i)
            d.qvel[-6] = 0.0
            for k in range(36, 40):
                brain.nframe = k
                brain.assign()
                self.assertEqual(brain.attacker, i)
            brain.nframe = 40
            brain.defense.next = 48
            brain.assign()
            self.assertEqual(brain.attacker, 1 - i)
            self.assertEqual(brain.defense.last, -1)
            brain.steer(i)
            self.assertEqual(brain.defense.history[-1]["defender"], i)
            self.assertEqual(len(brain.defense.history), 2)
            d.qpos[-7:-5] = d.qpos[36 * i : 36 * i + 2]
            for k in range(41, 62):
                brain.nframe = k
                brain.assign()
            self.assertEqual(brain.attacker, 1 - i)
            brain.scored = True
            for k in range(62, 74):
                brain.nframe = k
                brain.assign()
            self.assertEqual(brain.attacker, 1 - i)

    def test_opener_and_conceding_side(self):
        base = kickoff(np.random.default_rng(43), 0)
        for index, prior, side in [(0, None, 0), (1, None, 1), (2, "+X", 1), (1, "-X", 0)]:
            attacker, form = opening(np.random.default_rng(43), index, prior)
            self.assertEqual(attacker, side)
            self.assertEqual(form["start"], base["defense" if side else "start"])
            self.assertEqual(form["cover"], -base["width"] if side else base["cover"])

    def test_replay_validates_roles(self):
        report = dict(
            two_way=True,
            goals=[],
            kickoffs=[dict(attacker=0)],
            defense=[dict(t=0), dict(t=0.54)],
            plans=[
                dict(t=0.10, player="Red", role="Attack"),
                dict(t=0.28, player="Orange", role="Attack"),
                dict(t=0.56, player=0, role="Defend"),
                dict(t=0.58, player=1, role="Attack"),
                dict(t=0.60, player="Blue", role="Attack"),
            ],
            attack_seconds=[0.54, 0.46],
            turnovers=[dict(t=0.54, attacker=1)],
        )
        np.testing.assert_array_equal(_assignments(report, [0], 50, 0.02), [0] * 27 + [1] * 23)
        for bad_player in ("Blue", "Unknown", 2, -1):
            bad = deepcopy(report)
            bad["plans"][0]["player"] = bad_player
            with self.assertRaises(ValueError):
                _assignments(bad, [0], 50, 0.02)
        for event, error in [
            (dict(t=0.54, attacker=0), "reversal"),
            (dict(t=0.55, attacker=1), "time"),
            (dict(t=0.56, attacker=1), "replan"),
        ]:
            bad = deepcopy(report)
            bad["turnovers"][0] = event
            with self.assertRaisesRegex(ValueError, error):
                _assignments(bad, [0], 50, 0.02)


if __name__ == "__main__":
    unittest.main()
