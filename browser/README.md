# Browser edition

[Start a match](https://twerdster.github.io/touchline/) or serve `browser/dist` over HTTP as described in the [project guide](../README.md). The local mode runs MuJoCo and ONNX Runtime in a Web Worker. The [Python host](SERVER.md) can instead stream poses over a WebSocket.

## Controls

| Input | Action |
| --- | --- |
| Drag the ball | Pause play, reposition the ball and let the players replan on release |
| Drag elsewhere, then double-tap | Orbit, then recenter |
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

A goal triggers a kickoff. Losing balance triggers a stand-up assist while the other player keeps going. Dragging a ball during a pause leaves play paused. Try [both visors](https://twerdster.github.io/touchline/?scene=moon&cams=both&seed=43) or tap the clock three times for an [offline message](GROK_REVIEW.md).

## Faster mobile play and After Hours

The on-device edition uses JavaScript and Three.js for presentation. MuJoCo and ONNX Runtime Web run as WebAssembly in a worker. Python drives the native simulation and optional streaming host. Neither edition requires an NVIDIA GPU. The tracker is pretrained.

On the Moon, open **Match settings** and tap **Descent boosters**, or press **B**. This removes the packs and turns off the forces in live play and kick forecasts. Gravity stays at 1.62 m/s². The browser saves your choice. [Start unassisted](https://twerdster.github.io/touchline/?scene=moon&gravity=moon&boosters=off). Falls are more common without assistance. The Python viewer also supports **B** and the `--lunar --no-boosters` launch options.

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
node build.mjs --offline Touchline.html
node --test test-*.mjs src/*.test.mjs
```

The exporters regenerate the field, meshes, model definitions, tracker and gait data. The builder writes `dist/` and optionally a portable `Touchline.html`. Keep the `licenses/` directory with each distribution. Use an HTTP server for the multi-file build. Mobile file preview apps may restrict the standalone page.

To run a browser match check with Chrome, set `CHROME_BIN` to its executable if needed and run `mkdir -p checks` followed by `node check-worker.mjs checks/match.json 43` in this directory.

## Publish a build

GitHub Pages serves the root of `gh-pages`. Rebuild and test first. From the repository root, commit the updated source, documentation and `browser/dist` on `main`. A maintainer with push access can publish that commit with the commands below.

```sh
git push origin main
git subtree push --prefix=browser/dist origin gh-pages
```

The published branch includes the static build, its licenses and a short highlight under `media/`. For a fork, select the root of `gh-pages` in **Settings → Pages** and update project links for the new URL. After publishing, open the site in a signed-out browser and verify that the match starts, the field responds to touch and all `.bin` files load from the project path.
