"""Paired finishing drills with the stock two-way planner and contact solver."""
import math

import mujoco as mj
import numpy as np
from mujoco.rollout import Rollout

from defense import MatchBrain
from engine import create
from pitch import GOAL_X

# Hinge order, not actuator order. Every 60 ms the shared actor samples a
# bounded correction. Each player has a separate low-pass filter and history.
HOLD = 3
SCALE = np.array([.10, .082, .072, .12, .083, .065] * 2 + [.09, .07, .082]
                 + [.12, .10, .10, .135, .062, .05, .05] * 2)
OBS, ACT = 114, 29
SIDE = np.array([1., -1.])


def observe(q, v, i, lunar, cmd, memory):
    """Player-centric world state plus joint feedback and prior residual."""
    n, j, sign = 36 * i, 35 * i, SIDE[i]
    x, y, z, w, a, b, c = q[n:n + 7]
    other, u = 36 - n, 35 - j
    out = np.empty(OBS)
    out[:27] = [
        float(lunar), (z - .8) * 4, 2*(a*c-w*b), 2*(b*c+w*a), 1-2*(a*a+b*b),
        sign*(1-2*(b*b+c*c)), sign*2*(a*b+w*c),
        sign*v[j]/3, sign*v[j+1]/3, v[j+2]/2, v[j+3]/5, v[j+4]/5, v[j+5]/5,
        sign*cmd[0]/3, sign*cmd[1]/3,
        sign*(q[72]-x)/3, sign*(q[73]-y)/3, q[74]-.11, sign*v[70]/5, sign*v[71]/5, v[72]/4,
        sign*(q[other]-x)/6, sign*(q[other+1]-y)/6, sign*v[u]/3, sign*v[u+1]/3,
        sign*x/7.5, sign*y/5.1,
    ]
    out[27:56] = q[n+7:n+36]
    out[56:85] = v[j+6:j+35] / 12
    out[85:] = memory
    return np.clip(out, -4, 4)


