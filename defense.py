"""The defending player's independent short-horizon, multi-scenario route search.

A ball-only MuJoCo world handles rolling resistance, flight, caroms and goal
geometry. A reduced-order locomotion model integrates seven possible defender
paths against each scenario. It estimates body travel only. The actual robot,
including every touch, is still controlled through the full torque model.
"""

from math import hypot
import numpy as np
from athletic import Athletic
from ball_paths import BallPaths
from lunar import select_gravity, DescentJets
from continuity import Continuity
from drag_back import DragBack
from cycle_stream import Cyclic
from planner import clip, predict, unit

H = 24
TIME = np.arange(H + 1) * 0.05
GOAL = np.array([7.5, 0.0])
NAMES = ("Press", "Cut off", "Intercept", "Screen", "Cover left", "Cover right", "Recover")


def norm(vec):
    return np.sqrt(np.sum(vec * vec, axis=-1))


def live_paths(paths, continuous=False):
    """In continuous play keep a carom live, including beyond the painted lines."""
    x, y, z = np.abs(paths).transpose(2, 0, 1)
    if continuous:
        out = (
            ((x >= 7.61) & (y <= 1.35) & (z <= 1.70))
            | (y > 5.6)
            | (x > 8.55)
            | ((x > 8.05) & ((y > 1.5) | (z > 1.85)))
        )
    else:
        out = (x >= 7.61) | (y >= 5.21)
    crossed = np.maximum.accumulate(out, axis=1)
    for row in np.flatnonzero(crossed[:, -1]):
        stop = np.argmax(out[row])
        paths[row, stop + 1 :] = paths[row, stop]
    return ~crossed


def routes(pos, velocity, targets, speed, heading):
    """Integrate a lagged velocity servo with finite acceleration and braking."""
    count = len(targets)
    x = np.empty((H + 1, count, 2))
    x[0] = pos
    v = np.broadcast_to(velocity, (count, 2)).copy()
    start = targets - pos
    startdist = norm(start)
    angle = (start @ heading) / np.maximum(0.03, startdist)
    # A backward step or a turn costs time. This first-step penalty relaxes
    # after a pivot. Delay also approximates the motor/tracker response.
    pivot = np.clip((1.0 - angle) * 0.18, 0.0, 0.35)
    for k in range(H):
        error = targets - x[k]
        cap = speed * (1.0 - 0.45 * np.maximum(pivot - k * 0.05, 0.0) / 0.35)
        wish = error * np.minimum(2.65, cap / np.maximum(norm(error), 0.001))[:, None]
        dv = (wish - v) * 0.20
        dv *= np.minimum(1.0, 0.255 / np.maximum(norm(dv), 0.0001))[:, None]
        if k < 2:
            dv *= 0.18
        x[k + 1] = x[k] + 0.05 * (v + 0.5 * dv)
        v += dv
    return x.transpose(1, 0, 2)


