"""Privileged soccer with streaming locomotion and contact-aware swing search."""

from math import atan2, hypot
import mujoco as mj
from mujoco.rollout import Rollout
from engine import create, has_traction
import numpy as np
from cycle_stream import Cyclic
from planner import DT, Planner, ROLES, Swing, clip, predict, rotate, unit
from motion_stream import Stream
from tracker import Tracker
from team_names import TEAMS


def safe_stride(pos, vel, cmd, lunar, boosters):
    """Limit requested strides while leaving momentum to the contact solver."""
    cap = (1.55 if boosters else 1.2) if lunar else 1.92
    out = cmd.copy()
    for j, edge in enumerate((7.3, 4.92)):
        sign = -1 if pos[j] < 0 else 1
        toward = max(0.0, vel[j] * sign)
        lead = (0.34 if lunar else 0.22) * toward + toward**2 / (4.4 if lunar else 8.0)
        approach = max(-0.85, 1.86 * (edge - abs(pos[j]) - lead))
        out[j] = sign * min(sign * out[j], approach)
    speed = hypot(*out)
    incoming = hypot(*vel)
    if not lunar and incoming > 0.75 and speed > 0.6:
        # A reversal needs a planted foot before a new run can begin.
        alignment = (out @ vel) / (speed * incoming)
        cap = min(cap, 1.15 + 1.07 * max(0.0, alignment))
    return out * (cap / speed) if speed > cap else out


