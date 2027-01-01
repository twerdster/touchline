"""End-to-end G1 get-up tests on the same contact model as the live match."""

import math
import unittest

import mujoco as mj
import numpy as np

from continuity import Continuity
from engine import create
from lunar import select_gravity


class GetUpTests(unittest.TestCase):
    def test_prone_supine_and_side_drops_release_only_after_stable_contact(self):
        for lunar in (False, True):
            for axis in (0, 1):
                with self.subTest(lunar=lunar, axis=axis):
                    self.drop_pair(lunar, axis)

    def drop_pair(self, lunar, axis, seed=0):
        m, d, players = create(match=True)
        select_gravity(m, lunar)
        court = Continuity(m, d, players)
        motors = (m.actuator_gainprm, m.actuator_biasprm, m.actuator_forcerange)
        initial = [param.copy() for param in motors]
        rng = np.random.default_rng(seed)
        for i, p in enumerate(players):
            d.qpos[p.q0 + 2] = 0.48
            angle = math.pi * (0.5 - i) + (rng.uniform(-0.15, 0.15) if seed else 0.0)
            d.qpos[p.q0 + 3 : p.q0 + 7] = [math.cos(angle / 2), 0, 0, 0]
            d.qpos[p.q0 + 4 + axis] = math.sin(angle / 2)
            if seed:
                d.qvel[p.v0 : p.v0 + 6] = rng.normal(0, 0.34, 6)
        mj.mj_forward(m, d)

        stood = {}
        for _ in range(600):
            for i, stage in enumerate(court.stage):
                if stage:
                    court.getup[i].apply()
                elif i in stood:
                    players[i].apply(players[i].act(np.zeros(3)))
            mj.mj_step(m, d, nstep=4)
            pose, velocity = d.qpos.copy(), d.qvel.copy()
            was = court.stage.copy()
            court.advance(False)
            np.testing.assert_array_equal(d.qpos, pose)
            np.testing.assert_array_equal(d.qvel, velocity)
            self.assertFalse(d.qfrc_applied.any() or d.xfrc_applied.any())
            self.assertTrue((m.actuator_forcerange[:, 1] <= initial[2][:, 1]).all())
            for i in range(2):
                if was[i] and not court.stage[i]:
                    self.assertEqual(was[i], "rising")
                    self.assertGreater(d.qpos[players[i].q0 + 2], 0.69)
                    self.assertTrue(any(
                        idx >= 0 and court.floor in pair and any(g in court.getup[i].feet for g in pair)
                        for pair, idx in zip(d.contact.geom, d.contact.efc_address)
                    ))
                    stood.setdefault(i, round(d.time, 2))
            if len(stood) == 2:
                break
        self.assertEqual(set(stood), {0, 1})
        self.assertFalse(any(w.number for w in d.warning))
        for original, current in zip(initial, motors):
            np.testing.assert_array_equal(current, original)
        return [stood[0], stood[1]]

    def test_timer_cannot_stand_an_unsupported_player(self):
        m, d, players = create(match=True)
        court = Continuity(m, d, players)
        d.qpos[2] = 0.27
        for _ in range(750):
            court.advance(False)
        self.assertIn("retry", [event["event"] for event in court.events])
        self.assertNotIn("up", [event["event"] for event in court.events])
        self.assertEqual(d.qpos[2], 0.27)

    def test_gravity_changes_do_not_compound_a_players_gains(self):
        m, d, players = create(match=True)
        court = Continuity(m, d, players)
        original = m.actuator_gainprm.copy()
        court.getup[0].engage(True)
        earth = m.actuator_gainprm.copy()
        self.assertGreater(np.max(earth[:, 0] - original[:, 0]), 0.0)
        for _ in range(2):
            select_gravity(m, True)
            court.gravity_changed()
            np.testing.assert_allclose(m.actuator_gainprm[players[0].aids, 0], earth[players[0].aids, 0] * 0.537**2)
            np.testing.assert_array_equal(m.actuator_gainprm[players[1].aids], original[players[1].aids])
            select_gravity(m, False)
            court.gravity_changed()
            np.testing.assert_array_equal(m.actuator_gainprm, earth)
        court.getup[0].engage(False)
        np.testing.assert_array_equal(m.actuator_gainprm, original)


if __name__ == "__main__":
    import sys

    if sys.argv[1:] == ["--audit"]:
        import json

        case = GetUpTests()
        audit = []
        for lunar in (False, True):
            for seed in range(6):
                for axis in (0, 1):
                    times = case.drop_pair(lunar, axis, seed)
                    audit.append(dict(lunar=lunar, seed=seed, axis=axis, handoff_seconds=times))
        print(json.dumps(audit, indent=2))
    else:
        unittest.main()
