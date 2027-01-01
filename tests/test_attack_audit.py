"""Counterexamples for the contact-based attack audit. No policy or solver required."""

import unittest

import numpy as np

from attack_audit import audit


class ShotAudit(unittest.TestCase):
    def setUp(self):
        self.q = np.zeros((101, 79))
        self.v = np.zeros((101, 76))
        self.q[:, 2] = self.q[:, 38] = 0.78
        self.q[:, 0] = 1.5
        self.q[:, 36:38] = [3, -2]
        self.q[:, 72:75] = [2, 0, 0.11]
        self.log = {"contacts": [], "plans": [{"t": 0.1, "player": "Orange"}]}

    def report(self):
        return audit(self.q, self.v, 0.02, self.log)

    def test_current_and_archived_labels_match_numeric_sides(self):
        for player in (0, "Red", "Orange"):
            with self.subTest(player=player):
                self.log["plans"][0]["player"] = player
                chance = self.report()["examples"][0]
                self.assertEqual(chance["player"], "Red")
                self.assertEqual(chance["selected_swings"], 1)

    def contact(self, vx=2.5, vy=0.0, t=1.5, body="a_right_ankle_roll_link"):
        self.log["contacts"].append(dict(t=t, xyz=[2, 0, 0.11], v=[vx, vy, 0], body=body))

    def test_selected_swing_and_free_motion_are_not_contacts(self):
        r = self.report()
        self.assertEqual(r["opportunities"], 1)
        self.assertEqual(r["opportunities_touched"], 0)
        self.assertEqual(r["open_wait_over_1s"], 1.0)
        self.assertEqual(r["near_slow_over_1s"], 1.0)
        self.assertEqual(r["examples"][0]["selected_swings"], 1)
        self.v[75:, 70] = 2
        self.assertEqual(self.report()["goal_directed_contacts"], [0, 0])

    def test_real_contact_and_rotational_symmetry(self):
        self.contact()
        self.v[75:, 70] = 2.5
        r = self.report()
        self.assertEqual(r["opportunities_directed"], 1)
        self.assertEqual(r["open_wait_over_1s"], 0.5)
        self.assertEqual(r["goal_directed_contacts"], [1, 0])
        self.q[:, [0, 1, 36, 37, 72, 73]] = -self.q[:, [36, 37, 0, 1, 72, 73]]
        self.v[:, 70] *= -1
        self.log["contacts"][0].update(body="d_left_ankle_roll_link", xyz=[-2, 0, 0.11], v=[-2.5, 0, 0])
        rotated = self.report()
        self.assertEqual(rotated["goal_directed_contacts"], [0, 1])
        self.assertEqual(rotated["open_wait_over_1s"], r["open_wait_over_1s"])

    def test_miss_deflection_and_rebound(self):
        self.contact(2, 2)
        self.assertEqual(self.report()["goal_directed_contacts"], [0, 0])
        self.log["contacts"][0]["v"] = [2, 0, 0]
        self.v[:, 70] = 2
        self.assertEqual(self.report()["goal_directed_contacts"], [0, 0])
        self.v[:76, 70] = 0
        self.log["contacts"][0]["v"] = [-2, 0, 0]
        self.contact(2, 0, 1.505, "world")
        self.assertEqual(self.report()["goal_directed_contacts"], [0, 0])
        self.assertEqual(self.report()["foot_contacts"], [1, 0])

    def test_occupied_line_dead_ball_and_recovery(self):
        self.q[:, 36:38] = [2.7, 0]
        self.assertEqual(self.report()["opportunities"], 0)
        self.q[:, 36:38] = [3, -2]
        self.log["goals"] = [{"t": 0.5}]
        self.assertEqual(self.report()["longest_near_slow_s"], 0.5)
        self.log["interventions"] = [{"event": "down", "t": 0, "player": 0}]
        self.assertEqual(self.report()["opportunities"], 0)
        self.log.clear()
        self.log.update(contacts=[], interventions=[{"event": "placement", "t": 1}])
        self.assertEqual(self.report()["near_slow_over_1s"], 0)


if __name__ == "__main__":
    unittest.main()