class Athletic(Planner):
    def __init__(self, m, d, players, online=True, compensate=None, lean=True, **settings):
        super().__init__(m, d, players, **settings)
        self.online = online
        self.compensate = online if compensate is None else compensate
        self.use_lean = lean
        self.streams = [(Stream if online else Cyclic)(m, p) for p in players]
        self.testers = [Tracker(m, p) for p in self.ghost]
        self.filtered = np.zeros((2, 2))
        self.faces = np.array([[1.0, 0.0], [-1.0, 0.0]])
        self.sides = [self.lane, -self.lane]
        self.nframe = 0
        self.window = None
        self.candidates = []
        self.hist = []
        self.arena = create(toe_readout=True, match=has_traction(m))[0]
        self.arena.opt.iterations = m.opt.iterations
        self.simulations = Rollout(nthread=7)
        self.work = [mj.MjData(self.arena) for _ in range(7)]
        self.state = np.empty(mj.mj_stateSize(m, mj.mjtState.mjSTATE_FULLPHYSICS))
        self.lean = np.zeros((2, 2))

    pitch_width_limit = 4.73
    two_way = False

    def tactics(self, i, dest, face, mode, limit):
        """Override a waypoint before balance, separation and braking controls."""
        return dest, face, mode, limit

    def steer(self, i):
        d = self.d
        p, other = self.players[i], self.players[1 - i]
        pos = d.qpos[p.q0 : p.q0 + 2]
        if not self.two_way:
            self.filtered[i] += 0.18 * (d.qvel[p.v0 : p.v0 + 2] - self.filtered[i])
        vel = self.filtered[i]
        opp = d.qpos[other.q0 : other.q0 + 2]
        b, v = d.qpos[-7:-5], d.qvel[-6:-4]
        direction = 1 - 2 * i
        # Plan where the moving ball will be when a foot can reach it.
        q = b.copy()
        for _ in range(3):
            t = clip((hypot(*(q - pos)) - 0.24) / 2.4, 0.05, 0.88)
            q = predict(b, v, t)
        corner = self.lane * direction if abs(opp[1]) < 0.35 else -np.sign(opp[1])
        aim_y = 0.88 * corner if self.two_way or i == 0 else -0.65 * self.lane
        self.aim[i] = [direction * 7.5, aim_y]
        shot = unit(self.aim[i] - q)
        normal = np.array([-shot[1], shot[0]])
        delta = q - pos
        dist = hypot(*delta)
        ahead, offset = delta @ shot, delta @ normal
        if abs(offset) > 0.22:
            self.sides[i] = 1 if offset > 0 else -1
        side = self.sides[i]
        mode = "pursue" if dist > 0.96 else "line up"
        face = unit(0.64 * unit(delta) + 0.36 * shot)
        dest = q - 0.12 * shot - 0.068 * side * normal
        limit = self.pace if self.two_way or not i else self.pace * (0.64 + 0.29 * self.press)
        if ahead < -0.12 or (ahead < 0.12 and abs(offset) > 0.48):
            dest = q - 0.52 * shot - side * 0.34 * normal
            if ahead < -0.42 and abs(offset) < 0.33:
                dest = q - 0.10 * shot - side * 0.69 * normal
            face = unit(0.54 * unit(dest - pos) + 0.46 * unit(delta))
            mode = "turn"
            limit = min(limit, 2.15)
        if not self.two_way and i and b[0] < 6.3:
            if b[0] < 1.1 and dist > 0.8 and v[0] < 0.52:
                dest = q + (np.array([7.5, 0]) - q) * (0.51 - 0.39 * self.press)
                dest[1] += 0.13 * self.lane
                face = unit(delta)
                mode = "screen"
            elif v[0] > 0.48 and pos[0] > b[0] + 0.3:
                t = clip((pos[0] - b[0] - 0.25) / v[0], 0.05, 0.82)
                cut = predict(b, v, t)
                dest = cut + np.array([0.12, -0.07 * self.lane])
                face = unit(b - pos)
                mode = "intercept"
        dest, face, mode, limit = self.tactics(i, dest, face, mode, limit)
        unpin = mode in ("unpin", "wall setup", "wall escape")
        edges = (7.54, 5.14) if mode == "wall escape" else (7.51, 5.11) if unpin else (7.3, 4.92)
        if unpin:
            dest = np.clip(dest, np.negative(edges), edges)
        else:
            dest = np.clip(dest, [-7.25, -self.pitch_width_limit], [7.25, self.pitch_width_limit])
        self.desired[i] = dest
        err = dest - pos
        # The inference window and the dynamic tracker both introduce delay.
        # Brake in advance of the ball, but carry momentum through the kick.
        arrive = (mode in ("pursue", "line up")) and ahead > 0.0 and abs(offset) < 0.39
        travel = hypot(*err)
        speed = min(limit, travel * 1.67)
        if arrive:
            speed = clip(0.87 + 1.22 * travel, 1.08, limit)
        if mode in ("shoot", "wall escape"):
            speed = clip(0.85 + 1.2 * travel, 1.12, limit)
        cmd = speed * unit(err)
        along = unit(err)
        cmd -= 0.56 * (vel - along * (along @ vel))
        # Yield space for braking on the next two footfalls.
        gap = hypot(*(opp - pos))
        toward = unit(opp - pos)
        closing = cmd @ toward
        other_speed = max(0.0, -self.filtered[1 - i] @ toward)
        safe = (gap - 0.63) * 1.48 - 0.46 * other_speed
        if mode in ("shoot", "wall escape"):
            safe = (gap - 0.58) * 1.9 - 0.42 * other_speed
        if closing > safe:
            cmd -= toward * (closing - safe)
            if gap < 1.05 and dist > 0.42:
                cmd += np.array([-toward[1], toward[0]]) * 0.48 * self.lane
        if gap < 0.65 and not mode.startswith("wall "):
            mode = "separate"
        for j, edge in enumerate(edges):
            cmd[j] = clip(cmd[j], (-edge - pos[j]) * 1.62, (edge - pos[j]) * 1.62)
            if self.two_way:
                # Brake earlier when actual speed would carry us into a rail.
                lead = 0.42 * vel[j]
                cmd[j] = clip(
                    cmd[j],
                    (-edge - pos[j] - min(0.0, lead)) * 2.4,
                    (edge - pos[j] - max(0.0, lead)) * 2.4,
                )
        if hypot(*cmd) > limit:
            cmd = unit(cmd) * limit
        if hypot(*cmd) > 1.75:
            face = unit(0.53 * face + 0.47 * unit(cmd))
        if self.compensate and self.nframe < 100:
            # Compensate for the initial unbalanced push from the parallel stance.
            perp = np.array([0.0, direction])
            drift = max(0.0, min(1.0, (100 - self.nframe) / 38))
            cmd -= 0.42 * drift * perp
            face = unit(face - 0.125 * drift * perp)
        if self.two_way:
            cmd = safe_stride(pos, vel, cmd, self.lunar, self.boosters)
        if hypot(*face) < 0.1:
            face = self.faces[i]
        self.faces[i] = face
        self.intent[i] = mode
        self.last[i] = [*cmd, atan2(face[1], face[0])]

    def forecast(self, i, n):
        """Predict the free swing with a clone of the live tracker and contact solver."""
        g = self.trial
        mj.mj_copyData(g, self.m, self.d)
        p = self.ghost[i]
        tracker = self.testers[i]
        tracker.last[:] = self.streams[i].tracker.last
        controls = []
        feet = []
        jets = self.jets.clone() if getattr(self, "lunar", False) and self.boosters else None
        if jets:
            self.predicted_forces = np.zeros((n, self.m.nv))
        for k in range(n):
            angles = tracker.act(self.window[i, k:])
            controls.append(angles)
            p.apply(angles)
            if jets:
                jets.advance(g, self.recovery)
                self.predicted_forces[k] = g.qfrc_applied
            mj.mj_step(self.m, g, nstep=self.substeps)
            feet.append(g.geom_xpos[[self.feet[i][1], self.feet[i][-1]]].copy())
        return np.asarray(controls), np.asarray(feet)

    def choose(self, i):
        now = self.d.time
        if self.swing[i] is not None:
            if now < self.swing[i].hit + 0.155:
                return
            self.swing[i] = None
        if now + 1e-8 < self.recheck[i]:
            return
        escape = self.intent[i] == "wall escape"
        shooting = self.intent[i] == "shoot"
        self.recheck[i] = now + (0.04 if shooting or escape else 0.06)
        p = self.players[i]
        b, v = self.d.qpos[-7:-5], self.d.qvel[-6:-4]
        pos = self.d.qpos[p.q0 : p.q0 + 2]
        rel = self.filtered[i] - v
        if hypot(*(b - pos - rel * clip((b - pos) @ rel / (rel @ rel + 1e-6), 0, 0.22))) > 0.66:
            return
        n = 11
        controls, feet = self.forecast(i, n)
        self.searches += 1
        aim = unit(self.aim[i] - b)
        side_axis = rotate(self.d, p)[:, 1]
        gap = 100
        option = None
        for j in range(2, n):
            t = (1 + j) * DT
            future = predict(b, v, t)
            toe = np.r_[future - aim * 0.136, 0.085]
            for k, side in enumerate([1, -1]):
                err = toe - feet[j, k]
                approach = feet[j, k] - feet[j - 1, k]
                cost = hypot(*err) + max(0.0, 0.003 - approach[:2] @ aim) + 0.05 * t
                if cost < gap:
                    gap = cost
                    option = (t, side, err, toe)
        if gap > (0.28 if shooting or escape else 0.238):
            return
        tau, side, err, toe = option
        lat = clip(err[:2] @ side_axis / 0.56, -0.20, 0.20)
        # The policy's nominal motor trajectory is shared across trials.
        # Execute only the winning residual, recomputing feedback on every live tick.
        choices = []
        batch = np.broadcast_to(self.d.ctrl, (7, n, self.m.nu)).copy()
        for power, latoff, dt in [
            (0.0, 0.0, 0.0),
            (0.7, 0.0, -0.02),
            (1.25, 0.0, 0.0),
            (1.4, -0.085, 0.0),
            (1.4, 0.085, 0.0),
            (1.62, 0.0, 0.035),
            (0.95, 0.0, 0.055),
        ]:
            motion = Swing(
                side,
                now + tau + dt,
                power * self.strength,
                (lat + latoff) if power else 0.0,
                0.042 if power else 0.0,
                toe,
            )
            t = now
            for step, ref in enumerate(controls):
                target = ref.copy()
                motion.blend(target, t)
                batch[len(choices), step, p.aids] = target
                for _ in range(self.substeps):
                    t += self.m.opt.timestep
            choices.append((motion, power))
        # Each trial begins with the same live state and solver warm start.
        mj.mj_getState(self.m, self.d, self.state, mj.mjtState.mjSTATE_FULLPHYSICS)
        control_spec = mj.mjtState.mjSTATE_CTRL
        if getattr(self, "lunar", False) and self.boosters:
            # Hold the nominal jet schedule fixed across candidates, like
            # the gait reference. Recompute from measured state in live play.
            pulse = np.broadcast_to(self.predicted_forces, (7, n, self.m.nv))
            batch = np.concatenate((batch, pulse), axis=2)
            control_spec = int(control_spec) | int(mj.mjtState.mjSTATE_QFRC_APPLIED)
        states, tips = self.simulations.rollout(
            self.arena,
            self.work,
            self.state,
            np.repeat(batch, self.substeps, axis=1),
            initial_warmstart=self.d.qacc_warmstart,
            control_spec=control_spec,
            chunk_size=1,
        )
        column = (i * 2 + int(side < 0)) * 3
        best = -1e9
        winner = None
        for j, (motion, power) in enumerate(choices):
            delta = tips[j, self.substeps - 1 :: self.substeps, column : column + 3] - toe
            closest = np.min(np.sum(delta**2, axis=1))
            # Full physics state holds time, qpos, qvel and no activation states.
            vel = states[j, -1, -6:-4]
            sideways = abs(aim[0] * vel[1] - aim[1] * vel[0])
            tilt = np.sum(states[j, -1, 1 + p.q0 + 4 : 1 + p.q0 + 6] ** 2)
            score = (
                vel @ aim - 0.87 * sideways - 3.0 * np.sqrt(closest) - 5.0 * tilt - 0.046 * power**2
            )
            if escape:
                # Compare actual solver outcomes, including rebounds.
                x, y = states[j, -1, 73:75]
                score += 2.8 * min(0.75, 7.65 - abs(x), 5.25 - abs(y))
            if shooting:
                # Reward a projected crossing between the posts after contact.
                origin = states[j, -1, 73:75]
                vx = vel[0] * (1 - 2 * i)
                if vx > 0.35:
                    dt = (self.aim[i, 0] - origin[0]) / vel[0]
                    miss = abs(origin[1] + dt * vel[1])
                    if 0 <= dt < 3:
                        # Prefer a reachable shot between the posts over a
                        # harder deflection that will cross outside the net.
                        speed = hypot(*vel)
                        reach = clip((speed - 0.86 * dt) / 0.85, 0, 1)
                        z = states[j, -1, 75] + dt * states[j, -1, -4]
                        z += 0.5 * self.m.opt.gravity[2] * dt**2
                        margin = min(1.24 - miss, 1.59 - z)
                        score -= 0.72 * max(0.0, vel @ aim - 4.2)
                        score += 1.85 * reach * clip(0.94 + 1.6 * margin, -0.85, 1.75)
            self.rollouts += 1
            if not power:
                baseline = score
            if score > best:
                best = score
                winner = motion
        if winner.power and best > baseline + 0.035:
            self.swing[i] = winner
            self.log.append(
                dict(
                    t=round(now, 4),
                    player=TEAMS[i] if self.two_way else ROLES[i],
                    **({"role": self.roles[i]} if self.two_way else {}),
                    foot="left" if side > 0 else "right",
                    t_hit=round(winner.hit, 4),
                    power=round(winner.power, 3),
                    toe=toe.tolist(),
                    expected_score=round(float(best), 4),
                )
            )
        self.candidates.append(
            [
                round(now, 3),
                i,
                round(gap, 4),
                side,
                round(tau, 3),
                round(best, 3),
                round(baseline, 3),
            ]
        )

    def control(self):
        self.prepare()
        self.actuate()

    def prepare(self):
        for i in range(2):
            self.steer(i)

    def actuate(self):
        self.window = np.array(
            [s.advance(self.last[i, :2], self.faces[i]) for i, s in enumerate(self.streams)]
        )
        # Pitch and roll the desired reference toward the velocity error.
        # The torque policy must still find a viable supporting foot.
        for i, x in enumerate(self.window if self.use_lean else []):
            err = self.last[i, :2] - self.filtered[i]
            a = err * 0.11
            a *= min((0.10 * min(self.nframe / 35, 1.0)) / max(hypot(*a), 1e-6), 1.0)
            self.lean[i] += 0.15 * (a - self.lean[i])
            lx, ly = self.lean[i] * 0.5
            w, u, v, z = x[:, 3:7].T.copy()
            x[:, 3:7] = np.array(
                [w + ly * u - lx * v, u - ly * w + lx * z, v + lx * w + ly * z, z - ly * v - lx * u]
            ).T
            x[:, 3:7] /= np.linalg.norm(x[:, 3:7], axis=1, keepdims=True)
        self.hist.append(self.window[:, 0].copy())
        for i in range(2):
            self.choose(i)
        for i, p in enumerate(self.players):
            if self.two_way and self.recovery[i]:
                # MatchBrain applies the get-up actor to this robot instead.
                continue
            angles = self.streams[i].action(self.window[i])
            swing = self.swing[i]
            if swing:
                swing.blend(angles, self.d.time)
                self.intent[i] = "strike" if self.d.time < swing.hit + 0.03 else "recover"
            p.apply(angles)
        self.nframe += 1
