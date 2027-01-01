"""A sole drag must move the ball through a loaded upper-sphere contact."""

import unittest

import mujoco as mj
import numpy as np

from defense import MatchBrain
from engine import create


def ready(i=0, side=1, lunar=False, boosters=False, defender=(.82, .02)):
    m, d, players = create(match=True)
    sign = 1 - 2 * i
    d.qpos[36*i:36*i+2] = [-.34 * sign, -.10 * side * sign]
    d.qpos[36-36*i:38-36*i] = np.array(defender) * sign
    mj.mj_forward(m, d)
    return MatchBrain(m, d, players, attacker=i, pace=3.15, press=.58,
                      lunar=lunar, boosters=boosters)


class SoleDrag(unittest.TestCase):
    def test_sole_roll_and_handoff(self):
        for i, side, lunar, boosted in [(0, 1, False, False), (1, -1, False, False),
                                        (1, 1, True, False), (0, -1, True, True)]:
            with self.subTest(i=i, side=side, lunar=lunar, boosted=boosted):
                brain = ready(i, side, lunar, boosted)
                m, d, p = brain.m, brain.d, brain.players[i]
                start = np.r_[d.qpos, d.qvel, d.ctrl, d.qfrc_applied, d.time]
                brain.prepare()
                np.testing.assert_array_equal(start, np.r_[d.qpos, d.qvel, d.ctrl, d.qfrc_applied, d.time])
                self.assertEqual(brain.intent[i], "drag-back")
                self.assertEqual(brain.jets.remaining, [0, 0])
                foot = p.prefix + ("left" if side > 0 else "right")
                mid = m.geom(foot + "_foot4_collision").id
                ball = m.geom("ball").id
                peak, contacts = 0, 0
                for k in range(60):
                    if k:
                        brain.prepare()
                    brain.actuate()
                    if lunar and boosted:
                        brain.jets.advance(d, brain.recovery)
                    mj.mj_step(m, d, nstep=brain.substeps)
                    brain.post_step()
                    peak = max(peak, d.geom_xpos[mid, 2])
                    for c in d.contact:
                        if c.efc_address >= 0 and ball in c.geom and c.pos[2] > d.qpos[-5] + .065:
                            geom = m.geom(sum(c.geom) - ball).name
                            if geom.startswith(foot + "_foot"):
                                contacts += 1
                                break
                    if k == 44:
                        self.assertGreater(peak, .235)
                        self.assertGreaterEqual(contacts, 2)
                        self.assertLess((1 - 2*i) * d.qpos[-7], -.095)
                    self.assertFalse(brain.recovery[i])
                self.assertIsNone(brain.drag)
                self.assertFalse(brain.continuity.events)

    def test_placement_and_gravity_interrupt_without_advancing_time(self):
        for edit in (lambda b: b.place_ball(2, 2), lambda b: b.set_lunar(True)):
            brain = ready()
            brain.control()
            mj.mj_step(brain.m, brain.d, nstep=brain.substeps)
            self.assertIsNotNone(brain.drag)
            before = brain.d.time
            edit(brain)
            self.assertEqual(brain.d.time, before)
            self.assertIsNone(brain.drag)
            self.assertNotIn("drag-back", brain.intent)

    def test_leave_open_shot_and_fast_ball_alone(self):
        brain = ready(defender=(.82, 1.1))
        brain.prepare()
        self.assertIsNone(brain.drag)
        brain = ready()
        brain.d.qvel[-6] = .96
        brain.prepare()
        self.assertIsNone(brain.drag)
