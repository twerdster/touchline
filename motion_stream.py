"""A streaming MotionBricks G1 controller with a separate dynamic tracker.

The generator works on canonical, pelvis-centered 30 Hz context. The simulator
and tracker stay in the pitch frame. Only tracker outputs go to the actuators.
"""

from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from math import sin, cos, atan2
import os
from pathlib import Path
import numpy as np
from tracker import Tracker


@lru_cache(maxsize=1)
def session():
    import onnxruntime as ort

    path = Path(
        os.environ.get(
            "MOTIONBRICKS_MODEL", Path(__file__).resolve().parent / "assets/motionbricks/model.onnx"
        )
    )
    if not path.is_file():
        raise FileNotFoundError(f"Set MOTIONBRICKS_MODEL to the G1 FP32 ONNX file. Missing {path}")
    from mb_generate import verify

    verify(path)
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 4
    opts.inter_op_num_threads = 1
    opts.add_session_config_entry("session.intra_op.allow_spinning", "0")
    return ort.InferenceSession(str(path), opts, providers=["CPUExecutionProvider"])


_WORK = ThreadPoolExecutor(max_workers=1)


def yaw(q):
    w, x, y, z = q[3:7]
    return atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z))


def rot(a):
    c, s = cos(a), sin(a)
    return np.array([[c, -s], [s, c]])


def turn(q, a):
    co, si = cos(a / 2), sin(a / 2)
    w, x, y, z = q[:, 3:7].T.copy()
    q[:, 3:7] = np.array([co * w - si * z, co * x - si * y, co * y + si * x, co * z + si * w]).T
    q[:, :2] = q[:, :2] @ rot(a).T


def mix(q):
    q[:, 3:7] /= np.linalg.norm(q[:, 3:7], axis=1, keepdims=True)
    return q


def sample(q, t):
    u = np.clip(t, 0, len(q) - 1.000001)
    i = u.astype(int)
    return mix(q[i] + (u - i)[:, None] * (q[i + 1] - q[i]))


def bridge(context, vel, face, tokens=9):
    """Fit a short continuation including translation, yaw, and terminal velocity."""
    origin = context[-1, :2].copy()
    a = yaw(context[-1])
    c = context.copy()
    c[:, :2] -= origin
    turn(c, -a)
    if c[-1, 3] < 0:
        c[:, 3:7] *= -1
    horizon = (tokens * 4 - 7) / 30
    body_v = (context[-1, :2] - context[0, :2]) * 10.0
    # Approximate the distance travelled during a bounded change of pace.
    vjump = vel - body_v
    shift = np.clip(np.linalg.norm(vjump) / (2 * 5.5 * horizon), 0.10, 0.44)
    step = vel * horizon - shift * horizon * vjump
    local = rot(-a) @ face
    theta = np.clip(atan2(local[1], local[0]), -1.55, 1.55)
    target = np.repeat(c[-1:], 4, axis=0)
    target[:, 2] = 0.76
    target[:, 3:7] = [cos(theta * 0.5), 0, 0, sin(theta * 0.5)]
    target[:, :2] = (step + np.arange(4)[:, None] / 30.0 * vel) @ rot(a)
    flag = np.ones((3, 1, 8), np.int32)
    flag[2, 0, 4:] = 0
    length = np.zeros((1, 11), np.int32)
    length[0, tokens - 6] = 1
    for seq in (c, target):
        seq[:, 3:7] = seq[:, [4, 5, 6, 3]]
    q = (
        session()
        .run(
            ["pred_qpos"],
            dict(
                context_qpos=c[None].astype(np.float32),
                target_qpos=target[None].astype(np.float32),
                has_global_root_values=flag[0],
                has_local_root_values=flag[1],
                has_local_poses=flag[2],
                allowed_pred_num_tokens=length,
            ),
        )[0][0, 3 : tokens * 4 - 3]
        .astype(float)
    )
    q[:, 3:7] = q[:, [6, 3, 4, 5]]
    turn(q, a)
    q[:, :2] += origin
    # Make antipodal representations continuous through turns past 180°.
    q[:, 3:7] *= np.cumprod(
        np.where(np.sum(q[:, 3:7] * np.vstack((context[-1, 3:7], q[:-1, 3:7])), axis=1) < 0, -1, 1)
    )[:, None]
    return mix(q)


class Stream:
    """Replan at 5 Hz and overlap inference with control on the previous path."""

    def __init__(self, m, p):
        self.player = p
        self.tracker = Tracker(m, p)
        self.plan = np.repeat(p.data.qpos[None, p.q0 : p.q0 + 36], 40, axis=0)
        self.index = 0
        self.pending = None
        self.count = 0
        self.tokens = 9
        session()

    def advance(self, vel, face):
        # At 50 Hz, ten control steps correspond to six generator frames.
        if self.index == 10:
            assert self.pending is not None
            path = self.pending.result()
            old = self.plan[6:11].copy()
            w = np.array([0, 0.15625, 0.5, 0.84375, 1])[:, None]
            path[:5] = mix((1 - w) * old + w * path[:5])
            self.plan = path
            self.index = 0
        if self.index == 0:
            self.pending = _WORK.submit(
                bridge, self.plan[3:7].copy(), vel.copy(), face.copy(), self.tokens
            )
            self.count += 1
        x = sample(self.plan, (self.index + np.arange(20)) * 0.60)
        self.index += 1
        return x

    def action(self, windows):
        return self.tracker.act(windows)
