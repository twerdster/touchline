"""MuJoCo free-base players, pitch collisions and a 50 Hz CPU locomotion policy.

The G1 mass model and velocity policy are from Unitree (see assets/g1/NOTICE.md).
Use act() once per 20 ms. A planner may modify its output before apply().
Only actuator targets are written after initialisation. No base servo, kinematic
ball repositioning, or external assist is part of the simulation.
"""

from __future__ import annotations

import json
import xml.etree.ElementTree as ET
from copy import deepcopy
from pathlib import Path

import mujoco as mj
import numpy as np

from pitch import GOAL_X, WALL_X, WALL_Y, NET_DEPTH, POST_Y, BAR_Z, banks

_ASSETS = Path(__file__).resolve().parent / "assets" / "g1"
_CFG = json.loads((_ASSETS / "policy.json").read_text())
_DEFAULT = np.asarray(_CFG["default_joint_pos"])
_SCALE = np.asarray(_CFG["action_scale"])
_LIMITS = np.array([_CFG["ranges"][k] for k in ("lin_vel_x", "lin_vel_y", "ang_vel_z")]).T
_DT = _CFG["step_dt"]
_PERIOD = _CFG["gait_period"]
TRACTION_VERSION = "grip-v1"


def _load():
    weights = np.fromfile(_ASSETS / "policy.bin", dtype="<f4")
    norm = _CFG["normalizer"]
    mean, std = (weights[norm[k] : norm[k] + _CFG["obs_dim"]] for k in ("mean", "std"))
    layers = []
    for layer in _CFG["layers"]:
        first, bias, n = layer["w"], layer["b"], layer["out"]
        matrix = weights[first : first + n * layer["in"]].reshape(n, layer["in"])
        layers.append((matrix, weights[bias : bias + n], layer["elu"]))
    return mean, std, layers


_MEAN, _STD, _LAYERS = _load()


class Player:
    """Controller for one player, with independent gait phase and action history."""

    def __init__(self, model, data, prefix):
        self.prefix = prefix
        self.phase = 0.0
        self.data = data
        root = model.joint(prefix + "floating_base_joint")
        self.q0 = root.qposadr.item()
        self.v0 = root.dofadr.item()
        joints = [prefix + name for name in _CFG["joint_names"]]
        self.qadr = np.array([model.joint(name).qposadr.item() for name in joints])
        self.vadr = np.array([model.joint(name).dofadr.item() for name in joints])
        self.aids = np.array([model.actuator(name).id for name in joints])
        self.last = np.zeros(29, dtype=np.float32)
        self._rotation = np.empty(9)
        self._obs = np.empty(_CFG["obs_dim"], dtype=np.float32)

    def act(self, cmd):
        """Return 29 target angles in hinge order for a local vx, vy, yaw rate."""
        d = self.data
        command = np.clip(cmd, *_LIMITS)
        self.phase = (self.phase + _DT / _PERIOD) % 1.0
        mj.mju_quat2Mat(self._rotation, d.qpos[self.q0 + 3 : self.q0 + 7])
        obs = self._obs
        obs[:3] = d.qvel[self.v0 + 3 : self.v0 + 6]
        obs[3:6] = -self._rotation[6:9]
        obs[6:9] = command
        angle = self.phase * (2 * np.pi)
        obs[9:11] = (np.sin(angle), np.cos(angle)) if command @ command >= 0.01 else 0.0
        obs[11:40] = d.qpos[self.qadr] - _DEFAULT
        obs[40:69] = d.qvel[self.vadr]
        obs[69:] = self.last
        x = (obs - _MEAN) / _STD
        for w, b, elu in _LAYERS:
            x = w @ x + b
            if elu:
                np.expm1(x, out=x, where=x < 0)
        self.last[:] = x
        return _DEFAULT + _SCALE * x

    def apply(self, target):
        """Write desired angles to the model's torque-limited PD actuators."""
        self.data.ctrl[self.aids] = target


def _geom(node, name, kind, **kwargs):
    def encode(value):
        return " ".join(map(str, value)) if isinstance(value, (tuple, list)) else str(value)

    ET.SubElement(node, "geom", name=name, type=kind, **{k: encode(v) for k, v in kwargs.items()})


