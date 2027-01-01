"""Exercise the actual neural tracking and native swing search on CPU."""

import json
from pathlib import Path
import unittest
import tempfile
import numpy as np
from simulate import play, save
from stride_audit import measure
from verify import verify
from motion_stream import turn, sample


class TestRunning(unittest.TestCase):
    def test_frame_transform(self):
        x = np.zeros((4, 36))
        x[:, 3] = 1
        x[:, 0] = np.arange(4)
        turn(x, np.pi / 2)
        self.assertAlmostEqual(x[3, 1], 3.0)
        y = sample(x, np.array([1.5]))
        self.assertAlmostEqual(y[0, 1], 1.5)
        turn(x, -np.pi / 2)
        np.testing.assert_allclose(x[:, :2], np.array([[0, 0], [1, 0], [2, 0], [3, 0]]), atol=1e-13)

    def test_active_sprint(self):
        config = json.loads((Path(__file__).parents[1] / "presets.json").read_text())["power"]
        a, r = play(**config)
        self.assertGreater(r["rollouts"], 0)
        self.assertEqual(r["rollouts"] % 7, 0)
        self.assertTrue(r["touched"])
        self.assertEqual(a["reference"].shape, (len(a["ctrl"]), 2, 36))
        self.assertFalse(any(r["warnings"]))
        self.assertGreater(min(r["min_pelvis_z"]), 0.5)
        with tempfile.TemporaryDirectory() as work:
            f = Path(work) / "kick.npz"
            save(f, a, r)
            verify(f)
            metrics = measure(f)["players"][0]
            self.assertGreater(metrics["peak_pelvis_m_s"], 2.0)
            self.assertTrue(metrics["flight_bouts_ms"])
            self.assertGreater(min(metrics["shoulder_pitch_range_deg"]), 45.0)


if __name__ == "__main__":
    unittest.main()
