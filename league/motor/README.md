# Joint control

Select **Joint control** for either robot in the browser policy lab. The original tactical planner picks runs and strike opportunities. One new PPO actor adjusts the 29 joint targets for the selected player. In self-play the two robots share weights and keep separate action histories. The [browser adapter](../../browser/league/motor.js) applies the corrections after the normal swing controller, immediately before writing the torque-limited position targets. Recovery stays under the [stand-up policy](../../assets/getup/README.md).

## Current model

The deployed 1.7 correction network continued from the earlier actor for 153 additional PPO updates of 256 decisions. New penalties target loaded-foot speed, overshoot and abrupt residual changes. A bonus rewards a close slow touch. In the same 12 native test drills the previous actor, current actor and no correction averaged 2.19, 1.54 and 1.76 cm/s of loaded-foot speed. Each scored twice with no fall. Contact windows went from 14 to 12 with the update. See the [current evaluation](evaluation.json) and [training recipe](../../browser/league/README.md#follow-up-training-in-170). Only Joint control uses this actor.

## What was trained in 1.5.0

[DeepMind’s bipedal soccer work](https://arxiv.org/abs/2304.13653) combined previously learned movement skills with competitive play. [SoccerBot](https://arxiv.org/abs/2611.06564) learned soccer skills using a motion prior. This small study borrows the idea of reusing learned movement. It keeps Touchline’s existing BONES-SEED reference tracker frozen and learns a correction directly in joint space. It does not replicate either paper’s training procedure, learn the tactics end to end or establish transfer to a physical robot.

The input contains 114 numbers per player. The first 27 encode local gravity, pelvis posture and motion, requested velocity, the moving ball, opponent and field position. Both attack in the positive x direction in their own observation frame. The remaining 87 values are measured angles, measured velocities and the previous normalized corrections for all 29 joints.

A single 64-unit tanh hidden layer maps that state to 29 action means. The actor samples Gaussian actions in training. A tanh bound and joint-specific angular limits restrict each offset to at most 0.05–0.135 rad depending on the hinge. The filter uses 45% previous correction and 55% new correction. It holds each result for three control ticks (60 ms). The tracker and swing controller continue to issue nominal targets every 20 ms, and MuJoCo advances contacts and actuators every 5 ms. No action edits a root pose, base velocity or ball state. The live correction follows the planner's copied shot searches, so those searches do not see the new correction.

[Training drills](field.py) begin with one player approaching the ball and the other between ball and goal. Both players, the side of the field, initial ball motion, lanes and normal or lunar gravity vary. Both robots contribute to each PPO update. The native lunar drill uses its standard boosters. The browser can also test unassisted Moon play, which is outside this training distribution.

The robot receives +14 for a goal and −14 for conceding. A score requires the entire ball to cross after entering between the posts and below the bar. Signed ball progress and directed boot contacts provide additional feedback. Balance, following the requested speed, sustained sole slip, residual size, abrupt corrections and falls contribute smaller terms. A drill ends on a goal or a fall, or after 3.12 s. The live game continues through falls and uses its regular referee and clock. The training fall threshold terminates a drill sooner than the live recovery threshold.

## Pilot results

The published checkpoint reached 128 updates (32,768 individual actions and 196,464 MuJoCo steps). It saw 322 drill starts, 448 boot contact windows and 33 goals during training. For the [paired native evaluation](https://github.com/twerdster/touchline/blob/v1.5.0/league/motor/evaluation.json), each controller played the same 12 short starts. Both teams used the same controller in each trial.

| Controller | Goals | Falls | Boot contact windows | Mean loaded contact speed |
| --- | ---: | ---: | ---: | ---: |
| Original | 2 | 0 | 20 | 1.76 cm/s |
| Joint control | 2 | 0 | 14 | 2.19 cm/s |

Scoring tied, and the learned corrections increased the slip measure. This pilot gives no evidence that the residual improves full-match performance. Joint control remains an experimental selection. The [published weights](https://github.com/twerdster/touchline/blob/v1.5.0/browser/league/motor.json) contain the new actor only. The tracker, gait planner, kick planner and get-up network are unchanged by training.

## Reproduction

Use the repository Python environment and Node.js 23 or a compatible later release. From the repository root, choose a fresh directory. Only the run directory receives training outputs.

```sh
export OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 VECLIB_MAXIMUM_THREADS=1
out=runs/motor-trial
python -m league.motor.train --out "$out" --updates 128 --seconds 180
```

The first limit reached at a batch boundary ends training. Evaluation follows separately. A batch contains 128 paired decisions, each held for up to three control ticks. Seed 37581 initializes the shared actor, an independent critic and their Adam optimizers. The first checkpoint and every fifth update replace `latest.npz`. Status and diagnostics go to `status.json` and `metrics.jsonl`. The final model is loaded back from disk and its actor is rounded to float32 before evaluation and export to `policy.json`. The checkpoint contains model, optimizer and minibatch RNG state. It is not a resumable live match.

`eval.json` records 12 new starts run both with the frozen reference and with the final residual. There are three unseen formations per gravity, each repeated with field coordinates and colors reversed. A boot contact window counts an individual player's contact during a residual interval. A single long contact can span multiple windows. The slip statistic is mean horizontal contact-point speed sampled at 50 Hz on the strongest contact per sole, above 8 N on consecutive samples.

Check the published browser weights against the Python reference without starting any training.

```sh
python -m league.motor.verify
```

To test a fresh run, copy its `policy.json` to `browser/league/motor.json` in a separate checkout, then run the following command there with an absolute run path. Rebuild the browser bundle after changing the model.

```sh
python -m league.motor.verify --run "$out" --replay
```

The verifier checks finite parameters, consecutive updates, export identity, both players’ target arrays, and the effects of placement, gravity changes and recovery gaps. The replay flag reruns all 24 native drills and requires identical results on the original software and hardware. Different processors and solver builds can diverge.
