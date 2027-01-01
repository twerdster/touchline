"""Low-gravity match dynamics. All distances are in metres and time is in seconds."""

from copy import copy

EARTH = 9.81
MOON = 1.62
MAX_ACCEL = 36.0
HEIGHT, SPEED, APEX, LANDING = 0.79, 0.14, 0.84, 0.95
PULSE = 3  # Three 20 ms controller ticks, then at least 60 ms off.
COOLDOWN = 3


def select_gravity(model, enabled):
    model.opt.gravity[2] = -MOON if enabled else -EARTH


class DescentJets:
    """Apply a brief, bounded world-down force at a free pelvis.

    A matched pair of thrusters cancels the moment around the pelvis. The first
    three coordinates of a MuJoCo free joint are world-frame translations, so a
    generalized force at +2 is just the resultant vertical force in newtons.
    Neither the ball nor the players' rotations are actuated by this controller.
    """

    def __init__(self, model):
        self.mass = tuple(float(model.body_subtreemass[j]) for j in (1, 31))
        self.reset()

    def reset(self):
        self.remaining = [0, 0]
        self.cooldown = [0, 0]
        self.level = [0.0, 0.0]

    def clone(self):
        branch = copy(self)
        branch.remaining = self.remaining.copy()
        branch.cooldown = self.cooldown.copy()
        branch.level = self.level.copy()
        return branch

    def advance(self, data, recovery):
        for i in range(2):
            j = 35 * i + 2
            z, vz = float(data.qpos[36 * i + 2]), float(data.qvel[j])
            if recovery[i]:
                self.remaining[i] = self.cooldown[i] = 0
            elif self.cooldown[i]:
                self.cooldown[i] -= 1
            elif not self.remaining[i]:
                # The pelvis travels around 0.76 m during normal running.
                # Permit short hops. Brake only a rise projected to go high.
                if z > HEIGHT and vz > SPEED and z + vz * vz / (2 * MOON) > APEX:
                    self.remaining[i] = PULSE
                    brake = (vz + LANDING) / (PULSE * 0.02) - MOON
                    self.level[i] = max(4.0, min(MAX_ACCEL, brake)) / MAX_ACCEL
            if self.remaining[i]:
                if vz < -0.6:
                    self.remaining[i] = 0
                    self.level[i] = 0.0
                else:
                    self.remaining[i] -= 1
                if not self.remaining[i]:
                    self.cooldown[i] = COOLDOWN
            else:
                self.level[i] = 0.0
            data.qfrc_applied[j] = -self.mass[i] * (self.level[i] * MAX_ACCEL)
