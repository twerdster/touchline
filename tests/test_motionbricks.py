"""Offline regression checks for the distributed MotionBricks reference library."""

import hashlib
import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

import engine
import mb_generate as mb


class MotionBricksReferences(unittest.TestCase):
    def test_cycle_data_and_contacts(self):
        m, d, _ = engine.create()
        for name, spec in mb.CLIPS.items():
            with self.subTest(name=name), np.load(mb.ASSETS / (name + ".npz")) as data:
                _, vx, vy, _, a, b = spec
                q, c = data["qpos"], data["contacts"]
                self.assertEqual(q.shape, (b - a, 36))
                self.assertEqual(c.shape, (len(q), 4))
                self.assertTrue(np.isfinite(q).all())
                self.assertTrue(((0 <= c) & (c <= 1)).all())
                self.assertEqual(data["fps"].item(), 30)
                np.testing.assert_allclose(data["stride"] * 30 / len(q), [vx, vy])
                np.testing.assert_allclose(
                    np.linalg.norm(q[:, 3:7], axis=1), 1, atol=1e-6
                )
                self.assertTrue((q[:, 7:] >= m.jnt_range[1:30, 0]).all())
                self.assertTrue((q[:, 7:] <= m.jnt_range[1:30, 1]).all())
                self.assertGreaterEqual(mb.sole_heights(m, d, q).min(), -1e-6)
                if name != "idle":
                    self.assertGreater(c[0, :2].max(), 0.5)
                    self.assertLess(c[-1, :2].max(), 0.5)
                    self.assertGreater(c[:, 2:].max(), 0.5)
                # Angular velocity at the wrap must be comparable to the rest of the cycle.
                speeds = np.linalg.norm(
                    np.diff(np.vstack((q[:, 7:], q[:1, 7:])), axis=0), axis=1
                )
                self.assertLess(speeds[-1], 1.25 * np.percentile(speeds[:-1], 95))

    def test_run_has_swing_and_flight(self):
        m, d, _ = engine.create()
        with np.load(mb.ASSETS / "run.npz") as data:
            q = data["qpos"]
        self.assertGreater(mb.sole_heights(m, d, q).min(axis=1).max(), 0.01)
        for name in (
            "left_knee",
            "right_knee",
            "left_shoulder_pitch",
            "right_shoulder_pitch",
        ):
            i = m.joint("a_" + name + "_joint").qposadr.item()
            self.assertGreater(np.ptp(q[:, i]), 0.8)

    def test_download_rejects_untrusted_bytes(self):
        payload = b"mock model"
        with (
            tempfile.TemporaryDirectory() as folder,
            patch("builtins.print"),
            patch.object(mb, "SHA256", hashlib.sha256(payload).hexdigest()),
            patch.object(mb, "urlopen") as fetch,
        ):
            model = Path(folder) / "model.onnx"
            fetch.return_value = io.BytesIO(b"truncated")
            with self.assertRaises(ValueError):
                mb.ensure_model(model, download=True)
            self.assertFalse(list(model.parent.iterdir()))
            fetch.return_value = io.BytesIO(payload)
            mb.ensure_model(model, download=True)
            self.assertEqual(model.read_bytes(), payload)
            model.write_bytes(b"existing local file")
            with self.assertRaises(ValueError):
                mb.ensure_model(model, download=True)
            self.assertEqual(model.read_bytes(), b"existing local file")
            self.assertEqual(fetch.call_count, 2)


if __name__ == "__main__":
    unittest.main()
