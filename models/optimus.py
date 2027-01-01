"""Segment-local soccer skin for the 29-axis G1 skeleton.

A NumPy port and retargeting of Russell Ambriz's MIT-licensed procedural
Optimus Gen 3 model. See upstream/LICENSE and README.md for attribution.
All distances are metres, X forward, Y left, Z up. Geometry is cosmetic.
"""

from __future__ import annotations

import numpy as np
from scipy.interpolate import PchipInterpolator

# RGB in sRGB space, then roughness. The head uses a separate optical finish.
ARMOR = (0.886, 0.806, 0.704, 0.27)
TRIM = (0.682, 0.644, 0.588, 0.29)
SUIT = (0.082, 0.089, 0.106, 0.74)
FOLD = (0.062, 0.071, 0.084, 0.76)
SHELL = (0.136, 0.150, 0.177, 0.355)
EDGE = (0.226, 0.249, 0.285, 0.37)
GASKET = (0.038, 0.044, 0.055, 0.63)
GLASS = (0.016, 0.021, 0.031, 0.055)
GLOVE = (0.155, 0.164, 0.183, 0.51)
TEAMS = ((0.953, 0.082, 0.184, 0.32), (0.075, 0.372, 1.0, 0.32))


def _unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-14)


def _angles(n):
    return np.arange(n)[None, :] * (2 * np.pi / n)


def _rings(path, n=24, axis="z", power=1.0):
    """A stack of elliptical sections [height, radius1, radius2, c1, c2]."""
    a = _angles(n)
    q = np.asarray(path, dtype=float)
    z, r, b = (c[:, None] for c in q.T[:3])
    x = q[:, 3, None] if q.shape[1] > 3 else 0.0
    y = q[:, 4, None] if q.shape[1] > 4 else 0.0

    def superellipse(u):
        return np.sign(u) * np.abs(u) ** power

    v = np.stack(
        np.broadcast_arrays(x + r * superellipse(np.cos(a)), y + b * superellipse(np.sin(a)), z), axis=2
    )
    return v if axis == "z" else v[..., [2, 0, 1] if axis == "x" else [1, 2, 0]]


def _profile(knots, n, steps=2, **kwargs):
    q = np.array(knots)
    u = np.arange(len(q))
    coords = PchipInterpolator(u, q, axis=0)(np.linspace(0, u[-1], u[-1] * steps + 1))
    return _rings(coords, n=n, **kwargs)


