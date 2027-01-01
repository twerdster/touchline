"""Export a saved match as one self-contained animated glTF 2.0 binary."""

from __future__ import annotations

import argparse
import io
import json
import struct
from pathlib import Path

import mujoco as mj
import numpy as np
from PIL import Image
from scipy.spatial.transform import Rotation

from engine import create
from graphics import football
from models.optimus import build as robot
from pitch import build as ground, GOAL_X, TOUCH_Y, TURF_X, TURF_Y


def turf_texture():
    """Bake the broadcast shader's pitch layout to an ordinary glTF texture."""
    w, h = 2048, 2048
    tile = np.empty((h, w, 3), np.uint8)
    rng = np.random.default_rng(2026)
    # Pixel centres and the boundaries of the grass box are in world metres.
    x = ((np.arange(w) + 0.5) / w - 0.5) * TURF_X
    u = abs(x)
    for row in range(0, h, 64):
        y = (0.5 - (np.arange(row, min(row + 64, h))[:, None] + 0.5) / h) * TURF_Y
        v = abs(y)
        r = np.hypot(x, y)
        box = np.maximum(u - GOAL_X, v - TOUCH_Y)
        d = np.minimum(np.minimum(abs(r - 1.04), u), abs(r - 0.064) + 0.008)
        d = np.minimum(d, abs(box))
        d = np.minimum(
            d, np.minimum(np.maximum(abs(u - (GOAL_X - 1.36)), v - 2.21), np.maximum(abs(v - 2.21), (GOAL_X - 1.36) - u))
        )
        p = np.hypot(u - (GOAL_X - 1.01), v)
        d = np.where(u < (GOAL_X - 1.36), np.minimum(d, abs(p - 0.68)), d)
        d = np.minimum(d, np.minimum(p - 0.045, abs(np.hypot(u - GOAL_X, v - TOUCH_Y) - 0.265)))
        paint = np.clip((0.024 - d) * 180, 0, 1) * np.clip((0.025 - box) * 180, 0, 1)
        band = np.clip(0.5 + 3 * np.sin(np.pi * (x + 0.5)), 0, 1)
        grass = 0.76 + 0.115 * band + 0.027 * np.sin(7 * x + y) * np.cos(4 * y)
        grass += rng.normal(0, 0.072, grass.shape)
        tint = (1 - paint[..., None]) * grass[..., None] * [73, 151, 77] + paint[..., None] * [
            226,
            237,
            219,
        ]
        tile[row : row + len(y)] = np.clip(tint, 0, 255).astype("u1")
    fp = io.BytesIO()
    Image.fromarray(tile).save(fp, "JPEG", quality=91, subsampling=0)
    return fp.getvalue()


