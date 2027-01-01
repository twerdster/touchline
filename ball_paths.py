"""Short ball-only MuJoCo forecasts for Blue's defensive route search.

There are no robots in this private world. A proposed shot sets the post-impact
velocity only in its own forecast. All live contacts still come from engine.py.
"""

from __future__ import annotations

import xml.etree.ElementTree as ET

import mujoco as mj
from mujoco.rollout import Rollout
import numpy as np

import engine


def ball_xml():
    """Match the live integrator, pitch, shell inertia and explicit turf pair."""
    arena = ET.Element("mujoco", model="Defensive ball predictor")
    option = ET.parse(engine._ASSETS / "g1.xml").getroot().find("option")
    option.set("cone", "elliptic")
    option.set("iterations", "60")
    arena.append(option)
    world = ET.SubElement(arena, "worldbody")
    engine._pitch(world)
    ball = ET.SubElement(world, "body", name="ball", pos="0 0 0.11")
    ET.SubElement(ball, "freejoint", name="ball_joint")
    inertia = 2 / 3 * 0.43 * 0.11**2
    ET.SubElement(
        ball, "inertial", pos="0 0 0", mass="0.43", diaginertia=" ".join([str(inertia)] * 3)
    )
    engine._geom(
        ball,
        "ball",
        "sphere",
        size=0.11,
        priority=3,
        contype=2,
        conaffinity=1,
        solref=(0.012, 0.43),
        friction=(0.58, 0.002, 0.0001),
        condim=3,
    )
    ET.SubElement(
        ET.SubElement(arena, "contact"),
        "pair",
        geom1="floor",
        geom2="ball",
        condim="6",
        friction=".52 .52 .004 .008 .008",
        solref=".030 .20",
        solimp=".50 .95 .004",
    )
    return ET.tostring(arena, encoding="unicode")


def _ball_arena():
    return mj.MjModel.from_xml_string(ball_xml())


class BallPaths:
    """Reuse one small arena and worker pool across successive replans."""

    dt = 0.05

    def __init__(self):
        self.model = _ball_arena()
        self._sub = round(self.dt / self.model.opt.timestep)
        self._radius = self.model.geom("ball").size[0]
        self._pool = Rollout(nthread=4)
        self._work = [mj.MjData(self.model) for _ in range(4)]

    def project(self, d, kicks, steps=24):
        """Return [scenario, steps+1, XYZ] at 50 ms intervals from live state d.

        Each entry in kicks is None (undisturbed flight/roll) or a tuple
        (delay_seconds, vx, vy, vz) with desired world-frame velocity in m/s.
        A branch shares the undisturbed path until its 5 ms shot substep.
        """
        if not isinstance(steps, (int, np.integer)) or steps < 0:
            raise ValueError("steps must be a nonnegative integer")
        n = steps * self._sub
        kicks = list(kicks)
        out = np.empty((len(kicks), steps + 1, 3))
        if not kicks:
            return out
        if not n:
            out[:, 0] = d.qpos[-7:-4]
            return out
        # MuJoCo FULLPHYSICS for a free sphere: time, xyz, wxyz, vxyz, local spin.
        root = np.empty(14)
        root[0] = d.time
        root[1:8] = d.qpos[-7:]
        root[8:] = d.qvel[-6:]
        free, _ = self._pool.rollout(
            self.model, self._work, root, initial_warmstart=d.qacc_warmstart[-6:], nstep=n
        )
        out[:, 0] = root[1:4]
        out[:, 1:] = free[0, self._sub - 1 :: self._sub, 1:4]
        branches = []
        for row, shot in enumerate(kicks):
            if shot is None:
                continue
            delay, vx, vy, vz = shot
            if delay < 0 or not np.isfinite(shot).all():
                raise ValueError("Shot delay must be nonnegative and all values finite")
            k = round(delay / self.model.opt.timestep)
            if k < n:
                branches.append((row, k, vx, vy, vz))
        if not branches:
            return out
        starts = np.empty((len(branches), 14))
        matrix = np.empty(9)
        for initial, (_, k, vx, vy, vz) in zip(starts, branches):
            initial[:] = free[0, k - 1] if k else root
            initial[8:11] = vx, vy, vz
            # Reset shot spin to the pure rolling value in the ball's local frame.
            mj.mju_quat2Mat(matrix, initial[4:8])
            initial[11:] = (vx * matrix[3:6] - vy * matrix[:3]) / self._radius
        paths, _ = self._pool.rollout(
            self.model,
            self._work,
            starts,
            nstep=n - min(branch[1] for branch in branches),
            chunk_size=1,
        )
        for path, (row, k, *_) in zip(paths, branches):
            first = k // self._sub + 1
            out[row, first:] = path[first * self._sub - k - 1 : n - k : self._sub, 1:4]
        return out
