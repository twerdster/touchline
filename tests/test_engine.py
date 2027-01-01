"""Physical regressions. Run with python -m unittest discover -s tests."""

import unittest

import mujoco as mj
import numpy as np

from engine import create
from simulate import play


def advance(model, data, players, ticks, speed=0.0):
    """Hold a local forward speed. Yield every physics substep for contact tests."""
    for _ in range(ticks):
        for player in players:
            player.apply(player.act([speed, 0.0, 0.0]))
        for _ in range(4):
            mj.mj_step(model, data)
            yield data


class SoccerDynamics(unittest.TestCase):
    def test_unassisted_bodies(self):
        m, d, _ = create()
        self.assertEqual((m.nu, m.neq), (58, 0))
        self.assertAlmostEqual(m.body("ball").mass.item(), 0.43)
        self.assertAlmostEqual(m.geom("ball").size[0], 0.11)
        np.testing.assert_allclose(d.qpos[-7:-4], [0.0, 0.0, 0.11])
        free = np.flatnonzero(m.jnt_type == mj.mjtJoint.mjJNT_FREE)
        self.assertEqual([m.body(m.jnt_bodyid[j]).name for j in free], ["a_pelvis", "d_pelvis", "ball"])
        self.assertFalse(set(free).intersection(m.actuator_trnid[:, 0]))
        self.assertTrue(m.actuator_forcelimited.all())

    def test_drop_and_oblique_roll(self):
        m, d, players = create()
        d.qpos[-5] = 1.0
        height = np.array([s.qpos[-5] for s in advance(m, d, players, 55)])
        self.assertGreater(height.min(), 0.075)
        self.assertTrue(0.22 < height[95:].max() < 0.60)
        m, d, players = create()
        d.qpos[-6] = 1.0
        d.qvel[-6:] = [2.0, 0.35, 0.0, -0.35 / 0.11, 2.0 / 0.11, 0.0]
        for _ in advance(m, d, players, 50):
            pass
        vx, vy = d.qvel[-6:-4]
        self.assertTrue(1.35 < vx < 1.8)
        self.assertAlmostEqual(vy / vx, 0.35 / 2.0, delta=0.01)

    def test_net_and_boards(self):
        for name, axis, start, speed in [("net_back_1", 0, 4.0, 6.0), ("side_1", 1, 3.0, 4.0)]:
            with self.subTest(surface=name):
                m, d, players = create()
                d.qpos[-7 + axis], d.qvel[-6 + axis] = start, speed
                pair = {m.geom(name).id, m.geom("ball").id}
                hit = False
                for step in advance(m, d, players, 50):
                    hit |= any(set(ids) == pair for ids in step.contact.geom)
                self.assertTrue(hit)
                self.assertLess(d.qvel[-6 + axis], 0.0)
                if axis == 0:
                    self.assertTrue(5.11 < d.qpos[-7] < 5.85)

    def test_opposing_walkers_collide(self):
        m, d, players = create()
        d.qpos[-6] = 2.0  # Isolate robot–robot contact from the ball.
        prefix = [m.geom(i).name[:2] for i in range(m.ngeom)]
        hit = False
        for step in advance(m, d, players, 155, speed=1.0):
            hit |= any({prefix[i], prefix[j]} == {"a_", "d_"} for i, j in step.contact.geom)
            self.assertGreater(min(step.qpos[2], step.qpos[38]), 0.6)
        self.assertTrue(hit)

    def test_replay_from_controls_only(self):
        # Execute the planner once. Rebuild from only qpos[0] and actuator targets.
        # Do not call the planner or policy, correct drift, or restore velocities.
        recording, report = play(duration=4.5)
        self.assertTrue(report["touched"])
        self.assertGreater(report["max_ball_speed"], 0.5)
        self.assertGreater(report["rollouts"], 0)
        self.assertFalse(any(report["warnings"]))
        self.assertGreater(min(report["min_pelvis_z"]), 0.6)
        m, d, _ = create()
        d.qpos[:] = recording["qpos"][0]
        mj.mj_forward(m, d)
        steps = round(recording["dt"] / m.opt.timestep)
        self.assertEqual(len(recording["qpos"]), len(recording["ctrl"]) + 1)
        self.assertEqual(steps, 4)
        self.assertFalse(np.any(d.qvel))
        poses, velocities = [d.qpos.copy()], [d.qvel.copy()]
        for targets in recording["ctrl"]:
            d.ctrl[:] = targets
            mj.mj_step(m, d, nstep=steps)
            poses.append(d.qpos.copy())
            velocities.append(d.qvel.copy())
        np.testing.assert_allclose(poses, recording["qpos"], atol=1e-10, rtol=0)
        np.testing.assert_allclose(velocities, recording["qvel"], atol=1e-10, rtol=0)


if __name__ == "__main__":
    unittest.main()
