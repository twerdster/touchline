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
