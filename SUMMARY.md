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

A fresh browser opens the Moon with lunar gravity. In the park, Earth gravity is mandatory and the gravity button and packs disappear. A short hint travels with the ball until the first drag or an eight-second timeout. The Roadster completes a closed orbit in one match.

The match updates control at 50 Hz with four MuJoCo steps per update. Both robots evaluate a shot and take defensive roles as play changes. A defender compares seven routes against four ball forecasts. The kick search tries motor sequences in copied states before applying a selected action. The head cameras provide an observer view. Their images never enter the planners.

The [reference cycles](assets/motionbricks/README.md) and [tracker](assets/tracker/README.md) are bundled. Regenerating the cycles with the optional large model and running the separate [GEAR-SONIC drill](assets/runner/README.md) require additional downloads. Neither is part of normal match startup.
