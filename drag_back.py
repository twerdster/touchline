"""A mirrored, torque-driven sole drag. Try it on a copy before committing."""

from dataclasses import dataclass
from functools import lru_cache
from math import hypot

import mujoco as mj
import numpy as np

from planner import DT, rotate


# Seconds and sagittal/lateral hip, yaw, knee, ankle pitch and roll targets.
# The support hip shifts before the toe rises, then the sole sweeps back.
_KEYS = np.array([
    [0.00, -0.10, .15,  .00,  .18, -.20, -.24],
    [0.16, -0.10, .13,  .00,  .20, -.20, -.18],
    [0.25, -2.50, .22,  .00, 2.32, -.63, -.18],
    [0.34, -2.44, .31, -.10, 1.94, -.19, -.18],
    [0.40, -1.74, .19, -.16, 1.42, -.13, -.18],
    [0.45, -1.30, .15, -.18, 1.10,  .00, -.18],
    [0.57,  -.55, .11, -.08, 1.32, -.67, -.18],
    [0.68,  -.44, .03,  .00, 1.30, -.70, -.18],
    [0.80,   .06, .09,  .00,  .30, -.20, -.18],
])


def _ease(z):
    z = np.clip(z, 0, 1)
    return z * z * (3 - 2 * z)


@lru_cache(maxsize=8)
def _motion(lunar, left, boosters):
    t = np.arange(51) * DT
    a = np.zeros((len(t), 12))
    lo = np.clip(np.searchsorted(_KEYS[:, 0], t) - 1, 0, len(_KEYS) - 2)
    first, last = _KEYS[lo], _KEYS[lo + 1]
    w = _ease((t - first[:, 0]) / (last[:, 0] - first[:, 0]))
    a[:, :6] = first[:, 1:] + w[:, None] * (last[:, 1:] - first[:, 1:])
    a[:, 6:] = [-.1, .2, 0, .2, .06, -.21]
    a[:, 7] -= .3 * np.clip((t - .16) / .08, 0, 1)
    if lunar:
        a[:, 0] = -.1 + .8 * (a[:, 0] + .1)
        a[:, 1] = .4 * a[:, 1] - .09
        if boosters:
            # The native controller brakes harder than the web Sport profile.
            # Widen the reach slightly as the foot clears the top of the ball.
            a[:, 1] += .075 * np.clip((t - .18) / .13, 0, 1)
            a[:, 0] -= .06 * np.clip((t - .43) / .10, 0, 1)
        a[:, 3] = .3 + .8 * (a[:, 3] - .3)
        a[:, 7] = .4 * a[:, 7] + .15
        a[:, 6] -= .75 * np.clip((t - .30) / .12, 0, 1)
    if not left:
        a = np.roll(a, 6, axis=1)
        a[:, [1, 2, 5, 7, 8, 11]] *= -1
    return a, _ease((t - .82) / .20)


@dataclass
class DragBack:
    player: int
    start: int
    face: np.ndarray
    targets: np.ndarray
    origin: np.ndarray

    def valid(self, brain):
        i = self.player
        return (brain.attacker == i and not brain.recovery[i] and not brain.scored
                and not brain.wall and brain.nframe - self.start < len(self.targets)
                and (brain.nframe - self.start >= 25
                     or hypot(*(brain.d.qpos[-7:-5] - self.origin)) <= .26))

    @classmethod
    def plan(cls, brain):
        i, d = brain.attacker, brain.d
        p, opp = brain.players[i], brain.players[1-i]
        q, v, j = d.qpos, d.qvel, p.q0
        ball = q[-7:-5]
        if (brain.wall or brain.scored or any(brain.recovery) or brain.swing[i]
                or brain.intent[i] == "shoot" or abs(ball[0]) > 6.35 or abs(ball[1]) > 4.55
                or q[-5] > .14 or hypot(*v[-6:-3]) > .55 or not .69 <= q[j+2] <= .82
                or hypot(q[j+4], q[j+5]) > .14 or hypot(*v[p.v0:p.v0+3]) > 1.1):
            return None
        rot = rotate(d, p)
        ahead, side = (ball - q[j:j+2]) @ rot
        pressure = (q[opp.q0:opp.q0+2] - ball) @ rot
        gap = hypot(*pressure)
        if not (.205 <= ahead <= .53 and abs(side) <= .255 and .36 < gap < 1.48
                and pressure[0] > .38 * gap and abs(pressure[1]) < .48):
            return None
        closing = -v[opp.v0:opp.v0+2] @ (q[opp.q0:opp.q0+2] - ball) / gap
        if gap - .43 * max(0, closing) < .30 or hypot(7.5 * (1-2*i) - ball[0], ball[1]) < 2.2:
            return None

        # Never move the live ball or reset a support foot to manufacture a touch.
        brain.next_drag = brain.nframe + 8
        left = bool(side >= 0)
        legs, fade = _motion(brain.lunar, left, brain.boosters)
        home = brain.streams[i].home[7:36]
        commands = np.tile(home, (len(legs), 1))
        commands[:, :12] = legs
        trial = brain.trial
        mj.mj_copyData(trial, brain.m, d)
        jets = brain.jets.clone() if brain.lunar and brain.boosters else None
        shoe = p.prefix + ("left" if left else "right")
        pads = {brain.m.geom(f"{shoe}_foot{k}_collision").id for k in range(1, 8)}
        ball_id = brain.m.geom("ball").id
        loaded = 0
        for k in range(45):
            brain.ghost[i].apply(commands[k] + fade[k] * (home - commands[k]))
            if jets:
                jets.advance(trial, brain.recovery)
            mj.mj_step(brain.m, trial, nstep=brain.substeps)
            if trial.qpos[j+2] < .63 or hypot(*trial.qpos[j+4:j+6]) > .33:
                return None
            if 19 <= k <= 40:
                for c in trial.contact:
                    if (c.efc_address >= 0 and ball_id in c.geom and sum(c.geom)-ball_id in pads
                            and c.pos[2] > trial.qpos[-5] + .065):
                        loaded += 1
                        break
            if k == 37 and loaded < 2:
                return None
        if (loaded < 2 or (ball - trial.qpos[-7:-5]) @ rot[:, 0] < .095
                or hypot(*(trial.qpos[-7:-5] - trial.qpos[j:j+2])) > .88):
            return None
        brain.next_drag = brain.nframe + 130
        return cls(i, brain.nframe, rot[:, 0], commands, ball.copy())

    def apply(self, brain):
        p = brain.players[self.player]
        k = brain.nframe - self.start - 1  # Athletic.actuate already advanced the gait
        target = self.targets[k]
        fade = _ease((k * DT - .82) / .20)
        p.apply(target + fade * (brain.d.ctrl[p.aids] - target))
