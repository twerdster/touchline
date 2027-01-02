# Touchline code map

Start with [README.md](README.md) to play, install the Python environment or verify a match.

| Area | Python | Browser |
| --- | --- | --- |
| Match clock, team roles and restarts | `full_match.py`, `continuity.py` | `browser/src/match.js`, `tactics.js`, `continuity.js` |
| Robot and ball dynamics | `engine.py`, `ball_paths.py`, `lunar.py` | `match.js`, `forecast.js`, `gravity.js` |
| Run, shoot and defend | `cycle_stream.py`, `tracker.py`, `shooting.py`, `defense.py` | `gait.js`, `strike.js`, `forecast.js` |
| Presentation and interaction | `pitch.py`, `models/optimus.py`, `graphics.py` | `main.js`, `scene.js`, `cameras.js`, `spectators.js` |
| Diagnostics | `tests/`, `match_verify.py`, `attack_audit.py` | `browser/test-*.mjs`, `browser/src/*.test.mjs`, `browser/check-*.mjs` |

The repository keeps source and tests on `main`. The standalone GitHub Pages site uses a subtree split of `browser/dist` on `gh-pages`. The [browser guide](browser/README.md) covers building, testing and publication. The Python host reads its bundled viewer from `browser/dist`.

## Motion trails in 1.8.1

