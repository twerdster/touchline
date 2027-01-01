#!/usr/bin/env python3
"""Fetch the pinned G1 model or generate reusable motion references on CPU.

The streaming planner needs the model. The saved cycles can also be read
independently. Their four-frame boundary conditions are authored here.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
from tempfile import NamedTemporaryFile
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parent
ASSETS = ROOT / "assets" / "motionbricks"
SHA256 = "79258d3613988b74ab84a530352ea600bbe78a1048584f059e231e44641cea16"
REVISION = "54fc563aeaaf819a753d72cc9fdc6713989cdd43"
URL = (
    f"https://media.githubusercontent.com/media/NVlabs/motionbricks/{REVISION}/"
    "motionbricks/assets/onnx/unitree_g1/mmm_v6_g1_fp32.onnx"
)
FPS = 30


def verify(path):
    """Trust only the SHA-256 declared by the pinned Git LFS pointer."""
    with path.open("rb") as f:
        actual = hashlib.file_digest(f, "sha256").hexdigest()
    if actual != SHA256:
        raise ValueError(f"Unexpected SHA-256 {actual} for {path}. Expected {SHA256}.")


def ensure_model(path, download=False):
    """Download anonymously to an adjacent scratch file, verify, then install."""
    if not path.exists():
        if not download:
            raise FileNotFoundError(
                f"Missing model {path}. Use --download to fetch it."
            )
        path.parent.mkdir(parents=True, exist_ok=True)
        print(f"Fetching 734,253,102 bytes from {URL}", flush=True)
        tmp = NamedTemporaryFile(
            dir=path.parent, prefix="motionbricks-", suffix=".part", delete=False
        )
        staged = Path(tmp.name)
        try:
            with tmp, urlopen(URL, timeout=120) as response:
                shutil.copyfileobj(response, tmp, length=1024 * 1024)
            verify(staged)
            if path.exists():
                raise FileExistsError(f"Another process created {path} during download")
            staged.replace(path)
        finally:
            staged.unlink(missing_ok=True)
    else:
        verify(path)
    print(f"Verified {path}  sha256={SHA256}")


# Pose, speed XY, constrain terminal pose, and two successive left strikes.
# These indices are the selected strides for the pinned FP32 CPU release.
# Idle uses a quiet interval with both feet in contact.
CLIPS = {
    "run": ("ready", 3.10, 0.0, False, 25, 42),
    "cruise": ("ready", 2.65, 0.0, False, 23, 40),
    "jog": ("ready", 2.05, 0.0, False, 23, 41),
    "trot": ("ready", 1.65, 0.0, False, 26, 43),
    "walk": ("stand", 1.10, 0.0, True, 22, 45),
    "back": ("ready", -1.00, 0.0, True, 10, 33),
    "strafe": ("low", 0.0, 1.20, True, 21, 41),
    "idle": ("ready", 0.0, 0.0, True, 13, 49),
}


def request(pose, vx, vy, terminal_pose):
    """Build boundary poses in model space, with XYZ then XYZW quaternion."""
    import numpy as np

    q = np.zeros((8, 36), np.float32)
    q[:, 6] = 1.0
    if pose == "stand":
        q[:, 2] = 0.78
        q[:, 7:] = json.loads((ROOT / "assets/g1/policy.json").read_text())[
            "default_joint_pos"
        ]
    elif pose == "ready":
        q[:, 2] = 0.746
        q[:, 7:] = [
            -0.47,
            0.05,
            0,
            0.65,
            -0.26,
            -0.04,
            -0.47,
            -0.05,
            0,
            0.65,
            -0.26,
            0.04,
            0,
            0,
            0.13,
            0.22,
            0.17,
            0.04,
            0.25,
            0,
            0,
            0,
            0.22,
            -0.17,
            -0.04,
            0.25,
            0,
            0,
            0,
        ]
    elif pose == "low":
        q[:, 2] = 0.69
        q[:, 7:] = [
            -0.74,
            0.03,
            0,
            1.0,
            -0.43,
            -0.04,
            -0.74,
            -0.03,
            0,
            1.0,
            -0.43,
            0.04,
            0,
            0,
            0.18,
            -0.02,
            0.32,
            -0.08,
            0.26,
            0,
            0,
            0,
            -0.02,
            -0.32,
            0.08,
            0.26,
            0,
            0,
            0,
        ]
    else:
        raise ValueError(pose)
    # 16 four-frame tokens. The output has three surplus frames per end.
    t = np.r_[np.arange(-3, 1), np.arange(57, 61)]
    q[:, :2] = t[:, None] * [vx / FPS, vy / FPS]
    masks = np.ones((3, 1, 8), np.int32)
    masks[2, 0, 4:] = int(terminal_pose)
    lengths = np.zeros((1, 11), np.int32)
    lengths[0, -1] = 1
    return dict(
        context_qpos=q[None, :4],
        target_qpos=q[None, 4:],
        has_global_root_values=masks[0],
        has_local_root_values=masks[1],
        has_local_poses=masks[2],
        allowed_pred_num_tokens=lengths,
    )


def load_model(path):
    import onnxruntime as ort

    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 4
    opts.inter_op_num_threads = 1
    opts.add_session_config_entry("session.intra_op.allow_spinning", "0")
    return ort.InferenceSession(
        str(path), sess_options=opts, providers=["CPUExecutionProvider"]
    )


def sole_heights(m, d, poses):
    """Lowest point of each seven-capsule sole, evaluated by MuJoCo FK."""
    import mujoco as mj
    import numpy as np

    ids = np.array(
        [
            [m.geom(f"a_{side}_foot{k}_collision").id for k in range(1, 8)]
            for side in ("left", "right")
        ]
    )
    radius, half_length = m.geom_size[ids, 0], m.geom_size[ids, 1]
    h = []
    for p in poses:
        d.qpos[:36] = p
        mj.mj_forward(m, d)
        h.append(
            (d.geom_xpos[ids, 2] - radius - half_length * abs(d.geom_xmat[ids, 8])).min(
                1
            )
        )
    return np.array(h)


def cycle(raw, contact, spec, m, d):
    import numpy as np
    from scipy.ndimage import gaussian_filter1d

    _, vx, vy, _, start, stop = spec
    count = stop - start
    q = raw.astype(float)
    q[:, 3:7] = q[:, [6, 3, 4, 5]]  # ONNX XYZW -> MuJoCo WXYZ
    q[q[:, 3] < 0, 3:7] *= -1
    # Remove root drift before matching the adjacent strides. Retain local
    # pelvis sway and vertical dynamics. Add forward displacement back below.
    r = np.arange(-4, 5)
    drift = (q[stop + r, :2] - q[start + r, :2]).mean(0)
    q[:, :2] -= (np.arange(len(q))[:, None] - start) / count * drift
    features = np.c_[q, contact]
    loop = features[start:stop].copy()
    # Overlap preceding and following strides at the strike. A cosine taper
    # leaves all mid-stride joint samples unaffected by the crossfade.
    width = min(5, count // 3)
    k = np.arange(-width, width + 1)
    alpha = 0.5 + 0.5 * np.sin(k * np.pi / (2 * width))
    loop[k % count] = (
        alpha[:, None] * features[start + k] + (1 - alpha[:, None]) * features[stop + k]
    )
    out = gaussian_filter1d(loop[:, :36], 0.53, axis=0, mode="wrap")
    out[:, 3:7] /= np.linalg.norm(out[:, 3:7], axis=1, keepdims=True)
    out[:, 7:] = np.clip(out[:, 7:], *m.jnt_range[1:30].T)
    out[:, :2] -= out[0, :2].copy()
    stride = np.array([vx, vy]) * count / FPS
    out[:, :2] += np.arange(count)[:, None] / count * stride
    contacts = np.clip(loop[:, 36:], 0, 1)
    # Use the collision model's actual sole thickness for planted feet.
    # A predicted flight phase keeps its generated clearance above the turf.
    height = sole_heights(m, d, out).min(1)
    planted = contacts.max(1) > 0.5
    correction = gaussian_filter1d(
        np.where(planted, 0.001 - height, 0), 0.7, mode="wrap"
    )
    out[:, 2] += np.maximum(correction, 0.0005 - height)
    if not np.isfinite(out).all() or not np.isfinite(contacts).all():
        raise ValueError("Non-finite MotionBricks output")
    return dict(qpos=out, contacts=contacts, stride=stride, fps=float(FPS))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "model",
        type=Path,
        nargs="?",
        default=Path(os.environ.get("MOTIONBRICKS_MODEL", ASSETS / "model.onnx")),
        help="FP32 ONNX path, defaults to $MOTIONBRICKS_MODEL or assets/motionbricks/model.onnx",
    )
    parser.add_argument(
        "--download",
        action="store_true",
        help="Fetch missing weights from NVIDIA’s public GitHub release",
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="Exit after SHA-256 verification, without regenerating clips",
    )
    parser.add_argument("--output", type=Path, default=ASSETS)
    args = parser.parse_args()
    try:
        ensure_model(args.model, args.download)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    if args.check:
        return
    import numpy as np
    import engine

    manifest = json.loads((ASSETS / "unitree_g1_n1.json").read_text())
    policy = json.loads((ROOT / "assets/g1/policy.json").read_text())
    if manifest["joint_names"] != policy["joint_names"]:
        raise ValueError("Policy and model joint order must agree")
    session = load_model(args.model)
    m, d, players = engine.create()
    assert (players[0].qadr == np.arange(7, 36)).all()
    args.output.mkdir(parents=True, exist_ok=True)
    for name, spec in CLIPS.items():
        raw, contacts, n = session.run(
            ["pred_qpos", "pred_foot_contacts", "pred_num_tokens"], request(*spec[:4])
        )
        if n.item() != 16:
            raise ValueError(f"Expected 64 poses, got {n.item() * 4}")
        data = cycle(raw[0], contacts[0], spec, m, d)
        c, q = data["contacts"], data["qpos"]
        h = sole_heights(m, d, q)
        print(
            f"{name:7} {len(q):2d} poses, stride {data['stride'].round(3)}, "
            f"min sole {h.min() * 1000:.1f} mm, peak flight {h.min(1).max() * 1000:.1f} mm, "
            f"left onsets {np.flatnonzero(np.diff(np.r_[False, c[:, :2].max(1) > 0.5].astype(int)) > 0)}"
        )
        np.savez_compressed(args.output / f"{name}.npz", **data)


if __name__ == "__main__":
    main()