class Defense:
    def __init__(self):
        self.world = BallPaths()
        self.history = []
        self.last = -1
        self.target = None
        self.old_v = np.zeros(2)
        self.next = 0
        self.weights = None

    def project(self, d, a, av, rotation=1):
        # Use a +X home goal for both players. Rotation is its own inverse.
        # BallPaths expects the unchanged live state and world-frame kicks.
        b, v = rotation * d.qpos[-7:-5], rotation * d.qvel[-6:-4]
        gap = hypot(*(a - b))
        closing = (av - v) @ unit(b - a)
        delay = clip((gap - 0.33) / max(0.85, closing), 0.0, 1.15)
        # Three hypotheses condition the model on a strike toward different
        # parts of the opening. No hypothetical impulse enters the game.
        point = b + v * delay
        aim_y = np.array([-1.13, 0.0, 1.13])
        targets = np.column_stack((np.full(3, 7.5), aim_y))
        launch = targets - point
        speed = clip(3.7 + 0.89 * hypot(*av), 3.8, 6.8)
        launch *= speed / np.maximum(0.05, norm(launch))[:, None]
        kicks = [None] + [(delay, float(vx), float(vy), 0.50) for vx, vy in rotation * launch]
        paths = self.world.project(d, kicks, steps=H)
        paths[:, :, :2] *= rotation
        # A shot is less plausible when the ball is already travelling fast,
        # the attacker cannot catch up, or is on the wrong side of the ball.
        chance = (
            0.83 * clip((2.45 - gap) / 1.6, 0.0, 1.0) * clip((3.0 - hypot(*v)) / 2.35, 0.0, 1.0)
        )
        chance *= clip((b[0] - a[0] + 0.39) * 2.0, 0.08, 1.0)
        if delay > 0.98:
            chance = 0.0
        line = unit(0.62 * unit(b - a) + 0.38 * unit(av))
        alignment = (launch @ line) / speed
        likelihood = np.exp((alignment - 1.0) * 5.0) * np.array([1.0, 1.16, 1.0])
        weights = np.r_[1.0 - chance, chance * likelihood / likelihood.sum()]
        return paths, weights, delay

    def search(self, brain):
        d = brain.d
        i = 1 - brain.attacker
        rotation = 2 * i - 1
        a, p = (rotation * d.qpos[36 * j : 36 * j + 2] for j in (1 - i, i))
        av, vel = rotation * brain.filtered[[1 - i, i]]
        b = rotation * d.qpos[-7:-5]
        speed = brain.pace * (0.635 + 0.19 * brain.press)
        paths, weights, delay = self.project(d, a, av, rotation)
        active = live_paths(paths, brain.two_way)
        raw = paths[0, :, :2]
        eta = clip((hypot(*(p - b)) - 0.20) / max(1.0, speed) + 0.22, 0.18, 1.10)
        spot = raw[round(eta * 20)]
        safe = unit(GOAL - spot)
        side = np.array([-safe[1], safe[0]])
        # Keep one foot on a clearance line. If beaten, recover across the
        # goal-side shoulder. The other options span lanes on both sides.
        sign = 1 if (p - spot) @ side > 0 else -1
        press = spot + 0.085 * safe + sign * 0.060 * side
        middle = spot + safe * clip(hypot(*(GOAL - spot)) * 0.32, 0.37, 1.6)
        near = raw[7] + 0.46 * unit(GOAL - raw[7])
        far = raw[20] + 0.86 * unit(GOAL - raw[20])
        depth = clip((p - spot) @ safe, 0.48, 1.48)
        left = spot + depth * unit(np.array([7.5, 1.26]) - spot) + 0.25 * side
        right = spot + depth * unit(np.array([7.5, -1.26]) - spot) - 0.25 * side
        recover = spot + safe * min(0.78 * hypot(*(GOAL - spot)), 2.6)
        if (p - spot) @ safe < -0.07:
            near = spot + 0.39 * safe + sign * 0.47 * side
            far = spot + 0.50 * safe - sign * 0.47 * side
        if abs(spot[1]) > 4.7:
            press[1] = spot[1] * 0.971
        targets = np.clip(
            np.array([press, near, far, middle, left, right, recover]), [-7.25, -4.98], [7.25, 4.98]
        )
        yaw = brain.streams[i].heading
        heading = rotation * np.array([np.cos(yaw), np.sin(yaw)])
        names = list(NAMES)
        release = brain.release(i)
        if release is not None:
            targets[6] = np.clip(rotation * release[0], [-7.25, -4.98], [7.25, 4.98])
            names[6] = "Release"
        self.names = names
        tracks = routes(p, vel, targets, speed, heading)
        # [route, scenario, time] clearance to a playable contact. A leg
        # covers low shots, whereas a high ball must hit the torso to block.
        xy = paths[:, :, :2]
        delta = tracks[:, None, :, :] - xy[None, :, :, :]
        z = paths[:, :, 2]
        miss = np.hypot(norm(delta), np.maximum(z[None, :, :] - 0.72, 0.0))
        valid = (TIME[None, :] >= 0.12) & active
        same = miss + 0.23 * TIME[None, None, :] + (~valid[None, :, :]) * 6.0
        min_gap = same.min(axis=2)
        block = np.exp(-0.5 * (miss / 0.285) ** 2) * valid[None, :, :]
        block *= 1.0 - 0.22 * TIME[None, None, :]
        protection = (1.3 * block.max(axis=2) - 0.68 * np.minimum(min_gap, 2.0)) @ weights
        # Keep a moving runner between ball and goal. Screen even before
        # likely kicks, and give the charging attacker room to brake.
        axis = GOAL - raw
        axis /= np.maximum(norm(axis), 0.03)[:, None]
        rel = tracks - raw
        along = np.sum(rel * axis, axis=-1)
        lateral = np.abs(rel[:, :, 0] * axis[:, 1] - rel[:, :, 1] * axis[:, 0])
        lane_cost = np.mean((0.57 * lateral + 1.20 * np.maximum(0.07 - along, 0))[:, 7:], axis=1)
        enemy = a + np.minimum(TIME, 0.52)[:, None] * av
        risky = np.maximum(0.63 - norm(tracks - enemy), 0.0)[:, 4:].max(axis=1)
        # Favour a ball-winning clearance over indefinitely screening a
        # stationary ball. Preserve the lead foot through small score changes.
        score = protection - 0.70 * lane_cost - 1.13 * risky - 0.27 * norm(tracks[:, -1] - raw[-1])
        # When the attacker has a run-up, screen a stride in front of it instead
        # of charging into a crossing tackle. Re-evaluate after impact.
        if (
            a[0] < b[0] - 0.08
            and hypot(*(b - a)) < 3.9
            and hypot(*d.qvel[-6:-4]) < 1.0
            and p[0] > b[0] + 0.40
            and brain.nframe < 145
        ):
            brake = p + vel * 0.33
            target_depth = 0.77 + 0.12 * max(0.0, hypot(*av) - 1.0)
            shade = (targets - spot) @ safe
            score -= 0.83 * np.abs(shade - target_depth)
            score -= (
                0.32 * np.maximum(0.0, 0.8 - (brake - spot) @ safe) * np.maximum(0.0, 0.8 - shade)
            )
        if release is not None:
            # Break a stationary tie by moving across the ball. A direct
            # charge is still penalized if the opponent is in its path.
            score[6] += 0.76
        if self.last >= 0:
            score[self.last] += 0.065
        best = int(np.argmax(score))
        self.last = best
        # Restore all motion and forecasts to the observed world for the
        # controller, live viewer and controls-only replay audit.
        targets *= rotation
        tracks *= rotation
        paths[:, :, :2] *= rotation
        self.target = targets[best].copy()
        self.old_v = d.qvel[-6:-4].copy()
        self.next = brain.nframe + 10
        self.weights = weights
        self.history.append(
            dict(
                t=round(d.time, 4),
                choice=names[best],
                defender=i,
                index=best,
                targets=targets.round(4).tolist(),
                routes=tracks.round(4).tolist(),
                ball_paths=paths.round(4).tolist(),
                weights=weights.round(4).tolist(),
                scores=score.round(5).tolist(),
                shot_delay=round(delay, 3),
            )
        )

    def decision(self, brain):
        d = brain.d
        if brain.nframe >= self.next or hypot(*(d.qvel[-6:-4] - self.old_v)) > 0.85:
            self.search(brain)
        target = self.target.copy()
        offset = 36 * (1 - brain.attacker)
        pos = d.qpos[offset : offset + 2]
        ball = d.qpos[-7:-5]
        face = unit(0.80 * unit(ball - pos) + 0.20 * unit(target - pos))
        return target, face, self.names[self.last], brain.pace * (0.635 + 0.19 * brain.press)


