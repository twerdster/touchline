"""CPU inference for NVIDIA GEAR-SONIC on the two free-base G1s.

The planner predicts poses at 30 Hz. The encoder and feedback policy run at
50 Hz, using ten reference samples spanning 900 ms and 200 ms of robot state.
A plan is only a reference. No part of the controller writes poses or velocities.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import functools
import os
from pathlib import Path

import mujoco as mj
import numpy as np
import onnxruntime as ort

import engine

# GEAR-SONIC grouped MuJoCo joint order -> interleaved Isaac Lab policy order.
_TO_NET = np.array(
    [
        0,
        6,
        12,
        1,
        7,
        13,
        2,
        8,
        14,
        3,
        9,
        15,
        22,
        4,
        10,
        16,
        23,
        5,
        11,
        17,
        24,
        18,
        25,
        19,
        26,
        20,
        27,
        21,
        28,
    ]
)
_TO_MJ = np.argsort(_TO_NET)
_NEUTRAL = np.array(
    [-0.312, 0, 0, 0.669, -0.363, 0] * 2
    + [0, 0, 0]
    + [0.2, 0.2, 0, 0.6, 0, 0, 0, 0.2, -0.2, 0, 0.6, 0, 0, 0],
    np.float32,
)
# Reference motor constants in policy_parameters.hpp. The ankle and waist
# pitch/roll actuators are coupled pairs. Joint force limits stay in the MJCF.
_L, _S, _A, _W = 0.025101925, 0.010177520, 0.003609725, 0.00425
_MOTOR = np.array(
    [_L, _L, _S, _L, _A, _A] * 2 + [_S, _A, _A] + [_A] * 5 + [_W] * 2 + [_A] * 5 + [_W] * 2
)
_PAIRS = np.ones(29)
_PAIRS[[4, 5, 10, 11, 13, 14]] = 2
_OMEGA = 20 * np.pi
_KP = _MOTOR * _OMEGA**2 * _PAIRS
_KD = 4 * _MOTOR * _OMEGA * _PAIRS
_EFFORT = np.array([139, 139, 88, 139, 25, 25] * 2 + [88, 25, 25] + ([25] * 5 + [5, 5]) * 2)
_SCALE = (0.25 * _EFFORT / (_MOTOR * _OMEGA**2)).astype(np.float32)
_SAMPLES = np.arange(10) * 5

# One worker shares the large ONNX planner across players. Only reference
# copies cross threads. The worker never reads the live MuJoCo state.
_QUEUE = ThreadPoolExecutor(max_workers=1, thread_name_prefix="sonic-plan")


def weight_dir():
    default = Path(__file__).resolve().parent / "assets" / "runner"
    return Path(os.environ.get("SONIC_DIR", default))


@functools.lru_cache(maxsize=3)
def _load(name):
    path = weight_dir() / (name + ".onnx")
    if not path.is_file():
        raise FileNotFoundError(f"Missing {path}. Run python assets/runner/download.py first.")
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 6 if name == "planner_sonic" else 1
    opts.inter_op_num_threads = 1
    opts.add_session_config_entry("session.intra_op.allow_spinning", "0")
    opts.log_severity_level = 3
    return ort.InferenceSession(str(path), opts, providers=["CPUExecutionProvider"])


def _blend(a, b, w):
    """Blend aligned pose arrays, using shortest-path normalized quaternion interpolation."""
    w = np.asarray(w, dtype=np.float32).reshape(-1, 1)
    b = b.copy()
    b[(a[:, 3:7] * b[:, 3:7]).sum(axis=1) < 0, 3:7] *= -1
    q = a + (b - a) * w
    q[:, 3:7] /= np.linalg.norm(q[:, 3:7], axis=1, keepdims=True).clip(1e-8)
    return q


def _sample(motion, t):
    t = np.clip(t, 0, len(motion) - 1)
    i = t.astype(int)
    return _blend(motion[i], motion[np.minimum(i + 1, len(motion) - 1)], t - i)


def _direction(v, fallback=(1.0, 0.0)):
    x, y = v[:2]
    norm = np.hypot(x, y)
    if norm < 1e-6:
        x, y = fallback[:2]
        norm = np.hypot(x, y)
    return np.array([[x / norm, y / norm, 0]], np.float32)


def _plan(context, vel, facing, mode, seed):
    speed = float(np.linalg.norm(vel[:2]))
    face = _direction(facing)
    if mode is None:
        mode = 3 if speed > 1.65 else 2 if speed > 0.7 else 1 if speed > 0.05 else 0
    q, n = _load("planner_sonic").run(
        None,
        {
            "context_mujoco_qpos": context[None].astype(np.float32),
            "target_vel": np.array([speed], np.float32),
            "mode": np.array([mode], np.int64),
            "movement_direction": _direction(vel, face[0]),
            "facing_direction": face,
            "random_seed": np.array([seed], np.int64),
            "has_specific_target": np.zeros((1, 1), np.int64),
            "specific_target_positions": np.zeros((1, 4, 3), np.float32),
            "specific_target_headings": np.zeros((1, 4), np.float32),
            "allowed_pred_num_tokens": np.array([[1] * 6 + [0] * 5], np.int64),
            "height": np.array([-1], np.float32),
        },
    )
    n = int(n.item())
    resampled = _sample(q[0, :n], np.arange(n * 50 // 30) * 0.6)
    vel = np.diff(resampled[:, 7:], axis=0) * 50
    return np.column_stack((resampled, np.vstack((vel, vel[-1]))))


class SonicPlayer(engine.Player):
    """G1 joint feedback. Both world-frame vectors passed to act_world are 2-D."""

    interval = 5
    lookahead = 5
    blend_steps = 8
    seed = 42

    def __init__(self, model, data, prefix):
        super().__init__(model, data, prefix)
        self.motion = None
        self.pipelined = False
        self._future = None
        self.frame = 0
        self._enc = np.zeros((1, 1762), np.float32)
        self._dec = np.zeros((1, 994), np.float32)
        self._hist = [
            self._dec[0, i:j].reshape(10, -1)
            for i, j in [(64, 94), (94, 384), (384, 674), (674, 964), (964, 994)]
        ]
        self._hist[-1][:, 2] = -1
        self._ref_rot = np.empty((10, 9))
        self._planner = _load("planner_sonic")
        self._encoder = _load("model_encoder")
        self._decoder = _load("model_decoder")

    def prime(self, vel_xy, facing_xy, mode=None):
        """Compute the standing-to-motion transition before starting the match clock."""
        if self.motion is not None:
            raise RuntimeError("Call prime only once at kickoff")
        ctx = np.zeros((4, 36), np.float32)
        ctx[:, 2] = 0.72
        ctx[:, 3:7] = self.data.qpos[self.q0 + 3 : self.q0 + 7]
        ctx[:, 7:] = _NEUTRAL
        self.motion = _plan(ctx, vel_xy, facing_xy, mode, self.seed)

    @staticmethod
    def _continuation(prev, vel, facing, mode, seed, a, blend_steps):
        ctx = _sample(prev[:, :36], a + np.arange(4) * 5 / 3)
        new = _plan(ctx, vel, facing, mode, seed)
        n = min(len(prev) - a, blend_steps, len(new))
        if n > 0:
            new[:n] = _blend(prev[a : a + n], new[:n], np.arange(n) / blend_steps)
        return np.vstack((prev[:a], new))

    def _advance(self, vel, facing, mode):
        if self.motion is None:
            self.prime(vel, facing, mode)
        if self.frame >= self.interval:
            if self._future is not None:
                self.motion = self._future.result()
                self._future = None
            else:
                self.motion = self._continuation(
                    self.motion[self.frame :],
                    vel,
                    facing,
                    mode,
                    self.seed,
                    self.lookahead,
                    self.blend_steps,
                )
            self.frame = 0
        if self.pipelined and self.frame == 0:
            # A command is held for one extra planner period. A fixed consume
            # tick preserves determinism even if wall-clock scheduling varies.
            self._future = _QUEUE.submit(
                self._continuation,
                self.motion[self.interval :].copy(),
                np.array(vel),
                np.array(facing),
                mode,
                self.seed,
                self.lookahead,
                self.blend_steps,
            )

    def act_world(self, vel_xy, facing_xy, mode=None):
        """Return 29 PD targets for world velocity and desired facing unit vector."""
        self._advance(vel_xy, facing_xy, mode)
        samples = self.motion[np.minimum(self.frame + _SAMPLES, len(self.motion) - 1)]
        self.frame += 1
        return self.track(samples)

    def preview(self, steps=16):
        """Return (steps, 36) world-frame reference qpos at 50 Hz.

        Row zero uses the current pelvis translation. Future displacements come
        from the planner, so a tracking error can move actual foot contacts.
        """
        pos = self.data.qpos[self.q0 : self.q0 + 36]
        if self.motion is None:
            return np.repeat(pos[None, :], steps, axis=0)
        ids = np.clip(np.arange(steps) + self.frame - 1, 0, len(self.motion) - 1)
        poses = self.motion[ids, :36].astype(float)
        poses[:, :3] += pos[:3] - poses[0, :3]
        return poses

    def track(self, samples):
        """Track ten [xyz, wxyz, 29 joint angles, 29 rates] reference rows at 10 Hz."""
        d = self.data
        mj.mju_quat2Mat(self._rotation, d.qpos[self.q0 + 3 : self.q0 + 7])
        obs = self._enc[0]
        obs[4:294] = samples[:, 7:36][:, _TO_NET].ravel()
        obs[294:584] = samples[:, 36:65][:, _TO_NET].ravel()
        for out, q in zip(self._ref_rot, samples[:, 3:7].astype(float)):
            mj.mju_quat2Mat(out, q)
        R_ref = self._ref_rot.reshape(-1, 3, 3)
        obs[601:661] = (self._rotation.reshape(3, 3).T @ R_ref[:, :, :2]).ravel()
        self._dec[0, :64] = self._encoder.run(None, {"obs_dict": self._enc})[0][0]
        features = (
            d.qvel[self.v0 + 3 : self.v0 + 6],
            (d.qpos[self.qadr] - _NEUTRAL)[_TO_NET],
            d.qvel[self.vadr][_TO_NET],
            self.last,
            -self._rotation[6:],
        )
        for buf, values in zip(self._hist, features):
            buf[:-1] = buf[1:]
            buf[-1] = values
        self.last[:] = self._decoder.run(None, {"obs_dict": self._dec})[0][0]
        return _NEUTRAL + _SCALE * self.last[_TO_MJ]

    def act(self, cmd):
        """Local vx, vy and yaw rate, matching engine.Player.act."""
        mj.mju_quat2Mat(self._rotation, self.data.qpos[self.q0 + 3 : self.q0 + 7])
        yaw = np.arctan2(self._rotation[3], self._rotation[0])
        c, s = np.cos(yaw), np.sin(yaw)
        vx, vy, w = cmd
        face = yaw + w * 0.6
        return self.act_world((c * vx - s * vy, s * vx + c * vy), (np.cos(face), np.sin(face)))


def configure(model, players):
    """Use the SONIC deployment gains and passive joint properties."""
    for p in players:
        model.actuator_gainprm[p.aids, 0] = _KP
        model.actuator_biasprm[p.aids, 1] = -_KP
        model.actuator_biasprm[p.aids, 2] = -_KD
        model.dof_armature[p.vadr] = 0.01
        model.dof_frictionloss[p.vadr] = 0.2
        model.dof_damping[p.vadr] = 0.05


def create_sonic(*, pipelined=False):
    """Build the pitch and two independent GEAR-SONIC feedback controllers."""
    m, d, original = engine.create()
    players = [SonicPlayer(m, d, p.prefix) for p in original]
    configure(m, players)
    for p in players:
        p.pipelined = pipelined
        d.qpos[p.qadr] = _NEUTRAL
        d.qpos[p.q0 + 2] = 0.758
        p.apply(_NEUTRAL)
    mj.mj_forward(m, d)
    return m, d, players


def _demo(*, pipelined=True, pace=False, viewer=None):
    """Two opposing runs, crossing cuts and braking, with contact and replay checks."""
    import time

    m, d, players = create_sonic(pipelined=pipelined)
    dt = m.opt.timestep * 4
    if not np.isclose(dt, 0.02):
        raise ValueError("The SONIC demo requires a 50 Hz controller")
    # Park the ball beyond the boards before the first forward solve.
    d.qpos[-7:-5] = (0, -5.5)
    feet = np.zeros((2, m.ngeom), bool)
    for j, (p, sign) in enumerate(zip(players, (1, -1))):
        d.qpos[p.q0 : p.q0 + 2] = (-4.3 * sign, 1.4 * sign)
        for side in ("left", "right"):
            feet[j] |= m.geom_bodyid == m.body(p.prefix + side + "_ankle_roll_link").id
        p.prime((3 * sign, 0), (sign, 0))
    floor = m.geom("floor").id
    mj.mj_forward(m, d)
    replay = mj.MjData(m)
    mj.mj_copyData(replay, m, d)
    q = [d.qpos.copy()]
    v = [d.qvel.copy()]
    ctrl, measurements, air = [], [], []
    start = time.perf_counter()
    for i in range(270):
        if viewer is not None and not viewer(m, d, None, i, start):
            return None
        t = time.perf_counter()
        for p, sign in zip(players, (1, -1)):
            heading = (sign, 0) if i < 60 else (sign, -1.6 * sign)
            velocity = (3 * sign, 0) if i < 60 else heading if i < 160 else (0, 0)
            p.apply(p.act_world(velocity, heading))
        ctrl.append(d.ctrl.copy())
        for _ in range(4):
            mj.mj_step(m, d)
            pair = d.contact.geom
            touching = pair[(pair == floor).any(axis=1)]
            air.append(~feet[:, touching.ravel()].any(axis=1))
        q.append(d.qpos.copy())
        v.append(d.qvel.copy())
        measurements.append(1e3 * (time.perf_counter() - t))
        if pace and viewer is None:
            time.sleep(max(0, start + d.time - time.perf_counter()))
    q, v, air = np.asarray(q), np.asarray(v), np.asarray(air)
    # Replay starts before tick zero, with no calls to any network or planner.
    error = 0.0
    for command, expected in zip(ctrl, q[1:]):
        replay.ctrl[:] = command
        mj.mj_step(m, replay, nstep=4)
        error = max(error, float(np.max(np.abs(replay.qpos - expected))))

    def longest(mask):
        transitions = np.diff(np.r_[False, mask, False].astype(int))
        starts, ends = np.where(transitions == 1)[0], np.where(transitions == -1)[0]
        return int(np.max(ends - starts, initial=0))

    report = {
        "controller": "GEAR-SONIC running drill",
        "pipelined": pipelined,
        "seconds": round(float(d.time), 2),
        "max_replay_error": error,
        "min_pelvis_z": np.min(q[:, [2, 38]], axis=0).round(4).tolist(),
        "peak_planar_speed": np.linalg.norm(v[:, [0, 1, 35, 36]].reshape(len(v), 2, 2), axis=2)
        .max(0)
        .round(3)
        .tolist(),
        "longest_flight_ms": [round(1000 * m.opt.timestep * longest(mask)) for mask in air[60:].T],
        "turn_displacement_m": np.abs(q[181, [1, 37]] - q[60, [1, 37]]).round(3).tolist(),
        "final_planar_speed": np.linalg.norm(v[-1, [0, 1, 35, 36]].reshape(2, 2), axis=1)
        .round(3)
        .tolist(),
        "warnings": [int(w.number) for w in d.warning],
        "tick_ms_p50_p99_max": np.percentile(measurements, [50, 99, 100]).round(3).tolist(),
        "ticks_above_20ms": int(np.sum(np.array(measurements) > 20)),
        "goals": [],
        "contacts": [],
    }
    report["passed"] = bool(
        np.isfinite(q).all()
        and np.isfinite(v).all()
        and error < 1e-9
        and not any(report["warnings"])
        and min(report["min_pelvis_z"]) > 0.50
        and min(report["peak_planar_speed"]) > 2
        and min(report["longest_flight_ms"]) >= 40
        and min(report["turn_displacement_m"]) > 1
        and max(report["final_planar_speed"]) < 0.5
    )
    return dict(qpos=q, qvel=v, ctrl=np.asarray(ctrl), dt=dt, airborne=air), report


def main():
    import argparse
    import json

    ap = argparse.ArgumentParser(description="Run, cut and stop with two GEAR-SONIC players.")
    ap.add_argument("--out", type=Path, help="Optional .npz and .json output basename")
    ap.add_argument(
        "--live", action="store_true", help="Show the pitch and players in an OpenGL viewer"
    )
    ap.add_argument("--pace", action="store_true", help="Pace the headless test at 50 Hz")
    ap.add_argument(
        "--sync", action="store_true", help="Plan synchronously on every fifth control tick"
    )
    args = ap.parse_args()
    viewer = None
    if args.live:
        from render import Viewer

        viewer = Viewer()
        viewer.mode = "wide"
    try:
        result = _demo(pipelined=not args.sync, pace=args.pace, viewer=viewer)
    finally:
        if viewer is not None:
            viewer.close()
    if result is None:
        return
    arrays, report = result
    text = json.dumps(report, indent=2)
    print(text)
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        np.savez_compressed(args.out.with_suffix(".npz"), **arrays)
        args.out.with_suffix(".json").write_text(text + "\n")
    if not report["passed"]:
        raise SystemExit("Running drill did not pass all checks")


if __name__ == "__main__":
    main()
