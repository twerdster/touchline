"""Headless and interactive 3D drawing of recorded MuJoCo link transforms."""

from pathlib import Path

import numpy as np
from scipy.spatial import ConvexHull


def normalize(x):
    return x / np.maximum(1e-12, np.linalg.norm(x, axis=-1, keepdims=True))


def football():
    """Rounded stitched soccer ball. Truncate an icosahedron into 12+20 panels."""
    gr = (1 + np.sqrt(5)) / 2
    verts = normalize(
        np.array([np.roll([0.0, i, j * gr], k) for k in range(3) for i in (-1, 1) for j in (-1, 1)])
    )
    faces = ConvexHull(verts).simplices

    def third(i, j):
        return normalize(2 * verts[i] + verts[j])

    panels = []
    for i, axis in enumerate(verts):
        adj = [j for j in range(12) if 0.4 < verts[j] @ axis < 0.5]
        panels.append(([third(i, j) for j in adj], (0.044, 0.085, 0.16)))
    for i, j, k in faces:
        panels.append(
            (
                [third(a, b) for a, b in [(i, j), (j, i), (j, k), (k, j), (k, i), (i, k)]],
                (0.994, 0.988, 0.951),
            )
        )
    points = []
    for poly, rgb in panels:
        mid = normalize(np.mean(poly, axis=0))
        u = normalize(poly[0] - mid * (mid @ poly[0]))
        v = np.cross(mid, u)
        ring = np.array(sorted(poly, key=lambda x: np.arctan2(x @ v, x @ u)))
        edge = np.array(
            [
                normalize(a + (b - a) * t)
                for a, b in zip(ring, np.roll(ring, -1, axis=0))
                for t in np.arange(5) / 5.0
            ]
        )
        prev = np.tile(mid, (len(edge), 1)) * 0.11
        for r, radius in (
            (0.22, 0.1101),
            (0.43, 0.1101),
            (0.62, 0.1101),
            (0.81, 0.1101),
            (0.938, 0.11),
            (0.978, 0.1097),
            (1.0, 0.109),
        ):
            cur = normalize((1 - r) * mid + r * edge) * radius
            co = rgb if r < 0.99 else (0.19, 0.215, 0.24)
            tri = np.stack(
                [
                    prev,
                    cur,
                    np.roll(cur, -1, axis=0),
                    prev,
                    np.roll(cur, -1, axis=0),
                    np.roll(prev, -1, axis=0),
                ],
                axis=1,
            ).reshape(-1, 3)
            points.append(np.column_stack((tri, normalize(tri), np.tile([*co, 0.59], (len(tri), 1)))))
            prev = cur
    return np.concatenate(points).astype("f4")


def look_at(eye, target):
    z = normalize(np.array(eye) - target)
    x = normalize(np.cross((0, 0, 1), z))
    y = np.cross(z, x)
    mat = np.eye(4)
    mat[:3, :3] = [x, y, z]
    mat[:3, 3] = -mat[:3, :3] @ eye
    return mat


def perspective(degrees, aspect):
    n, f = 0.1, 100.0
    t = 1.0 / np.tan(np.deg2rad(degrees * 0.5))
    return np.array(
        [
            [t / aspect, 0, 0, 0],
            [0, t, 0, 0],
            [0, 0, (f + n) / (n - f), 2.0 * f * n / (n - f)],
            [0, 0, -1.0, 0],
        ]
    )


