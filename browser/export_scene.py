"""Build an unanimated field and individually addressable shells for both live views."""

import json
import shutil
import sys
from pathlib import Path
import numpy as np
import mujoco as mj

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from engine import create, scene_xml  # noqa: E402
from ball_paths import ball_xml  # noqa: E402
from full_match import kickoff  # noqa: E402
from export_glb import File, robot, football  # noqa: E402
from pitch import _Ground  # noqa: E402


class WebGround(_Ground):
    """Keep full goal meshes and nearby trees. Use fewer distant leaf triangles."""

    def crowns(self, xyz, radii, colors, sprays=48):
        super().crowns(xyz, radii, colors, 6 if sprays > 20 else 0)

    def tree(self, x, y, h, shade, distant=False):
        if not distant or (y > 0 and abs(x) < 16):
            super().tree(x, y, h, shade, distant)


def ground():
    park = WebGround()
    park.boards()
    park.goals()
    park.landscape()
    park.planting()
    park.lawn()
    return {k: np.concatenate(v, axis=0) for k, v in park.parts.items()}


def export(out):
    out.mkdir(exist_ok=True, parents=True)
    m, d, _ = create(match=True)
    (out / "match.xml").write_text(scene_xml(match=True))
    (out / "ball.xml").write_text(ball_xml())
    formations = {}
    for seed in [2027, 318, 43, 22, 2028, 99]:
        rng = np.random.default_rng(seed)
        formations[seed] = [kickoff(rng, k) for k in range(100)]
    (out / "pitch.json").write_text(
        json.dumps(
            dict(
                formations=formations,
                toes=[
                    m.geom(name + "_toe").id for name in ["a_left", "a_right", "d_left", "d_right"]
                ],
            ),
            separators=(",", ":"),
        )
    )
    cfg = formations[2027][0]
    d.qpos[[0, 1, 36, 37]] = [-cfg["start"], cfg["width"], cfg["defense"], cfg["cover"]]
    mj.mj_kinematics(m, d)
    f = File()
    f.g["asset"]["generator"] = "Touchline | Untimed rigid-body geometry"
    park = f.node("Park")
    for k, arr in ground().items():
        # The camera-side cutaway avoids obscuring the ball across the near line.
        if k in ("wood", "trim"):
            tris = arr.reshape(-1, 3, 10)
            mask = (tris[:, :, 1] < -3.64).all(axis=1) & (np.abs(tris[:, :, 0]) < 5.34).all(axis=1)
            tris[mask, :, 2] *= 0.08
        f.node(k, park, mesh=f.mesh(k, arr))
    shells = [robot(k) for k in (0, 1)]
    meshes = {}
    for b in range(1, m.nbody):
        name = m.body(b).name
        if name == "ball":
            mesh = f.mesh(name, football())
        else:
            key = name[2:]
            team = int(name.startswith("d_"))
            if not team or not np.array_equal(shells[0][key], shells[1][key]):
                meshes[key] = f.mesh(name, shells[team][key])
            mesh = meshes[key]
        f.node(
            name,
            mesh=mesh,
            translation=d.xpos[b].tolist(),
            rotation=d.xquat[b, [1, 2, 3, 0]].tolist(),
            extras={"body": b},
        )
    f.save(out / "arena.glb")
    for prefix, src in [
        ("optimus", "models/upstream/LICENSE"),
        ("g1", "assets/g1/NOTICE.md"),
        ("g1", "assets/g1/LICENSE.robot"),
        ("g1", "assets/g1/LICENSE.unitree"),
        ("g1", "assets/g1/LICENSE"),
    ]:
        dest = out / "licenses" / prefix
        dest.mkdir(exist_ok=True, parents=True)
        shutil.copyfile(ROOT / src, dest / Path(src).name)
    print((out / "arena.glb").stat().st_size, "bytes", m.nbody, "bodies")


if __name__ == "__main__":
    export(ROOT / "browser/public")