def _linear(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def _look_at(eye, target):
    z = np.asarray(eye, dtype=float) - target
    z /= np.linalg.norm(z)
    x = np.cross([0, 0, 1], z)
    x /= np.linalg.norm(x)
    return Rotation.from_matrix(np.column_stack((x, np.cross(z, x), z))).as_quat().tolist()


class File:
    def __init__(self):
        self.g = {
            "asset": {
                "version": "2.0",
                "generator": "Optimus Soccer • MuJoCo replay",
                "copyright": "Robot visuals adapted from Russell Ambriz (2026), MIT",
            },
            "scene": 0,
            "scenes": [{"name": "Soccer • 1 v 1", "nodes": [0]}],
            "nodes": [],
            "meshes": [],
            "materials": [],
            "accessors": [],
            "bufferViews": [],
        }
        self.bin = bytearray()
        self.materials = {}
        # All geometry and animation remain Z-up beneath a single axis conversion.
        self.add("nodes", dict(name="Match", rotation=[-(2**-0.5), 0, 0, 2**-0.5]))
        self.g["images"] = [dict(bufferView=self.view(turf_texture()), mimeType="image/jpeg")]
        self.g["textures"] = [dict(source=0)]

    def add(self, table, item):
        self.g[table].append(item)
        return len(self.g[table]) - 1

    def node(self, name, parent=0, **kwargs):
        i = self.add("nodes", dict(name=name, **kwargs))
        self.g["nodes"][parent].setdefault("children", []).append(i)
        return i

    def view(self, b, target=None):
        self.bin.extend(bytes(-len(self.bin) % 4))
        desc = {"buffer": 0, "byteOffset": len(self.bin), "byteLength": len(b)}
        if target is not None:
            desc["target"] = target
        self.bin.extend(b)
        return self.add("bufferViews", desc)

    def array(self, data, *, target=None, bounds=False, norm=False):
        a = np.asarray(data)
        dims = a.shape[1] if a.ndim == 2 else 1
        ctype = {np.dtype("<f4"): 5126, np.dtype("<u2"): 5123, np.dtype("<u4"): 5125}[a.dtype]
        desc = dict(
            bufferView=self.view(a.tobytes(), target),
            componentType=ctype,
            count=len(a),
            type={1: "SCALAR", 2: "VEC2", 3: "VEC3", 4: "VEC4"}[dims],
        )
        if bounds:
            desc.update(
                min=np.atleast_1d(a.min(axis=0)).tolist(), max=np.atleast_1d(a.max(axis=0)).tolist()
            )
        if norm:
            desc["normalized"] = True
        return self.add("accessors", desc)

    def material(self, rough, turf):
        key = (round(float(rough), 3), turf)
        if key in self.materials:
            return self.materials[key]
        metal = 0.36 if rough < 0.30 else 0.17 if rough < 0.5 else 0.0
        pbr = dict(roughnessFactor=key[0], metallicFactor=metal)
        if turf:
            pbr["baseColorTexture"] = {"index": 0}
        label = "Marked turf" if turf else f"Surface {key[0]:.3f}"
        mat = self.add("materials", dict(name=label, pbrMetallicRoughness=pbr, doubleSided=True))
        self.materials[key] = mat
        return mat

    def mesh(self, name, vertices):
        # One indexed primitive per finish. Color is a normalized linear RGBA
        # attribute, so dark textiles retain detail and foliage can vary by leaf.
        v = np.ascontiguousarray(vertices, dtype="<f4").reshape(-1, 3, 10)
        rough = v[:, 0, 9]
        primitives = []
        for value in np.unique(rough):
            a = np.ascontiguousarray(v[rough == value].reshape(-1, 10))
            _, ids, indices = np.unique(a.view("V40").ravel(), return_index=True, return_inverse=True)
            u = a[ids]
            attr = {
                "POSITION": self.array(u[:, :3], target=34962, bounds=True),
                "NORMAL": self.array(u[:, 3:6], target=34962),
            }
            turf = name == "grass"
            if turf:
                uv = np.column_stack((0.5 + u[:, 0] / TURF_X, 0.5 - u[:, 1] / TURF_Y))
                attr["TEXCOORD_0"] = self.array(uv.astype("<f4"), target=34962)
            else:
                colors = np.full((len(u), 4), 65535, dtype="<u2")
                colors[:, :3] = np.rint(65535 * _linear(u[:, 6:9])).astype("<u2")
                attr["COLOR_0"] = self.array(colors, target=34962, norm=True)
            # Avoid the primitive restart sentinel at 65535.
            triangles = indices.reshape(-1, 3)
            # Collapsed centre rings are useful to the rasterizer, but have
            # duplicated vertices once indexed. Remove those zero-area faces.
            keep = np.all(triangles != np.roll(triangles, 1, axis=1), axis=1)
            indices = triangles[keep].ravel().astype("<u2" if len(u) < 65536 else "<u4")
            p = dict(
                attributes=attr,
                indices=self.array(indices, target=34963),
                material=self.material(value, turf),
            )
            primitives.append(p)
        return self.add("meshes", dict(name=name, primitives=primitives))

    def lighting(self):
        pos = [0.0, -10.2, 11.8]
        self.g["cameras"] = [
            dict(
                type="perspective", name="Sideline", perspective=dict(yfov=0.88, znear=0.045, zfar=180.0)
            )
        ]
        self.node("Sideline", camera=0, translation=pos, rotation=_look_at(pos, [0.0, 0.0, 0.44]))
        lights = [
            dict(type="directional", name="Sun", color=[1.0, 0.92, 0.81], intensity=3.4),
            dict(type="directional", name="Sky fill", color=[0.77, 0.88, 1.0], intensity=1.23),
        ]
        self.g["extensionsUsed"] = ["KHR_lights_punctual"]
        self.g["extensions"] = {"KHR_lights_punctual": {"lights": lights}}
        for k, direction in enumerate([[-0.437, -0.501, 0.747], [0.22, 0.27, 0.89]]):
            self.node(
                lights[k]["name"],
                rotation=_look_at(direction, [0.0, 0.0, 0.0]),
                extensions={"KHR_lights_punctual": {"light": k}},
            )

    def save(self, path):
        self.g["buffers"] = [dict(byteLength=len(self.bin))]
        desc = json.dumps(self.g, separators=(",", ":"), allow_nan=False).encode()
        desc += b" " * (-len(desc) % 4)
        self.bin += bytes(-len(self.bin) % 4)
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("wb") as f:
            f.write(struct.pack("<4sII", "glTF".encode(), 2, 28 + len(desc) + len(self.bin)))
            f.write(struct.pack("<I4s", len(desc), b"JSON"))
            f.write(desc)
            f.write(struct.pack("<I4s", len(self.bin), b"BIN\0"))
            f.write(self.bin)


def local_tracks(m, d, q):
    """Sample rigid transforms, then convert the whole tree to parent space."""
    pos = np.empty((len(q), m.nbody, 3))
    mat = np.empty((len(q), m.nbody, 3, 3))
    for i, state in enumerate(q):
        d.qpos[:] = state
        mj.mj_kinematics(m, d)
        pos[i] = d.xpos
        mat[i] = d.xmat.reshape(-1, 3, 3)
    inv = mat[:, m.body_parentid].swapaxes(-1, -2)
    trans = np.einsum("nbij,nbj->nbi", inv, pos - pos[:, m.body_parentid])
    rot = Rotation.from_matrix((inv @ mat).reshape(-1, 3, 3)).as_quat().reshape(len(q), m.nbody, 4)
    # Adjacent quaternion samples must lie in the same hemisphere.
    flips = np.where((rot[1:] * rot[:-1]).sum(-1) < 0, -1, 1)
    rot[1:] *= np.cumprod(flips, axis=0)[..., None]
    return trans, rot


def reference_samples(m, d, q, path):
    """Write seven world-space checks, independent of the GLB hierarchy."""
    samples = {}
    for i in np.unique(np.linspace(0, len(q) - 1, 7, dtype=int)):
        d.qpos[:] = q[i]
        mj.mj_forward(m, d)
        samples[int(i)] = {
            m.body(k).name: (d.xpos[k].tolist(), d.xmat[k].reshape(3, 3).tolist())
            for k in range(1, m.nbody)
        }
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(samples, allow_nan=False))