def _append_player(source, scene, prefix, x):
    pelvis = deepcopy(source.find("worldbody/body"))
    pelvis.set("pos", f"{x} 0 0.8")
    if x > 0:
        pelvis.set("quat", "0 0 0 1")
    for body in pelvis.iter("body"):
        for child in list(body):
            if child.get("mesh") or child.tag in ("light", "camera"):
                body.remove(child)
    # The original soles are narrow arrays of capsules. Use the original contact
    # model on turf, plus an enclosed toe and instep solely for ball collisions.
    for side in ("left", "right"):
        foot = pelvis.find(f".//body[@name='{side}_ankle_roll_link']")
        for mid, radius, ends in (
            ("toe", 0.033, (0.112, -0.013, 0, 0.112, 0.013, 0)),
            ("instep", 0.04, (-0.01, 0, 0.01, 0.094, 0, 0.003)),
        ):
            _geom(
                foot,
                f"{side}_{mid}",
                "capsule",
                size=radius,
                fromto=ends,
                contype=0,
                conaffinity=2,
                group=3,
                density=0,
            )
    for part in pelvis.iter():
        if "name" in part.attrib:
            part.set("name", prefix + part.get("name"))
    scene.find("worldbody").append(pelvis)
    for section, keys in [("contact", ("body1", "body2")), ("actuator", ("name", "joint"))]:
        for original in source.find(section):
            item = deepcopy(original)
            for k in keys:
                item.set(k, prefix + item.get(k))
            scene.find(section).append(item)


def _pitch(world):
    # A shallow, continuous return at the base of the boards. Both the match
    # and the ball-only forecasts use the same surface and contact material.
    for name, pos, size, quat in banks():
        _geom(world, name, "box", pos=pos, size=size, quat=quat, friction=(.35, .005, .0001))
    _geom(
        world,
        "floor",
        "plane",
        size=(0, 0, 0.05),
        friction=(1, 0.005, 0.0001),
        rgba=(0.08, 0.33, 0.19, 1),
    )
    # The transparent upper board keeps a runner from straddling the rail.
    # Use one continuous collision surface to avoid a seam at the lower panel.
    panel_half = 0.82
    for s in (-1, 1):
        _geom(world, f"side_{s}", "box", pos=(0, s * (WALL_Y + 0.03), panel_half),
              size=(WALL_X + 0.06, 0.03, panel_half))
        for t in (-1, 1):
            _geom(
                world,
                f"end_{s}_{t}",
                "box",
                pos=(s * (WALL_X + 0.03), t * (WALL_Y + 0.03 + POST_Y) / 2, panel_half),
                size=(0.03, (WALL_Y + 0.03 - POST_Y) / 2, panel_half),
            )
            _geom(
                world,
                f"post_{s}_{t}",
                "capsule",
                size=0.04,
                fromto=(s * GOAL_X, t * POST_Y, 0, s * GOAL_X, t * POST_Y, BAR_Z),
            )
        _geom(world, f"bar_{s}", "capsule", size=0.04, fromto=(s * GOAL_X, -POST_Y, BAR_Z, s * GOAL_X, POST_Y, BAR_Z))
        # Damped, compliant backstop shared by the match and every copied
        # forecast. Its front face is the net plane. A deep collision volume
        # lets a fast shot stretch the pocket without tunnelling through it.
        half = NET_DEPTH / 2
        mid = s * (GOAL_X + half)
        net = dict(
            priority=4,
            solref=(0.034, 1.3),
            solimp=(0.6, 0.9, 0.04),
            rgba=(0.66, 0.69, 0.71, 0.15),
            friction=(0.8, 0.005, 0.0001),
        )
        for t in (-1, 1):
            _geom(
                world,
                f"net_side_{s}_{t}",
                "box",
                pos=(mid, t * (POST_Y + 0.075), BAR_Z / 2),
                size=(half, 0.075, BAR_Z / 2),
                **net,
            )
        _geom(
            world, f"net_back_{s}", "box",
            pos=(s * (GOAL_X + NET_DEPTH + 0.85), 0, BAR_Z / 2),
            size=(0.85, POST_Y, BAR_Z / 2),
            **{**net, "solref": (0.055, 1.23), "solimp": (0.52, 0.97, 0.27)},
        )
        _geom(
            world, f"net_top_{s}", "box", pos=(mid, 0, BAR_Z + 0.075), size=(half, POST_Y, 0.075), **net
        )


