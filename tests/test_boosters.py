"""The descent assist is independent of gravity, score, and match time."""

from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import numpy as np

from defense import MatchBrain
from engine import create
from full_match import game
from lunar import EARTH, MOON
from match_verify import verify
from simulate import save


class Boosters(unittest.TestCase):
    def test_disable_during_a_pulse_and_keep_selection_across_gravity_edits(self):
        model, data, players = create(match=True)
        brain = MatchBrain(model, data, players, lunar=True, boosters=True)
        data.qpos[[2, 38]] = 1.2
        data.qvel[[2, 37]] = 1.4
        brain.jets.advance(data, brain.recovery)
        self.assertTrue((data.qfrc_applied[[2, 37]] < 0).all())
        self.assertTrue(all(brain.jets.remaining))
        pose, velocity, clock = data.qpos.copy(), data.qvel.copy(), data.time
        for lunar, g in ((True, MOON), (False, EARTH), (True, MOON)):
            if not brain.gravity_changes:
                brain.set_lunar(lunar, boosters=False)
            else:
                brain.set_lunar(lunar)
            self.assertFalse(brain.boosters)
            self.assertEqual(brain.jets.level, [0, 0])
            self.assertEqual(brain.jets.remaining, [0, 0])
            self.assertFalse(data.qfrc_applied.any())
            self.assertEqual(data.time, clock)
            np.testing.assert_array_equal(data.qpos, pose)
            np.testing.assert_array_equal(data.qvel, velocity)
            for world in (model, brain.arena, brain.defense.world.model):
                self.assertAlmostEqual(world.opt.gravity[2], -g)
        self.assertEqual(len(brain.gravity_changes), 3)
        brain.set_lunar(True, boosters=False)
        self.assertEqual(len(brain.gravity_changes), 3)
        brain.set_lunar(True, boosters=True)
        self.assertTrue(brain.boosters)
        self.assertEqual(brain.jets.level, [0, 0])

    def test_live_toggle_is_replayable_and_a_spurious_burn_is_rejected(self):
        class Switch:
            on_plan = True
            stopped = False

            def __call__(viewer, model, data, brain, k, start):
                if k in (10, 100):
                    brain.set_lunar(True, boosters=k == 10)
                    self.assertEqual(brain.defense.history[-1]["t"], round(data.time, 4))
                return True

        arrays, log = game(2.4, seed=43, viewer=Switch(), verbose=False, lunar=True, boosters=False)
        self.assertFalse(log["boosters"])
        self.assertFalse(log["kickoffs"][0]["boosters"])
        self.assertEqual(log["gravity_changes"], [
            {"t": 0.2, "lunar": True, "boosters": True},
            {"t": 2.0, "lunar": True, "boosters": False},
        ])
        jets = arrays["jets"]
        self.assertFalse(jets[:10].any())
        self.assertTrue(jets[10:100].any())
        self.assertFalse(jets[100:].any())
        with TemporaryDirectory() as folder:
            path = Path(folder) / "boosters.npz"
            save(path, arrays, log)
            audit = verify(path, 2.4)
            self.assertAlmostEqual(audit["lunar_seconds"], 2.4)
            self.assertEqual(audit["max_pose_error"], 0)
            self.assertEqual(audit["max_velocity_error"], 0)
            jets[101, 0] = 0.4
            save(path, arrays, log)
            with self.assertRaisesRegex(ValueError, "incorrect jet"):
                verify(path, 2.4)
