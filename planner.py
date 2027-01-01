"""Privileged, receding-horizon interception and shooting for two dynamic bipeds."""

from dataclasses import dataclass
from math import atan2, cos, hypot, pi, sin

import mujoco as mj
import numpy as np

from engine import Player

DT = 0.02
ROLES = ("attacker", "defender")


def unit(x):
    return x / max(1.0e-8, hypot(*x))


def clip(x, a, b):
    return min(b, max(a, x))


def rotate(d, p):
    """Robot heading in the horizontal plane (drop lean, keep yaw)."""
    w, x, y, z = d.qpos[p.q0 + 3 : p.q0 + 7]
    yaw = atan2(2 * (w * z + x * y), 1.0 - 2 * (y * y + z * z))
    c, s = cos(yaw), sin(yaw)
    return np.array(((c, -s), (s, c)))


def predict(b, v, horizon):
    """Short rolling-ball forecast, including first-order board reflections."""
    speed = hypot(*v)
    t = min(horizon, speed / 0.43)
    dest = b + v * (t * (1.0 - 0.215 * t / max(speed, 1e-5)))
    for axis, limit in ((1, 5.25), (0, 7.65)):
        if abs(dest[axis]) > limit and (axis or abs(dest[1]) > 1.5):
            dest[axis] = np.sign(dest[axis]) * (limit - 0.55 * (abs(dest[axis]) - limit))
    return dest


@dataclass
class Swing:
    """A smooth residual in the policy's joint space, including arm counter-swing."""

    side: int  # left +1, right -1
    hit: float  # target contact time
    power: float
    lateral: float
    lift: float
    toe: np.ndarray  # desired world-space toe centre
    score: float = 0.0

    def blend(self, angles, now):
        t = now - self.hit
        if not -0.19 < t < 0.17:
            return
        # Timing includes lead to compensate for tracking lag in the PD servos.
        reach = 0.5 + 0.5 * cos(pi * (t + 0.015) / 0.125) if abs(t + 0.015) < 0.125 else 0.0
        load = 0.5 + 0.5 * cos(pi * (t + 0.116) / 0.074) if abs(t + 0.116) < 0.074 else 0.0
        sweep = 0.5 + 0.5 * cos(pi * (t + 0.01) / 0.175)
        j = 0 if self.side == 1 else 6
        extension = self.power * (reach - 0.39 * load)
        angles[j] -= 0.21 * extension + self.lift * sweep
        angles[j + 1] += self.lateral * sweep
        angles[j + 2] += self.lateral * sweep * 0.8
        angles[j + 3] += 0.16 * self.power * load - 0.16 * self.power * reach + self.lift * sweep * 1.8
        angles[j + 4] += 0.22 * extension - self.lift * sweep
        angles[12] += self.side * 0.065 * extension
        angles[15] += self.side * 0.24 * extension
        angles[22] -= self.side * 0.24 * extension
        angles[16] += 0.085 * abs(extension)
        angles[23] -= 0.085 * abs(extension)


