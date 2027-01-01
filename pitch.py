"""Small-sided training ground. One metre per world unit, +Z up.

build() returns triangle lists with interleaved position, normal, sRGB and
roughness for the renderer. All geometry is deterministic and generated here.
"""

from __future__ import annotations

from collections import defaultdict
import math

import numpy as np

# Line extents, with the same 26 cm runoff and regulation small goals at each end.
GOAL_X, TOUCH_Y = 7.5, 5.1
WALL_X, WALL_Y = GOAL_X + 0.26, TOUCH_Y + 0.26
NET_DEPTH, POST_Y, BAR_Z = 0.85, 1.50, 1.85
TURF_X, TURF_Y = 2 * (GOAL_X + 0.96), 2 * (TOUCH_Y + 0.38)

TAU = 2 * np.pi
Z = np.array([0.0, 0.0, 1.0])


def _unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-10)


def _color(s):
    return np.array(list(bytes.fromhex(s)), float) / 255.0


BANK_WIDTH = .38
BANK_ANGLE = math.radians(12)


def banks():
    """A 12-degree kickboard foot, open across the goal mouth."""
    a, w = BANK_ANGLE, BANK_WIDTH
    z = w * .5 * math.tan(a) - .024
    h = w / (2 * math.cos(a))
    for sign in (-1, 1):
        c, r = math.cos(a / 2), sign * math.sin(a / 2)
        yield (f"bank_side_{sign}", (0, sign*(WALL_Y-w/2), z),
               (WALL_X, h, .025), (c, r, 0, 0))
        for end in (-1, 1):
            y = (WALL_Y + POST_Y) / 2
            yield (f"bank_end_{sign}_{end}", (sign*(WALL_X-w/2), end*y, z),
                   (h, (WALL_Y-POST_Y)/2, .025), (c, 0, -r, 0))