class Field:
    def __init__(self, seed):
        self.rng = np.random.default_rng(seed)
        m, d, self.players = create(match=True)
        self.m, self.d = m, d
        self.initial = d.qpos.copy(), d.ctrl.copy()
        self.ball, self.floor = m.geom("ball").id, m.geom("floor").id
        self.soles, self.boot = {}, {}
        for i, p in enumerate(self.players):
            for foot, name in enumerate(("left", "right")):
                for k in range(1, 8):
                    geom = m.geom(f"{p.prefix}{name}_foot{k}_collision").id
                    self.soles[geom] = i, foot
                    self.boot[geom] = i
                for part in ("toe", "instep"):
                    self.boot[m.geom(f"{p.prefix}{name}_{part}").id] = i
        self.force, self.twist = np.zeros(6), np.zeros(6)
        self.brain = None
        self.end = True
        self.stats = {}

    def close(self):
        if self.brain is not None:
            self.brain.simulations.close()
            self.brain = None

    def reset(self, *, mirror=None, lunar=None):
        self.close()
        m, d, r = self.m, self.d, self.rng
        mj.mj_resetData(m, d)
        d.qpos[:], d.ctrl[:] = self.initial
        side = int(r.integers(2)) if mirror is None else mirror
        s = SIDE[side]
        self.lunar = bool(r.integers(2)) if lunar is None else lunar
        bx, by = r.uniform(3.05, 6.0), r.uniform(-1.25, 1.25)
        d.qpos[72:74] = s * np.array([bx, by])
        k = side * 36
        d.qpos[k:k+2] = s * np.array([bx-r.uniform(.57, 1.65), by+r.uniform(-.26, .26)])
        d.qpos[36-k:38-k] = s * np.array([min(6.8, bx+r.uniform(.8, 2.4)), r.uniform(-1.8, 1.8)])
        d.qvel[70:72] = s * r.uniform(-.28, .28, 2)
        mj.mj_forward(m, d)
        self.brain = MatchBrain(m, d, self.players, lunar=self.lunar, boosters=True,
                                attacker=side, lane=int(r.choice([-1, 1])), pace=1., press=.6)
        # Keep the seven candidate trajectories but cap parallel rollout work.
        self.brain.simulations.close()
        self.brain.simulations = Rollout(nthread=2)
        self.brain.work = self.brain.work[:2]
        self.end = False
        self.cross = self.k = 0
        self.memory = np.zeros((2, ACT))
        self.loaded = np.zeros((2, 2), bool)
        self.add("starts", 1)
        self.brain.prepare()

    def add(self, key, value):
        self.stats[key] = self.stats.get(key, 0) + value

    def observations(self):
        return np.stack([observe(self.d.qpos, self.d.qvel, i, self.lunar,
                                 self.brain.last[i, :2], self.memory[i]) for i in range(2)])

    def slip(self):
        """Horizontal speed at the strongest sustained sole contact per foot."""
        m, d = self.m, self.d
        support = {}
        for k, (a, b) in enumerate(d.contact.geom):
            geom = b if a == self.floor else a if b == self.floor else -1
            key = self.soles.get(geom)
            if key is None:
                continue
            mj.mj_contactForce(m, d, k, self.force)
            if self.force[0] > support.get(key, (8.,))[0]:
                support[key] = self.force[0], k, m.geom_bodyid[geom]
        total = np.zeros(2)
        loaded = np.zeros_like(self.loaded)
        for key, (_, k, body) in support.items():
            loaded[key] = True
            if self.loaded[key]:
                mj.mj_objectVelocity(m, d, mj.mjtObj.mjOBJ_BODY, body, self.twist, 0)
                a, b, c = d.contact[k].pos - d.xipos[body]
                wx, wy, wz, vx, vy, _ = self.twist
                speed = math.hypot(vx+wy*c-wz*b, vy+wz*a-wx*c)
                total[key[0]] += min(speed, 1.)
                self.add("loaded_samples", 1)
                self.add("slip_sum", float(speed))
        self.loaded = loaded
        return total

    def advance(self, raw):
        m, d, brain = self.m, self.d, self.brain
        previous = self.memory
        self.memory = .45 * previous + .55 * np.tanh(raw)
        offset = SCALE * self.memory
        slip, command, touch = np.zeros(2), np.zeros((2, 2)), np.zeros(2, bool)
        origin = d.qpos[72]
        goal = 0
        for tick in range(HOLD):
            if tick:
                brain.prepare()
            command += brain.last[:, :2] / HOLD
            brain.actuate()
            for i, p in enumerate(self.players):
                if not brain.recovery[i]:
                    d.ctrl[p.aids] += offset[i]
            if self.lunar:
                brain.jets.advance(d, brain.recovery)
            for _ in range(4):
                before = d.qpos[72:75].copy()
                mj.mj_step(m, d)
                for a, b in d.contact.geom:
                    if a != self.ball and b != self.ball:
                        continue
                    player = self.boot.get(b if a == self.ball else a)
                    if player is not None:
                        touch[player] = True
                after = d.qpos[72:75]
                if abs(after[0]) < GOAL_X:
                    self.cross = 0
                elif abs(before[0]) < GOAL_X:
                    sign = 1 if after[0] > 0 else -1
                    point = before + (after - before) * ((sign*GOAL_X-before[0])/(after[0]-before[0]))
                    if abs(point[1]) <= 1.35 and 0 < point[2] <= 1.70:
                        self.cross = sign
                if self.cross and self.cross*after[0] >= GOAL_X+.11:
                    goal = self.cross
            if self.lunar:
                d.qfrc_applied[2] = d.qfrc_applied[37] = 0.
            slip += self.slip() / HOLD
            self.add("control_ticks", 1)
            if goal:
                break
        if not np.isfinite(d.qpos).all() or not np.isfinite(d.qvel).all() or any(w.number for w in d.warning):
            raise FloatingPointError("MuJoCo produced an invalid state or warning")
        q = d.qpos[:72].reshape(2, 36)
        v = d.qvel[:70].reshape(2, 35)
        upright = 1 - 2 * (q[:, 4]**2 + q[:, 5]**2)
        fall = (upright < .43) | (q[:, 2] < .46)
        self.k += 1
        self.end = bool(goal or fall.any() or self.k >= 52)
        speed_error = ((v[:, :2] - command)**2).sum(axis=1)
        reward = .042 * np.exp(-speed_error/1.3) + .024 * np.clip(upright, 0, 1)**4
        reward -= .10*slip + .018*np.minimum(speed_error, 5) + 3.5*fall
        reward -= .024*((previous-self.memory)**2).mean(1) + .015*(self.memory**2).mean(1)
        reward += SIDE * (.65*(d.qpos[72]-origin) + 14.*goal)
        reward += touch * np.clip(SIDE*d.qvel[70]*.17, -.65, .65)
        if getattr(self, "control_drills", False):
            # Train on contact speed, lateral braking and a composed first touch.
            gap = np.linalg.norm(q[:, :2] - d.qpos[72:74], axis=1)
            braking = np.maximum(0., -(v[:, :2]*command).sum(axis=1))
            reward -= .45*slip + .04*np.minimum(braking, 2) + .03*(1.-upright)
            reward -= .04*((previous-self.memory)**2).mean(1)
            reward += .09*touch*(gap < .8)*(np.linalg.norm(d.qvel[70:72]) < 3.)
        self.add("falls", int(fall.sum()))
        self.add("contact_windows", int(touch.sum()))
        self.add("goals", int(bool(goal)))
        self.add("reward", float(reward.sum()))
        self.add("decisions", 2)
        if not self.end:
            brain.prepare()
        return reward, self.end
