"""Low-latency MotionBricks gait blending for the 50 Hz BONES tracker.

The generated cycles share a left-stance phase origin. Velocity and heading
select a continuous mixture of the clips. Their original root translations
are motion cues only. Every player still needs to accelerate through contact
forces from the simulated feet.
"""

from functools import lru_cache
from math import atan2, cos, hypot, pi, sin
from pathlib import Path

import numpy as np

from tracker import Tracker


_DT = 0.02
_T = np.arange(20) * _DT
_NAMES = ("idle", "walk", "jog", "cruise", "run", "back", "strafe", "right")
_SPEEDS = (0.0, 1.05, 1.85, 2.55, 3.15)
_N = 128


def _yaw(r):
    w, x, y, z = r
    return atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z))


def _wrap(a):
    return (a + pi) % (2 * pi) - pi


def _mirror(q):
    """Sagittal reflection swaps legs and arms, negating roll and yaw."""
    u = np.roll(q.copy(), len(q) // 2, axis=0)
    u[:, (1, 4, 6, 19, 20)] *= -1
    for a, b, signs in ((7, 13, [1, -1, -1, 1, 1, -1]), (22, 29, [1, -1, -1, 1, -1, 1, -1])):
        n = len(signs)
        u[:, a : a + n], u[:, b : b + n] = u[:, b : b + n] * signs, u[:, a : a + n] * signs
    return u


@lru_cache(maxsize=1)
def _cycles():
    root = Path(__file__).resolve().parent / "assets" / "motionbricks"
    clips, rates = [], []
    for name in _NAMES[:-1]:
        with np.load(root / (name + ".npz")) as data:
            q, fps = data["qpos"].astype(float), float(data["fps"])
        rates.append(fps / len(q))
        # Project onto a common phase grid before mixing different cadences.
        t = np.arange(_N) * (len(q) / _N)
        i = t.astype(int)
        q = q[i] + (t - i)[:, None] * (q[(i + 1) % len(q)] - q[i])
        q[:, :2] = 0.0
        q[q[:, 3] < 0, 3:7] *= -1
        clips.append(q)
    clips.append(_mirror(clips[-1]))
    rates.append(rates[-1])
    return np.stack(clips), np.array(rates)


def _weights(vx, vy):
    """Partition the requested body velocity into forward, back and side steps."""
    w = np.zeros(len(_NAMES))
    if vx >= 0:
        k = min(4, np.searchsorted(_SPEEDS, vx, side="right"))
        u = min(1.0, (vx - _SPEEDS[k - 1]) / (_SPEEDS[k] - _SPEEDS[k - 1]))
        w[k - 1], w[k] = 1 - u, u
    else:
        w[5] = min(1.0, -vx)
        w[0] = 1 - w[5]
    side = min(1.0, abs(vy) / max(1.1, abs(vx) + abs(vy)))
    w *= 1 - side
    w[6 if vy > 0 else 7] = side
    return w


class Cyclic:
    """Drop-in alternative to motion_stream.Stream using only local assets."""

    def __init__(self, m, p):
        self.player = p
        self.tracker = Tracker(m, p)
        self.clips, self.rates = _cycles()
        self.home = p.data.qpos[p.q0 : p.q0 + 36].copy()
        self.heading = _yaw(self.home[3:7])
        self.home[3:7] = [1, 0, 0, 0]
        self.phase, self.count = 0.0, 0
        self.weights = None
        self.measured = np.zeros(2)
        self.lean = np.zeros(2)

    def advance(self, vel, face):
        """Forecast 380 ms of reference poses and commit the first 20 ms."""
        p = self.player
        d = p.data
        self.measured += 0.16 * (d.qvel[p.v0 : p.v0 + 2] - self.measured)
        speed = hypot(*vel)
        target = atan2(face[1], face[0])
        if speed > 0.1:
            steer = min(0.94, max(0.0, (speed - 0.38) / 1.02))
            target += steer * _wrap(atan2(vel[1], vel[0]) - target)
        turn = np.clip(_wrap(target - self.heading), -2.5 * _T, 2.5 * _T)
        yaw = self.heading + turn
        c, s = cos(self.heading), sin(self.heading)
        body = np.array([[c, s], [-s, c]])
        forward, lateral = body @ vel
        vf, vl = body @ self.measured
        desired = _weights(forward, lateral)
        if self.weights is None:
            self.weights = desired.copy()
        # Smooth the weights across gait switches and extrapolate their
        # derivatives into the future observations needed by the tracker.
        weights = desired + np.exp(-_T[:, None] / 0.16) * (self.weights - desired)
        rates = weights @ self.rates
        phases = self.phase + np.r_[0.0, np.cumsum(rates[:-1] * _DT)]
        t = (phases % 1.0) * _N
        i = t.astype(int)
        a = self.clips[:, i]
        samples = a + (t - i)[None, :, None] * (self.clips[:, (i + 1) % _N] - a)
        q = np.einsum("tn,ntj->tj", weights, samples)
        launch = np.clip((self.count * _DT + _T) / 0.45, 0, 1)
        launch = launch * launch * (3 - 2 * launch)
        q = self.home + (q - self.home) * launch[:, None]
        # Lean into acceleration. These are rotations of the reference
        # pelvis only. The simulated pelvis never receives a servo command.
        pitch = np.clip(0.045 * forward + 0.11 * (forward - vf), -0.12, 0.20)
        roll = np.clip(-0.10 * (lateral - vl), -0.11, 0.11)
        lean = [pitch, roll] + np.exp(-_T[:, None] / 0.10) * (self.lean - [pitch, roll])
        cy, sy = np.cos(yaw / 2), np.sin(yaw / 2)
        cp, sp = np.cos(lean[:, 0] / 2), np.sin(lean[:, 0] / 2)
        cr, sr = np.cos(lean[:, 1] / 2), np.sin(lean[:, 1] / 2)
        w, x, y, z = q[:, 3:7].T
        w, x, y, z = w * cp - y * sp, x * cp - z * sp, y * cp + w * sp, z * cp + x * sp
        w, x, y, z = w * cr - x * sr, x * cr + w * sr, y * cr + z * sr, z * cr - y * sr
        q[:, 3:7] = np.column_stack(
            (cy * w - sy * z, cy * x - sy * y, cy * y + sy * x, cy * z + sy * w)
        )
        q[:, 3:7] /= np.linalg.norm(q[:, 3:7], axis=1, keepdims=True)
        q[:, :2] = d.qpos[p.q0 : p.q0 + 2] + _T[:, None] * vel
        self.weights = weights[1].copy()
        self.phase = phases[1] % 1.0
        self.heading = yaw[1]
        self.lean = lean[1].copy()
        self.count += 1
        return q

    def action(self, windows):
        return self.tracker.act(windows)