class _Ground:
    def __init__(self):
        self.parts = defaultdict(list)
        self.rng = np.random.default_rng(33602)
        self.roots = []
        self.beds = []

    def tris(self, key, xyz, n, color, rough=0.88):
        xyz = np.asarray(xyz)
        dst = np.empty((*xyz.shape[:-1], 10), dtype=np.float32)
        dst[..., :3] = xyz
        dst[..., 3:6] = n
        dst[..., 6:9] = _color(color) if isinstance(color, str) else color
        dst[..., 9] = rough
        self.parts[key].append(dst.reshape(-1, 10))

    def box(self, key, p, dim, color, rough=0.8, yaw=0.0):
        # Each face has its own normals, keeping cuts crisp on the board end grain.
        p = np.asarray(p)
        d = np.asarray(dim) * 0.5
        corners = np.array(
            [
                [-1, -1, -1],
                [1, -1, -1],
                [1, 1, -1],
                [-1, 1, -1],
                [-1, -1, 1],
                [1, -1, 1],
                [1, 1, 1],
                [-1, 1, 1],
            ]
        )
        ix = np.array(
            [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]
        )
        verts = corners * d
        if yaw:
            c, s = np.cos(yaw), np.sin(yaw)
            verts = verts @ np.array([[c, s, 0], [-s, c, 0], [0, 0, 1]])
        quads = verts[ix] + p
        normal = _unit(np.cross(quads[:, 1] - quads[:, 0], quads[:, 2] - quads[:, 0]))
        self.tris(key, quads[:, [0, 1, 2, 0, 2, 3]], normal[:, None], color, rough)

    def tubes(self, key, a, b, ra, color, rb=None, n=8, caps=True, rough=0.8):
        """Draw many tapered round tubes in a single batch."""
        a, b = np.broadcast_arrays(np.atleast_2d(a), np.atleast_2d(b))
        d = b - a
        axis = _unit(d)
        ref = np.zeros_like(axis)
        ref[np.arange(len(a)), np.argmin(abs(axis), axis=1)] = 1.0
        tx = _unit(np.cross(axis, ref))
        ty = np.cross(axis, tx)
        ang = np.linspace(0, TAU, n + 1)
        u = np.cos(ang)[None, :, None] * tx[:, None] + np.sin(ang)[None, :, None] * ty[:, None]
        r0 = np.asarray(ra).reshape(-1, 1, 1)
        r1 = r0 if rb is None else np.asarray(rb).reshape(-1, 1, 1)
        norm = _unit(u + axis[:, None] * (r0 - r1) / np.linalg.norm(d, axis=1)[:, None, None])
        p = a[:, None] + r0 * u
        q = b[:, None] + r1 * u
        verts = np.stack((p[:, :-1], p[:, 1:], q[:, 1:], p[:, :-1], q[:, 1:], q[:, :-1]), 2)
        normals = norm[:, (np.arange(n)[:, None] + np.array([0, 1, 1, 0, 1, 0]))]
        col = _color(color) if isinstance(color, str) else np.asarray(color)
        col = col.reshape(-1, 1, 1, 3)
        self.tris(key, verts, normals, col, rough)
        if caps:
            for rim, center, direction in ((p[:, ::-1], a, -axis), (q, b, axis)):
                points = np.stack(
                    (rim[:, :-1], rim[:, 1:], np.broadcast_to(center[:, None], rim[:, :-1].shape)), 2
                )
                self.tris(key, points, direction[:, None, None], col, rough)

    def boards(self):
        # Vertically backed cedar with a flush inside face and recessed stainless fixings.
        self.box("grass", (0, 0, -0.035), (TURF_X, TURF_Y, 0.07), "579447", 0.97)
        pins = []
        for s in (-1, 1):
            runs = [
                (1, WALL_Y + 0.03, -WALL_X - 0.06, WALL_X + 0.06),
                (0, WALL_X + 0.03, -WALL_Y, -POST_Y),
                (0, WALL_X + 0.03, POST_Y, WALL_Y),
            ]
            for axis, plane, start, end in runs:

                def point(t, depth, height):
                    # The MuJoCo wall is 60 mm thick, centered on plane.
                    q = [t, s * (plane - 0.03 + depth), height]
                    if axis == 0:
                        q[:2] = q[1::-1]
                    return np.array(q)

                def panel(mesh, t, depth, z, w, thickness, h, col, rough=0.72):
                    size = [w, thickness, h]
                    if axis == 0:
                        size[:2] = size[1::-1]
                    self.box(mesh, point(t, depth, z), size, col, rough)

                mid = (start + end) * 0.5
                width = end - start
                panel("trim", mid, 0.043, 0.238, width, 0.048, 0.474, "4a372a")
                panel("trim", mid, -0.002, 0.015, width, 0.016, 0.028, "313f3e")
                joists = np.linspace(start + 0.045, end - 0.045, round(width / 1.1) + 1)
                for v in joists:
                    panel("trim", v, 0.072, 0.235, 0.058, 0.053, 0.47, "2d3b3b", 0.5)
                for i in range(4):
                    z = 0.028 + (i + 0.5) * 0.109
                    splits = [start, *joists[2 + i % 2 : -1 : 3], end]
                    for lo, hi in zip(splits, splits[1:]):
                        col = _color("c67d45") * self.rng.uniform(0.92, 1.08)
                        panel("wood", 0.5 * (lo + hi), 0.011, z, hi - lo - 0.003, 0.023, 0.106, col)
                    for v in joists:
                        for offset in (-0.028, 0.028):
                            pins.append([point(v, -0.0006, z + offset), point(v, -0.0018, z + offset)])
                # Continue the painted touchline across the sloped rubber apron.
                normal = np.zeros(3)
                normal[axis] = -s * math.sin(BANK_ANGLE)
                normal[2] = math.cos(BANK_ANGLE)
                def edge(t, depth):
                    return point(t, -depth, .0016 + (BANK_WIDTH-depth)*math.tan(BANK_ANGLE))
                def stripe(inner, outer, color):
                    a, b = edge(start, inner), edge(end, inner)
                    c, d = edge(end, outer), edge(start, outer)
                    vertices = [a,b,c,a,c,d]
                    if np.dot(np.cross(b-a,c-a), normal) < 0:
                        vertices.reverse()
                    self.tris("trim", vertices, normal, color, .87)
                stripe(BANK_WIDTH, .29, "43773e")
                stripe(.29, .23, "e1ead6")
                stripe(.23, 0, "355750")
                # Slim edge caps and retainers mark the clear upper safety panels.
                # Keep the sight line through the panels open from every camera.
                panel("trim", mid, 0.038, 1.631, width, 0.028, 0.018, "9eadb0", 0.35)
                for t in np.linspace(start + 0.015, end - 0.015, max(2, round(width / 2.6) + 1)):
                    panel("trim", t, 0.051, 1.054, 0.017, 0.021, 1.156, "73888f", 0.38)
                panel("wood", mid, 0.031, 0.471, width + 0.005, 0.078, 0.018, "d19259")
        self.tubes("trim", *np.transpose(pins, (1, 0, 2)), 0.0042, "695748", n=6, rough=0.47)

    def goals(self, *, rigid_nets=True):
        for s in (-1, 1):
            front, rear = s * GOAL_X, s * (GOAL_X + NET_DEPTH)
            y, h = POST_Y, BAR_Z
            white, metal = "f4f5ef", "c1c9c9"
            self.tubes(
                "goals",
                [[front, -y, 0], [front, y, 0], [front, -y - 0.04, h]],
                [[front, -y, h], [front, y, h], [front, y + 0.04, h]],
                0.04,
                white,
                n=24,
                rough=0.47,
            )
            self.tubes(
                "goals",
                [[rear, -y, 0.021], [rear, -y, h]],
                [[rear, y, 0.021], [rear, y, h]],
                [0.021, 0.015],
                metal,
                n=12,
                rough=0.52,
            )
            for j in (-1, 1):
                yy = y * j
                self.tubes(
                    "goals",
                    [
                        [front, yy, 0.021],
                        [rear, yy, 0],
                        [front, yy, h],
                        [front + 0.19 * s, yy, h],
                        [rear - 0.19 * s, yy, 0.021],
                    ],
                    [
                        [rear, yy, 0.021],
                        [rear, yy, h],
                        [rear, yy, h],
                        [front, yy, h - 0.22],
                        [rear, yy, 0.25],
                    ],
                    [0.021, 0.017, 0.017, 0.012, 0.011],
                    metal,
                    n=10,
                    rough=0.52,
                )
                self.tubes(
                    "goals",
                    [[front, yy, 0], [front, yy, h - 0.098], [rear, yy, 0.005]],
                    [[front, yy, 0.071], [front, yy, h - 0.074], [rear, yy, 0.069]],
                    [0.046, 0.041, 0.023],
                    "d7dedd",
                    n=16,
                    rough=0.41,
                )
                self.box("goals", [front + 0.04 * s, yy, 0.009], [0.21, 0.136, 0.018], metal, 0.5)
                self.box("goals", [rear - 0.04 * s, yy, 0.007], [0.21, 0.1, 0.014], metal, 0.5)

            if not rigid_nets:  # The web player builds a deformable mesh once at load.
                continue
            # Continuous seams at the four edges. Gentle catenaries keep the mesh
            # taut at the posts but allow slack between rear and top supports.
            edges = []

            def net(grid):
                for ii in (0, 1):
                    q = np.swapaxes(grid, ii, 0)
                    edges.append(np.stack([q[:-1], q[1:]], 0).reshape(2, -1, 3))

            across = np.linspace(-1, 1, 27)
            high = np.linspace(0, 1, 17)
            deep = np.linspace(0, 1, 9)
            u, v = np.meshgrid(across, high)
            net(
                np.stack(
                    (rear + s * 0.055 * (1 - u**2) * np.sin(v * np.pi), y * u, 0.021 + (h - 0.021) * v),
                    -1,
                )
            )
            u, v = np.meshgrid(across, deep)
            net(
                np.stack(
                    (front + (rear - front) * v, y * u, h - 0.051 * (1 - u**2) * np.sin(v * np.pi)), -1
                )
            )
            u, v = np.meshgrid(deep, high)
            for j in (-1, 1):
                net(
                    np.stack(
                        (
                            front + (rear - front) * u,
                            j * (y + 0.022 * np.sin(np.pi * v) * np.sin(np.pi * u)),
                            0.021 + (h - 0.021) * v,
                        ),
                        -1,
                    )
                )
            self.tubes("nets", *np.concatenate(edges, 1), 0.0033, "e5e7df", n=4, caps=False, rough=0.94)

    @staticmethod
    def terrain_height(x, y):
        r = np.hypot(x, y)
        blend = np.minimum(1.0, np.maximum(0.0, (r - 12.5) / 9.0))
        hill = (
            np.sin(x * 0.29 + y * 0.06) * 0.59
            + np.cos(y * 0.33) * 0.49
            + np.sin(x * 0.67 - y * 0.23) * 0.21
            + np.cos(y * 0.91 - x * 0.37) * 0.17
        )
        return -0.026 + blend * (0.58 + hill) + np.maximum(0.0, r - 18.0) * 0.095

    def landscape(self):
        # Cut paths on each touchline and distant mountain ranges.
        def flatten(v):
            return np.stack([v[:-1, :-1], v[:-1, 1:], v[1:, 1:], v[:-1, :-1], v[1:, 1:], v[1:, :-1]], -2)

        for d, base, amp, tint in [
            (39.0, 7.0, 3.0, "738270"),
            (54.0, 11.0, 4.0, "647682"),
            (71.0, 15.0, 5.0, "687981"),
        ]:
            a = np.linspace(0, TAU, 155)
            dist = d * (1 + 0.065 * np.cos(a * 7) + 0.04 * np.sin(a * 13))
            top = base + amp * (
                0.69 * np.sin(a * 6 + d) + 0.5 * np.cos(a * 9 - d) + 0.21 * np.sin(a * 19 - d)
            )
            top += self.rng.normal(0, 0.18, a.shape)
            top[-1] = top[0]
            row = np.linspace(0, 1, 8)[:, None]
            rad = dist - (1 - row) * (11 + 1.5 * np.sin(a * 13) + 1.4 * np.cos(a * 21))
            f = np.stack((rad * np.cos(a), rad * np.sin(a), row * (top + 1) - 1), -1)
            n = _unit(np.cross(np.gradient(f, axis=0), np.gradient(f, axis=1)))
            col = _color(tint) * (0.82 + 0.2 * row[..., None] + 0.02 * np.sin(17 * a)[None, :, None])
            self.tris("hills", flatten(f), flatten(n), flatten(col), 0.98)

        # Aggregate paths with light expansion joints and stone edging.
        for side in (-1, 1):
            for i in range(-6, 6):
                self.box(
                    "park",
                    [(i + 0.5) * 1.56, side * 6.69, -0.016],
                    [1.552, 1.36, 0.035],
                    _color("b5b3a4") * self.rng.uniform(0.96, 1.035),
                    0.98,
                )
            for off in (5.98, 7.4):
                self.box("park", [0.0, side * off, -0.003], [18.72, 0.064, 0.04], "d3cfc0", 0.9)
        for x in (-4.3, 2.85):
            self.bench(x, 7.87)
        for x, y in [(-8.0, 7.58), (6.5, 7.6), (9.8, -5.8), (-9.7, -5.9)]:
            self.light(x, y)

    def bench(self, x, y):
        # Powder-coated end frames and individual ash slats.
        for side in (-1, 1):
            t = x + side * 0.81
            for offset in (-0.15, 0.16):
                self.box("park", (t, y + offset, 0.19), (0.047, 0.05, 0.45), "33403c", 0.52)
            self.box("park", (t, y, 0.38), (0.054, 0.48, 0.05), "33403c", 0.52)
            self.tubes("park", [t, y + 0.17, 0.37], [t, y + 0.275, 0.855], 0.025, "33403c", n=7)
        for i in range(5):
            self.box("park", (x, y - 0.191 + 0.095 * i, 0.428), (1.94, 0.084, 0.045), "996241")
        for i in range(3):
            self.box("park", (x, y + 0.178 + 0.026 * i, 0.57 + 0.112 * i), (1.94, 0.044, 0.1), "a87046")

    def light(self, x, y):
        p = np.array([x, y, float(self.terrain_height(x, y))])
        self.tubes(
            "park",
            p + Z * np.array([-0.08, 0.28, 3.45, 3.52])[:, None],
            p + Z * np.array([0.31, 3.47, 3.52, 3.558])[:, None],
            [0.066, 0.042, 0.042, 0.22],
            "313c3d",
            [0.066, 0.027, 0.22, 0.18],
            n=12,
            rough=0.58,
        )
        self.tubes("park", p + Z * 3.435, p + Z * 3.474, 0.162, "eae9d2", n=12, rough=0.48)

    def crowns(self, xyz, radii, colors, sprays=48):
        """Build irregular clumps and an outer layer of individual leaf sprays."""
        rng = self.rng
        xyz = np.array(xyz)
        radii = np.array(radii)
        colors = np.array(colors)
        # Two staggered pentagons, with triangles closing toward the poles.
        angles = np.arange(10) * TAU / 10.0
        ring = np.stack(
            [0.8944 * np.cos(angles), 0.8944 * np.sin(angles), np.tile([0.4472, -0.4472], 5)], axis=-1
        )
        ball = np.vstack((ring, Z, -Z))
        faces = []
        for i in range(10):
            a, b, c = i, (i + 1) % 10, (i + 2) % 10
            faces.extend([(a, b, c), (a, c, 10)] if i % 2 == 0 else [(c, b, a), (c, a, 11)])
        v = np.array(faces).ravel()
        count = len(xyz)
        direction = _unit(ball + rng.normal(0.0, 0.20, (count, len(ball), 3)))
        branch_color = colors[:, None] * (0.85 + 0.28 * direction[..., 2:])
        points = xyz[:, None] + direction * radii[:, None] * rng.uniform(0.89, 1.09, (count, 12, 1))
        n = _unit(direction + Z * 0.24)
        self.tris("foliage", points[:, v], n[:, v], branch_color[:, v], 0.98)
        if sprays == 0:
            return
        # Orient each leaf cluster in the outer shell, varying the length, hue,
        # and angle. The tilted normals mimic transmission from a bright sky.
        shape = (count, sprays, 3)
        outer = _unit(rng.normal(size=shape))
        dist = outer * radii[:, None] * rng.uniform(0.79, 1.14, (count, sprays, 1))
        pos = xyz[:, None] + dist
        u = 0.195 * radii[:, None] * _unit(outer * 0.56 + rng.normal(size=shape))
        v = 0.136 * radii[:, None] * _unit(np.cross(u, rng.normal(size=shape)))
        leaf = np.stack([pos - u - v, pos - u + v, pos + u], -2)
        n = _unit(0.8 * outer + 0.48 * Z + rng.normal(scale=0.67, size=shape))
        tint = 1.0 + 0.23 * outer[..., 2:] + rng.normal(scale=0.135, size=(count, sprays, 1))
        col = colors[:, None] * tint
        self.tris(
            "foliage",
            leaf,
            n[..., None, :],
            np.minimum(1.0, col[..., None, :] * np.array([0.79, 0.95, 1.12])[:, None]),
            0.98,
        )

    def tree(self, x, y, h, shade, distant=False):
        rng = self.rng
        start = np.array([x, y, self.terrain_height(x, y) - 0.16])
        self.roots.append((x, y, h))
        yaw = rng.uniform(0.0, TAU)
        lean = np.array([np.cos(yaw), np.sin(yaw), 0.0]) * rng.uniform(0.025, 0.11)
        t = np.array([0.0, 0.10, 0.26, 0.39, 0.52, 0.64, 0.76, 0.88])
        stem = start + h * (
            t[:, None] * (lean + Z) + rng.normal(0.0, 0.011, (8, 3)) * np.array([1.0, 1.0, 0.0])
        )
        r = h * rng.uniform(0.014, 0.021) * np.array([1.62, 1.09, 0.94, 0.83, 0.70, 0.55, 0.36, 0.13])
        bark = _color("65513f") * rng.uniform(0.78, 1.13)
        self.tubes("trunks", stem[:-1], stem[1:], r[:-1], bark, r[1:], n=6 if distant else 9, caps=False)
        if not distant:
            aa = np.arange(6) * TAU / 6.0 + yaw
            root = np.stack([np.cos(aa), np.sin(aa), np.zeros_like(aa)], -1)
            upper = 0.53 * stem[0] + 0.47 * stem[1]
            ends = stem[0] + root * h * 0.061 + 0.109 * Z
            self.tubes("trunks", upper, ends, 0.77 * r[1], bark * 0.83, 0.028, n=6, caps=False)
        arms, branches, clumps, sizes, tones = [], [], [], [], []
        width = rng.uniform(0.87, 1.27)
        tint = _color(shade) * rng.uniform(0.88, 1.05)
        for i in range(7 if distant else 10):
            b = i // 2 + 2
            origin = stem[b]
            a = yaw + 2.4 * i + rng.uniform(-0.41, 0.41)
            outward = np.array([np.cos(a), np.sin(a), 0.0])
            side = np.cross(outward, Z)
            length = rng.uniform(0.193, 0.29) * (1.06 - 0.45 * t[b])
            tip = origin + h * (width * length * outward + Z * rng.uniform(0.15, 0.27))
            elbow = (
                origin
                + (tip - origin) * 0.49
                + h * (Z * rng.uniform(-0.062, 0.036) + side * rng.uniform(-0.052, 0.052))
            )
            arms.extend(
                [(origin, elbow, 0.67 * r[b], 0.412 * r[b]), (elbow, tip, 0.42 * r[b], 0.17 * r[b])]
            )
            for j in range(2) if distant else range(4):
                k = (j + 1) / (2 if distant else 4)
                base = (1 - k) * elbow + k * tip
                center = base + h * (
                    side * (1 if j % 2 else -1) * rng.uniform(0.031, 0.103)
                    + rng.uniform(0.028, 0.113) * Z
                    + rng.uniform(0.004, 0.078) * outward
                )
                if not distant:
                    branches.append((base, center, 0.21 * r[b], 0.033 * r[b]))
                branch_shade = tint * rng.uniform(0.84, 1.11) * (0.78 + 0.28 * t[b])
                for _ in range(2 if distant else 3):
                    spread = 0.125 if distant else 0.079
                    dims = np.array([1.0, 0.95, 0.78]) * spread * h * rng.uniform(0.78, 1.31, 3)
                    clumps.append(center + dims * rng.uniform(-0.65, 0.65, 3))
                    sizes.append(dims)
                    tones.append(branch_shade * rng.uniform(0.82, 1.2))
        for collection, sides in ((arms, 5 if distant else 7), (branches, 4)):
            if not collection:
                continue
            a, b, ra, rb = map(np.array, zip(*collection))
            self.tubes("trunks", a, b, ra, bark * 0.9, rb, n=sides, caps=False)
        self.crowns(clumps, sizes, tones, 15 if distant else 78)

    def planting(self):
        rng = self.rng
        # Keep the main broadcast sideline clear. The western corner catches
        # a little dappled shade while the central playing lanes stay bright.
        near = [
            (-8.9, -6.7, 6.15, "63743d"),
            (-8.0, -0.9, 7.2, "496333"),
            (-9.1, 4.7, 6.1, "977238"),
            (-7.6, 8.65, 7.4, "526b3b"),
            (-5.25, 10.3, 5.7, "778447"),
            (-2.03, 7.85, 7.32, "4d733e"),
            (0.68, 10.1, 6.47, "a98543"),
            (3.95, 8.51, 6.94, "607943"),
            (7.26, 10.35, 8.5, "4d6431"),
            (9.19, 5.19, 7.55, "758544"),
            (8.59, 0.85, 8.61, "4d6b38"),
            (10.28, -2.18, 7.4, "996f3b"),
            (8.57, -7.05, 6.1, "658439"),
            (2.9, -12.85, 6.7, "517637"),
            (-3.45, -13.45, 8.1, "526e34"),
        ]
        for x, y, h, shade in near:
            # Keep the two goal runoffs and the walking paths clear.
            self.tree(x * 1.31, y * 1.29, h, shade)
        shades = ["506237", "476338", "4c613d", "3f5a3b", "636933", "77733b", "7e6232"]
        for i in range(59):
            theta = i * 2.4 + rng.uniform(-0.06, 0.06)
            rad = rng.uniform(14.0, 31.0)
            self.tree(
                rad * np.cos(theta),
                rad * np.sin(theta),
                rng.uniform(5.0, 11.0),
                rng.choice(shades),
                True,
            )

        # Low shrubs in loose drifts, so the background never makes a flat wall.
        centers, sizes, tones = [], [], []
        for x, y in [
            (-8.0, -4.3),
            (-8.82, 0.9),
            (-6.7, 6.7),
            (-3.05, 7.99),
            (1.47, 9.3),
            (6.5, 7.57),
            (10.0, 0.71),
            (8.3, -2.4),
            (6.4, -7.6),
        ]:
            x, y = x * 1.31, y * 1.29
            self.beds.append((x, y))
            for i in range(10):
                base = np.array([x + rng.normal(0, 0.68), y + rng.normal(0, 0.34), 0.0])
                base[2] = self.terrain_height(*base[:2]) + rng.uniform(0.18, 0.37)
                tint = _color(rng.choice(["677632", "708834", "425c2c", "7e8634", "516334"]))
                for j in range(4):
                    centers.append(base + rng.normal(0, 0.166, 3))
                    sizes.append(np.array([0.41, 0.39, 0.33]) * rng.uniform(0.7, 1.23, 3))
                    tones.append(tint * rng.uniform(0.81, 1.1))
        self.crowns(centers, sizes, tones, 49)

    def lawn(self):
        # Resolve soft contact and under-canopy occlusion outside the close
        # shadow map. The near lawn gets a denser vertex grid than the hills.
        rng = np.random.default_rng(817)
        knots = np.r_[
            np.arange(0.21, 12.51, 0.21), np.linspace(12.6, 31.0, 33), np.linspace(32.0, 47.0, 8)
        ]
        xy = np.r_[-knots[::-1], 0.0, knots]
        x, y = np.meshgrid(xy, xy)
        z = self.terrain_height(x, y)
        p = np.stack((x, y, z), -1)
        n = _unit(np.cross(np.gradient(p, axis=1), np.gradient(p, axis=0)))
        ambient = np.ones_like(x)
        shade = np.ones_like(x)
        mulch = np.zeros_like(x)
        for tx, ty, h in self.roots:
            d2 = (x - tx) ** 2 + (y - ty) ** 2
            ambient = np.minimum(ambient, 1.0 - 0.49 * np.exp(-d2 / 0.40))
            mulch = np.maximum(mulch, np.exp(-d2 / 1.36))
            along = (x - tx) * 0.66 + (y - ty) * 0.75
            across = (x - tx) * 0.75 - (y - ty) * 0.66
            # Diffuse canopy shade extending away from each tree.
            shadow = np.exp(-(((along - 0.44 * h) / (0.345 * h)) ** 2) - (across / (0.244 * h)) ** 2)
            shade = np.minimum(shade, 1.0 - 0.39 * shadow)
        for px, py in self.beds:
            d2 = ((x - px) * 0.79) ** 2 + (y - py) ** 2
            ambient = np.minimum(ambient, 1.0 - 0.44 * np.exp(-d2 / 0.89))
            mulch = np.maximum(mulch, np.exp(-d2 / 1.54))
        for bx in (-4.3, 2.85):
            d2 = ((x - bx) * 0.41) ** 2 + (y - 7.87) ** 2
            ambient = np.minimum(ambient, 1.0 - 0.44 * np.exp(-d2 / 0.20))
        varying = 0.94 + 0.08 * np.sin(0.65 * x) * np.cos(0.5 * y) + rng.normal(0, 0.036, x.shape)
        mix = np.minimum(1.0, mulch[..., None] * 1.58)
        color = (varying * ambient * shade)[..., None] * (
            _color("61773d") * (1.0 - mix) + _color("805b42") * mix
        )

        def flat(v):
            return np.stack([v[:-1, :-1], v[:-1, 1:], v[1:, 1:], v[:-1, :-1], v[1:, 1:], v[1:, :-1]], -2)

        self.tris("park", flat(p), flat(n), flat(color), 0.99)

        # Grass tufts form a fine edge to each planted bed.
        for bx, by in self.beds:
            angle = rng.uniform(0.0, TAU, 30)
            gx = bx + np.cos(angle) * rng.uniform(0.95, 1.88, len(angle))
            gy = by + np.sin(angle) * rng.uniform(0.51, 1.17, len(angle))
            anchor = np.stack([gx, gy, self.terrain_height(gx, gy) - 0.026], -1)
            anchor = np.repeat(anchor, 38, axis=0)
            a = rng.uniform(0.0, TAU, len(anchor))
            axis = np.stack([np.cos(a), np.sin(a), np.zeros_like(a)], -1)
            start = anchor + axis * rng.uniform(0, 0.108, (len(a), 1))
            mid = (
                start
                + Z * rng.uniform(0.08, 0.216, (len(a), 1))
                + axis * rng.uniform(0.01, 0.1, (len(a), 1))
            )
            top = (
                mid
                + Z * rng.uniform(0.03, 0.184, (len(a), 1))
                + axis * rng.uniform(0.08, 0.21, (len(a), 1))
            )
            w = np.cross(Z, axis) * rng.uniform(0.006, 0.017, (len(a), 1))
            pts = np.stack(
                [
                    start - w,
                    start + w,
                    mid + w * 0.58,
                    start - w,
                    mid + w * 0.58,
                    mid - w * 0.58,
                    mid - w * 0.58,
                    mid + w * 0.58,
                    top,
                ],
                1,
            )
            normal = _unit(axis + 0.51 * Z)
            tip = _color("b6b259") * rng.uniform(0.65, 1.14, (len(a), 1))
            gradient = np.array([0.38, 0.38, 0.78, 0.38, 0.78, 0.78, 0.78, 0.78, 1.0])[:, None]
            self.tris("foliage", pts, normal[:, None], tip[:, None] * gradient, 0.97)


def build():
    scene = _Ground()
    scene.boards()
    scene.goals()
    scene.landscape()
    scene.planting()
    scene.lawn()
    return {name: np.concatenate(parts, axis=0) for name, parts in scene.parts.items()}