class Renderer:
    """Single-pass rigid link skinning, shadow maps, depth-aware optical pass."""

    def __init__(self, model, size=(1600, 900), ctx=None, samples=4, shadow=4096):
        import moderngl as gl

        import pitch
        from models import optimus

        self.m = model
        self.size = size
        self.g = gl
        c = self.c = ctx if ctx is not None else gl.create_standalone_context(require=330)

        def shader(name):
            return (Path(__file__).parent / "shaders" / name).read_text()

        def prog(vert, frag):
            return c.program(vertex_shader=shader(vert), fragment_shader=shader(frag))

        self.p = p = prog("main.vert", "main.frag")
        self.s = s = c.program(
            vertex_shader=shader("shadow.vert"), fragment_shader="#version 330\nvoid main(){}"
        )
        self.post = prog("screen.vert", "post.frag")
        self.bg = prog("screen.vert", "sky.frag")
        self.full = c.vertex_array(self.post, [])
        self.sky = c.vertex_array(self.bg, [])
        self.sun = normalize(np.array([-0.48, -0.55, 0.82]))
        light = np.diag([1 / 11.1, 1 / 10.2, -1 / 22.0, 1.0])
        light[2, 3] = -20.0 / 22.0
        self.light = light @ look_at(self.sun * 20.0, np.zeros(3))
        for pr in (p, s):
            pr["light"].write(self.light.T.astype("f4").tobytes())
        self.depth = c.depth_texture((shadow, shadow))
        self.depth.repeat_x = self.depth.repeat_y = False
        self.depth.filter = gl.LINEAR, gl.LINEAR
        self.depth.compare_func = "<="
        self.shadow = c.framebuffer(depth_attachment=self.depth)
        self.src = c.framebuffer(
            [c.renderbuffer(size, 4, samples=samples)], c.depth_renderbuffer(size, samples=samples)
        )
        self.color = c.texture(size, 4)
        self.zbuf = c.depth_texture(size)
        self.zbuf.compare_func = ""
        self.zbuf.repeat_x = self.zbuf.repeat_y = False
        self.color.repeat_x = self.color.repeat_y = False
        self.zbuf.filter = gl.NEAREST, gl.NEAREST
        self.resolved = c.framebuffer([self.color], self.zbuf)
        self.out = c.framebuffer([c.texture(size, 4)])
        p["shadow"].value = 0
        self.post["frame"].value = 1
        self.post["depth"].value = 2
        self.batches = []
        groups = pitch.build()

        def pack(values, bone):
            return np.column_stack((values, np.full(len(values), bone, dtype=np.float32)))

        def add(a, kind, casts=True):
            buffer = c.buffer(np.ascontiguousarray(a, dtype="f4"))
            vao = c.vertex_array(p, [(buffer, "3f 3f 4f 1f", "pos", "normal", "mat", "bone")])
            depthvao = c.vertex_array(s, [(buffer, "3f 28x 1f", "pos", "bone")]) if casts else None
            self.batches.append((kind, vao, depthvao))

        for name, mesh in groups.items():
            add(
                pack(mesh, 0),
                {"grass": 1, "wood": 2, "foliage": 5, "nets": 6, "trunks": 7}.get(name, 0),
                name not in ("grass", "hills", "nets"),
            )
        self.toes = []
        for team, prefix in enumerate(("a_", "d_")):
            body = optimus.build(team)
            add(np.concatenate([pack(v, model.body(prefix + k).id) for k, v in body.items()]), 3)
            self.toes.extend(model.body(prefix + j + "_ankle_roll_link").id for j in ("left", "right"))
        self.toes.append(model.body("ball").id)
        add(pack(football(), self.toes[-1]), 4)
        self.t = np.repeat(np.eye(4, dtype="f4")[None], 80, axis=0)

    def draw(self, d, eye, target, fov, aperture=0.0):
        c, p, s = self.c, self.p, self.s
        t = self.t
        t[: self.m.nbody, :3, :3] = d.xmat.reshape(-1, 3, 3)
        t[: self.m.nbody, :3, 3] = d.xpos
        poses = t.transpose(0, 2, 1).tobytes()
        p["transforms"].write(poses)
        s["transforms"].write(poses)
        ground = d.xpos[self.toes].copy()
        ground[:4] += d.xmat[self.toes[:4]].reshape(-1, 3, 3)[:, :, 0] * 0.046
        p["low"].write(ground.astype("f4").tobytes())
        self.vp = perspective(fov, self.size[0] / self.size[1]) @ look_at(
            np.array(eye), np.array(target)
        )
        p["VP"].write(self.vp.T.astype("f4").tobytes())
        self.bg["invvp"].write(np.linalg.inv(self.vp).T.astype("f4").tobytes())
        self.bg["eye"].value = p["eye"].value = tuple(eye)
        self.shadow.use()
        c.enable_only(self.g.DEPTH_TEST)
        self.shadow.clear(depth=1.0)
        for _, _, v in self.batches:
            if v is not None:
                v.render()
        self.src.use()
        self.src.clear(0.65, 0.74, 0.95, 1.0, depth=1.0)
        c.disable(self.g.DEPTH_TEST)
        self.sky.render(vertices=3)
        c.enable(self.g.DEPTH_TEST)
        self.depth.use(0)
        for kind, v, _ in self.batches:
            p["kind"].value = kind
            v.render()
        c.copy_framebuffer(self.resolved, self.src)
        self.out.use()
        c.disable(self.g.DEPTH_TEST)
        self.zbuf.use(2)
        self.color.use(1)
        self.post["focus"].value = float(np.linalg.norm(np.array(eye) - target))
        self.post["aperture"].value = float(aperture) * self.size[0] / 1600
        self.full.render(vertices=3)
        return self.out

    def image(self):
        from PIL import Image

        return Image.frombytes(
            "RGB", self.size, self.out.read(components=3, alignment=1), "raw", "RGB", 0, -1
        )
