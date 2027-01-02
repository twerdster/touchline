# Touchline

[Play on the Moon](https://twerdster.github.io/touchline/?v=31&scene=moon&gravity=moon&boosters=on) · [Play in the park](https://twerdster.github.io/touchline/?v=31&scene=park&teams=2&seed=704) · [Download the source](https://github.com/twerdster/touchline/archive/refs/heads/main.zip)

[![Touchline kickoff with two humanoids, Earth and the lunar outpost](browser/dist/media/kickoff.jpg)](https://twerdster.github.io/touchline/)

[Watch the highlights](https://twerdster.github.io/touchline/media/highlights.mp4) · [Download the offline player](https://github.com/twerdster/touchline/releases/latest/download/Touchline-Offline.zip) · [Full match and highlights](https://github.com/twerdster/touchline/releases/tag/v1.0.0)

## Follow the next step

[Park at half speed](https://twerdster.github.io/touchline/?v=31&scene=park&teams=1&seed=99&plan=on&view=side&speed=0.5) · [Park 2v2](https://twerdster.github.io/touchline/?v=31&scene=park&teams=2&seed=704&plan=on&view=side) · [Moon 3v3](https://twerdster.github.io/touchline/?v=31&scene=moon&teams=3&seed=704&boosters=on&plan=on&view=side)

[Watch the eight-second preview](https://twerdster.github.io/touchline/media/motion-trails.mp4) · [Download the MP4](https://github.com/twerdster/touchline/releases/download/v1.8.1/Touchline-Motion-Trails.mp4)

Tap **Trails** beside **AI guide** or press **P**. Each robot has five paths, one for the head, one for each hand and one for each foot. Each path starts at the robot’s current position for that body part and fades toward a dot at the last planned position. The head trail is the lightest. The feet use the strongest team colors.

Pause and drag empty ground to see a step from the side. To bring back the connected poses, choose **Match settings → Motion preview → Full skeletons**. The toolbar button hides and restores whichever view you selected.

Both views use the same 19 future gait samples, spanning 20 to 380 milliseconds at normal speed. An unassisted lunar stride can take longer. The trails show the current plan. A kick, collision or new decision can change it. A player getting up has no gait preview.

[How the preview works](browser/README.md#motion-trails) · [Open the skeleton view](https://twerdster.github.io/touchline/?v=31&scene=park&teams=1&seed=99&plan=full&view=side&speed=0.5)

**Throw the kitchen sink** · [Park](https://twerdster.github.io/touchline/?v=31&scene=park&seed=99&props=on&drop=sink) · [Moon](https://twerdster.github.io/touchline/?v=31&scene=moon&seed=99&props=on&drop=sink)

Tap **Throw → Kitchen sink** during a match. Tap the pitch to drop it or swipe to launch it. You can drag it as the game continues. On smaller screens look for **Sink**.

## Watch the AI work in 1.7.0

[Compare every policy](https://twerdster.github.io/touchline/guide/index.html?v=31&scene=park&teams=2&red=sight&blue=vision) · [Download all candidates and checks](https://github.com/twerdster/touchline/releases/download/v1.7.0/Touchline-Policies.zip) · [Training recipe](browser/league/README.md)

The head cameras are spectator views. Most controllers use numbers from the simulator. Limited sight uses detections and short-lived estimates. Visual coach uses four low-resolution masks, body data and words. A shared planner can use exact positions downstream of either restricted decision. The **AI guide** opens with the current teams and gravity. Pick one situation to see each controller’s observation, decision, movement and training side by side.

Fresh browser matches open 2v2. A dotted line shows the intended pass and a solid line marks the measured exchange. Tap **Passes** to see how many reached a teammate out of all directed kicks. Use the size menu to start a duel, pairs or trios. The separate streaming host still runs duels.

## Team play

[2v2 in the Park](https://twerdster.github.io/touchline/?v=31&scene=park&teams=2&seed=704) · [3v3 on the Moon](https://twerdster.github.io/touchline/?v=31&scene=moon&teams=3&seed=704&boosters=on) · [Look through the AI view](https://twerdster.github.io/touchline/?v=31&scene=park&vision=on&targets=on&red=sight&blue=vision&seed=99) · [Try a hurdle in slow motion](https://twerdster.github.io/touchline/?v=31&scene=park&seed=99&props=on&drop=hurdle&speed=0.5)

Choose **AI Policy** under either team color to switch its lead robot during a match. Each team defends the goal in its own color. Drag a robot to pull it off balance, or move the ball to make everyone replan. In **Match settings**, choose one, two or three players per side and start a new match. In pairs and trios the extra robots spread out, offer a pass or cover the goal. **Diagonal pass** sets the opening positions. Defenders can intercept and the kicker can miss.

**AI view** shows what each lead policy uses. **Target poses** highlights one reference pose and its aim point. Tap **Throw** during play, select a hurdle, chair, table, fridge or kitchen sink and tap or swipe the pitch. Robots can push off and tuck a foot over a low beam. They try to steer around tall furniture. Drag the ball, a robot or furniture without pausing. Release to let inertia take over. Pause before dragging the ball for a precise placement. The Park collects scuffs as they play. Turn on sound for ball impacts and the crowd.

The new [passing model](browser/league/README.md#passing-in-170) estimates interception risk. Physical contact decides where the ball goes. The body and get-up networks are unchanged. Team games take more CPU time. For smoother play on older phones, start with 1v1. [Download measurements](https://github.com/twerdster/touchline/releases/tag/v1.7.0) or read the [controls and testing guide](browser/README.md).

## Automatic lineups in 1.5.1

[Play the lunar specialist](https://twerdster.github.io/touchline/?v=26&scene=moon&seed=2027&boosters=on&red=lunar&blue=classic) · [Try a visual instruction](https://twerdster.github.io/touchline/?v=26&scene=park&seed=99&red=sight&blue=classic&coach=shoot) · [Compare all nine](https://twerdster.github.io/touchline/league/index.html?v=26) · [Download trained actors](https://github.com/twerdster/touchline/releases/download/v1.5.0/Touchline-Policies.zip)

**Auto follows gravity.** In lunar gravity both robots run the Lunar specialist. In Earth gravity Red uses Coach and Blue uses Limited sight. Tap **Policy lab** under the clock for coaching instructions. Choose a named controller to keep it through gravity switches, or **Use auto** to restore the defaults. Apply picks with **Start new match**. The Python host keeps its own controls.

Try the new **Quick exchange** Moon opening. In the test match, the two robots scored a goal each in the first 12 seconds. Drag the ball to change the play or turn on Paths to see the defender replan. [See the opening tests, training times and browser speeds](https://twerdster.github.io/touchline/league/index.html?v=26#networks).

Seven small tactical networks trained on short MuJoCo plays. Another PPO actor adjusts all 29 joint targets. A ninth model chooses skills using a simplified first-person image and coaching words. The existing motor tracker, physics and get-up controller stay in the loop. See [how we trained and tested the policies](browser/league/README.md) and [download the 36 full browser games as CSV](https://github.com/twerdster/touchline/releases/download/v1.5.0/Touchline-Matches.csv).

## Source, training and licenses

[View on GitHub](https://github.com/twerdster/touchline) · [Training credits and notices](https://twerdster.github.io/touchline/licenses/index.html?v=26) · [Apache 2.0](LICENSE) · [Project notice](NOTICE)

The original Touchline code is licensed under the [Apache License, Version 2.0](LICENSE). **Third-party code, models, weights, data, motion clips and artwork retain their own terms.** Keep the [individual notices](browser/public/licenses/) with each distribution.

### What runs in a match

| Component | How it works |
| --- | --- |
| Body control | NVIDIA trained the [G1 tracker](assets/tracker/MODEL_CARD.md) with [ProtoMotions](https://github.com/NVlabs/ProtoMotions) in [Isaac Lab](https://github.com/isaac-sim/IsaacLab), using [PPO](https://arxiv.org/abs/1707.06347) and an [adversarial motion prior](https://xbpeng.github.io/projects/AMP/) on [BONES-SEED](https://huggingface.co/datasets/bones-studio/seed). The pretrained tracker follows reference poses at up to 50 Hz. |
| Getting up | [ovc24’s G1 getup_v8](assets/getup/README.md) controls 23 joints after a fall. It was trained with [RSL-RL](https://github.com/leggedrobotics/rsl_rl) PPO in [mjlab](https://github.com/mujocolab/mjlab). Both players use the same frozen actor and keep their own observation history. |
| Footwork and tactics | [MotionBricks](https://github.com/NVlabs/motionbricks) generated seven reference cycles offline. A mirrored sidestep supplies the eighth clip. Touchline [plans attacks and defense](browser/src/tactics.js) and [tests foot contacts](browser/src/strike.js) in simulation. |
| Passing | A [logistic model](browser/league/pass.js) trained on 160,000 simplified passing situations estimates the chance of reaching a teammate. [Team tactics](browser/control/squad.js) combine that estimate with progress and pressure. |
| Lunar boosters | A [NumPy](https://numpy.org/) cross-entropy search with a frozen [MimicNow](https://github.com/wangyenjen/MimicNow) tracker fitted the [Sport thrust controller](browser/flight/boost.js). The browser uses the fitted coefficients with BONES-SEED. |
| Runtime | [MuJoCo](https://github.com/google-deepmind/mujoco) simulates contact and motors at 200 Hz. [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) evaluates the tracker, and [Three.js](https://github.com/mrdoob/three.js) draws the match. |

### Separate experiments

Five custom NumPy PPO trials tested small joint corrections with BONES-SEED or MimicNow. A get-up trial used [RayZhao’s checkpoint](https://huggingface.co/RayZhao/supermimic_getup) from an [independent reproduction](https://github.com/Mr-Zqr/SuperMimic-Reproduced) of [SuperMimic](https://supermimic.github.io/), with [mjlab](https://github.com/mujocolab/mjlab) actuator settings. The browser experiments used [PyTorch](https://pytorch.org/) and [ONNX](https://onnx.ai/) for model export.

A supervised [QMimic](https://github.com/thomasbi1/qmimic) trial fitted only the output layer of a [JAX](https://docs.jax.dev/) policy. [GEAR-SONIC](https://huggingface.co/nvidia/GEAR-SONIC) was evaluated in a [native running drill](assets/runner/README.md). These experimental checkpoints are separate from the public match. See the [experiment credits](https://twerdster.github.io/touchline/licenses/index.html?v=26#experiments) for project and model links.

## Balance and finishing in 1.4

[Try a fall in the park](https://twerdster.github.io/touchline/?v=24&scene=park&seed=703) · [Try it on the Moon](https://twerdster.github.io/touchline/?v=24&scene=moon&gravity=moon&seed=703) · [Match results](https://github.com/twerdster/touchline/releases/download/v1.4.0/Touchline-Results.csv)

Select **Get up & play** in Match settings to start both players off balance. Each robot has to push against the ground, find its feet and hold its balance before chasing the ball. The clock keeps running. A player pinned against the boards can try again from its current position.

Players now brake for turns and approaching boards. When they have a clear lane, they commit to the shot and aim inside the posts. [The browser guide](browser/README.md#balance-and-finishing-in-14) explains the new controls, match comparisons and limits.

## Sole drag-back in 1.3.1

[Watch Red in the Park](https://twerdster.github.io/touchline/?v=22&scene=park&seed=701&speed=0.5) · [Watch Blue on the Moon](https://twerdster.github.io/touchline/?v=22&scene=moon&seed=702&speed=0.5) · [Start a regular match](https://twerdster.github.io/touchline/?v=22&scene=park)

Either player can now use a sole drag-back under pressure. The player shifts weight, lifts one foot over the ball and rolls it back with the sole. The planner checks the maneuver in a copy of the physics simulation before trying it on the field.

Choose **Match settings → Starting formation → Drag-back · Red** or **Drag-back · Blue** for a close challenge at kickoff. Both links open at half speed. Reset to see the opening again, or tap the speed control to change the pace. The match continues for the usual three minutes of play.

## Playing the boards in 1.3

[Play in the Park](https://twerdster.github.io/touchline/?v=21&scene=park) · [Play on the Moon](https://twerdster.github.io/touchline/?v=21&scene=moon&gravity=moon&boosters=on) · [Try the Moon without boosters](https://twerdster.github.io/touchline/?v=21&scene=moon&gravity=moon&boosters=off)

Both pitches now measure 15 × 10.2 m. Each side is 50% longer, with the same robots, ball and goal mouth. A hard shot pushes out the mesh and sends a ripple along the cords. The ball stays in play against the net for a moment before kickoff.

Tap **Boosters** or press **B** to switch landing assistance without restarting. The switch appears in lunar gravity. Open **Match settings → Playing style** for Possession or First Touch. Auto chooses Possession under Earth gravity and First Touch under lunar gravity.

At the boards, one robot approaches at an angle while the other covers the exit. Across 40 paired starts on the larger field, the robots cleared 25 balls in six seconds with this feature and five with it disabled. Tight corners can still trap the ball. [Read the test method](browser/README.md#playing-the-boards).

To play offline, unzip [Touchline-Offline.zip](https://github.com/twerdster/touchline/releases/latest/download/Touchline-Offline.zip), keep the licenses folder beside **Touchline.html** and open the HTML file in a desktop browser. Use the play links on phones.

## Rendering in 1.2

[Compare matched frames](https://github.com/twerdster/touchline/releases/download/v1.2.0/Touchline-Comparison.jpg) · [Download performance data](https://github.com/twerdster/touchline/releases/download/v1.2.0/Touchline-Rendering.json)

The updated browser renderer adds turf fibres, contact shadows, leather grain, brushed metal, woven fabric and lunar panel detail. It keeps the original worker, camera motion, animation and geometry. The [browser guide](browser/README.md#rendering-in-12) includes the mobile performance results, reproduction commands and limitations.

Two teams of autonomous humanoids have three minutes to score. Both attack and defend. Drag the ball into open space and watch the players change their runs. Turn on **Paths** to see defensive predictions and the intended shot. Tap **Cams** for both visors or a team name for one.

Your first match opens on the Moon at 1.62 m/s². Press **G** or tap **Moon gravity** to switch between 1.62 and 9.81 m/s². Small exhaust flashes mark the brief downward pushes that help a robot land after a high jump. **Park** uses Earth gravity and hides the packs and gravity control. Switch back to the Moon with **L** and your last lunar setting returns. The match clock keeps going through scenery changes.

A modern browser with WebGL 2 and WebAssembly runs the match locally. The first load includes the physics engine, neural tracker and 3D scene. You can play without an account or a dedicated GPU. Speed varies by device.

## Faster mobile play and After Hours

The on-device edition uses JavaScript and Three.js for presentation. MuJoCo and ONNX Runtime Web run as WebAssembly in a worker. Python drives the native simulation and optional streaming host. Neither edition requires an NVIDIA GPU. The tracker is pretrained.

In lunar gravity, tap **Boosters**, use **Match settings → Descent boosters**, or press **B**. This removes the packs and turns off the forces in live play and kick forecasts. Gravity stays at 1.62 m/s². The browser saves your choice. [Start unassisted](https://twerdster.github.io/touchline/?scene=moon&gravity=moon&boosters=off). Falls are more common without assistance. The Python viewer also supports **B** and the `--lunar --no-boosters` launch options.

Tap the small gold octagon in **Match settings** or press **X**. Three robots charge Titan in a choreographed arena loop. **Back to match** or **Esc** restores the same score, time and play state. The arena runs on its own clock, separate from the physical soccer simulation.

## Run the browser build locally

From the repository root, run the following and open [localhost](http://127.0.0.1:8080/).

```sh
python3 -m http.server 8080 --bind 127.0.0.1 --directory browser/dist
```

## Run the Python simulation

The desktop build was developed on Apple Silicon with Python 3.12. The browser host dependencies include the native simulation packages.

```sh
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r browser-requirements.txt
python full_match.py --live --seed 43
```

Add `--lunar` for low gravity or `--lunar --no-boosters` to play without descent assistance. Run `python browser_server.py --open` to view Python physics through the same web interface. For a headless match and command replay, run the following.

```sh
python full_match.py --seed 43 --lunar --out runs/Moon
python match_verify.py runs/Moon.npz
python -m unittest discover -s tests
```

## GitHub Pages

Source, tests and a ready-to-serve build live on [main](https://github.com/twerdster/touchline/tree/main). GitHub Pages serves [gh-pages](https://github.com/twerdster/touchline/tree/gh-pages), a separate branch containing the contents of `browser/dist` at its root. The [browser guide](browser/README.md#publish-a-build) describes the release steps.

## How it works

The simulation uses Unitree G1 mechanics underneath a community Optimus-inspired shell. It is an independent fan project. No Tesla controller or robot telemetry is involved. Each planner receives ground-truth state. MotionBricks generated the reference cycles and a pretrained BONES-SEED tracker follows them with joint targets. MuJoCo computes contact and motion. An independent motor policy gets each player back up. Optional lunar thrust is disabled during recovery. The browser and native solvers can produce different plays.

See the [code map](SUMMARY.md), [browser build and controls](browser/README.md), [streaming guide](browser/SERVER.md), [robot model](models/README.md) and [third-party notices](https://twerdster.github.io/touchline/licenses/index.html?v=26). The bundled models, motion data, libraries and artwork retain their individual terms. Review their notices before reuse.