def shooting_lane(i, point, pos, opponent, opponent_speed, lane, previous=None):
    """Score the width and approach angle of five possible goal entries.

    Predict the defender's lateral movement at the likely crossing of the
    shot ray. Distance is measured to the finite ball-to-goal segment. A
    beaten defender should not be interpreted as blocking the goal.
    """
    sign = 1 - 2 * i
    lead = point - pos
    attack = unit(lead)
    rel = opponent - point
    best = None
    for y in (0.0, 0.56, -0.56, 1.08, -1.08):
        y *= sign * lane
        delta = np.array([7.5 * sign, y]) - point
        length = max(hypot(*delta), 1e-6)
        ray = delta / length
        future = rel + opponent_speed * clip((rel @ ray) / 4.3, 0.0, 0.32)
        along = clip(future @ ray, 0.0, length)
        clearance = hypot(*(future - along * ray))
        alignment = attack @ ray
        value = (
            1.48 * min(clearance, 0.72)
            + 0.76 * alignment
            - 0.13 * abs(y)
            - 0.06 * length
            + (0.095 if previous == y else 0.0)
        )
        if best is None or value > best[0]:
            best = (value, y, ray, clearance, alignment)
    return best[1:]


class MatchBrain(Athletic):
    pitch_width_limit = 4.98

    def __init__(self, *args, adaptive=True, two_way=True, attacker=0, lunar=False, boosters=True, **kwargs):
        super().__init__(*args, online=False, **kwargs)
        self.two_way = bool(two_way and adaptive)
        self.continuity = Continuity(self.m, self.d, self.players) if self.two_way else None
        self.recovery = self.continuity.stage if self.two_way else [None, None]
        self.attacker = attacker if self.two_way else 0
        if self.two_way:
            self.sides = [self.lane, self.lane]
        self.hold_since = self.challenge = 0
        self.scored = False
        self.wall = None
        self.last_wall = [None, None]
        self.drag = None
        self.next_drag = 0
        self.turnovers = []
        self.defender_searches = 0
        self.attack_ticks = [0, 0]
        self.defense = Defense() if adaptive else None
        self.mark = np.zeros(2)
        self.last_move = 0.0
        self.take_at = None
        self.taker = attacker
        self.reached = False
        self.shot_y = [None, None]
        self.finish_to = [-1, -1]
        self.finish_from = np.zeros((2, 2))
        self.finish_side = [0, 0]
        self.gravity_changes = []
        self.boosters = boosters
        self.jets = DescentJets(self.m)
        self._gravity(lunar)

    def _gravity(self, enabled):
        self.lunar = enabled
        select_gravity(self.m, enabled)
        if self.continuity:
            self.continuity.gravity_changed()
        select_gravity(self.arena, enabled)
        if self.defense:
            select_gravity(self.defense.world.model, enabled)
        self.jets.reset()

    def set_lunar(self, enabled, boosters=None, *, replan=True):
        """Apply an edit at a controller boundary without advancing the clock."""
        if boosters is None:
            boosters = self.boosters
        if self.lunar != enabled or self.boosters != boosters:
            self.boosters = boosters
            self._gravity(enabled)
            self.d.qfrc_applied[2] = self.d.qfrc_applied[37] = 0.0
            self.gravity_changes.append(dict(t=round(self.d.time, 4), lunar=enabled, boosters=boosters))
        if self.defense:
            if replan:
                self._refresh_plan()
            else:
                self.replan_ball()

    @property
    def roles(self):
        return ["Defend", "Attack"] if self.attacker else ["Attack", "Defend"]

    def _board_plan(self):
        """Elect one available runner near a rail. The plan never writes to physics."""
        b, v = self.d.qpos[-7:-5], self.d.qvel[-6:-4]
        dx = 7.65 - abs(b[0]) if abs(b[1]) > 1.54 else np.inf
        dy = 5.25 - abs(b[1])
        old = self.wall
        if (
            self.scored or self.d.qpos[-5] > 0.34
            or min(dx, dy) > (0.69 if old else 0.51)
            or hypot(*v) > (1.65 if old else 1.22)
        ):
            return None
        axis = int(dy <= dx)
        normal = np.zeros(2)
        normal[axis] = -np.sign(b[axis])
        if v @ normal > 0.55:
            return None
        pos = (self.d.qpos[:2], self.d.qpos[36:38])
        dist = [np.inf if self.recovery[j] else hypot(*(p - b)) for j, p in enumerate(pos)]
        owner = old["owner"] if old else self.attacker
        if dist[owner] > dist[1 - owner] + (1.05 if old else 0.12):
            owner = 1 - owner
        if not np.isfinite(dist[owner]):
            return None
        if (
            old and old["owner"] == owner and normal @ old["normal"] > 0
            and hypot(*(old["start"] - b)) < 0.65
        ):
            if old["arrived"] is None and dist[owner] < 0.82:
                old["arrived"] = self.d.time
            return old
        cross = 1 - axis
        corner = (dx if axis else dy) < 0.82
        desired = 1 - 2 * owner if axis else -np.sign(b[1])
        tangent = np.zeros(2)
        if corner:
            tangent[cross] = -np.sign(b[cross])
        else:
            tangent[cross] = np.sign(b[cross] - pos[owner][cross] + 0.44 * desired) or desired
        return dict(owner=owner, start=b.copy(), normal=normal, tangent=tangent,
                    corner=corner, arrived=self.d.time if dist[owner] < 0.82 else None)

    def _board_move(self, i):
        plan = self.wall
        b, v = self.d.qpos[-7:-5], self.d.qvel[-6:-4]
        p = self.d.qpos[36 * i : 36 * i + 2]
        toward = unit(b - p)
        normal = plan["normal"]
        if i != plan["owner"]:
            goal_side = unit((2 * i - 1) * GOAL - b)
            return b + 1.42 * normal + 0.94 * goal_side, toward, "wall screen", 2.55
        wait = self.d.time - plan["arrived"] if plan["arrived"] is not None else 0.0
        attempt, phase = divmod(wait, 2.1 if self.lunar else 1.55)
        lane = plan["tangent"]
        if attempt % 2 and not plan["corner"]:
            lane = -lane
        ray = unit((0.84 if plan["corner"] else 0.66) * normal + 0.78 * lane)
        distance = hypot(*(p - b))
        ahead = b + clip((distance - 0.28) / 2.2, 0.03, 0.31) * v
        self.aim[i] = b + 2.7 * ray
        if attempt and phase < 0.48:
            return ahead + 0.62 * normal - 0.50 * lane, toward, "wall setup", 1.92
        if wait < 0.45 and distance > 0.87 and (p - b) @ normal > 0.55 and not plan["corner"]:
            return ahead + 0.26 * normal - 0.40 * lane, toward, "wall setup", 2.72
        dest = ahead + 0.24 * toward + 0.135 * lane - 0.13 * normal
        return dest, unit(0.45 * toward + 0.55 * ray), "wall escape", 2.42

    def assign(self):
        """Require a sustained advantage. A shot at home calls for a save."""
        q, v = self.d.qpos, self.d.qvel
        ball, speed = q[-7:-5], v[-6:-4]
        challenger = 1 - self.attacker
        self.wall = self._board_plan()
        if self.wall:
            # Act immediately, but preserve the native replay's minimum role
            # hold. A close defender can make a clearance before a turnover.
            self.challenge = 0
            self.finish_to[:] = [-1, -1]
            self.shot_y[:] = [None, None]
            if self.wall["owner"] != self.attacker and self.nframe - self.hold_since >= 26:
                self._switch_roles(challenger)
            return
        if (
            self.scored
            or self.nframe - self.hold_since < 22
            or self.recovery[challenger]
            or (not self.recovery[self.attacker] and (1 - 2 * challenger) * speed[0] < -0.95)
        ):
            self.challenge = 0
            return
        future = ball + 0.18 * speed

        def merit(i):
            pos = q[36 * i : 36 * i + 2]
            vel = v[35 * i : 35 * i + 2]
            delta = ball - pos
            sign = 1 - 2 * i
            return (
                -hypot(*(future - pos))
                + 0.26 * clip(sign * delta[0] / max(0.1, hypot(*delta)), -1, 1)
                + 0.14 * clip(vel @ unit(delta), -2, 2)
                + 0.48 * clip(sign * speed[0], -2, 2)
            )

        lead = merit(challenger) - merit(self.attacker)
        self.challenge = self.challenge + 1 if self.recovery[self.attacker] or lead > 0.38 else 0
        if self.challenge < 5:
            return
        self.challenge = 0
        self._switch_roles(challenger)

    def _switch_roles(self, challenger):
        self.hold_since = self.nframe
        self.attacker = challenger
        self.finish_to[:] = [-1, -1]
        self.shot_y[:] = [None, None]
        self.turnovers.append(dict(t=round(self.d.time, 4), attacker=challenger))
        # Invalidate both the old runner's waypoint and its hysteresis bonus.
        self.defense.last = -1
        self.defense.next = self.nframe

    def replan_ball(self):
        """Invalidate a stale swing and route immediately after a ball edit."""
        self.wall = None
        self.drag = None
        self.swing[:] = [None, None]
        self.finish_to[:] = [-1, -1]
        self.shot_y[:] = [None, None]
        self.recheck[:] = self.d.time
        self.mark = self.d.qpos[-7:-5].copy()
        self.reached = False
        self.last_move = self.d.time
        self.challenge = 0
        self.defense.last = -1
        self.defense.next = self.nframe

    def place_ball(self, x, y):
        """Replace the pending plan without advancing gait or elapsed time."""
        if self.scored or not self.continuity or not self.continuity.place(x, y):
            return False
        self._refresh_plan()
        return True

    def _refresh_plan(self):
        self.replan_ball()
        if self.two_way:
            self.wall = self._board_plan()
        history = self.defense.history
        if history and history[-1]["t"] == round(self.d.time, 4):
            history.pop()
        for i in range(2):
            self.steer(i)

    def post_step(self):
        old = self.recovery.copy()
        self.continuity.advance(self.scored)
        if self.drag and (self.scored or self.recovery[self.drag.player]):
            self.drag = None
        if self.continuity.returned:
            self.replan_ball()
        for i, stage in enumerate(self.recovery):
            if old[i] == stage:
                continue
            self.swing[i] = None
            self.finish_to[i] = -1
            self.shot_y[i] = None
            self.defense.next = self.nframe
            if stage is None:
                # The tracker, gait phase and velocity filter all contain
                # history of the fall. Reinitialize just this player's state.
                self.filtered[i] = self.lean[i] = 0
                self.streams[i] = Cyclic(self.m, self.players[i])
                self.recheck[i] = self.d.time

    def choose(self, i):
        if self.recovery[i] or (self.drag and self.drag.player == i):
            return
        if self.two_way:
            wall_mode = self.intent[i] if self.wall else None
            if self.last_wall[i] != wall_mode:
                self.last_wall[i] = wall_mode
                self.swing[i] = None
                self.recheck[i] = self.d.time
            if wall_mode and wall_mode != "wall escape":
                return
        before = len(self.candidates)
        super().choose(i)
        if i != self.attacker:
            self.defender_searches += len(self.candidates) - before

    def prepare(self):
        if self.two_way:
            self.assign()
            # Both players see the same velocity sample, independent of order.
            for i, p in enumerate(self.players):
                self.filtered[i] += 0.18 * (self.d.qvel[p.v0 : p.v0 + 2] - self.filtered[i])
        self.attack_ticks[self.attacker] += 1
        super().prepare()
        if self.two_way:
            if self.drag and not self.drag.valid(self):
                self.drag = None
            if not self.drag and self.nframe >= self.next_drag:
                self.drag = DragBack.plan(self)
            if self.drag:
                i = self.drag.player
                self.intent[i] = "drag-back"
                self.last[i, :2] = 0
                self.faces[i] = self.drag.face
                self.finish_to[i] = -1

    def actuate(self):
        super().actuate()
        if self.drag:
            self.drag.apply(self)
        for i, stage in enumerate(self.recovery):
            if stage:
                self.intent[i] = stage
                self.continuity.getup[i].apply()

    def finish(self, i):
        """Commit the landing stride through an open shot, including follow-through."""
        b, speed = self.d.qpos[-7:-5], self.d.qvel[-6:-4]
        pos = self.d.qpos[36 * i : 36 * i + 2]
        opp = self.d.qpos[36 * (1 - i) : 36 * (1 - i) + 2]
        distance = hypot(*(b - pos))
        # Select the lane early enough to steer the final two Park strides.
        radius = 1.65 if self.lunar else 2.10
        if distance > radius or self.d.qpos[-5] > 0.42 or (1 - 2 * i) * b[0] > 7.49:
            self.finish_to[i] = -1
            self.shot_y[i] = None
            return None
        # Re-aim at most 380 ms ahead. Longer projections oversteer a
        # moving ball on the final stride.
        eta = clip((distance - 0.23) / 2.35, 0.04, 0.38)
        point = predict(b, speed, eta)
        locked = self.nframe < self.finish_to[i] and hypot(*(b - self.finish_from[i])) < 0.40
        if locked:
            shot = unit(np.array([7.5 * (1 - 2 * i), self.shot_y[i]]) - point)
        else:
            y, shot, free, aligned = shooting_lane(
                i, point, pos, opp, self.filtered[1 - i], self.lane, self.shot_y[i]
            )
            self.shot_y[i] = y
            self.aim[i] = [7.5 * (1 - 2 * i), y]
            clearance, facing = (0.38, 0.42) if self.lunar else (0.31, 0.40)
            if free < clearance or aligned < facing:
                return None
            cross = (point - pos) @ np.array([-shot[1], shot[0]])
            if abs(cross) > 0.39 and distance < 1.1:
                return None
            self.finish_side[i] = np.sign(cross) if abs(cross) > 0.045 else self.sides[i]
            if distance < 0.73:
                self.finish_to[i] = self.nframe + 11
                self.finish_from[i] = b
        self.aim[i] = [7.5 * (1 - 2 * i), self.shot_y[i]]
        lateral = np.array([-shot[1], shot[0]])
        # Line up behind the ball, then move the target through it in the
        # final metre. Longer lunar flight needs an earlier commitment.
        width, align = 0.075, 0.60
        if self.lunar:
            lead = clip(0.30 - 0.21 * distance, 0.01, 0.23)
        else:
            lead = clip(0.42 - 0.42 * distance, -0.28, 0.24)
        target = point + lead * shot - width * self.finish_side[i] * lateral
        face = unit(align * shot + (1 - align) * unit(point - pos))
        return target, face, "shoot", min(self.pace, 2.5)

    def tactics(self, i, dest, face, mode, limit):
        b = self.d.qpos[-7:-5]
        if hypot(*(b - self.mark)) > 0.18 or np.linalg.norm(self.d.qvel[-6:-4]) > 0.37:
            self.mark = b.copy()
            self.last_move = self.d.time
        # Give the runners time to reach a stationary kickoff or placement.
        if self.two_way and self.lunar and not self.reached:
            self.reached = any(hypot(*(self.d.qpos[j:j + 2] - b)) <= 0.8 for j in (0, 36))
            if not self.reached:
                self.last_move = self.d.time
        if i != self.attacker and self.defense is not None:
            dest, face, mode, limit = self.defense.decision(self)
        if self.wall:
            return self._board_move(i)
        wait = self.d.time - self.last_move
        if self.two_way and i == self.attacker and not self.scored and not self.recovery[i]:
            attempt = self.finish(i)
            if attempt and (wait < 2.0 or self.d.time < 2.9):
                return attempt
        if self.two_way and wait > 1.25 and self.d.time > 2.9 and not self.scored:
            # On a pinned ball, follow through instead of handing off by
            # timer while the nearer player is still making the approach.
            cycle = 0 if self.lunar else int((wait - 1.25) // 2.1)
            phase = wait - 1.25 - 2.1 * cycle
            taker = (self.attacker + cycle) % 2
            if self.lunar and wait > 3.35:
                distances = [hypot(*(self.d.qpos[j:j + 2] - b)) for j in (0, 36)]
                if self.take_at != self.last_move:
                    self.taker = int(distances[0] >= distances[1])
                    self.take_at = self.last_move
                j = self.taker
                if not self.recovery[1-j] and (self.recovery[j] or distances[j] > distances[1-j] + 1.05):
                    self.taker = 1-j
                taker = self.taker
            if self.recovery[taker]:
                taker = 1 - taker
            pos = self.d.qpos[36 * i : 36 * i + 2]
            normal = np.clip(b, [-6.6, -4.25], [6.6, 4.25]) - b
            inward = unit(normal) if hypot(*normal) > 0.05 else np.array([2 * taker - 1, 0])
            tangent = np.array([-inward[1], inward[0]]) * (1 - 2 * ((cycle // 2) % 2))
            if i != taker:
                return b + 1.65 * inward - 0.88 * tangent, unit(b - pos), "make room", 1.55
            if phase < 0.78:
                return b + 0.74 * inward + 0.34 * tangent, unit(b - pos), "run-up", 1.55
            approach = unit(b - pos)
            return b + 0.24 * approach, approach, "unpin", 1.95
        if i != self.attacker and self.defense is not None:
            return dest, face, mode, limit
        alternate = self.release(i)
        return (*alternate, "release", limit) if alternate else (dest, face, mode, limit)

    def release(self, i):
        b = self.d.qpos[-7:-5]
        # When play gets pinned, try a short lateral run into the free side of
        # the ball. The normal separation/braking and strike search still run.
        if self.d.time > 2.9 and self.d.time - self.last_move > 0.87:
            p = self.d.qpos[36 * i : 36 * i + 2]
            opp = self.d.qpos[36 * (1 - i) : 36 * (1 - i) + 2]
            if hypot(*(p - b)) < 1.25:
                touch = unit(b - p)
                outward = unit(b - opp)
                if hypot(*(opp - b)) < 0.50 and hypot(*(p - b)) > 0.48:
                    flank = np.array([-touch[1], touch[0]])
                    dest = b + 0.43 * self.lane * flank
                else:
                    dest = b + 0.19 * touch - 0.04 * outward
                return dest, touch
        return None
