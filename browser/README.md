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
| Space / R | Pause or resume / restart |
| M / F | Toggle sound / fullscreen when supported |

**Lunar play.** The Moon starts at 1.62 m/s². The opening hint follows the ball for eight seconds or until you grab it. In low gravity, the physics engine applies short downward pulses to airborne players when their predicted jump is too high. The small flashes track the applied force. In the park both robots use 9.81 m/s², with the booster packs and gravity switch hidden. Returning to the Moon restores its previous selection during the match.

Choose **Wide** to see Earth, the outpost, sun-tracking panels and parked Cybertruck. The Roadster completes one orbit in 180 seconds of match time. The orbital speed and planet scale are artistic choices.

A goal triggers a kickoff. Losing balance triggers a stand-up assist while the other player keeps going. Dragging a ball during a pause leaves play paused. Try [both visors](https://twerdster.github.io/touchline/?scene=moon&cams=both&seed=43) or tap the clock three times for an [offline message](GROK_REVIEW.md).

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