class _Robot:
    def __init__(self, team):
        self.team = TEAMS[team]
        self.parts = {}

    def surface(self, link, p, material):
        """Wrapped parametric surface. Area-consistent winding, smooth shading."""
        across = np.roll(p, -1, 1) - np.roll(p, 1, 1)
        along = np.gradient(p, axis=0)
        normals = _unit(np.cross(across, along))
        a = np.concatenate([p, normals], axis=2)
        b = np.roll(a, -1, 1)
        facets = np.stack([a[:-1], b[:-1], a[1:], b[:-1], b[1:], a[1:]], axis=2)
        out = np.empty((*facets.shape[:3], 10), dtype=np.float32)
        out[..., :6] = facets
        out[..., 6:] = material
        self.parts.setdefault(link, []).append(out.reshape(-1, 10))

    def loft(self, link, knots, color, n=24, steps=2, offset=(0, 0, 0), **kwargs):
        self.surface(link, _profile(knots, n, steps, **kwargs) + offset, color)

    def oval(self, link, center, size, color, n=20, m=10):
        rx, ry, rz = size
        t = np.linspace(-np.pi / 2 + 0.0001, np.pi / 2 - 0.0001, m + 1)[:, None]
        a = _angles(n)
        p = np.stack(
            np.broadcast_arrays(rx * np.cos(t) * np.cos(a), ry * np.cos(t) * np.sin(a), rz * np.sin(t)),
            2,
        )
        self.surface(link, p + center, color)

    def body(self):
        # Adapted from the pelvis and chest splines. The visible black yoke
        # and the cut-outs in the breastplate follow the soccer configuration.
        self.loft(
            "pelvis",
            [
                [-0.165, 0.006, 0.012],
                [-0.154, 0.050, 0.065],
                [-0.128, 0.076, 0.119],
                [-0.092, 0.082, 0.131],
                [-0.052, 0.079, 0.117],
                [-0.002, 0.074, 0.102],
                [0.040, 0.072, 0.092],
                [0.062, 0.060, 0.080],
                [0.068, 0.008, 0.010],
            ],
            SUIT,
            36,
        )
        self.loft(
            "waist_yaw_link",
            [
                [-0.007, 0.073, 0.100],
                [0.009, 0.075, 0.099],
                [0.025, 0.075, 0.098],
                [0.048, 0.075, 0.096],
                [0.077, 0.070, 0.090],
            ],
            FOLD,
            32,
        )
        self.oval("waist_roll_link", (0, 0, 0.005), (0.075, 0.093, 0.069), SUIT)
        link = "torso_link"
        knots = np.array(
            [
                [-0.060, 0.006, 0.010, 0],
                [-0.052, 0.072, 0.094, 0],
                [-0.022, 0.076, 0.096, 0],
                [0.015, 0.076, 0.094, 0],
                [0.070, 0.078, 0.098, 0.001],
                [0.115, 0.082, 0.107, 0.001],
                [0.164, 0.088, 0.119, 0.003],
                [0.206, 0.094, 0.127, 0.004],
                [0.234, 0.091, 0.128, 0.003],
                [0.260, 0.081, 0.124, 0],
                [0.279, 0.073, 0.111, -0.002],
                [0.298, 0.058, 0.073, -0.004],
                [0.307, 0.038, 0.051, -0.004],
                [0.310, 0.006, 0.009, -0.004],
            ]
        )
        curve = PchipInterpolator(knots[:, 0], knots[:, 1:], axis=0)
        a = _angles(64)

        def torso(z, lift=0.0):
            r, w, dx = np.moveaxis(curve(z), -1, 0)
            cos_a, sin_a = np.cos(a), np.sin(a)
            x = (r + lift) * np.sign(cos_a) * abs(cos_a) ** 0.86 + dx
            y = (w + lift) * np.sign(sin_a) * abs(sin_a) ** 0.86
            return np.stack(np.broadcast_arrays(x, y, z), 2)

        self.surface(link, torso(np.linspace(-0.06, 0.310, 36)[:, None]), SUIT)

        # The metal wraps over the shoulder blades. A raised return at the
        # perimeter keeps the gasket visible when the camera looks edge-on.
        def smooth(t):
            t = np.clip(t, 0, 1)
            return t * t * (3 - 2 * t)

        cost = np.cos(a)
        bottom = 0.045 + 0.078 * smooth((0.97 - cost) / 0.63)
        bottom += 0.091 * smooth((-cost - 0.70) / 0.24)
        top = 0.260 + 0.012 * np.sin(a) ** 2 + 0.039 * smooth((0.15 - cost) / 0.94)

        def panel(lo, hi, lift, mat, steps):
            self.surface(link, torso(lo + (hi - lo) * np.linspace(0, 1, steps)[:, None], lift), mat)

        panel(bottom - 0.003, top + 0.002, 0.0016, GASKET, 20)
        self.surface(
            link,
            np.concatenate(
                [torso(bottom - 0.002, 0.0016), torso(bottom, 0.0045), torso(bottom + 0.002, 0.005)]
            ),
            TRIM,
        )
        panel(bottom + 0.002, top - 0.002, 0.005, ARMOR, 22)
        self.surface(
            link,
            np.concatenate([torso(top - 0.002, 0.005), torso(top, 0.0045), torso(top + 0.0006, 0.0016)]),
            TRIM,
        )
        # Fine centre seam on the rear service panel.
        seam = torso(np.linspace(0.215, 0.298, 11)[:, None], 0.0052)[:, [32, 32]]
        seam[:, :, 1] = [0.0007, -0.0007]
        self.patch(link, seam, TRIM)
        # On the front a small recessed trim bar identifies each side without
        # painting over the entire breastplate.
        for side in (-1, 1):
            self.oval(link, (0, side * 0.115, 0.230), (0.050, 0.038, 0.054), GASKET)
            self.oval(link, (0, side * 0.123, 0.232), (0.049, 0.029, 0.050), SHELL)
        self.oval(link, (0.102, 0, 0.213), (0.0017, 0.019, 0.0018), GASKET, 16, 6)
        self.oval(link, (0.103, 0, 0.213), (0.0012, 0.014, 0.0009), self.team, 16, 6)
        self.head(link)

    def head(self, link):
        # Continuous textile cowl into the nape, with a flexible bellows under
        # the jaw. This body has no simulated neck hinge.
        self.loft(
            link,
            [
                [0.258, 0.050, 0.086, -0.004],
                [0.284, 0.059, 0.085, -0.006],
                [0.307, 0.053, 0.062, -0.009],
                [0.328, 0.046, 0.049, -0.011],
                [0.353, 0.045, 0.048, -0.011],
                [0.382, 0.048, 0.050, -0.010],
                [0.402, 0.046, 0.047, -0.008],
            ],
            SUIT,
            32,
        )
        for i in range(5):
            z = 0.325 + i * 0.005
            r = 0.0474 - 0.00045 * i
            self.loft(
                link,
                [
                    [z - 0.0015, r - 0.0015, r + 0.0015],
                    [z, r + 0.0005, r + 0.003],
                    [z + 0.0017, r, r + 0.002],
                ],
                FOLD,
                28,
                1,
                offset=(-0.011, 0, 0),
            )

        # Unequal front/back radii, a narrower chin and a gently swept crown.
        # Both the lens and its silver lip use this exact surface so their
        # highlights follow the same curvature all the way to the temples.
        def casing(t, phi, lift=0):
            co, si = np.cos(phi), np.sin(phi)
            width = np.maximum(1.0 - np.abs(t) ** 2.36, 0.0) ** 0.44
            width *= 1 + 0.105 * t
            x = 0.009 - 0.011 * t + (0.074 * width + lift) * co * (1 - 0.034 * co)
            y = (0.063 * width + lift) * si
            z = 0.426 + 0.095 * t
            return np.stack(np.broadcast_arrays(x, y, z), 2)

        t = np.sin(np.linspace(-1.5707, 1.5707, 35))[:, None]
        self.surface(link, casing(t, _angles(48)), SUIT)
        angle = np.linspace(-1.5706, 1.5706, 31)[:, None]
        tt = 0.951 * np.sin(angle) - 0.004
        spread = 1.072 * np.cos(angle) ** 0.31 * (1.0 + 0.025 * tt)
        longitude = np.linspace(-1.0, 1.0, 33)[None, :] * spread

        def face(size, offset):
            return casing(tt * size, longitude * size, offset)

        # A rolled optical rim follows the actual contours rather than
        # layering three nearly coplanar lenses. Close both poles explicitly.
        lens = face(1.0, 0.0029)
        self.patch(link, lens, GLASS)
        perimeter = np.concatenate((lens[:, -1], lens[-1, -2:0:-1], lens[::-1, 0], lens[0, 1:-1]))
        tangent = _unit(np.roll(perimeter, -1, 0) - np.roll(perimeter, 1, 0))
        radial = _unit((perimeter - [0.009, 0, 0.426]) / [0.074**2, 0.063**2, 0.095**2])
        cross = _unit(np.cross(radial, tangent))
        normal = np.cross(tangent, cross)
        a = _angles(8)[..., None]
        trim = perimeter[:, None, :] + 0.00115 * (
            normal[:, None, :] * np.cos(a) + cross[:, None, :] * np.sin(a)
        )
        self.surface(link, np.concatenate((trim, trim[:1])), (0.824, 0.835, 0.862, 0.29))
        # Fill the underside of the rolled edge down to the fabric hood.
        edges = np.stack([perimeter - 0.004 * radial, perimeter - 0.0003 * radial])
        self.surface(link, edges, GASKET)

    def patch(self, link, p, color):
        n = _unit(np.cross(np.gradient(p, axis=1), np.gradient(p, axis=0)))
        a = np.concatenate((p, n), axis=2)
        tri = np.stack([a[:-1, :-1], a[:-1, 1:], a[1:, :-1], a[:-1, 1:], a[1:, 1:], a[1:, :-1]], axis=2)
        out = np.empty((tri.size // 6, 10), dtype=np.float32)
        out[:, :6] = tri.reshape((-1, 6))
        out[:, 6:] = color
        self.parts.setdefault(link, []).append(out)

    def trouser(self, link, knots, side, folds):
        """Flatlock seam down each outer leg and gathering near flexion."""
        q = np.array(knots)
        interp = PchipInterpolator(q[:, 0], q[:, 1:], axis=0)
        levels = list(np.linspace(q[0, 0], q[-1, 0], 19))
        for z in folds:
            levels.extend([z - 0.004, z, z + 0.004])
        levels = np.sort(np.array(levels))
        # Add samples beside the raised seam without tessellating the limb
        # uniformly at this resolution.
        a = np.sort(
            np.r_[
                np.linspace(-np.pi, np.pi, 24, endpoint=False),
                side * np.pi / 2 + np.array([-0.08, -0.04, 0.04, 0.08]),
            ]
        )[None, :]
        z = levels[:, None]
        t = (z - levels[0]) / np.ptp(levels)
        roll = 0.28 * np.sin(np.pi * t) - 0.14
        phi = a + side * roll
        rx, ry, dx, dy = np.moveaxis(interp(z), -1, 0)
        fold = np.zeros_like(z * a)
        for i, center in enumerate(folds):
            fold += np.exp(-(((z - center) / 0.0032) ** 2)) * (0.0009 - 0.0011 * np.cos(phi + i * 0.8))
        z = z + np.sin(np.pi * t) * 0.003 * np.sin(2 * phi + 4 * t)
        seam = np.exp(-(((a - side * np.pi / 2) / 0.034) ** 2)) * 0.00115
        v = np.stack(
            [dx + (rx + fold + seam) * np.cos(phi), dy + (ry + fold + seam) * np.sin(phi), z], axis=2
        )
        fabric = np.tile(SUIT, (1, a.shape[1], 1, 1))
        fabric[:, (seam + np.roll(seam, -1, axis=1))[0] > 0.00085, 0, :3] *= 0.75
        self.surface(link, v, fabric)

    def leg(self, side, s):
        hip = side + "_hip_pitch_link"
        roll = side + "_hip_roll_link"
        thigh = side + "_hip_yaw_link"
        calf = side + "_knee_link"
        ankle = side + "_ankle_pitch_link"
        foot = side + "_ankle_roll_link"
        self.oval(hip, (0, 0.016 * s, -0.023), (0.071, 0.071, 0.076), SUIT, 24, 12)
        # Split the upper thigh at the yaw joint. The roll link's local axis
        # has a 10 degree cant, so the centres sweep along the two joint axes.
        self.trouser(
            roll,
            [
                [-0.154, 0.025, 0.022, 0.012, -0.013 * s],
                [-0.140, 0.055, 0.054, 0.012, -0.016 * s],
                [-0.112, 0.062, 0.060, 0.009, -0.019 * s],
                [-0.068, 0.064, 0.063, 0.005, -0.029 * s],
                [-0.019, 0.068, 0.066, 0.001, -0.041 * s],
                [0.018, 0.063, 0.059, 0, -0.043 * s],
                [0.046, 0.045, 0.043, -0.004, -0.032 * s],
                [0.060, 0.008, 0.007, -0.006, -0.032 * s],
            ],
            s,
            [-0.056, -0.042],
        )
        self.trouser(
            thigh,
            [
                [-0.195, 0.018, 0.018, -0.078, 0.002 * s],
                [-0.184, 0.042, 0.042, -0.078, 0.002 * s],
                [-0.155, 0.048, 0.046, -0.067, 0],
                [-0.108, 0.052, 0.050, -0.049, -0.001 * s],
                [-0.043, 0.058, 0.056, -0.023, -0.009 * s],
                [-0.008, 0.060, 0.058, -0.014, -0.015 * s],
                [0.024, 0.047, 0.047, -0.011, -0.014 * s],
                [0.045, 0.006, 0.006, -0.013, -0.016 * s],
            ],
            s,
            [-0.137, -0.124],
        )
        self.oval(calf, (0.002, 0, 0.003), (0.049, 0.047, 0.051), FOLD, 24)
        self.oval(calf, (0.025, 0, 0.004), (0.027, 0.041, 0.047), SUIT, 24)
        # Shaped dark shin guard, calf relief and articulated ankle.
        self.trouser(
            calf,
            [
                [-0.320, 0.022, 0.023, 0.002, 0],
                [-0.310, 0.038, 0.035, 0.002, 0],
                [-0.270, 0.036, 0.034, 0.004, 0],
                [-0.223, 0.038, 0.036, 0.004, 0],
                [-0.177, 0.043, 0.039, 0.002, 0],
                [-0.115, 0.051, 0.044, -0.001, 0],
                [-0.069, 0.054, 0.047, -0.004, 0],
                [-0.034, 0.052, 0.046, -0.003, 0],
                [-0.008, 0.046, 0.043, 0.001, 0],
                [0.019, 0.028, 0.030, 0, 0],
                [0.026, 0.006, 0.006, 0, 0],
            ],
            s,
            [-0.283, -0.270, -0.067, -0.056],
        )
        self.oval(ankle, (0, 0, -0.009), (0.036, 0.035, 0.035), SHELL)
        self.shoe(foot)

    def shoe(self, link):
        # Outsole matches the G1 capsule hull and contact site (-35 mm).
        # Each section is perpendicular to X. Rounded toe and raised heel.
        profile = np.array(
            [
                [-0.064, 0.003, 0.006],
                [-0.061, 0.017, 0.020],
                [-0.049, 0.028, 0.038],
                [-0.017, 0.032, 0.045],
                [0.010, 0.032, 0.045],
                [0.043, 0.031, 0.025],
                [0.070, 0.035, 0.028],
                [0.104, 0.036, 0.026],
                [0.127, 0.030, 0.020],
                [0.139, 0.019, 0.013],
                [0.142, 0.002, -0.004],
            ]
        )

        def section(z0, z1, k):
            z1 = np.broadcast_to(z1, (len(profile),))
            sections = np.column_stack(
                (profile[:, 0], profile[:, 1] * k, (z1 - z0) / 2, np.zeros(len(profile)), (z1 + z0) / 2)
            )
            # Close the heel and toe rather than leaving an open lathe seam.
            caps = sections[[0, -1]].copy()
            caps[:, 0] += [-0.0005, 0.0005]
            caps[:, 1:3] = 0.00001
            return np.vstack((caps[0], sections, caps[1]))

        self.loft(link, section(-0.035, -0.018, 1.04), GASKET, 20, axis="x", power=0.51)
        self.loft(link, section(-0.028, -0.021, 1.048), EDGE, 20, axis="x", power=0.54)
        self.loft(link, section(-0.025, profile[:, 2], 1), SHELL, 24, axis="x", power=0.75)
        # Heel counter, flexible instep and rubber toe bumper. All cosmetics
        # stay above the sole contact plane at -35 mm.
        for start, stop in ((0, 4), (6, 11)):
            outer = section(-0.024, profile[:, 2] - 0.009, 1.036)[start + 1 : stop + 1]
            self.loft(link, outer, GASKET, 20, axis="x", power=0.69)
        for i in range(4):
            x = 0.032 + i * 0.008
            self.oval(link, (x, 0, 0.0315 - 0.0027 * i), (0.005, 0.024, 0.004), FOLD, 12, 6)
        self.loft(
            link,
            [
                [0.000, 0.037, 0.034],
                [0.015, 0.038, 0.0355],
                [0.025, 0.037, 0.035],
                [0.029, 0.035, 0.032],
            ],
            FOLD,
            24,
        )
        self.loft(
            link, [[0.019, 0.041, 0.037], [0.021, 0.0415, 0.038], [0.027, 0.041, 0.037]], self.team, 24
        )

    def arm(self, side, s):
        shoulder = side + "_shoulder_pitch_link"
        bicep = side + "_shoulder_roll_link"
        upper = side + "_shoulder_yaw_link"
        elbow = side + "_elbow_link"
        lower = side + "_wrist_roll_link"
        wrist = side + "_wrist_pitch_link"
        hand = side + "_wrist_yaw_link"
        self.oval(shoulder, (0, s * 0.024, -0.007), (0.037, 0.035, 0.040), GASKET)
        # Shoulder cup and the biceps band are separate from the axial arm.
        cup = _profile(
            [
                [-0.105, 0.030, 0.031, 0.005, 0.005 * s],
                [-0.096, 0.034, 0.034, 0.004, 0.005 * s],
                [-0.089, 0.0346, 0.0346, 0.004, 0.005 * s],
                [-0.086, 0.0348, 0.0348, 0.004, 0.005 * s],
                [-0.060, 0.036, 0.036, 0.002, 0.004 * s],
                [-0.033, 0.0377, 0.0368, 0.001, 0.003 * s],
                [-0.023, 0.038, 0.037, 0, 0.003 * s],
                [0.007, 0.038, 0.037, 0, 0.002 * s],
                [0.025, 0.033, 0.032, 0, 0],
                [0.036, 0.020, 0.021, 0, 0],
                [0.040, 0.001, 0.001, 0, 0],
            ],
            24,
        )
        mat = np.tile(ARMOR, (len(cup) - 1, 1, 1, 1))
        mat[4:6] = GASKET
        mat[6:8] = self.team
        self.surface(bicep, cup, mat)
        # Flush dark shoulder inset and machined seal above the elbow.
        cols = np.arange(4, 9) if s > 0 else np.arange(16, 21)
        window = cup[10:18, cols].copy()
        window[:, :, 1] += 0.0011 * s
        self.patch(bicep, window, GASKET)
        self.oval(bicep, (0.0, 0.0404 * s, -0.020), (0.008, 0.0013, 0.010), SHELL, 12, 6)
        self.loft(
            upper,
            [
                [-0.074, 0.010, 0.011, 0.014],
                [-0.068, 0.022, 0.022, 0.014],
                [-0.052, 0.030, 0.030, 0.011],
                [-0.013, 0.034, 0.034, 0.004],
                [0.007, 0.034, 0.034, 0.003],
                [0.012, 0.032, 0.032, 0.003],
                [0.017, 0.018, 0.018, 0.003],
            ],
            ARMOR,
        )
        self.loft(
            upper,
            [
                [-0.071, 0.026, 0.026, 0.013],
                [-0.057, 0.032, 0.032, 0.011],
                [-0.049, 0.032, 0.032, 0.010],
            ],
            GASKET,
            steps=1,
        )
        self.oval(elbow, (0, 0, 0), (0.032, 0.033, 0.032), GASKET)
        self.loft(
            elbow,
            [
                [-0.0352, 0.001, 0.001],
                [-0.035, 0.023, 0.023],
                [-0.031, 0.030, 0.030],
                [0.031, 0.030, 0.030],
                [0.035, 0.023, 0.023],
                [0.0352, 0.001, 0.001],
            ],
            SHELL,
            20,
            axis="y",
        )
        self.oval(elbow, (0, s * 0.035, 0), (0.017, 0.003, 0.017), EDGE, 16, 8)
        self.oval(elbow, (0, s * 0.0375, 0), (0.012, 0.002, 0.012), GASKET, 16, 8)
        # G1 elbow and wrist point along +X at zero angle.
        self.loft(
            elbow,
            [
                [0.002, 0.021, 0.022, 0, -0.003],
                [0.020, 0.033, 0.034, 0, -0.005],
                [0.031, 0.034, 0.036, 0, -0.007],
                [0.048, 0.036, 0.037, 0.001 * s, -0.009],
                [0.079, 0.035, 0.036, 0.001 * s, -0.010],
                [0.101, 0.032, 0.033, 0.002 * s, -0.010],
                [0.105, 0.028, 0.027, 0.002 * s, -0.010],
            ],
            ARMOR,
            24,
            axis="x",
        )
        self.loft(
            lower,
            [
                [-0.001, 0.031, 0.032],
                [0.004, 0.032, 0.033],
                [0.024, 0.029, 0.030],
                [0.039, 0.027, 0.028],
                [0.045, 0.022, 0.023],
            ],
            ARMOR,
            24,
            axis="x",
        )
        self.loft(
            lower,
            [[-0.001, 0.0316, 0.0326], [0.001, 0.0325, 0.0335], [0.002, 0.0324, 0.0334]],
            TRIM,
            20,
            1,
            axis="x",
        )
        self.loft(
            lower,
            [
                [0.033, 0.0287, 0.0297],
                [0.036, 0.0290, 0.0300],
                [0.043, 0.0278, 0.0288],
                [0.045, 0.026, 0.027],
            ],
            GASKET,
            20,
            1,
            axis="x",
        )
        self.oval(wrist, (0.009, 0, 0), (0.029, 0.025, 0.025), GASKET)
        self.loft(
            wrist,
            [
                [0.004, 0.025, 0.025],
                [0.011, 0.026, 0.026],
                [0.033, 0.023, 0.023],
                [0.042, 0.022, 0.022],
                [0.047, 0.018, 0.018],
            ],
            SHELL,
            20,
            axis="x",
        )
        for i in range(4):
            x = 0.015 + 0.0055 * i
            r = 0.0268 - i * 0.00078
            self.loft(
                wrist,
                [[x - 0.002, r - 0.001, r - 0.001], [x, r, r], [x + 0.002, r - 0.0009, r - 0.0009]],
                GASKET,
                16,
                1,
                axis="x",
            )
        self.hand(hand, s)

    def hand(self, link, s):
        self.oval(link, (0.005, 0, 0), (0.019, 0.020, 0.021), GASKET, 16, 8)
        self.loft(
            link,
            [
                [0.003, 0.012, 0.014, 0],
                [0.014, 0.015, 0.022, 0],
                [0.032, 0.016, 0.029, -s * 0.001],
                [0.062, 0.015, 0.032, -s * 0.002],
                [0.078, 0.012, 0.031, -s * 0.003],
                [0.084, 0.006, 0.021, -s * 0.003],
            ],
            GLOVE,
            16,
            axis="x",
            power=0.74,
        )
        self.oval(link, (0.046, 0.010 * s, 0.001), (0.030, 0.007, 0.026), SHELL, 16, 8)

        # Same three phalanges per digit as the upstream model, in a relaxed
        # partial grip. Fingers are cosmetic and rigid relative to the hand.
        def segment(a, b, r, k):
            t = _unit(b - a)
            x = _unit(np.cross([0, 0, 1], t))
            y = np.cross(t, x)
            ramp = np.array([-0.55, 0, 0.16, 0.84, 1.0, 1.52, 1.72])
            along = a + (b - a) * np.clip(ramp, 0, 1)[:, None]
            along += ((ramp - np.clip(ramp, 0, 1)) * r)[:, None] * t
            phi = _angles(8)
            radius = np.array([0.55, 0.99, 1.0, 0.94, 0.87, 0.59, 0.003])[:, None, None] * r
            pts = along[:, None, :] + radius * (x * np.cos(phi)[..., None] + y * np.sin(phi)[..., None])
            # Each knuckle has a soft dark hinge below a harder dorsal pad.
            material = np.tile(GLOVE, (6, 1, 1, 1))
            material[0] = GASKET
            material[4:] = FOLD if k == 2 else GASKET
            self.surface(link, pts, material)

        for i, (z, lengths) in enumerate(
            zip(
                (0.0285, 0.0095, -0.0095, -0.027),
                (
                    (0.042, 0.026, 0.021),
                    (0.046, 0.029, 0.022),
                    (0.043, 0.027, 0.021),
                    (0.034, 0.021, 0.018),
                ),
            )
        ):
            a = np.array([0.077, -0.003 * s, 0.821 * z])
            for k, length in enumerate(lengths):
                ang = (0.18, 0.62, 1.15)[k] + i * 0.065
                b = a + 0.80 * length * np.array([np.cos(ang), -s * np.sin(ang), (0.9 - i) * 0.041])
                segment(a, b, (0.0077 - 0.00053 * k) * (0.92 if i == 3 else 1), k)
                a = b
            self.oval(link, (0.066, 0.009 * s, z * 0.8), (0.013, 0.006, 0.0065), SHELL, 10, 6)
        a = np.array([0.026, -s * 0.009, 0.019])
        for k, d in enumerate(
            ((0.022, -s * 0.018, 0.016), (0.021, -s * 0.014, 0.003), (0.017, -s * 0.006, -0.008))
        ):
            b = a + np.array(d)
            segment(a, b, 0.010 - 0.0009 * k, k)
            a = b


def build(team=0):
    """Return {MuJoCo body name: float32[N,10]} in triangle-list order."""
    if team not in (0, 1):
        raise ValueError("team must be 0 (red) or 1 (blue)")
    robot = _Robot(team)
    robot.body()
    for side, sign in (("left", 1), ("right", -1)):
        robot.arm(side, sign)
        robot.leg(side, sign)
    return {name: np.concatenate(groups) for name, groups in robot.parts.items()}
