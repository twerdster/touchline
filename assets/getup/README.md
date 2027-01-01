# Physical stand-up for the soccer G1

The simulator uses [ovc24’s G1 getup_v8](https://github.com/ovc24/g1-getup-rl/tree/8f820f0c6b7d6b6ce35c8c27c06b248582e6c6ed/policy/getup_v8), released under the [MIT license](LICENSE). The original training run was `2026-11-10_17-57-55`, checkpoint `model_5996.pt`. The [upstream project](https://github.com/ovc24/g1-getup-rl/tree/8f820f0c6b7d6b6ce35c8c27c06b248582e6c6ed) used [RSL-RL](https://github.com/leggedrobotics/rsl_rl) PPO with [mjlab](https://github.com/mujocolab/mjlab) and [Unitree’s G1 environment](https://github.com/unitreerobotics/unitree_rl_mjlab).

The bundled [policy.onnx](policy.onnx) is the unmodified [upstream actor](https://github.com/ovc24/g1-getup-rl/blob/8f820f0c6b7d6b6ce35c8c27c06b248582e6c6ed/policy/getup_v8/exported/policy.onnx), SHA-256 `65f1025237422371fe4c52390db72e82035efa8ac12a8a40f7c2599dc29025de`. Touchline runs this existing checkpoint on CPU. The original model and notice retain their MIT terms.

## Native integration

[recovery.py](../../recovery.py) packages the five most recent samples by signal in chronological order, following the [deployment configuration](https://github.com/ovc24/g1-getup-rl/blob/8f820f0c6b7d6b6ce35c8c27c06b248582e6c6ed/policy/getup_v8/params/deploy.yaml). Each sample contains pelvic angular velocity, local gravity direction, 23 relative hinge angles, 23 hinge velocities and the previous 23 network outputs. The first reading fills the history. Its previous action is zero.

The trained body has 23 axes. Touchline has 29. The six extra axes use neutral PD targets with firmer gains on waist roll and pitch and both wrists’ pitch and yaw. Every motor stays torque limited. MuJoCo evaluates the PD response at 200 Hz. The native adapter scales action offsets by 1.14 on Earth and 1.105 on the Moon. On the Moon the policy runs at 0.537 times its 50 Hz Earth cadence, senses velocities divided by that ratio and scales stiffness and torque limits by its square. Damping scales linearly. These adaptations were checked in simulation only.

The robot damps its joints during impact and then observes its new posture. A stand completes only after 15 consecutive control samples with active foot contact, an upright pelvis, sufficient height and low vertical and angular speeds. If a collision pins the robot, it can relax and retry from the current state. A mirrored attempt lets the opposite side lead. A timeout never restores the base pose. The player can still fail under sustained contact or finish the match in recovery.

[Match replay](../../match_verify.py) reconstructs the gain changes from measured state and replays recorded joint targets without neural inference. It verifies free-base dynamics and exact pose and velocity agreement. The controller leaves the clock, ball, other player and collision solver running.

## Checks

Run the following commands in the project environment at the repository root.

```sh
python -m unittest tests.test_getup tests.test_continuity
python -m tests.test_getup --audit
python full_match.py --seed 43 --out runs/StandPark
python match_verify.py runs/StandPark.npz
python full_match.py --seed 43 --lunar --out runs/StandMoon
python match_verify.py runs/StandMoon.npz
```

The drop tests cover front, back and both sides in normal and lunar gravity. The optional audit adds five seeded perturbations per orientation, for 48 handoffs in 24 two-player trials. Each time includes the fall from 0.48 m through the stable support window. The native match test folds the knees through motor commands, checks that the policy hands back to locomotion and verifies that no recovery step edits either free body. A second test holds an unsupported pose beyond the retry threshold and checks that elapsed time cannot count as a stand.
