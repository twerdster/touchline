"""Run with Blender --background --factory-startup --python export_blend.py -- Match.glb.

This starts an empty scene and produces a packed Blender replay. The rigid
link meshes and keyframes come from the GLB through Blender's native importer.
"""

import argparse
import json
import struct
import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Vector


def metadata(src):
    with src.open("rb") as f:
        magic, ver, size, n, tag = struct.unpack("<4sIII4s", f.read(20))
        if (magic, ver, tag) != (b"glTF", 2, b"JSON") or size != src.stat().st_size:
            raise ValueError("Invalid glTF binary")
        return json.loads(f.read(n))["asset"]["extras"]


def check_samples(scene, reference):
    """Compare MuJoCo world transforms after undoing the importer's local basis."""
    basis = Matrix.Rotation(1.57079632679, 3, "X")
    maximum = max_rotation = 0.0
    samples = json.loads(reference.read_text())
    count = 0
    for frame, bodies in samples.items():
        scene.frame_set(int(frame))
        for name, (xyz, mat) in bodies.items():
            transform = bpy.data.objects[name].matrix_world
            maximum = max(maximum, (transform.translation - Vector(xyz)).length)
            delta = transform.to_3x3() @ basis - Matrix(mat)
            max_rotation = max(max_rotation, max(abs(v) for row in delta for v in row))
            count += 1
    print(
        f"{count} transforms checked. Max position error {maximum:.3g} m, rotation error {max_rotation:.3g}."
    )
    if max(maximum, max_rotation) > 1e-4:
        raise RuntimeError("Replay transforms differ from the simulated poses.")


def daylight(scene):
    # Blender's photometric conversion uses 683 lm/W. Explicit radiometric
    # strengths avoid dependence on the importer's light conversion setting.
    for obj in scene.objects:
        if obj.type == "LIGHT":
            obj.data.energy = 3.65 if obj.name == "Sun" else 0.78
            obj.data.angle = 0.039 if obj.name == "Sun" else 0.61
    world = scene.world = bpy.data.worlds.new("Open sky")
    world.use_nodes = True
    tree = world.node_tree
    tree.nodes.clear()
    bg = tree.nodes.new("ShaderNodeBackground")
    bg.inputs[0].default_value = (0.55, 0.72, 0.95, 1.0)
    bg.inputs[1].default_value = 0.62
    out = tree.nodes.new("ShaderNodeOutputWorld")
    tree.links.new(bg.outputs[0], out.inputs["Surface"])
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 32
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 1920
    scene.render.resolution_y = 1080
    scene.render.resolution_percentage = 100
    scene.camera = next(o for o in scene.objects if o.type == "CAMERA")
    scene.camera.data.lens = 24.5
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.view_settings.exposure = 0.5


def save_match(src, out, reference=None, preview=None):
    meta = metadata(src)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = round(1 / meta["dt"])
    scene.render.fps_base = scene.render.fps * meta["dt"]
    bpy.ops.import_scene.gltf(filepath=str(src))
    scene.frame_start = 0
    scene.frame_end = meta["frames"] - 1
    scene.sync_mode = "FRAME_DROP"
    scene.render.filepath = "//frames/match_"
    start, end = bpy.data.objects["ball"].animation_data.action.frame_range
    if abs(start) > 0.01 or abs(end - scene.frame_end) > 0.01:
        raise RuntimeError("Unexpected imported animation timing.")
    daylight(scene)
    for e in meta.get("events", {}).get("contacts", []):
        if e["body"] == "world":
            continue
        player = "Attack" if e["geom"].startswith("a_") else "Defense"
        label = e["geom"][2:].replace("_collision", "").replace("_", " ")
        scene.timeline_markers.new(f"{player} • {label}", frame=round(e["t"] / meta["dt"]))
    for e in meta.get("events", {}).get("goals", []):
        scene.timeline_markers.new("Goal", frame=round(e["t"] / meta["dt"]))
    license_note = bpy.data.texts.new("Robot visuals • license")
    license_note.write(
        "Optimus Gen 3 approximation, adapted from\n"
        "https://github.com/russellambriz/optimus-3d-interactive\n\n" + meta["visualLicense"]
    )
    bpy.ops.object.select_all(action="DESELECT")
    if reference:
        check_samples(scene, reference)
    scene.frame_set(0)
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                space = area.spaces.active
                space.overlay.show_overlays = False
                space.region_3d.view_perspective = "CAMERA"
                space.region_3d.view_camera_zoom = 15.0
                space.shading.type = "MATERIAL"
                space.shading.use_scene_world = True
                space.shading.use_scene_lights = True
    bpy.ops.file.pack_all()
    out.parent.mkdir(exist_ok=True, parents=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(out), compress=True)
    print(f"{out} • {len(scene.objects)} objects • {scene.frame_end} frame intervals")
    if preview:
        scene.frame_set(min(scene.frame_end, round(2.85 / meta["dt"])))
        scene.render.resolution_percentage = 66
        scene.cycles.samples = 6
        scene.render.filepath = str(preview)
        bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--out", type=Path)
    parser.add_argument(
        "--check", type=Path, help="Optional JSON of reference world poses keyed by frame and body"
    )
    parser.add_argument("--preview", type=Path, help="Render a separate PNG after saving")
    opt = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])
    save_match(
        opt.source.resolve(),
        (opt.out or opt.source.with_suffix(".blend")).resolve(),
        opt.check,
        opt.preview,
    )
