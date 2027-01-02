# Browser edition

[Start a match](https://twerdster.github.io/touchline/) or serve `browser/dist` over HTTP as described in the [project guide](../README.md). The local mode runs MuJoCo and ONNX Runtime in a Web Worker. The [Python host](SERVER.md) can instead stream poses over a WebSocket.

## Motion trails

[Park at half speed](https://twerdster.github.io/touchline/?v=31&scene=park&teams=1&seed=99&plan=on&view=side&speed=0.5) · [Park 2v2](https://twerdster.github.io/touchline/?v=31&scene=park&teams=2&seed=704&plan=on&view=side) · [Moon 3v3](https://twerdster.github.io/touchline/?v=31&scene=moon&teams=3&seed=704&boosters=on&plan=on&view=side)

[Watch the eight-second preview](https://twerdster.github.io/touchline/media/motion-trails.mp4) · [Download the MP4](https://github.com/twerdster/touchline/releases/download/v1.8.1/Touchline-Motion-Trails.mp4)

Tap **Trails** beside **AI guide** or press **P**. Each robot has five paths, one for the head, one for each hand and one for each foot. Each path starts at the robot’s current position for that body part and fades toward a dot at the last planned position. The head trail is the lightest. The feet use the strongest team colors.

Pause and drag empty ground to see a step from the side. To bring back the connected poses, choose **Match settings → Motion preview → Full skeletons**. The toolbar button hides and restores whichever view you selected.

Both views use the same 19 future gait samples, spanning 20 to 380 milliseconds at normal speed. An unassisted lunar stride can take longer. The trails show the current plan. A kick, collision or new decision can change it. A player getting up has no gait preview.

The worker uses [forward kinematics](src/posePlan.js) to locate the head on the torso, the palms on the wrist links and the shoes on the ankle links. It applies local offsets in each link’s rotated frame. The first point uses the measured pose. Subsequent points come directly from the current reference window. A bend near the start can show tracking error. The tracker consumes samples 1, 2, 4 and 8. Kick search can use later samples.

[Motion trails](src/motionTrails.js) packs all players into one indexed draw, with one ribbon and one tip per body part. Each player adds 1,200 bytes of transferable coordinates per update, down from 3,192 for the [skeletons](src/planTrail.js). Switching off the preview stops both payloads. Neither overlay appears in the head cameras. **Target poses** remains independent and highlights sample eight plus the aim point. The Python stream has no reference window.

Run `node browser/check-plan.mjs` to verify shader submissions, mode switching, recovery and seven screen layouts. Run `node browser/check-recovery.mjs` to force a context loss at startup and during play. Before the first kickoff, a lost graphics context gets one retry on a fresh surface without multisampling. These checks take HOST_ORIGIN. The first also accepts OFFLINE_PATH and CHECKS_DIR.

## Full pose plan

The original skeleton view is available in the Motion preview menu or via `plan=full`. The measurements below are from 1.8.0 with that view, before motion trails were added.

### Playback and timing

The field still advances at 200 physics steps per simulated second, with 50 control decisions per second. In mobile team matches a [smaller scratch model](flight/preview.js) can test kick candidates with the nearest player when others are far from contact. Crowds and objects use the full forecast. The winning kick’s lateral alignment is recomputed with the full team. Every player stays in the live solver. Distant players can enter a forecast unexpectedly, so other matches may diverge.

The renderer batches identical rigid parts across the team. If the simulated clock slips below 88% of the selected speed, it reduces render resolution and refreshes the sun shadow up to 15 times per second. Contact shadows, camera motion and input remain active on every displayed frame. Graphics load recovers with hysteresis. A short interpolation buffer eases brief gaps using solved poses only. A delayed worker can resume without waiting for a nested timer.

| iPhone 12 Safari, 1× playback | Previous clock rate | 1.8 clock rate | 1.8 WebGL FPS |
| --- | ---: | ---: | ---: |
| Moon 2v2 | 0.966× | 0.978× | 55.7 |
| Park 1v1 | 0.994× | 1.000× | 60.0 |
| Park 2v2 | 0.689× | 0.741× | 55.4 |
| Park 3v3 | 0.751× | 0.855× | 57.1 |
| Park 2v2 with plan | — | 0.809× | 57.4 |

These are individual 6.5-second windows at the start of play, including busy kick searches. Clock rate measures simulated time per wall second. FPS counts frames submitted for display. Results vary between runs. The separate plan sample cannot establish a speed advantage. Earlier Safari launches lost their graphics context on both versions. The final run completed without a reset after moving WebGL setup to when the scene bytes were ready.

The [release measurements](https://github.com/twerdster/touchline/releases/tag/v1.8.0) include the following files.

* [Playback](https://github.com/twerdster/touchline/releases/download/v1.8.0/Touchline-Playback.csv) compares the rendered game with 1.7.1. [Worker](https://github.com/twerdster/touchline/releases/download/v1.8.0/Touchline-Worker.csv) times a separate 7.5-second interval in Safari without rendering.
* [Rendering](https://github.com/twerdster/touchline/releases/download/v1.8.0/Touchline-Rendering.csv) compares a common 3v3 pose trace in Mac Chrome at a phone viewport. Each view used 30 warmup frames and 90 timed frames. Draw calls fell by 62–70%. All views reached about 60 FPS. CPU and GPU times varied by view. GPU time rose in the Moon and close views. The phone has no GPU timer.
* [Planning](https://github.com/twerdster/touchline/releases/download/v1.8.0/Touchline-Planning.csv) compares full and compact forecasts in the same version using Node and mobile settings. Four eight-second starts took 6–28% less compute with matching position digests.
* [Matches](https://github.com/twerdster/touchline/releases/download/v1.8.0/Touchline-Matches.csv) and [passes](https://github.com/twerdster/touchline/releases/download/v1.8.0/Touchline-Passes.csv) compare six full 180-second fixtures with the archived 1.7.0 team runs. The 1.7.1 sink update did not change these object-free games. All six recordings matched, including 19 receptions, 16 goals and 32 falls. These selected fixtures are regression checks.

## Team play in 1.7.1

Tap **AI guide** by the bottom controls. Both teams, gravity and coaching command carry over. The guide contains saved example decisions from the actual browser controllers. Pick either color and compare the same three situations. For a live picture of the signals use **Match settings → AI view**. Head cams are separate spectator views. The schematic field in the guide is a teaching aid.

**Throw** opens a tray immediately. Choose a chair, table, fridge, kitchen sink or hurdle and tap the pitch or drag to throw. Tap the highlighted type again to disarm it. The worker precompiles a second physics model with five free bodies. It switches models on the first throw and switches back on Clear, preserving the clock, player state and ball. Ordinary matches skip the cost of simulating unused furniture. A throw consumes the selection. **Clear** removes the objects. A full 3D ray test also lets you pull an object that has tipped on its side. Live pulls use bounded horizontal forces. The camera stays still while the ball or a body is held, then resumes tracking. Open ground remains available to orbit.

A dotted lane marks setup, long dashes mark a directed kick and the solid line joins two measured contacts. The small ring shows the target or the actual receipt. Tap **Passes** for each team's completion count and attempts. Receivers now run to a predicted interception point, avoid tackling the incoming pass and can play a first-time return. A defender can disrupt both legs.

The two **AI Policy** menus beside the score replace a lead controller at the next worker boundary, including while paused. The lab remains available for staging changes with a restart. The live switches preserve the score, clock, ball and all joint states. Named picks stay fixed when gravity changes. Auto resolves independently for each color.

Use the size selector beside Throw for an immediate new match or choose **Players per side** in Match settings. Size changes build a MuJoCo model with independent bodies, contacts, servos, tracker history and recovery for every player. All sizes reuse the loaded ONNX sessions. The Mac streaming mode remains a two-player game with its original controls.

| Link option | Effect |
| --- | --- |
| `teams=2` or `teams=3` | Pairs or trios. A fresh match defaults to pairs. Use teams=1 for a duel. Older bookmarks with a seed or actor picks and no explicit size keep duel behavior, except for seed 704. Without an explicit seed, teams use 704. |
| `seed=704` | Diagonal pass. This selects pairs when size is omitted. The opening shape encourages an exchange. The solver must still make the contacts. |
| `vision=on` | AI view. The two lead players show their current action and policy input. Hollow marks indicate estimates. Visual coach shows its four-channel semantic image. |
| `plan=on` or `plan=full` | Show five trajectories or the connected skeletons, respectively. Add `view=side` for an oblique sideline camera or `speed=0.5` for half-speed playback. |
| `targets=on` | Render frame eight of each player's actual gait window with forward kinematics in separate scratch data. It is a reference, before residual strikes or contact, about 160 ms ahead at full cadence. |
| `props=on` | Show the throw tray on load. Select a kind, then tap a landing point or drag to set the launch velocity. Selecting the same kind again reuses its body. Clear removes all five. |
| `props=on&drop=hurdle&scene=park&seed=99&speed=0.5` | Throw a low hurdle into the opening run and watch at half speed. Change the object to chair, table, fridge or sink to test avoidance. |
| `props=on&drop=sink&scene=park&seed=99` | Drop the kitchen sink in the opening lane. On a narrow phone its button reads **Sink**. The hollow bowl can catch the ball. |

Dragging a robot applies a horizontal spring with a force limit of 185 N on Earth or 83 N on the Moon. Release, cancel, tab switches and pauses remove it. Dragging the ball takes priority at close range. A throw or a pull never writes a player pose. The obstacle planner estimates the top and footprint of each rigid body in the direction of travel. This uses simulator state. Tall objects call for avoidance, and an upright runner with a loaded leg can attempt a hop over the 6.5 cm beam. Contact and falls are possible.

The keeper paths under **Paths** describe the original leading pair's route search. Team assignments can override those paths. Use **Target poses** to see the whole side. Both lead actors still have two-player observations. Supporting players use the [shared team planner](control/squad.js), and the [pass score](league/README.md#passing-in-170) uses all opposing positions. Only verified, directed boot contacts followed by a teammate impact earn a pass notification.

The audio sprite in `src/audio/match.mp3` was made for Touchline with OpenAI Sound. Five dry impacts, a cheer and a quiet crowd bed are decoded locally. The mix changes with impact strength and location, and repeated weak contacts are suppressed. Moon sound is a stylized filtered feed. The visual weather and pitch wear are cosmetic.

Run these checks in the repository root after building. For the browser checks serve the release directory and set `HOST_ORIGIN` and optionally `OFFLINE_PATH` and `CHECKS_DIR`.

```sh
node --test browser/control/*.test.mjs browser/src/*.test.mjs browser/league/*.test.mjs browser/test-{gait,gravity,grok,tactics,worker}.mjs
node browser/control/turn-drills.mjs
node browser/control/shot-drills.mjs
node browser/control/team-match.mjs 2 park 704
node browser/check-teams.mjs
node browser/check-plan.mjs
```

## Automatic lineups in 1.5.1

Tap the matchup under the score or choose **Match settings → Policy lab**. Each side can follow gravity or keep a fixed controller. Auto gives both robots the Lunar specialist under Moon gravity. Earth gravity uses Coach for Red and Limited sight for Blue, even with the Moon backdrop. Boosters operate independently. A live gravity change preserves poses, clock and score and resets the tactical history.

**Swap** pins the two displayed controllers in reverse order. **Use auto** restores gravity-based selection with the balanced cue. **Original 1.4** pins both original planners. Apply settings with **Start new match**. The separate playing style setting still selects Possession on Earth and First Touch in lunar gravity by default. Python streaming has its own controllers.

Leave both team keys out for automatic selection. Use `?red=memory&blue=auto` to pin Red alone. Old links with only one named controller still use Original for the other player. For a shareable setup use `?scene=park&seed=99&red=sight&blue=league&coach=press`. The names are `classic`, `duel`, `sparse`, `league`, `memory`, `lunar`, `vision`, `coach`, `motor` and `sight`. The instruction is shared by any selected coaches and accepts `balanced`, `press`, `defend` or `shoot`. Unsupported player names fall back to Classic. [Training methods](league/README.md) document what the actors see, how they use the existing planner and the limits of these trials. The [results page](https://twerdster.github.io/touchline/league/index.html?v=26) filters games by venue.

## Source and training credits

Tap **GitHub** under the match clock for the [repository](https://github.com/twerdster/touchline). **Match settings → Training & licenses** opens the [controller credits](https://twerdster.github.io/touchline/licenses/index.html?v=26), including a separate section on experimental policies. The original Touchline code uses [Apache 2.0](../LICENSE). Third-party materials retain their own terms.

The builder copies [LICENSE](../LICENSE) and [NOTICE](../NOTICE) to `dist/licenses/` and rewrites the two project links in the [credits page](public/licenses/index.html) to point to those local copies. Edit the source page and root notices, then rebuild. The offline player needs the complete `licenses/` folder beside the HTML file. The credits and license texts work offline. External project links require a connection.

## Controls

| Input | Action |
| --- | --- |
| Drag the ball | Pull with a spring during play. When paused, place it exactly on release |
| Drag a robot | Apply a spring force until release |
| Drag open grass, then double-tap | Orbit, then recenter |
| C / H | Change the main camera / switch both visors |
| 1 / 2 | Toggle Red / Blue visor |
| D | Show forecast paths and shot direction |
| L / G | Change location / toggle lunar gravity on the Moon |
| B | Toggle descent boosters while lunar gravity is active |
| X / Esc | Enter After Hours / return to the match |
| Space / R | Pause or resume / restart |
| M / F | Toggle sound / fullscreen when supported |

**Lunar play.** The Moon starts at 1.62 m/s². The opening hint follows the ball for eight seconds or until you grab it. With boosters enabled in low gravity, the physics engine applies short downward pulses to airborne players when their predicted jump is too high. The small flashes track the applied force. In the park both robots use 9.81 m/s², with the booster packs and gravity switch hidden. Returning to the Moon restores its previous selection during the match.

Choose **Wide** to see Earth, the outpost, sun-tracking panels and parked Cybertruck. The Roadster completes one orbit in 180 seconds of match time. The orbital speed and planet scale are artistic choices.

A goal triggers a kickoff. After a fall the robot uses a learned motor policy to get back up while the other player keeps going. Dragging a ball during a pause leaves play paused. Try [both visors](https://twerdster.github.io/touchline/?scene=moon&cams=both&seed=43) or tap the clock three times for an [offline message](GROK_REVIEW.md).

## Balance and finishing in 1.4

Fresh automatic **duels** open with **Open field** (99) in Earth gravity or **Quick exchange** (2620) in lunar gravity. Legacy manual Moon links still open with **Season opener** (2027) unless the URL supplies a seed. These are standard starting positions, with the ball at midfield. Pick any formation in Match settings or set the seed in a link. Switching venues during play keeps the current match.

[Get up & play](https://twerdster.github.io/touchline/?v=24&scene=park&seed=703) starts two tilted players close to the ground. It uses the same fall detector and controller as open play. The first kickoff sets the starting poses. The rest of the game runs for the usual three minutes. The optional Python host has its own drop tests.

After impact the [get-up controller](src/getup.js) reads five samples of joint motion, body angular velocity, gravity direction and previous actions. [ovc24’s frozen PPO actor](../assets/getup/README.md) commands 23 of the 29 joints. The extra waist and wrist axes hold neutral targets. MuJoCo applies torque limits every 5 ms. The controller checks for a planted foot, height, upright posture and low speeds for 12 successive control ticks. If a push fails, the robot can try the other arm. There is no timed lift, base reset or booster force during recovery. A sustained collision can still prevent a stand.

The [pace controller](src/pace.js) limits requested horizontal speed to 1.92 m/s on Earth and 1.60 m/s with lunar assistance. With the boosters off on the Moon, the request is capped at 0.77 m/s and [cadence](src/cadence.js) slows the walking reference, network and motor response together. Momentum can carry the robot faster. The clock and ball physics run at their usual rates. A shallow 12° bank at the foot of the boards returns slow balls to play. Clear panels extend the collision surface to 1.64 m so a runner cannot easily straddle a rail.

The planner keeps a clear shot through the final step, values shots inside the posts and below the bar, and reserves lofted attempts for a blocker. Simultaneous shot searches are staggered by one control tick. Goals still require the ball to cross the line.

### Full-match comparison

Desktop Chrome ran all six regular formations (43, 318, 2027, 99, 22 and 2028) with the mobile planner in both venues. Each game lasted 180 seconds. Auto chose Possession in the park and First Touch on the Moon, with lunar boosters on. [Download the 24 game records](https://github.com/twerdster/touchline/releases/download/v1.4.0/Touchline-Results.csv).

| Venue and build | Goals | Falls | Stands | Mean of match p95 speeds | Recovery time |
| --- | ---: | ---: | ---: | ---: | ---: |
| Park 1.3.2 | 19 | 63 | 63 | 2.60 m/s | 113.4 s |
| Park 1.4 | 19 | 10 | 9 | 2.14 m/s | 33.4 s |
| Moon 1.3.2 | 10 | 88 | 86 | 2.69 m/s | 156.0 s |
| Moon 1.4 | 16 | 5 | 5 | 1.73 m/s | 29.9 s |

The old build used an assisted stand. With the new controller one player fell 0.38 s before full time and was still down at the whistle. Both teams scored across the set. Every new match had at least one goal, although the first one sometimes took over two minutes. Time with a slow ball and a nearby player at the boards fell from 191 to 53 seconds in the park and rose from 112 to 124 seconds on the Moon.

These are tuning runs. The formations informed the controller choices. This small comparison does not predict results on unseen starts or measure hardware phone performance. The separate Python host played four matched games (43 and 318 in each venue). Falls dropped from 30 to six, while goals dropped from 14 to 11. One player was still recovering at full time. The two solvers use different planners and can produce different plays.

Reproduce one game with `MOBILE=1 MOON=1 node browser/check-worker.mjs moon.json 43` at the project root. Use `MOON=0` for the park or add `BOOSTERS=0` for unassisted lunar play. The audit computes horizontal pelvis speed from adjacent upright frames in the same play, excluding restarts. Recovery time sums both players. For fall tests run `node browser/test-getup.mjs`. To check the drill in a 390 × 844 touch viewport, run `node browser/check-getup.mjs` with `HOST_ORIGIN` set to the served game URL and `OFFLINE_PATH` set to the extracted HTML path.

## Sole drag-back

[Red in the Park](https://twerdster.github.io/touchline/?v=22&scene=park&seed=701&speed=0.5) · [Blue on the Moon](https://twerdster.github.io/touchline/?v=22&scene=moon&seed=702&speed=0.5)

Open **Match settings → Starting formation** to put Red or Blue on the ball at the first kickoff. The close starts use seeds 701 and 702. They change the initial positions and opening camera angle. The optional `speed=0.5` parameter starts these formations at half speed. Use Reset to replay the opening. Ordinary formations use the same move selection.

When an opponent blocks the space ahead and the ball is close and slow, the attacker can try a pull-back with either foot. The controller checks a 0.9 s trajectory in a copy of MuJoCo. It requires repeated contact by the sole high on the ball, enough backward travel and a balanced stance. The trial leaves the opponent on its current motor targets. Live play lets the opponent respond. The ball moves through solver contacts. A ball edit, fall or gravity change cancels the action. The movement uses interpolated motor targets and the existing tracker, with an earlier handoff on moving approaches. No additional network is required.

From the repository root after exporting assets and installing browser dependencies, run `node browser/test-drag.mjs`. The test checks both teams and feet in Earth gravity and in Moon gravity with assistance off and on. It also checks preview isolation and cancellation. In 12 close starts the ball rolled back 23–32 cm in the first second and each robot finished the two-second test upright. In a regular mobile-budget seed 43 game, Blue chose the move at 10.82 seconds in the Park. Neither robot chose it during the corresponding Moon game. This is a situational move.

To test the UI, point `HOST_ORIGIN` at a running build and run `node browser/check-drag.mjs`. Set `OFFLINE_PATH` to the absolute path of the standalone HTML file to include an offline check. `CHROME_BIN` overrides the Mac Chrome path. The optional Python host uses its own controller, including the sole drag, and keeps the standard starting formations.

## Playing the boards

The touchlines now span 15 × 10.2 m in both venues. The boards sit 26 cm beyond the paint. Goals keep their 3 m opening and 1.85 m crossbar. A goal requires the full ball to cross the line. Play continues for about 0.8 seconds after the score so the shot can reach the net. MuJoCo handles resistance and rebound. The web renderer deforms the back, roof and sides near the actual ball position, anchors the edges and damps the residual motion. The native viewer draws the contact pocket.

For a low, slow ball near the wall, the nearer player usually takes the first touch. The planner keeps that assignment through the approach and rebound. The other robot moves inside to protect the lane to its own goal. After a failed touch the taker backs up, changes the angle when there is room and tries again. A corner calls for an exit along the open flank. Ordinary play resumes once the ball rolls free. Existing kick-ins remain a last resort.

In the on-device worker, **Auto** chooses **Possession** in Earth gravity and **First Touch** in lunar gravity. Possession plans a follow-up after a controlled touch. First Touch takes earlier opportunities to attack. Select a style under **Match settings** and start a new match, or use `?style=first` or `?style=possession`. Both use the bundled BONES-SEED tracker, the get-up policy, 28 shoe contact pairs with torsional friction and 50 Hz motor commands over 200 Hz physics. **Boosters** enables the fitted nine-coefficient Sport controller only under lunar gravity. Switching it off clears thrust in live play and shot forecasts. The optional Python host has its own motor and booster controllers. It shares the expanded field and board tactics.

### Paired contact trials

Run these from the repository root after rebuilding the assets and installing browser dependencies.

```sh
MOON=both node browser/test-walls.mjs > approach.jsonl
MOON=both DRILLS=6,7,8,9 node browser/test-walls.mjs > closer.jsonl
```

For each layout the harness reverses the teams and runs both gravities with board tactics off and on. All trials use the larger pitch, mobile control budget and the same public body tracker. Each ends at six seconds, a goal, a referee return or a successful clearance. A clearance requires player contact and the ball at least 71 cm inside both board limits. Six Park positions informed tuning. Four extra layouts closer to the rails were chosen afterwards.

| Successful clearances | Park off → on | Moon off → on |
| --- | --- | --- |
| First six layouts and mirrors | 0 → 10 of 12 | 0 → 8 of 12 |
| Four closer layouts and mirrors | 2 → 2 of 8 | 3 → 5 of 8 |
| All starts | 2 → 12 of 20 | 3 → 13 of 20 |

Time with both players within 1.05 m of a ball near the boards totaled 111.22 seconds with the feature off and 7.90 with it on. Successful clearances shorten the observation period. Referee returns fell from ten to four and falls rose from zero to one. These short drills measure a particular failure mode. They do not establish a change in whole-match scoring or eliminate deadlocks.

For a three-minute worker check, run `MOBILE=1 MOON=0 node browser/check-worker.mjs park.json 43` and repeat with `MOON=1` and `moon.json`. In version 1.3 the two checks recorded 9,001 states each, scores of 2–0 and 1–3, and seven and fourteen falls respectively. Every fall reached an assisted stand. These are desktop Chrome runs with mobile planning limits.

## Faster mobile play and After Hours

The on-device edition uses JavaScript and Three.js for presentation. MuJoCo and ONNX Runtime Web run as WebAssembly in a worker. Python drives the native simulation and optional streaming host. Neither edition requires an NVIDIA GPU. The tracker is pretrained.

In lunar gravity, tap **Boosters**, use **Match settings → Descent boosters**, or press **B**. This removes the packs and turns off the forces in live play and kick forecasts. Gravity stays at 1.62 m/s². The browser saves your choice. [Start unassisted](https://twerdster.github.io/touchline/?scene=moon&gravity=moon&boosters=off). Falls are more common without assistance. The Python viewer also supports **B** and the `--lunar --no-boosters` launch options.

Tap the small gold octagon in **Match settings** or press **X**. Three robots charge Titan in a choreographed arena loop. **Back to match** or **Esc** restores the same score, time and play state. The arena runs on its own clock, separate from the physical soccer simulation.

## Rendering in 1.2

[Matched screenshots](https://github.com/twerdster/touchline/releases/download/v1.2.0/Touchline-Comparison.jpg) · [Measurements and test conditions](https://github.com/twerdster/touchline/releases/download/v1.2.0/Touchline-Rendering.json)

The browser, offline player and Python streaming viewer share the same Three.js renderer. The match worker, robot poses, camera logic and all nine binary assets are unchanged from 1.1. There is no new download during play.

- `pitchFinish.js` uses one mipmapped tile to vary turf colour, roughness and blade normals. The original markings remain in the albedo map. The ball uses local grain and a seam mask derived from the radii of the existing panels.
- `finishes.js` separates the knitted layer, rigid metal, elastomer joints, gloves and visor by material. Near-camera detail fades over distance. Reflections approximate the sky, ground and key light without rendering another view.
- `moonFinish.js` shades deck grooves, fasteners and glazing. Two redundant channels in the existing lunar dust map store slopes. Three 128 × 128 RGBA tiles for the pitch, suit and deck use about 256 KiB combined with mipmaps. The fine relief does not need parallax ray marching.
- `lighting.js` bakes illumination into static park vertex colours at load time. Shoe and ball occlusion reuses five contact decals, following sole locations and fading with height. The main shadow atlas stays at 1024 on mobile and 2048 on desktop. The renderer retains multisampling and uses mipmapped filtering with capped anisotropy.
- `resolution.js` measures 1.5-second windows. Below 55 FPS it reduces the drawing buffer, normally down to 78% of the starting width and height. Only sub-29 FPS windows can take it lower. Three consecutive windows over 58.5 FPS permit a step up. This leaves the CSS viewport, camera easing, visor timing, worker and input handling alone.

### Reproduce the measurements

Install browser dependencies with `npm ci --prefix browser`. Run from the repository root with a WebGL 2 Chrome binary. Set `CHROME_BIN` if Chrome is outside its standard macOS location.

```sh
node browser/profile-render.mjs checks/current
DESKTOP=1 VIEWS=1 node browser/profile-render.mjs checks/desktop
node browser/check-recovery.mjs
```

The recovery check requires the running local server on port 8765 or a `HOST_ORIGIN` override. It triggers `WEBGL_lose_context`, then verifies a live clock, restored draws, both feeds and a venue switch. No profiling or analytics code runs during normal play.

The first profiling run saves a seed 43 worker trace to `checks/render-poses.bin`. Reuse the same parent directory for comparisons. To profile another release, pass its source and distribution as the second and third arguments, for example `node browser/profile-render.mjs checks/old ../old/browser/src ../old/browser/dist`. Use `PROBE=1` to add a shadow-disabled diagnostic, and `SHOTS=0` to skip screenshots.

Each standard replay includes 30 warmup frames and 120 measured frames per view. The main-thread CPU timer covers interpolation and render submission, including driver waits. Asynchronous WebGL timer queries measure GPU time where supported. The two timings overlap. They exclude the independent physics worker. FPS follows browser frame timestamps. The JSON retains individual samples, camera matrices, counts of discarded queries and any unavailable measurements.

### Device results

The table shows means from paired runs in the order 1.2, 1.1, 1.1, 1.2. Each column goes from 1.1 to 1.2. The Mac used headless Chrome with Apple M3 Max hardware, ANGLE Metal and a phone-sized viewport. The phone ran Safari on a physical iPhone 12. Safari did not expose a GPU timer. Comparisons within a few tenths of a millisecond can fall within run-to-run variation.

| Fixed replay | Mac CPU ms | Mac GPU ms | Mac FPS | iPhone CPU ms | iPhone FPS |
| --- | --- | --- | --- | --- | --- |
| Moon | 2.02 → 1.72 | 1.55 → 1.69 | 56.5 → 56.7 | 3.09 → 3.05 | 58.2 → 58.3 |
| Park | 1.72 → 1.77 | 1.53 → 1.47 | 56.5 → 56.0 | 2.95 → 3.08 | 58.0 → 58.1 |
| Moon with both visors | 1.93 → 1.66 | 2.07 → 1.90 | 56.0 → 56.9 | 5.20 → 5.10 | 45.1 → 45.1 |

The controlled replay fixes resolution, visor panel size and the update clock. The live phone test uses the real controls, adaptive resolution and the simulation worker. Opening Moon, both visors, Park and the return to the Moon averaged 60.0, 55.9, 59.9 and 58.0 FPS respectively in 1.2. Four subsequent 12-second windows ranged from 56.6 to 59.9 FPS. These measurements cover one phone and part of a match. Performance can vary under sustained load.

The source includes the repeatable Mac replay and recovery tests. The separate Safari measurements used a local test harness with the same scene, pose trace and timer logic, plus a live run counting WebGL clears and worker packets. The harness is excluded from the shipped player. See the linked JSON for each intermediate pass, rejected alternatives and frame time percentiles.

## Runtime and measurements

The HTML starts nine versioned asset fetches as soon as its head is parsed. Loading the field overlaps physics and policy startup. The alternate venue, visor targets, shaders and arena are prepared in the background. The phone renderer adapts pixel count, spaces out shadow and visor updates, and avoids redrawing an unchanged pause. The 50 Hz controller and 200 Hz physics rates stay fixed. The paired policy shares one inference call per ordinary tick. Mobile kick searches that coincide use adjacent control ticks and alternate priority. Each search still evaluates seven candidates.

The web exporter packs seven dense weight arrays as FP16 and casts them to FP32 at load. The unmodified Python tracker stays in the source tree. Rounding, batching and scheduling can change match outcomes. No model was trained for this update.

Only shoe-to-floor pairs get the stronger, faster-settling contact. For a controlled slip audit, run `PYTHONPATH=. python tests/test_traction.py --audit` from the repository root. The metric is the tangential speed of a loaded contact point after 30 ms above 25 N. Free swings, initial impact and the rolling ball are excluded. This measure does not imply perfect foot locking.

Run `CHECKS_DIR=checks node browser/check-mobile.mjs` for an emulated 390 × 844 touch profile at 3× CPU slowdown. Optional arguments supply two build directories for a comparison. This local benchmark measures bytes, startup, first input to WebGL submission, additional requests and the match clock. Hardware, GPU and network conditions on a phone will differ. Run `MOON=1 MOBILE=1 node browser/check-worker.mjs checks/moon.json 43` for a full unpaced three-minute worker check. Serve the build at port 8765 for `node browser/check-cage.mjs local` and `node browser/check-gravity.mjs local`, or set `HOST_ORIGIN`.

## Match planning in low gravity

The lunar approach timer starts when a player reaches 0.8 m from the kickoff or placed ball. After a failed run-up, a stationary ball gets one committed runner. The other player makes space. That decision can change on a fall, when the other player is more than 1.05 m closer, or when the ball moves again. Earth gravity keeps the earlier 2.1-second change of approach. Neither rule adds a non-goal restart.

The arena in `browser/src/cage.js` reuses the articulated geometry built by `spectators.js`. Its two-link arm and leg poses, punches and knockbacks are choreographed. The worker pauses during the arena and resumes only if the match was running when the player entered.

## Rebuild and test

Activate the Python environment from the [root guide](../README.md). Install a recent Node.js with npm. Run from the repository root.

```sh
python browser/export_scene.py
python browser/export_gait.py
cd browser
npm ci
mkdir -p checks/offline
node build.mjs --offline checks/offline/Touchline.html
cp -R dist/licenses dist/league dist/guide checks/offline/
(cd checks/offline && zip -qr ../Touchline-Offline.zip Touchline.html licenses league guide -x '*/.*')
node --test test-gait.mjs test-gravity.mjs test-grok.mjs test-tactics.mjs test-worker.mjs src/*.test.mjs control/*.test.mjs league/*.test.mjs
```

The exporters regenerate the field, meshes, model definitions, tracker and gait data. The builder writes `dist/` and optionally a portable `Touchline.html`. Keep the `licenses/`, `league/` and `guide/` directories with each distribution. Use an HTTP server for the multi-file build. Mobile file preview apps may restrict the standalone page.

To run a browser match check with Chrome, set `CHROME_BIN` to its executable if needed and run `mkdir -p checks` followed by `node check-worker.mjs checks/match.json 43` in this directory.

With the local HTTP server running, test the source buttons at phone and desktop widths, including compact landscape settings. This checks the offline license links with networking disabled. Run from `browser/` after the build above.

```sh
HOST_ORIGIN=http://127.0.0.1:8765/ OFFLINE_PATH="$PWD/checks/offline/Touchline.html" node check-credits.mjs
```

## Publish a build

GitHub Pages serves the root of `gh-pages`. Rebuild and test first. From the repository root, commit the updated source, documentation and `browser/dist` on `main`. A maintainer with push access can publish that commit with the commands below.

```sh
git push origin main
git subtree push --prefix=browser/dist origin gh-pages
```

The published branch includes the static build, its licenses and a short highlight under `media/`. For a fork, select the root of `gh-pages` in **Settings → Pages** and update project links for the new URL. After publishing, open the site in a signed-out browser and verify that the match starts, the field responds to touch and all `.bin` files load from the project path.

## Verifying the guide and live edits

Run `node browser/public/guide/replay.mjs` after changing actor weights, then rebuild. The generator embeds the three examples in the HTML so the offline guide has no model downloads or network dependency. Put the entire `guide` folder from the distribution next to the offline player alongside `licenses` and `league`.

Set `HOST_ORIGIN` to a server with a trailing slash, `OFFLINE_PATH` to the extracted Touchline.html and `CHECKS_DIR` to a writable evidence folder. Run `node browser/check-teams.mjs` followed by `node browser/live-check.mjs`. Also run `node browser/check-guide.mjs` for team sizes, counted passes, both input types and navigation back to the player. These use a touch viewport. The live check observes each worker tick while the ball, fridge and kitchen sink are dragged. It fails on an unexpected pause, placement or reset.
