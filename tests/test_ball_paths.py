"""Compare the defender's isolated scenario simulator to live field dynamics."""

import unittest

import mujoco as mj
import numpy as np

import engine
from ball_paths import BallPaths


class BallForecastTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.predictor = BallPaths()

    def initial(self, xyz, velocity):
        m, d, _ = engine.create()
        # Keep both robots away from every unopposed shot in this test.
        d.qpos[:2] = [-3, -2]
        d.qpos[36:38] = [-2, -2.8]
        d.qpos[-7:-4] = xyz
        d.qvel[-6:-3] = velocity
        d.qvel[-3:] = [-velocity[1] / 0.11, velocity[0] / 0.11, 0.0]
        mj.mj_forward(m, d)
        return m, d

    def test_unopposed_roll_board_post_net(self):
        for case, xyz, v in (
            ("roll", [0, 0, 0.11], [1.0, 0.5, 0]),
            ("sideline", [0, 2.8, 0.11], [0.3, 3.8, 0]),
            ("post", [3.0, 1.5, 0.11], [4.0, 0, 0]),
            ("net", [3.3, 0.3, 0.15], [4.9, 0.0, 0.4]),
            ("end board", [2.4, -2.8, 0.11], [5.0, 0.1, 0.8]),
        ):
            with self.subTest(case=case):
                m, d = self.initial(xyz, v)
                predicted = self.predictor.project(d, [None])[0]
                actual = [d.qpos[-7:-4].copy()]
                for _ in range(24):
                    mj.mj_step(m, d, nstep=10)
                    actual.append(d.qpos[-7:-4].copy())
                # Isolating the ball slightly changes iterative solver convergence.
                np.testing.assert_allclose(predicted, actual, rtol=0.0, atol=1.0e-4)

    def test_branches_start_at_impact_and_preserve_live_state(self):
        m, d = self.initial([0.3, 0.1, 0.11], [0.35, 0.11, 0.0])
        mj.mj_step(m, d, nstep=11)
        fields = mj.mjtState.mjSTATE_INTEGRATION
        state = np.empty(mj.mj_stateSize(m, fields))
        before = np.empty_like(state)
        mj.mj_getState(m, d, before, fields)
        kicks = [None, (0.145, 5.0, 1.0, 0.35), (0.25, 5.0, -1.0, 0.35), (2.0, 8.0, 0.0, 0.8)]
        paths = self.predictor.project(d, kicks)
        mj.mj_getState(m, d, state, fields)
        np.testing.assert_array_equal(state, before)
        self.assertEqual(paths.shape, (4, 25, 3))
        np.testing.assert_array_equal(paths[1, :3], paths[0, :3])
        np.testing.assert_array_equal(paths[2, :6], paths[0, :6])
        np.testing.assert_array_equal(paths[3], paths[0])
        self.assertGreater(paths[1, 3, 0], paths[0, 3, 0] + 0.015)
        self.assertGreater(paths[1, 14, 1], paths[0, 14, 1] + 0.4)
        self.assertLess(paths[2, 14, 1], paths[0, 14, 1] - 0.4)
        for i, kick in enumerate(kicks):
            single = self.predictor.project(d, [kick])
            np.testing.assert_allclose(single[0], paths[i], rtol=0.0, atol=1.0e-12)

    def test_immediate_shot_rotated_ball(self):
        m, d = self.initial([0.45, 0.1, 0.11], [1.6, 0.7, 0.0])
        # Rotate the ball by rolling it. Spin coordinates are now in a
        # different basis from the pitch axes.
        mj.mj_step(m, d, nstep=35)
        paths = self.predictor.project(d, [(0.0, 3.0, -1.0, 0.0)], steps=7)
        d.qvel[-6:-3] = [3.0, -1.0, 0.0]
        inverse = np.empty(4)
        mj.mju_negQuat(inverse, d.qpos[-4:])
        mj.mju_rotVecQuat(d.qvel[-3:], np.array([1.0, 3.0, 0.0]) / 0.11, inverse)
        d.qacc_warmstart[-6:] = 0
        for i in range(1, 8):
            mj.mj_step(m, d, nstep=10)
            np.testing.assert_allclose(paths[0, i], d.qpos[-7:-4], rtol=0.0, atol=1.0e-5)

    def test_empty_and_invalid_inputs(self):
        _, d = self.initial([0, 0, 0.11], [0, 0, 0])
        self.assertEqual(self.predictor.project(d, []).shape, (0, 25, 3))
        self.assertEqual(self.predictor.project(d, [None], steps=0).shape, (1, 1, 3))
        with self.assertRaises(ValueError):
            self.predictor.project(d, [(-0.1, 1.0, 2.0, 3.0)])


if __name__ == "__main__":
    unittest.main()
