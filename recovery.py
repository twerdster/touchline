"""G1 get-up policy for free-base, torque-limited recovery.

The MIT-licensed ovc24/g1-getup-rl v8 actor controls 23 of our 29 hinges.
The remaining waist and wrist axes hold neutral under feedback. The controller
never modifies a root pose, velocity, contact, clock or external force.
"""

from functools import lru_cache
import math
from pathlib import Path

import numpy as np


MODEL = Path(__file__).resolve().parent / "assets" / "getup" / "policy.onnx"
# policy/getup_v8/params/deploy.yaml, indexed in Touchline hinge order.
ACTIVE = np.r_[0:13, 15:20, 22:27]
DEFAULT = np.array(
    [-0.1, 0, 0, 0.3, -0.2, 0] * 2 + [0, 0.35, 0.18, 0, 0.87, 0, 0.35, -0.18, 0, 0.87, 0]
)
ACTION_SCALE = np.array([1.095, 0.701, 1.095, 0.701, 0.877, 0.877] * 2 + [1.095] + [0.877] * 10)
MIRROR = np.r_[6:12, 0:6, 12, 18:23, 13:18]
SIGN = np.asarray([1, -1, -1, 1, 1, -1] * 2 + [-1] + [1, -1, -1, 1, -1] * 2)
GAIN = np.ones(29)
GAIN[[13, 14]] = 15.0
GAIN[[20, 21, 27, 28]] = 2.0


@lru_cache(maxsize=1)
def _session():
    import onnxruntime as ort

    options = ort.SessionOptions()
    options.intra_op_num_threads = options.inter_op_num_threads = 1
    return ort.InferenceSession(str(MODEL), options, providers=["CPUExecutionProvider"])


class GetUp:
    """One robot's observations and handoff criteria, independent of its opponent."""

    def __init__(self, m, player):
        self.m, self.p = m, player
        self.angles = player.qadr[ACTIVE]
        self.velocities = player.vadr[ACTIVE]
        self.floor = m.geom("floor").id
        self.feet = {
            m.geom(f"{player.prefix}{side}_foot{i}_collision").id
            for i in range(1, 8)
            for side in ("left", "right")
        }
        self.gain = m.actuator_gainprm[player.aids, 0].copy()
        self.bias = m.actuator_biasprm[player.aids, 1:3].copy()
        self.limits = m.actuator_forcerange[player.aids].copy()
        self.obs = np.zeros((1, 375), dtype=np.float32)
        # The ONNX input is grouped by signal, oldest frame first in each group.
        self.groups = [x.reshape(5, -1) for x in np.split(self.obs[0], [15, 30, 145, 260])]
        self.target = np.zeros(29)
        self.raw = np.zeros(23)
        self.mirrored = False
        self.active = False
        self.reset()

    def reset(self):
        self.scale = 0.537 if self.m.opt.gravity[2] > -5 else 1.0
        self.raw.fill(0)
        self.samples = self.stable = self.rest = 0
        self.until_sample = 0.0

    def engage(self, enabled):
        """Change only the player's PD response, including during motor-log replay."""
        self.reset()
        self.active = enabled
        a, m, s = self.p.aids, self.m, self.scale
        if enabled:
            # PD is evaluated by MuJoCo every 5 ms. Slow the policy clock and
            # motors together in low gravity. Never increase torque limits.
            m.actuator_gainprm[a, 0] = self.gain * GAIN * s**2
            m.actuator_biasprm[a, 1] = self.bias[:, 0] * GAIN * s**2
            m.actuator_biasprm[a, 2] = self.bias[:, 1] * np.sqrt(GAIN) * s
            m.actuator_forcerange[a] = self.limits * s**2
        else:
            m.actuator_gainprm[a, 0] = self.gain
            m.actuator_biasprm[a, 1:3] = self.bias
            m.actuator_forcerange[a] = self.limits

    def apply(self):
        p, s = self.p, self.scale
        q, v = p.data.qpos, p.data.qvel
        if not self.active:
            # Dampen motion during impact without resisting the fall.
            p.apply(q[p.qadr])
            return
        if self.until_sample <= 1e-6:
            w, x, y, z = q[p.q0 + 3 : p.q0 + 7]
            readings = (
                v[p.v0 + 3 : p.v0 + 6] / s,
                [2 * (w*y - x*z), -2 * (w*x + y*z), 2 * (x*x + y*y) - 1],
                q[self.angles] - DEFAULT,
                v[self.velocities] / s,
                self.raw,
            )
            if self.mirrored:
                gyro, down, positions, rates, last = readings
                readings = (gyro * [-1, 1, -1], np.asarray(down) * [1, -1, 1],
                            positions[MIRROR] * SIGN, rates[MIRROR] * SIGN, last)
            for history, reading in zip(self.groups, readings):
                if self.samples:
                    history[:-1] = history[1:]
                    history[-1] = reading
                else:
                    history[:] = reading
            self.raw[:] = _session().run(["actions"], {"obs": self.obs})[0][0]
            if not np.isfinite(self.raw).all():
                raise FloatingPointError("Invalid G1 stand-up action")
            # Compensate for the additional mobile joints and the contact
            # geometry of the soccer body using measured drop trials.
            action = self.raw[MIRROR] * SIGN if self.mirrored else self.raw
            self.target[ACTIVE] = DEFAULT + ACTION_SCALE * (1.14 if s == 1 else 1.105) * action
            self.samples += 1
            self.until_sample += 1.0
        self.until_sample -= s
        p.apply(self.target)

    def observe(self, stage, age):
        """Use contact and measured stability to start recovery and release control."""
        p, s = self.p, self.scale
        d = p.data
        v = d.qvel[p.v0 : p.v0 + 6]
        if stage in ("down", "retry"):
            quiet = math.hypot(*v[:3]) < 0.38 and math.hypot(*v[3:]) < 1.8
            self.rest = self.rest + 1 if quiet else 0
            if (self.rest >= 7 and age * s >= 14) or age * s >= 35:
                self.engage(True)
                return "rising"
            return stage
        x, y = d.qpos[p.q0 + 4 : p.q0 + 6]
        upright = 1 - 2 * (x*x + y*y) > 0.84
        steady = upright and d.qpos[p.q0 + 2] > 0.69 and abs(v[2]) < 0.5 and math.hypot(*v[3:5]) < 1.6
        planted = steady and any(
            idx >= 0 and ((a == self.floor and b in self.feet) or (b == self.floor and a in self.feet))
            for (a, b), idx in zip(d.contact.geom, d.contact.efc_address)
        )
        self.stable = self.stable + 1 if planted else 0
        if self.stable >= 15:
            self.engage(False)
            self.mirrored = False
            return None
        if age * s > 300 and not self.stable:
            # A collision can pin a limb. Relax and observe the new resting
            # posture before retrying. Time alone never awards a stand.
            self.engage(False)
            self.mirrored = not self.mirrored
            return "retry"
        return stage