class Planner:
    def __init__(self, model, data, players, *, lane=1, pace=1.0, press=0.6, strength=1.0):
        self.m, self.d, self.players = model, data, players
        self.trial = mj.MjData(model)
        self.ghost = [Player(model, self.trial, p.prefix) for p in players]
        self.feet = [
            {s: model.geom(p.prefix + ("left" if s > 0 else "right") + "_toe").id for s in (1, -1)}
            for p in players
        ]
        self.last = np.zeros((2, 3))
        self.intent = ["approach", "screen"]
        self.aim = np.zeros((2, 2))
        self.desired = np.zeros((2, 2))
        self.swing = [None, None]
        self.recheck = np.zeros(2)
        self.refined = [False, False]
        self.lane, self.pace, self.press, self.strength = lane, pace, press, strength
        self.searches = self.rollouts = 0
        self.substeps = round(DT / model.opt.timestep)
        self.log = []
        self.pool = None

    def steer(self, i):
        p, op = self.players[i], self.players[1 - i]
        d = self.d
        pos, other = d.qpos[p.q0 : p.q0 + 2], d.qpos[op.q0 : op.q0 + 2]
        b, v = d.qpos[-7:-5], d.qvel[-6:-4]
        R = rotate(d, p)
        dist = hypot(*(b - pos))
        dx = 1 if i == 0 else -1
        # Choose an open half of the goal mouth and guard the line to the far post.
        corner = self.lane if abs(other[1]) < 0.32 else -np.sign(other[1])
        goal = np.array((dx * 7.5, corner * 0.98 if not i else -0.48 * self.lane))
        self.aim[i] = goal
        horizon = clip((dist - 0.23) / 1.2, 0.08, 0.63)
        q = predict(b, v, horizon)
        aim = unit(goal - q)
        left = np.array((-aim[1], aim[0]))
        to_ball = q - pos
        ahead, cross = to_ball @ aim, to_ball @ left
        facing = aim.copy()
        side = 1 if cross > 0 else -1
        if abs(cross) < 0.034:
            side = self.lane if not i else -self.lane
        pace = self.pace if i == 0 else 0.88
        # Approach from goal-side. Switch to a lateral arc if we overrun the ball.
        if ahead < 0.06 or (abs(cross) > 0.33 and ahead < 0.23):
            around = -side * left
            dest = q - 0.42 * aim + around * (0.43 if ahead < -0.06 else 0.25)
            if ahead < -0.26 and abs(cross) < 0.31:
                dest = q - 0.02 * aim + around * 0.64
            facing = unit(0.48 * aim + 0.52 * unit(q - pos))
            mode = "recover"
        else:
            # Place one foot on the shot line. Converge on the toe offset
            # rather than the pelvis-to-ball vector.
            dest = q - 0.095 * aim - side * 0.077 * left
            facing = unit(aim * 0.62 + unit(to_ball) * 0.38)
            mode = "pursue" if dist > 0.77 else "line up"
        if i == 1 and b[0] < 6.1:
            stop = np.array((7.5, 0.0))
            threat = max(0.0, v[0])
            if dist > 0.84 and b[0] < 1.6 and threat < 0.5:
                dest = q + (stop - q) * (0.44 - 0.35 * self.press)
                dest[1] += 0.12 * self.lane
                pace = 0.48 + 0.45 * self.press
                facing = unit(q - pos)
                mode = "screen"
            elif v[0] > 0.45 and pos[0] > b[0] + 0.24:
                t = clip((pos[0] - b[0] - 0.24) / v[0], 0.05, 0.84)
                intercept = predict(b, v, t)
                dest = np.array((intercept[0] + 0.08, intercept[1] - 0.045 * self.lane))
                facing = unit(b - pos)
                mode = "intercept"
        dest = np.clip(dest, [-7.41, -4.89], [7.41, 4.89])
        self.desired[i] = dest
        err = dest - pos
        speed = min(pace, hypot(*err) * 2.65)
        if mode == "line up" and abs(cross) < 0.2 and ahead > 0.15:
            speed = min(pace, max(speed, 0.68))
        vel = unit(err) * speed
        gap = hypot(*(other - pos))
        # A physical opponent occupies space. Keep enough room to step, and
        # circle instead of continuously walking into the other robot.
        avoid = unit(other - pos)
        if gap < 0.92:
            approaching = vel @ avoid
            limit = (gap - 0.53) * 1.9
            if approaching > limit:
                vel -= avoid * (approaching - limit)
                if dist > 0.48:
                    vel += (
                        np.array((-avoid[1], avoid[0])) * clip((0.87 - gap) * 1.6, 0, 0.48) * self.lane
                    )
        local = R.T @ vel
        face = R.T @ facing
        yaw = clip(2.85 * atan2(face[1], face[0]), -1, 1)
        if gap < 0.41:
            mode = "separate"
        self.intent[i] = mode
        commands = np.array([clip(local[0], -0.48, 1.0), clip(local[1], -0.49, 0.49), yaw])
        # Smooth velocity set points, not the physical state.
        limits = np.array([0.086, 0.066, 0.14])
        self.last[i] += np.clip(commands - self.last[i], -limits, limits)
        return self.last[i]

    def evaluate(self, i, motion, steps):
        """Shoot from a copy of the *current* full physical state, never the live one."""
        m, g = self.m, self.trial
        mj.mj_copyData(g, m, self.d)
        for shadow, live in zip(self.ghost, self.players):
            shadow.last[:] = live.last
            shadow.phase = live.phase
        p = self.ghost[i]
        best_gap = 10.0
        foot = self.feet[i][motion.side]
        for _ in range(steps):
            for j, shadow in enumerate(self.ghost):
                ref = shadow.act(self.last[j])
                swing = motion if i == j else self.swing[j]
                if swing:
                    swing.blend(ref, g.time)
                shadow.apply(ref)
            mj.mj_step(m, g, nstep=self.substeps)
            gap = g.geom_xpos[foot] - motion.toe
            best_gap = min(best_gap, gap @ gap)
        aim = unit(self.aim[i] - self.d.qpos[-7:-5])
        v = g.qvel[-6:-4]
        heading = g.qpos[p.q0 + 3 : p.q0 + 7]
        tilt = heading[1] ** 2 + heading[2] ** 2
        along = v @ aim
        off = abs(v[0] * aim[1] - v[1] * aim[0])
        # Reward open lanes. A straight shot through a defending leg is a
        # poor option even when the collision lies past the rollout horizon.
        opp = self.ghost[1 - i]
        rel = g.qpos[opp.q0 : opp.q0 + 2] - g.qpos[-7:-5]
        time_near = (rel @ v) / max(0.02, v @ v)
        clear = hypot(*(rel - v * time_near))
        block = max(0.0, 1.0 - clear / 0.38) if 0.0 < time_near < 1.1 else 0.0
        x_goal = self.aim[i][0] - g.qpos[-7]
        miss = 0.0
        if v[0] * x_goal > 0.0 and abs(v[0]) > 0.5:
            crossing = g.qpos[-6] + x_goal * v[1] / v[0]
            miss = min(1.65, max(0.0, abs(crossing) - 1.26))
        score = (
            along
            - 0.87 * off
            - 2.5 * np.sqrt(best_gap)
            - 8 * tilt
            - 1.85 * block
            - 0.87 * miss
            - 10 * max(0.735 - g.qpos[p.q0 + 2], 0.0)
            - 0.018 * motion.power**2
        )
        self.rollouts += 1
        return score

    def select(self, i, candidates, steps):
        if self.pool is None:
            scores = [self.evaluate(i, c, steps) for c in candidates]
        else:
            scores = self.pool.evaluate(self, i, candidates, steps)
            self.rollouts += len(candidates)
        for c, value in zip(candidates, scores):
            c.score = value
        return max(candidates, key=lambda c: c.score)

    def choose(self, i):
        p, d = self.players[i], self.d
        now = d.time
        if self.swing[i] is not None and now > self.swing[i].hit + 0.17:
            self.swing[i] = None
        active = self.swing[i]
        if active and not self.refined[i] and 0.045 < active.hit - now < 0.142:
            # One late correction from the measured pose and ball trajectory.
            # At this point we only vary the swing foot, never swap support legs.
            tau = active.hit - now
            new_ball = predict(d.qpos[-7:-5], d.qvel[-6:-4], tau)
            toe = np.r_[new_ball - 0.137 * unit(self.aim[i] - new_ball), 0.082]
            if hypot(*(toe - active.toe)[:2]) < 0.24:
                candidates = []
                for scale, delta in [
                    (1.0, 0.0),
                    (1.0, -0.045),
                    (1.0, 0.045),
                    (0.77, -0.094),
                    (0.77, 0.094),
                    (1.20, 0.0),
                ]:
                    candidate = Swing(
                        active.side,
                        active.hit,
                        active.power * scale,
                        active.lateral + delta,
                        active.lift,
                        toe,
                    )
                    candidates.append(candidate)
                best = self.select(i, candidates, round((tau + 0.09) / DT))
                self.swing[i] = best
                self.log.append(
                    dict(
                        t=round(now, 4),
                        player=ROLES[i],
                        foot="left" if best.side > 0 else "right",
                        t_hit=round(best.hit, 4),
                        power=round(best.power, 3),
                        toe=best.toe.tolist(),
                        correction=True,
                        expected_score=round(float(best.score), 4),
                    )
                )
            self.refined[i] = True
        if now + 1e-8 < self.recheck[i] or self.swing[i] is not None:
            return
        ball, vel = d.qpos[-7:-5], d.qvel[-6:-4]
        pos = d.qpos[p.q0 : p.q0 + 2]
        R = rotate(d, p)
        if hypot(*(ball - pos)) > 0.76 + 0.23 * hypot(*vel):
            return
        # Candidate impact windows sample each upcoming left and right swing.
        options = []
        for s, phase in ((1, 0.865), (-1, 0.365)):
            tau = ((phase - p.phase) % 1) * 0.60
            if not 0.045 < tau < 0.32:
                continue
            future = predict(ball, vel, tau)
            aim = unit(self.aim[i] - future)
            toe = np.r_[future - aim * 0.137, 0.082]
            foot_goal = R.T @ (toe[:2] - pos - d.qvel[p.v0 : p.v0 + 2] * tau)
            err = foot_goal - np.array((0.105, s * 0.078))
            if -0.205 < err[0] < 0.235 and abs(err[1]) < 0.195:
                options.append((tau, s, toe, err))
        if not options:
            return
        tau, s, toe, err = options[0]
        self.recheck[i] = now + 0.06
        self.searches += 1
        # Local linearized hip roll to toe Jacobian ~= .60 m/rad. Rollouts
        # resolve servo lag, ground interactions and the full contact impulse.
        lat = clip(err[1] / 0.60, -0.19, 0.19)
        steps = round((tau + 0.12) / DT)
        choices = [
            (0.0, 0.0, 0.0, 0.0),
            (0.63, lat, 0.032, 0.0),
            (1.2, lat, 0.055, 0.02),
            (1.26, lat - 0.075, 0.04, 0.015),
            (1.26, lat + 0.075, 0.04, 0.015),
            (1.15, lat * 0.6, 0.035, -0.035),
            (0.78, lat * 0.4, 0.04, 0.055),
        ]
        candidates = [
            Swing(s, now + tau + shift, power * self.strength, lateral, lift, toe)
            for power, lateral, lift, shift in choices
        ]
        best = self.select(i, candidates, steps)
        if best.power > 0.0 and (best.score > 0.11 or tau < 0.135):
            self.swing[i] = best
            self.refined[i] = False
            self.log.append(
                dict(
                    t=round(now, 4),
                    player=ROLES[i],
                    foot="left" if s > 0 else "right",
                    t_hit=round(best.hit, 4),
                    power=round(best.power, 3),
                    toe=best.toe.tolist(),
                    expected_score=round(float(best.score), 4),
                )
            )

    def control(self):
        for i in range(2):
            self.steer(i)
        for i in range(2):
            self.choose(i)
        for i, p in enumerate(self.players):
            ref = p.act(self.last[i])
            move = self.swing[i]
            if move is not None:
                move.blend(ref, self.d.time)
                self.intent[i] = "strike" if self.d.time < move.hit + 0.04 else "recover"
            p.apply(ref)