def export(source, output, reference=None):
    with np.load(source, allow_pickle=False) as run:
        q = run["qpos"]
        dt = float(run["dt"])
    m, d, _ = create()
    if q.ndim != 2 or q.shape[1] != m.nq or len(q) < 2 or not np.isfinite(q).all() or not dt > 0.0:
        raise ValueError("Expected a finite match recording with at least two poses and a positive dt.")
    if reference:
        reference_samples(m, d, q, reference)
    pos, rot = local_tracks(m, d, q)
    file = File()
    pitch = file.node("Training ground")
    for key, data in ground().items():
        file.node(key, pitch, mesh=file.mesh(key, data))
    file.lighting()
    file.g["asset"]["extras"] = {
        "source": Path(source).name,
        "dt": dt,
        "frames": len(q),
        "visualLicense": (Path(__file__).parent / "models/upstream/LICENSE").read_text(),
    }
    report = Path(source).with_suffix(".json")
    if report.exists():
        stats = json.loads(report.read_text())
        file.g["asset"]["extras"]["events"] = {
            kind: stats.get(kind, []) for kind in ("contacts", "goals")
        }
    animation = dict(name="Match", channels=[], samplers=[])
    file.g["animations"] = [animation]
    times = file.array((np.arange(len(q)) * dt).astype("<f4"), bounds=True)
    nodes = {0: 0}
    meshes = {}
    players = [robot(k) for k in (0, 1)]
    for b in range(1, m.nbody):
        name = m.body(b).name
        if name == "ball":
            mesh = file.mesh(name, football())
        else:
            key = name[2:]
            team = int(name.startswith("d_"))
            if key not in meshes or not np.array_equal(players[0][key], players[1][key]):
                meshes[key] = file.mesh(name, players[team][key])
            mesh = meshes[key]
        node = file.node(
            name,
            nodes[m.body_parentid[b]],
            mesh=mesh,
            translation=pos[0, b].tolist(),
            rotation=rot[0, b].tolist(),
        )
        nodes[b] = node
        for prop, values in [("translation", pos[:, b]), ("rotation", rot[:, b])]:
            if np.max(np.abs(values - values[0])) < 1.0e-8:
                continue
            idx = len(animation["samplers"])
            data = file.array(values.astype("<f4"))
            animation["samplers"].append(dict(input=times, output=data, interpolation="LINEAR"))
            animation["channels"].append(dict(sampler=idx, target=dict(node=node, path=prop)))
    file.save(output)
    print(f"{output}  {output.stat().st_size / 1e6:.2f} MB, {len(q)} poses, {(len(q) - 1) * dt:.2f} s")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run", type=Path, help="Match .npz from simulate.py")
    parser.add_argument("--out", type=Path, help="Destination .glb, defaults to recording stem")
    parser.add_argument(
        "--reference", type=Path, help="Write optional world-space checks for export_blend.py --check"
    )
    args = parser.parse_args()
    export(args.run, args.out or args.run.with_suffix(".glb"), args.reference)