[Park at half speed](https://twerdster.github.io/touchline/?v=31&scene=park&teams=1&seed=99&plan=on&view=side&speed=0.5) · [Park 2v2](https://twerdster.github.io/touchline/?v=31&scene=park&teams=2&seed=704&plan=on&view=side) · [Moon 3v3](https://twerdster.github.io/touchline/?v=31&scene=moon&teams=3&seed=704&boosters=on&plan=on&view=side) · [Offline ZIP](https://github.com/twerdster/touchline/releases/download/v1.8.1/Touchline-Offline.zip)

[Watch the eight-second preview](https://twerdster.github.io/touchline/media/motion-trails.mp4) · [Download the MP4](https://github.com/twerdster/touchline/releases/download/v1.8.1/Touchline-Motion-Trails.mp4)

**Trails** and **P** switch the selected motion preview on or off. The default preview follows the head, palms and forefeet. **Match settings → Motion preview** also offers full skeletons. Existing `plan=on` links use the five paths. To reproduce the old view, change the link to `plan=full`.

See [browser notes](browser/README.md#motion-trails) for how `browser/src/posePlan.js` samples a measured point plus 19 future references and `browser/src/motionTrails.js` draws them in one call. No new training, planner or physics changes. The browser retries an unavailable WebGL context once during initialization. Run `browser/check-plan.mjs` and `browser/check-recovery.mjs` as described in the notes.

## Full pose plan in 1.8.0

[Park at half speed](https://twerdster.github.io/touchline/?v=30&scene=park&teams=1&seed=99&plan=full&view=side&speed=0.5) · [Park 2v2](https://twerdster.github.io/touchline/?v=30&scene=park&teams=2&seed=704&plan=full) · [Moon 3v3](https://twerdster.github.io/touchline/?v=30&scene=moon&teams=3&seed=704&boosters=on&plan=full&view=side) · [Offline ZIP](https://github.com/twerdster/touchline/releases/download/v1.8.0/Touchline-Offline.zip) · [Measurements](https://github.com/twerdster/touchline/releases/tag/v1.8.0)

[Watch the eight-second preview](https://twerdster.github.io/touchline/media/pose-plan.mp4) · [Download the MP4](https://github.com/twerdster/touchline/releases/download/v1.8.0/Touchline-Pose-Plan.mp4)

The match toolbar and **P** toggle 19 live references per active player. The worker uses scratch forward kinematics in `browser/src/posePlan.js`. `browser/src/planTrail.js` draws a single fading instanced trail for both teams. Target poses still highlights sample eight. The controls and links work in the browser and offline. The Python stream remains unchanged.

Mobile team forecasts use `browser/flight/preview.js` for isolated kicks and dribbles. The live solver and learned weights are unchanged. Shared robot meshes, clock-aware mobile rendering and interpolation reduce overhead. Read the [browser notes](browser/README.md#full-pose-plan) for timing comparisons and limitations. Run `node browser/check-plan.mjs` with HOST_ORIGIN, CHECKS_DIR and optionally OFFLINE_PATH to check submissions to WebGL, both controls, seven layouts, all team sizes and pause integrity.

## Kitchen sink in 1.7.1

[Park](https://twerdster.github.io/touchline/?v=29&scene=park&seed=99&props=on&drop=sink) · [Moon](https://twerdster.github.io/touchline/?v=29&scene=moon&seed=99&props=on&drop=sink) · [Offline player](https://github.com/twerdster/touchline/releases/download/v1.7.1/Touchline-Offline.zip)

Use **Throw → Kitchen sink** or **Sink** on a narrow screen. The 24 kg prop uses an open compound collider in `browser/control/obstacles.js` and a single merged mesh from `browser/src/sink.js`. Five objects can coexist, one of each kind. The optional physics model is active between the first throw and Clear. Ordinary play, training weights and the Python host are unchanged. The browser checks cover kickoff links, six tray sizes, live drags, rethrows, and a physical catch in the open bowl. See [browser tests](browser/README.md#verifying-the-guide-and-live-edits).

## Inside the AI in 1.7.0

[Park pairs](https://twerdster.github.io/touchline/?v=28&scene=park&teams=2&seed=704) · [Lunar one-two](https://twerdster.github.io/touchline/?v=28&scene=moon&teams=3&seed=704&boosters=on) · [AI guide](https://twerdster.github.io/touchline/guide/index.html?v=28&scene=park&teams=2&red=sight&blue=vision) · [Downloads](https://github.com/twerdster/touchline/releases/tag/v1.7.0)

Start with [the browser controls](browser/README.md) and [the training recipe](browser/league/README.md). The guide explains all eleven menu options in the same three 1v1 situations. Regenerate its embedded examples with `node browser/public/guide/replay.mjs` after a model update. The diagram is for the reader. Neither the head cameras nor the overhead drawing goes into the actors. The shared planner has full state even when the skill selector uses limited observations. Team roles and passing use a separate planner. Each menu chooses the lead robot.

The browser opens fresh games in pairs. The control strip exposes Throw, size, Passes and AI guide. Live drags use forces and paused ball placement remains available. The worker uses a second precompiled physics model for throws. The Python streaming host remains a 1v1 game. The [browser guide](browser/README.md#verifying-the-guide-and-live-edits) lists touchscreen checks. Bundle guide, league and licenses with the standalone player.

All nine trainable choices received additional practice. Coach, Limited sight, Visual coach and Joint control use new weights. The other five retain earlier weights after comparison. The shared movement tracker and recovery actor stayed frozen. Tests also cover fitted turns, follow-up touches and the pass estimator. In six matched three-minute team games, completed passes increased from 9 to 19 and goals from 12 to 16, with falls up from 20 to 32. The formations were used during tuning. The iPhone 12 played the Park duel at real time and team games at 0.63–0.84× in short samples. The release includes per-game and playback CSVs.

## Team play in 1.6.0

[Pairs](https://twerdster.github.io/touchline/?v=27&scene=park&teams=2&seed=704) · [Trios](https://twerdster.github.io/touchline/?v=27&scene=moon&teams=3&seed=704&boosters=on) · [Hurdle](https://twerdster.github.io/touchline/?v=27&scene=park&seed=99&props=on&drop=hurdle&speed=0.5) · [Downloads](https://github.com/twerdster/touchline/releases/tag/v1.6.0)

The on-device player still opens with the original team size and gravity-dependent Auto picks. Red and Blue can change their lead AI policy during play. The worker serializes edits between motor ticks. The new formation 704 stages a diagonal pass in pairs and trios. [Browser instructions](browser/README.md) cover settings, gestures, URL parameters and tests. The Python host stays 1v1.

| Module | Responsibility |
| --- | --- |
| `browser/control/squad.js`, `browser/league/pass.js` | Add independent physical robots after the ball, choose chasers and support, score lanes and record pass contacts. See the [training guide](browser/league/README.md#passing-in-160). |
| `browser/control/turn.js`, `shot.js`, `browser/flight/kicks.js` | Read loaded shoe contacts, reach and pivot, evaluate open shots and pass-specific swings. |
| `browser/control/obstacles.js`, `browser/src/interact.js`, `props.js` | Spring pulls, freely moving furniture, geometry-based avoidance, hurdle steps and push-off. |
| `browser/src/coachView.js`, `pitchDetails.js`, `audio.js` | Lead policy displays, gait references, goal signs, leaves, surface wear and recorded effects. |

The measured 2v2 and 3v3 trials run the browser solver in Node. The single-player-per-side trials use the packaged Chrome worker. The new device samples measure 6.5 seconds per condition. Do not generalize these to thermal performance or describe policy classification accuracy as the percentage of passes completed. Earlier release measurements below refer to those earlier builds. Original code remains Apache-2.0 and the original outside notices remain in place.

## Automatic lineups in 1.5.1

[Play on the Moon](https://twerdster.github.io/touchline/?v=26&scene=moon&boosters=on) · [Play in the park](https://twerdster.github.io/touchline/?v=26&scene=park) · [Training and speed](https://twerdster.github.io/touchline/league/index.html?v=26#networks) · [Offline game](https://github.com/twerdster/touchline/releases/download/v1.5.1/Touchline-Offline.zip)

[The shared lineup resolver](browser/league/lineup.js) selects two Lunar specialists under Moon gravity or Coach versus Limited sight under Earth gravity. The UI passes Auto to both slots unless an explicit lineup is supplied. A gravity edit switches only automatic slots. Typed picks stay fixed. The original controllers remain available using Original 1.4 in the lab. The host remains independent. The score, clock and physical state survive a gravity edit. URL parameters keep the starting formation and explicit picks.

Fresh on-device matches open with Quick exchange (2620) in Moon gravity and Open field (99) in Earth gravity. Rebuild the pitch through browser/export_scene.py. Existing explicit seeds still work. The [opening comparison](browser/public/league/openings.csv) includes 24 short screens, 34 full selection games and six automatic verification games. Mobile and desktop planning reproduced the same ball impacts, goal times and scores in all three final fixtures. The Park game finished 4–1 and the boosted Moon game finished 1–3 with no falls in either. Without boosters the Moon game finished 0–2 with three falls. These openings were chosen for viewing.

The [browser timings](browser/public/league/runtime.csv) cover all nine actors, both original players and both automatic lineups on a Mac and an iPhone 12. The iPhone default match clocks ran at 0.990–0.997× during short samples. Joint control on both sides ran at 0.692–0.783×. See the [method](browser/league/README.md). Run browser/check-realtime.mjs for the rendered Chrome benchmark, browser/check-auto.mjs for gravity and controller edits and the two existing league checks for the menu and results. The offline ZIP needs both licenses and league directories. The workers use the same trained weights as 1.5.0. No additional training.

## Policy lab in 1.5.0

Version 1.5.0 introduced nine independently selectable experiments. Its benchmark opponent was Original 1.4. [Training and evaluation](browser/league/README.md) covers the methods, research sources, instructions and limits. Controllers run locally. The interface in `browser/src/main.js` passes a lineup through `worker.js` to `browser/control/football.js`. Skill choices follow the existing possession and defensive proposals. The joint residual runs immediately before gait actuation. Reset history on kickoff, ball placement, gravity changes and recovery.

The seven tactical checkpoint exports are in `browser/league/models.json`. The visual and joint actors are in `sight.json` and `motor.json` alongside it. The [joint pilot](league/motor/README.md) also has a native parity test. The historical 36-game benchmark records the 1.5.0 worker hash and both color assignments per venue. Run `browser/check-league-matches.mjs` after rebuilding any policy and use `browser/league/report.mjs` before publishing new results. The report checks hashes. Include both `dist/league` and `dist/licenses` beside the offline HTML. Verify the controls and results with the two league UI checks.

The nine controllers completed 36 full matches against Original 1.4 on two new kickoff sequences. With both colors tested, the challengers recorded 17 wins, eight draws, 11 losses and 50 goals to 35. Coach and Limited sight each won three times. Lunar specialist won twice on the Moon and drew twice in the park. These are screening results. Two classic-only browser matches reproduced the original score, contacts, timing, falls and speed measurements. See [the comparison](browser/public/league/summary.csv).

## Balance and finishing in 1.4

Use [the browser guide](browser/README.md#balance-and-finishing-in-14) for paired matches and the Get up & play drill. Both solvers run the [MIT-licensed G1 policy](assets/getup/README.md) on the measured state. Keep the ONNX file and its notice together. The player must balance on a loaded foot. There is no in-play root correction for falls. Native replay reconstructs controller gains in `match_verify.py`.

| Area | Native | On device |
| --- | --- | --- |
| Recovery | `recovery.py`, `continuity.py` | `browser/src/getup.js`, `match.js` |
| Pace and finishing | `athletic.py`, `defense.py` | `browser/src/pace.js`, `cadence.js`, `browser/control/play.js`, `browser/flight/kicks.js` |
| Boundaries | `pitch.py`, `engine.py` | Exported pitch, match and ball models plus `browser/src/moon.js` |

Run the native unit suite, `node browser/test-getup.mjs`, `node browser/test-drag.mjs` and the JS tests including `browser/control/*.test.mjs`. Use `node browser/check-getup.mjs` with the served and offline builds. The bundled worker check reports upright speed and player-seconds in recovery. New browser games open with seed 99 in the park and 2027 on the Moon unless a link selects another formation. Seed 703 initializes the browser drill only at the first kickoff. The native host uses its regular starting formations.

## Code and training credits in 1.3.2

The scoreboard and Match settings link directly to [GitHub](https://github.com/twerdster/touchline). The [credits page](https://twerdster.github.io/touchline/licenses/index.html?v=26) separates NVIDIA’s tracker training, Touchline’s fitted thrust coefficients and separate controller trials. The original project code uses [Apache 2.0](LICENSE). [NOTICE](NOTICE) and the existing third-party notices describe the scope. Other software, models and assets retain their own terms.

Edit `browser/index.html`, `browser/style.css` and `browser/public/licenses/index.html`. The builder copies the canonical project terms into `browser/dist/licenses/` and localizes the two links. Follow the [browser build guide](browser/README.md#rebuild-and-test) to package both the offline HTML and its companion licenses. Run `browser/check-credits.mjs` against the hosted and extracted builds. Match physics, controller weights and the nine game binaries are unchanged from 1.3.1.

## Sole drag-back in 1.3.1

The native player uses `drag_back.py` through `defense.py`. The browser uses `browser/control/drag.js` through `browser/control/football.js`. The selector compares proximity, pressure, shot availability and balance before trying a mirrored motor trajectory and measuring sole contacts on a solver copy. Browser players may select the move in regular play. Browser-only practice formations 701 and 702 open side-on with Red or Blue in possession, then resume the standard match camera. They do not force a touch or move the ball. The body networks, 50 Hz controls and 200 Hz physics are unchanged.

See the [browser guide](browser/README.md#sole-drag-back) for tests, links and limits. Run `python -m unittest discover -s tests`, `node browser/test-drag.mjs` and the phone UI check `node browser/check-drag.mjs` before publishing changes to the goal or stance logic.

## Playing the boards in 1.3

The public worker runs `browser/control/football.js` over the shared match. See `control/play.js` for First Touch and Possession, `control/sole.js` for shoe contacts and `flight/` for shot selection, defensive motions and the fitted Sport booster controller. Switch boosters with the on-screen button or B in lunar gravity. Playing style applies at kickoff. Version 1.4 replaces the assisted stand used in 1.3.

The 15 × 10.2 m pitch, physical goals and wall responsibilities live in `engine.py`, `defense.py`, `athletic.py` and the browser match and tactics modules. Keep forecast, scoring, camera and physical bounds aligned. The browser net is in `browser/src/net.js`. The native contact pocket uses `shaders/main.vert`. Export the model and meshes again after dimension changes. Rebuild both distributions using the [browser guide](browser/README.md#rebuild-and-test).

See the [40 paired board trials](browser/README.md#playing-the-boards) for reproduction and limitations. Check both gravities, boost cancellation, all playing styles, ball placement, the offline file and full three-minute matches before publishing.

## Rendering in 1.2

[Compare matched frames](https://github.com/twerdster/touchline/releases/download/v1.2.0/Touchline-Comparison.jpg) · [Download performance data](https://github.com/twerdster/touchline/releases/download/v1.2.0/Touchline-Rendering.json)

The updated browser renderer adds turf fibres, contact shadows, leather grain, brushed metal, woven fabric and lunar panel detail. It keeps the original worker, camera motion, animation and geometry. The [browser guide](browser/README.md#rendering-in-12) includes the mobile performance results, reproduction commands and limitations.

The rendering path starts in `browser/src/scene.js`. Surface shaders live in `pitchFinish.js`, `finishes.js` and `moonFinish.js`. See `lighting.js` for the park bake and contact decals and `resolution.js` for the display budget. Run `node browser/profile-render.mjs checks/current` to save CPU, GPU and FPS measurements. With the local server running, `node browser/check-recovery.mjs` tests graphics recovery. The match state and camera modules are unchanged.

## Faster mobile play and After Hours

The on-device edition uses JavaScript and Three.js for presentation. MuJoCo and ONNX Runtime Web run as WebAssembly in a worker. Python drives the native simulation and optional streaming host. Neither edition requires an NVIDIA GPU. The tracker is pretrained.

In lunar gravity, tap **Boosters**, use **Match settings → Descent boosters**, or press **B**. This removes the packs and turns off the forces in live play and kick forecasts. Gravity stays at 1.62 m/s². The browser saves your choice. [Start unassisted](https://twerdster.github.io/touchline/?scene=moon&gravity=moon&boosters=off). Falls are more common without assistance. The Python viewer also supports **B** and the `--lunar --no-boosters` launch options.

Tap the small gold octagon in **Match settings** or press **X**. Three robots charge Titan in a choreographed arena loop. **Back to match** or **Esc** restores the same score, time and play state. The arena runs on its own clock, separate from the physical soccer simulation.

## Runtime and measurements

The HTML starts nine versioned asset fetches as soon as its head is parsed. Loading the field overlaps physics and policy startup. The alternate venue, visor targets, shaders and arena are prepared in the background. The phone renderer adapts pixel count, spaces out shadow and visor updates, and avoids redrawing an unchanged pause. The 50 Hz controller and 200 Hz physics rates stay fixed. The paired policy shares one inference call per ordinary tick. Mobile kick searches that coincide use adjacent control ticks and alternate priority. Each search still evaluates seven candidates.

The web exporter packs seven dense weight arrays as FP16 and casts them to FP32 at load. The unmodified Python tracker stays in the source tree. Rounding, batching and scheduling can change match outcomes. No model was trained for this update.

Only shoe-to-floor pairs get the stronger, faster-settling contact. For a controlled slip audit, run `PYTHONPATH=. python tests/test_traction.py --audit` from the repository root. The metric is the tangential speed of a loaded contact point after 30 ms above 25 N. Free swings, initial impact and the rolling ball are excluded. This measure does not imply perfect foot locking.

Run `CHECKS_DIR=checks node browser/check-mobile.mjs` for an emulated 390 × 844 touch profile at 3× CPU slowdown. Optional arguments supply two build directories for a comparison. This local benchmark measures bytes, startup, first input to WebGL submission, additional requests and the match clock. Hardware, GPU and network conditions on a phone will differ. Run `MOON=1 MOBILE=1 node browser/check-worker.mjs checks/moon.json 43` for a full unpaced three-minute worker check. Serve the build at port 8765 for `node browser/check-cage.mjs local` and `node browser/check-gravity.mjs local`, or set `HOST_ORIGIN`.

## Match planning in low gravity

The lunar approach timer starts when a player reaches 0.8 m from the kickoff or placed ball. After a failed run-up, a stationary ball gets one committed runner. The other player makes space. That decision can change on a fall, when the other player is more than 1.05 m closer, or when the ball moves again. Earth gravity keeps the earlier 2.1-second change of approach. Neither rule adds a non-goal restart.

The arena in `browser/src/cage.js` reuses the articulated geometry built by `spectators.js`. Its two-link arm and leg poses, punches and knockbacks are choreographed. The worker pauses during the arena and resumes only if the match was running when the player entered.

A fresh browser opens the Moon with lunar gravity. In the park, Earth gravity is mandatory and the gravity button and packs disappear. A short hint travels with the ball until the first drag or an eight-second timeout. The Roadster completes a closed orbit in one match.

The match updates control at 50 Hz with four MuJoCo steps per update. Both robots evaluate a shot and take defensive roles as play changes. A defender compares seven routes against four ball forecasts. The kick search tries motor sequences in copied states before applying a selected action. The head cameras provide an observer view. Their images never enter the planners.

The [reference cycles](assets/motionbricks/README.md) and [tracker](assets/tracker/README.md) are bundled. Regenerating the cycles with the optional large model and running the separate [GEAR-SONIC drill](assets/runner/README.md) require additional downloads. Neither is part of normal match startup.
