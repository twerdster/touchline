"""The approach governor changes reference velocity only."""

import unittest

import numpy as np

from athletic import safe_stride
from ball_paths import _ball_arena
from engine import create


class SafeStrideTests(unittest.TestCase):
    def test_cap_holds_in_every_direction(self):
        for lunar, boosters, cap in ((False, True, 1.92), (True, True, 1.55), (True, False, 1.2)):
            for sign in (-1, 1):
                velocity = np.zeros(2)
                cmd = np.array([3.0 * sign, 4.0])
                limited = safe_stride(np.zeros(2), velocity, cmd, lunar, boosters)
                np.testing.assert_allclose(limited, cmd * (cap / 5))
                np.testing.assert_array_equal(velocity, 0)
                np.testing.assert_array_equal(cmd, [3 * sign, 4])

    def test_early_braking_does_not_block_an_inward_stride(self):
        for sign in (-1, 1):
            near = np.array([0.0, 4.47 * sign])
            closing = np.array([0.0, 1.5 * sign])
            outward = np.array([0.0, 1.0 * sign])
            for lunar in (False, True):
                slow = safe_stride(near, np.zeros(2), outward, lunar, True)
                fast = safe_stride(near, closing, outward, lunar, True)
                self.assertLess(fast[1] * sign, slow[1] * sign)
                np.testing.assert_array_equal(safe_stride(near, closing, -outward, lunar, True), -outward)

    def test_brake_for_a_cut_keep_pace_for_an_aligned_finish(self):
        v = np.array([1.65, 0.0])
        goalward = np.array([1.9, 0.0])
        straight = safe_stride(np.zeros(2), v, goalward, False, True)
        turn = safe_stride(np.zeros(2), v, -goalward, False, True)
        np.testing.assert_array_equal(straight, goalward)
        self.assertGreater(turn[0], -1.2)
        self.assertLess(turn[0], 0)

    def test_forecasts_and_match_share_the_full_board(self):
        m, _, _ = create(match=True)
        forecast = _ball_arena()
        boards = [m.geom(i) for i in range(m.ngeom) if m.geom(i).name.startswith(("side_", "end_"))]
        self.assertEqual(len(boards), 6)
        for board in boards:
            other = forecast.geom(board.name)
            np.testing.assert_array_equal(board.pos, other.pos)
            np.testing.assert_array_equal(board.size, other.size)
            self.assertAlmostEqual(board.pos[2] - board.size[2], 0)
            self.assertAlmostEqual(board.pos[2] + board.size[2], 1.64)


if __name__ == "__main__":
    unittest.main()
