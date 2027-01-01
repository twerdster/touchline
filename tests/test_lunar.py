"""Lunar descent control, forecasts, live switching, and replay auditing."""

from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import mujoco as mj
import numpy as np

from defense import MatchBrain
from engine import create
from full_match import game
from lunar import DescentJets, EARTH, MOON, PULSE, COOLDOWN, MAX_ACCEL
from match_verify import verify
from simulate import save


class LunarPhysics(unittest.TestCase):
    def test_short_hops_and_high_rises(self):
        m, d, _ = create(match=True)
        jets = DescentJets(m)
        d.qpos[[2, 38]] = (0.785, 0.91)
        d.qvel[[2, 37]] = (0.06, -0.24)
        jets.advance(d, [None, None])
        self.assertFalse(d.qfrc_applied.any())
        # A rising player can use its own pulse without affecting the opponent.
        d.qpos[2] = 0.88
        d.qvel[2] = 1.3
        for tick in range(PULSE + COOLDOWN):
            jets.advance(d, [None, None])
            self.assertEqual(jets.level[0] > 0, tick < PULSE)
            self.assertLessEqual(jets.level[0], 1)
            self.assertEqual(d.qfrc_applied[2], -m.body_subtreemass[1] * (jets.level[0] * MAX_ACCEL))
            self.assertFalse(d.qfrc_applied[3:].any())
            self.assertFalse(d.qfrc_applied[:2].any())
        d.qvel[37] = 1.15
        jets.advance(d, ["down", None])
        self.assertLess(d.qfrc_applied[37], 0)
        self.assertEqual(d.qfrc_applied[2], 0)
        jets.advance(d, ["rising", "down"])
        self.assertFalse(d.qfrc_applied.any())

    def test_actual_ball_flight_and_all_forecasts_use_selected_gravity(self):
        m, d, players = create(match=True)
        brain = MatchBrain(m, d, players)
        for lunar, g in ((True, MOON), (False, EARTH)):
            d.qpos[-7:-4] = [1.45, 1.25, 2]
            d.qvel[-6:] = 0
            snapshot = d.qpos.copy(), d.qvel.copy(), d.time, brain.nframe
            brain.set_lunar(lunar)
            self.assertEqual((d.time, brain.nframe), snapshot[2:])
            np.testing.assert_array_equal(d.qpos, snapshot[0])
            np.testing.assert_array_equal(d.qvel, snapshot[1])
            for world in (m, brain.arena, brain.defense.world.model):
                np.testing.assert_array_equal(world.opt.gravity, [0, 0, -g])
            free = brain.defense.world.project(d, [None], steps=4)[0]
            mj.mj_step(m, d, nstep=40)
            self.assertAlmostEqual(d.qvel[-4], -g * 0.2, places=9)
            np.testing.assert_allclose(free[-1], d.qpos[-7:-4], atol=1e-7)

    def test_match_switch_and_pulse_replay(self):
        class Switch:
            on_plan = True
            stopped = False

            def __call__(viewer, m, d, brain, k, start):
                if k in (5, 95, 105):
                    before = d.qpos.copy(), d.qvel.copy(), d.time
                    brain.set_lunar(k != 95)
                    np.testing.assert_array_equal(d.qpos, before[0])
                    np.testing.assert_array_equal(d.qvel, before[1])
                    self.assertEqual(d.time, before[2])
                    self.assertEqual(brain.defense.history[-1]["t"], round(d.time, 4))
                    self.assertEqual(brain.jets.level, [0, 0])
                if k == 95:
                    self.assertTrue(brain.place_ball(1.4, 0.2))
                return True

        arrays, log = game(3, seed=43, viewer=Switch(), verbose=False)
        jets = arrays["jets"]
        self.assertFalse(jets[:5].any() or jets[95:105].any())
        self.assertTrue((jets.max(axis=0) > 0).all())
        self.assertEqual([r["lunar"] for r in log["gravity_changes"]], [True, False, True])
        with TemporaryDirectory() as folder:
            path = Path(folder) / "match.npz"
            save(path, arrays, log)
            audit = verify(path, 3)
            self.assertEqual(audit["lunar_seconds"], 2.7)
            self.assertEqual(audit["max_velocity_error"], 0)
            self.assertEqual(audit["max_pose_error"], 0)
            jets[0, 0] = 0.4
            save(path, arrays, log)
            with self.assertRaisesRegex(ValueError, "incorrect jet"):
                verify(path, 3)