def has_traction(model):
    """Kick rollouts must use the same sole material as the live match."""
    return mj.mj_name2id(model, mj.mjtObj.mjOBJ_PAIR, "turf_a_left_foot1_collision") >= 0


def scene_xml(*, toe_readout=False, match=False, traction=True):
    """Shared MJCF for the desktop and WebAssembly engines."""
    source = ET.parse(_ASSETS / "g1.xml").getroot()
    scene = ET.Element("mujoco", model="Small-sided soccer")
    scene.append(ET.Comment("Modified from Unitree G1 and Dundy models for Touchline: two players, soccer collision geometry, actuators and field. See licenses for attribution."))
    for tag in ("compiler", "option", "default"):
        scene.append(deepcopy(source.find(tag)))
    # Elliptic friction keeps a rolling ball on a straight heading even when its
    # direction is oblique to the turf's contact axes.
    scene.find("option").set("cone", "elliptic")
    if match:
        # Contested tackles occasionally exhaust the short-clip ten-iteration
        # budget. Allow the solver to converge without changing any contacts.
        scene.find("option").set("iterations", "60")
    g1 = scene.find("default/default")
    g1.remove(g1.find("default[@class='visual']"))
    world = ET.SubElement(scene, "worldbody")
    contact = ET.SubElement(scene, "contact")
    ET.SubElement(scene, "actuator")
    _pitch(world)
    for p, start in [("a_", -2), ("d_", 2)]:
        _append_player(source, scene, p, start)
    ball = ET.SubElement(world, "body", name="ball", pos="0 0 0.11")
    ET.SubElement(ball, "freejoint", name="ball_joint")
    # A thin spherical shell has I = 2/3 m r². Contact friction coefficients
    # for spin and rolling have units of length in MuJoCo.
    inertia = 2 / 3 * 0.43 * 0.11**2
    ET.SubElement(
        ball, "inertial", pos="0 0 0", mass="0.43", diaginertia=" ".join([str(inertia)] * 3)
    )
    _geom(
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
        contact,
        "pair",
        geom1="floor",
        geom2="ball",
        condim="6",
        friction=".52 .52 .004 .008 .008",
        solref=".030 .20",
        solimp=".50 .95 .004",
    )
    if match and traction:
        # The original shoe's higher priority overrides the pitch material.
        # Give only its sole capsules firmer, faster-settling turf contacts.
        # Keep sliding possible and leave ball, shin and player impacts alone.
        for shoe in world.iter("geom"):
            if shoe.get("class") == "foot_capsule":
                ET.SubElement(
                    contact,
                    "pair",
                    name="turf_" + shoe.get("name"),
                    geom1="floor",
                    geom2=shoe.get("name"),
                    condim="3",
                    friction="1.3 1.3 .005 .0001 .0001",
                    solref=".016 1",
                    solreffriction=".010 1",
                    solimp=".97 .98 .001",
                )
    if toe_readout:
        # The parallel trial solver can read all four toe centres at each
        # substep without invoking Python. These sensors add no forces.
        readout = ET.SubElement(scene, "sensor")
        for side in ("a_left", "a_right", "d_left", "d_right"):
            ET.SubElement(readout, "framepos", objtype="geom", objname=side + "_toe")
    return ET.tostring(scene, encoding="unicode")


def create(*, toe_readout=False, match=False, traction=True):
    """Return the model, initial state and two opposing controllers at 200 Hz."""
    m = mj.MjModel.from_xml_string(
        scene_xml(toe_readout=toe_readout, match=match, traction=traction)
    )
    d = mj.MjData(m)
    players = [Player(m, d, prefix) for prefix in ("a_", "d_")]
    for player in players:
        d.qpos[player.qadr] = _DEFAULT
        player.apply(_DEFAULT)
    mj.mj_forward(m, d)
    return m, d, players
