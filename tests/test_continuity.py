"""Continuous match rules and isolated, explicitly assisted recoveries."""

from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import mujoco as mj
import numpy as np

from continuity import Continuity, DOWN, RISE
from defense import MatchBrain, live_paths
from engine import create
from full_match import game
from match_verify import verify
from simulate import save


class ContinuousMatch(unittest.TestCase):
    def test_board_bounces_stay_live(self):
        paths = np.zeros((3, 25, 3))
        paths[:, :, 2] = 0.11
        paths[:, 4, :2] = [[7.64, 2.2], [0, 5.24], [7.64, 0]]
        active = live_paths(paths, continuous=True)
        self.assertTrue(active[:2].all())
        self.assertTrue(active[2, :4].all())
        self.assertFalse(active[2, 4:].any())
        np.testing.assert_array_equal(paths[0, -1], [0, 0, 0.11])
        np.testing.assert_array_equal(paths[2, -1], [7.64, 0, 0.11])

    def test_kick_in_after_settling_and_lost_ball_return(self):
        m, d, _ = create(match=True)
        court = Continuity(m, d)
        d.qpos[-7:-5] = [7.63, 2.25]
        d.qvel[-6] = 0.60
        before = d.qpos[:-7].copy()
        for _ in range(125):
            court.advance(False)
        self.assertEqual(court.events, [])
        d.qvel[-6] = 0
        for _ in range(100):
            d.time += 0.02
            court.advance(False)
        self.assertEqual(court.events, [])
        d.time += 0.02
        court.advance(False)
        self.assertEqual(court.events[0]["event"], "kick-in")
        np.testing.assert_array_equal(d.qpos[-7:-5], [6.95, 2.25])
        d.qpos[-7:-5] = [0.15, -5.71]
        d.qvel[-6:] = 1
        court.advance(False)
        self.assertEqual(court.events[-1]["event"], "return")
        np.testing.assert_array_equal(d.qpos[-7:-5], [0.15, -4.90])
        np.testing.assert_array_equal(d.qvel[-6:], np.zeros(6))
        np.testing.assert_array_equal(d.qpos[:-7], before)

    def test_short_crouch_allowed_but_kneeling_recovers(self):
        m, d, _ = create(match=True)
        court = Continuity(m, d)
        for height in (0.51, 0.51):
            d.qpos[2] = height
            for _ in range(64):
                court.advance(False)
            self.assertEqual(court.stage, [None, None])
            d.qpos[2] = 0.58
            court.advance(False)
        d.qpos[2] = 0.51
        for _ in range(65):
            court.advance(False)
        self.assertEqual(court.stage, ["down", None])

    def test_assisted_stand_cannot_reset_other_player_ball_or_clock(self):
        m, d, players = create(match=True)
        brain = MatchBrain(m, d, players, pace=3.15, press=0.58)
        old_stream, untouched = brain.streams
        for _ in range(150):
            brain.control()
            if not brain.recovery[0]:
                # Trigger a real loss of support by folding the knees.
                d.ctrl[players[0].aids[[3, 9]]] = 2
            mj.mj_step(m, d, nstep=4)
            t = d.time
            other, speed = d.qpos[36:].copy(), d.qvel[35:].copy()
            brain.post_step()
            self.assertEqual(d.time, t)
            np.testing.assert_array_equal(d.qpos[36:], other)
            np.testing.assert_array_equal(d.qvel[35:], speed)
            if brain.streams[0] is not old_stream:
                break
        self.assertIs(brain.streams[1], untouched)
        self.assertIsNot(brain.streams[0], old_stream)
        events = brain.continuity.events
        self.assertEqual([e["event"] for e in events], ["down", "rising", "up"])
        fall, rise, up = [e["t"] for e in events]
        self.assertAlmostEqual(rise - fall, DOWN * 0.02)
        self.assertAlmostEqual(up - rise, RISE * 0.02)
        self.assertEqual(brain.recovery, [None, None])
        self.assertGreater(d.qpos[2], 0.75)
        self.assertFalse(any(w.number for w in d.warning))
        for _ in range(30):
            brain.control()
            mj.mj_step(m, d, nstep=4)
            brain.post_step()
        self.assertGreater(d.qpos[2], 0.55)
        self.assertTrue(np.isfinite(d.qpos).all())

    def test_replay_rebuilds_user_edits_and_rejects_log_tampering(self):
        class Placement:
            on_plan = True
            stopped = False

            def __call__(self, m, d, brain, k, start):
                if k in (0, 12):
                    brain.place_ball(1.7 - 0.15 * k, -1.75)

        data, log = game(0.6, seed=43, viewer=Placement(), verbose=False)
        self.assertEqual(len(log["interventions"]), 2)
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "fixture.npz"
            save(path, data, log)
            result = verify(path, seconds=0.6)
            self.assertEqual(result["interventions"], {"placement": 2})
            log["interventions"][-1]["xy"][0] += 0.1
            save(path, data, log)
            with self.assertRaisesRegex(ValueError, "incorrect intervention"):
                verify(path, seconds=0.6)


if __name__ == "__main__":
    unittest.main()
