**Browser edition.** Touchline packs the seven dense weight matrices as FP16. The graph casts them back to FP32 for inference. These are modified weights with rounding differences. The checksum below identifies the original Python model.

# General G1 motion tracker

The unmodified ONNX model, metadata, model card, license and notice come from
[NVIDIA ProtoMotions, G1 BONES-SEED](https://github.com/NVlabs/ProtoMotions/tree/ad3be4df7d0841c30d2cb1e26d2a60262ce43b6d/data/pretrained_models/motion_tracker/g1-bones-deploy).
The ONNX SHA-256 is `fbbcf33a3fbcc939a5765161947f390b7911800011ca535ab896acf9f40e12a3`.
See LICENSE.pdf and NOTICE.txt for model redistribution terms.

The project wrapper in `tracker.py` evaluates the policy on CPU with ONNX Runtime
and a private action history for each player. It takes G1 joint angles and torso
orientation at 20, 40, 80 and 160 ms into the future, and uses centered differences
to estimate angular velocities. It uses the nominal gains and torque limits of
the existing G1 motors. The model was trained in Isaac Lab. The soccer scene
uses a 5 ms MuJoCo step instead of the 1 ms deployment example, preserving
the 20 ms control interval. It does not assume a particular world position
or supply a velocity command to the pelvis.

## Run with the bundled MotionBricks cycles

From the project root, with the Python environment in the main README activated,
run the two-player sprint check or a full kickoff.

```bash
python assets/tracker/check.py
python simulate.py --controller cycles --start 4.2 --defense 4.15 --cover -0.55 \
  --press 0.49 --width 0 --pace 3.3 --lane 1 --strength 0.92 --duration 6.1 \
  --out runs/corner
python verify.py runs/corner.npz
```

The sprint check uses two separate lanes and starts both robots at rest.
It checks for airborne intervals, forward acceleration, upright posture, agreement
between the torso orientation calculation and MuJoCo, and exact replay of every
pose and velocity using the recorded actuator commands. On the development Mac,
both robots reached 2.80 m/s and cleared the floor with both feet in 16 of 120
samples. The kickoff above scored at 4.115 s on that system. Small platform
differences can change contacts, pursuit and match outcomes.

### How the cycle controller works

The `cycles` mode runs without downloading a generator or training a model.
`cycle_stream.py` loads seven saved G1 motions from
[`assets/motionbricks`](../motionbricks/) and mirrors the lateral step to
cover both directions. It aligns their left-stance phases on a common grid
and blends them according to desired forward and lateral velocity. Each
controller update predicts 20 samples spanning 380 ms and commits one 20 ms
step. The stepping rate varies with the mixture. A short transition from the
starting pose, a bounded heading change and velocity-dependent lean shape the
reference. The launch transition lasts 450 ms.

`athletic.py` supplies heading and speed from privileged ball and opponent
state. It also corrects the lean and tests candidate foot swings against the
simulator near contact. The tracker maps those references and measured joint
state to torque-limited motor targets. The recorded `reference` array is the
desired pose and `qpos` is the physical result. Only the latter should drive
rendering. The `blends` count records reference windows, one per player per
control tick. Neural motion generation runs offline for this mode.

Very fast turns, player collisions and skidding can still lead to misses or
falls. The sprint check tests unconstrained running and control-only replay.
The full kickoff also exercises steering, shot selection and ball dynamics.
