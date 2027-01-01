# Optimus Gen 3 visual model

The render meshes in `optimus.py` adapt [Russell Ambriz's community Gen 3 model](https://github.com/russellambriz/optimus-3d-interactive/tree/477b5902556bd903e5bf762367787f45ca1e3393). The original Three.js source and copyright notice are included in [upstream/robot.js](upstream/robot.js) and [upstream/LICENSE](upstream/LICENSE). The source file's SHA-256 is `de7aa67667d689da171a861bc98d04c9f3b10c567187d5a30706e4ed867d876a`.

The port retargets the body splines to the 30 rigid links of the 29-axis Unitree G1. The current shell uses [Tesla's demonstration](https://x.com/Tesla/status/2138675713834365309/video/1) as a visual reference. The frontal view around 00:14 informed the chin taper, silver visor rim, dark textile hood and champagne chest plate. The views around 01:18, 01:22 and 02:22 show the shoulder inserts, rear plate cutout, dark trousers and boots. The segmented gloves, ribbed cuffs and covered elbow pivots use the closer views around 02:02 and 02:25. Red and blue bands on the upper arms and boot collars identify the teams.

This is a visual approximation. The physical dimensions, inertias, contacts and joint limits come from the simulation's G1 model. The head follows the torso and each hand has a fixed relaxed grip. Neither the source mesh nor this port represents Tesla CAD, an Optimus controller or measured Optimus dynamics.

Call `models.optimus.build(team)` with 0 for the red player and 1 for blue. Each dictionary key is an unprefixed MuJoCo body name. Corresponding arrays contain triangle vertices in local metres with position, unit normal, sRGB color and roughness in ten float32 columns. The renderer uses the simulated world transforms directly. Regeneration requires NumPy and SciPy only.

## Browser materials and cameras

Run `python browser/export_scene.py` from the project root in the simulation environment to rebuild `browser/public/arena.glb`. The mesh carries the contour seams, small compression folds, seals, finger segments, soles and rounded visor trim. Each player uses 61,772 triangles. The sewn surfaces are rigid panels with modeled folds. They can overlap at extreme joint angles.

The live viewer adds a local, mipmapped knit texture and view-dependent highlights through [finishes.js](../browser/src/finishes.js). Its roughness keys match the Python material constants. The visor and satin surfaces use an approximate lighting environment for the active setting. They do not render live reflections of the other player. The exported GLB uses standard glTF materials and vertex colors without these browser shader additions.

The lens in [cameras.js](../browser/src/cameras.js) sits at `[0.092, 0, 0.443]` metres in the torso frame. Forward is +X, left is +Y and up is +Z. The front of the visor reaches approximately 0.0835 m in X. These are virtual display cameras. They have no role in the controller's state estimates.

## Editable replay and independent verification

From the repository root, run the following with the Python environment activated. Replace `runs/match.npz` with the chosen recording.

```sh
python export_glb.py runs/match.npz --out runs/Match.glb --reference runs/poses.json
blender -b --factory-startup --python-exit-code 2 --python export_blend.py -- runs/Match.glb --check runs/poses.json --preview runs/inspection.png
```

The first command samples body transforms from recorded joint states, converts them to parent-relative glTF tracks and embeds indexed meshes, lights, a camera and a marked turf texture. The optional reference file holds MuJoCo world transforms at seven frames. The second command compares the imported Blender scene with those transforms, packs the file as `runs/Match.blend`, sets the playback rate and lighting, and renders a quick inspection image. Supplying the matching JSON report alongside the NPZ also adds contact and goal timeline markers. The GLB and Blender files replay the measured motion. Run the simulator to change player decisions or recompute collisions.
