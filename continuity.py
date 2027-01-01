"""Match events shared by the simulator and independent motor-log replay."""

from math import cos, hypot, pi, sin

import mujoco as mj
import numpy as np

from engine import Player
from recovery import GetUp


def _sites(origin, bounds, spacing, rings):
    centre = np.clip(origin, -np.asarray(bounds), bounds)
    yield centre
    for ring in range(1, rings + 1):
        for index in range(12):
            angle = index * pi / 6
            xy = centre + spacing * ring * np.array([cos(angle), sin(angle)])
            if abs(xy[0]) <= bounds[0] and abs(xy[1]) <= bounds[1]:
                yield xy


def lost_ball(x, y, z):
    # The boards are beyond the white lines. Do not intercept a rebound
    # or count a ball inside either goal as a touchline escape.
    return abs(y) > 5.6 or abs(x) > 8.55 or (abs(x) > 8.05 and (abs(y) > 1.5 or z > 1.85))


class Continuity:
    def __init__(self, m, d, players=None):
        self.m, self.d = m, d
        self.check = mj.MjData(m)
        if players is None:
            players = [Player(m, d, prefix) for prefix in ("a_", "d_")]
        self.getup = [GetUp(m, player) for player in players]
        self.stage = [None, None]
        self.age = [0, 0]
        self.low_ticks = [0, 0]
        self.events = []
        self.out_anchor = None
        self.out_ticks = 0
        self.returned = False
        self.ball = m.geom("ball").id
        self.floor = m.geom("floor").id

    def gravity_changed(self):
        for policy in self.getup:
            policy.engage(policy.active)

    def place(self, x, y, kind="placement"):
        """Drop on the ground without spawning inside a foot or a fallen limb."""
        d, m, trial = self.d, self.m, self.check
        trial.qpos[:] = d.qpos
        bounds = (6.95, 4.55) if kind == "kick-in" else (7.28, 4.90)
        for xy in _sites((x, y), bounds, 0.16, 12):
            if min(hypot(*(xy - d.qpos[j : j + 2])) for j in (0, 36)) < 0.48:
                continue
            trial.qpos[-7:] = [*xy, 0.11, 1, 0, 0, 0]
            mj.mj_fwdPosition(m, trial)
            if any(self.ball in pair and self.floor not in pair for pair in trial.contact.geom):
                continue
            d.qpos[-7:] = trial.qpos[-7:]
            self.out_anchor = None
            self.out_ticks = 0
            d.qvel[-6:] = 0
            d.qacc_warmstart[-6:] = 0
            self.events.append(
                dict(t=round(d.time, 4), event=kind, requested=[float(x), float(y)], xy=xy.tolist())
            )
            return True
        return False

    def advance(self, scored):
        """Call at 50 Hz, immediately after four uninterrupted MuJoCo steps."""
        d = self.d
        self.returned = False
        xy = d.qpos[-7:-5]
        if not scored and lost_ball(*d.qpos[-7:-4]):
            self.returned = self.place(*xy, kind="return")
        elif scored or (abs(xy[0]) <= 7.5 and abs(xy[1]) <= 5.1) or hypot(*d.qvel[-6:-4]) > 0.37:
            self.out_anchor = None
            self.out_ticks = 0
        elif self.out_anchor is None or hypot(*(xy - self.out_anchor)) > 0.18:
            self.out_anchor = xy.copy()
            self.out_ticks = 0
        else:
            self.out_ticks += 1
            if self.out_ticks >= 100:
                self.returned = self.place(*xy, kind="kick-in")
        for i in range(2):
            prior = self.stage[i]
            if prior is None:
                # A robot trapped on its knees or astride a board can be
                # unable to stand while its pelvis never reaches the turf.
                z = d.qpos[i * 36 + 2]
                self.low_ticks[i] = self.low_ticks[i] + 1 if z < 0.57 else 0
                if z >= 0.41 and self.low_ticks[i] < 65:
                    continue
                self.low_ticks[i] = 0
                self.age[i] = 0
                self.stage[i] = "down"
            else:
                self.age[i] += 1
                self.stage[i] = self.getup[i].observe(prior, self.age[i])
            if prior != self.stage[i]:
                self.age[i] = 0
                self.events.append(dict(t=round(d.time, 4), event=self.stage[i] or "up", player=i))
