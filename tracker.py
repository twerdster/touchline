"""CPU inference for NVIDIA's pretrained ProtoMotions G1 BONES-SEED tracker.

The reference is a rolling 50 Hz window of 36-component G1 qpos vectors,
beginning at the current control time. Only the pelvis orientation and 29
joint angles enter the reference observations. The free base and ball are
advanced exclusively by the scene's contact dynamics.

See assets/tracker/README.md for the model source and deployment contract.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

import mujoco as mj
import numpy as np


_ASSET = Path(__file__).resolve().parent / "assets" / "tracker" / "unified_pipeline.onnx"
_FUTURE = np.array([1, 2, 4, 8])
_XYZW = [1, 2, 3, 0]


@lru_cache(maxsize=1)
def _session():
    import onnxruntime as ort

    options = ort.SessionOptions()
    options.intra_op_num_threads = options.inter_op_num_threads = 1
    return ort.InferenceSession(str(_ASSET), options, providers=["CPUExecutionProvider"])


def _torso_orientation(out, root_wxyz, waist, scratch):
    """Forward kinematics of the pelvis → yaw → roll → pitch → torso chain."""
    mj.mju_euler2Quat(scratch, waist, "zxy")
    mj.mju_mulQuat(out, root_wxyz, scratch)


class Tracker:
    """Per-player recurrent action state. One policy session per CPU process."""

    def __init__(self, model, player):
        self.player = player
        self.session = _session()
        self.last = np.zeros(29, dtype=np.float32)
        self._inputs = {
            k.name: np.zeros((1, *k.shape[1:]), dtype=np.float32) for k in self.session.get_inputs()
        }
        self._inputs["processed_action_history"] = self.last.reshape(1, 1, 29)
        self._anchor = np.empty((5, 4))
        self._waist = np.empty(4)
        if model.body(player.prefix + "torso_link").id < 1:
            raise ValueError("G1 torso required")

    def act(self, qpos):
        """Return target angles, in player.apply order, for a (10,36) reference.

        Frame i is the desired pose at t+i*0.02s in the world frame, with
        MuJoCo's wxyz quaternion convention. Additional frames are ignored.
        Use one call per controller tick. This method does not write to MuJoCo.
        """
        ref = np.asarray(qpos, dtype=np.float64)
        if ref.ndim != 2 or ref.shape[1] != 36 or len(ref) < 10:
            raise ValueError("Tracker expects at least ten frames of 36 G1 qpos values")
        p, x = self.player, self._inputs
        d = p.data
        # Compute current FK directly. mj_step can leave data.xquat one
        # integration step behind the latest joint and pelvis state.
        actual = d.qpos[p.qadr]
        _torso_orientation(self._anchor[0], d.qpos[p.q0 + 3 : p.q0 + 7], actual[12:15], self._waist)
        x["current_anchor_rot"][0] = self._anchor[0, _XYZW]
        x["current_dof_pos"][0] = actual
        x["current_dof_vel"][0] = d.qvel[p.vadr]
        x["current_root_local_ang_vel"][0] = d.qvel[p.v0 + 3 : p.v0 + 6]
        for i, frame in enumerate(_FUTURE, start=1):
            _torso_orientation(self._anchor[i], ref[frame, 3:7], ref[frame, 19:22], self._waist)
        x["mimic_future_anchor_rot"][0] = self._anchor[1:, _XYZW]
        x["mimic_future_dof_pos"][0] = ref[_FUTURE, 7:]
        x["mimic_future_dof_vel"][0] = (ref[_FUTURE + 1, 7:] - ref[_FUTURE - 1, 7:]) / 0.04
        targets = self.session.run(["joint_pos_targets"], x)[0][0]
        # Model feedback is the raw joint_pos_targets tensor, even if a
        # downstream foot controller modifies some targets before applying.
        self.last[:] = targets
        return targets
