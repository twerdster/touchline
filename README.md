# Touchline

[Play on the Moon](https://twerdster.github.io/touchline/?scene=moon&gravity=moon&seed=43) · [Play in the park](https://twerdster.github.io/touchline/?scene=park&seed=43) · [Download the source](https://github.com/twerdster/touchline/archive/refs/heads/main.zip)

[![Touchline kickoff with two humanoids, Earth and the lunar outpost](browser/dist/media/kickoff.jpg)](https://twerdster.github.io/touchline/)

[Watch the highlights](https://twerdster.github.io/touchline/media/highlights.mp4) · [Get the offline player and full match](https://github.com/twerdster/touchline/releases/latest)

Two autonomous humanoids have three minutes to score. Both attack and defend. Drag the ball into open space and watch the players change their runs. Turn on **Paths** to see defensive predictions and the intended shot. Tap **Cams** for both visors or a team name for one.

Your first match opens on the Moon at 1.62 m/s². Press **G** or tap **Moon gravity** to switch between 1.62 and 9.81 m/s². Small exhaust flashes mark the brief downward pushes that help a robot land after a high jump. **Park** uses Earth gravity and hides the packs and gravity control. Switch back to the Moon with **L** and your last lunar setting returns. The match clock keeps going through scenery changes.

A modern browser with WebGL 2 and WebAssembly runs the match locally. The first load includes the physics engine, neural tracker and 3D scene. A dedicated NVIDIA GPU, account and training run are unnecessary. Speed varies by device.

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

Add `--lunar` for low gravity. Run `python browser_server.py --open` to view Python physics through the same web interface. For a headless match and command replay, run the following.

```sh
python full_match.py --seed 43 --lunar --out runs/Moon
python match_verify.py runs/Moon.npz
python -m unittest discover -s tests
```

## GitHub Pages

Source, tests and a ready-to-serve build live on [main](https://github.com/twerdster/touchline/tree/main). GitHub Pages serves [gh-pages](https://github.com/twerdster/touchline/tree/gh-pages), a separate branch containing the contents of `browser/dist` at its root. The [browser guide](browser/README.md#publish-a-build) describes the release steps.

## How it works

The simulation uses Unitree G1 mechanics underneath a community Optimus-inspired shell. It is an independent fan project. No Tesla controller or robot telemetry is involved. Each planner receives ground-truth state. MotionBricks generated the reference cycles and a pretrained BONES-SEED tracker follows them with joint targets. MuJoCo computes contact and motion. Fall recovery includes a guided stand and lunar flight assistance applies a simulated force. The browser and native solvers can produce different plays.

See the [code map](SUMMARY.md), [browser build and controls](browser/README.md), [streaming guide](browser/SERVER.md), [robot model](models/README.md) and [third-party notices](browser/public/licenses/index.html). The bundled models, motion data, libraries and artwork retain their individual terms. Review their notices before reuse.
