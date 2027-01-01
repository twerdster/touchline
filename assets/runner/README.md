# GEAR-SONIC running drill

This optional comparison isolates the gait. Two free-base G1s accelerate in opposite directions, cut across the center circle and brake. The ball starts outside the boards and stays out of play. The robots receive scheduled velocity and facing commands. For ball interception and kicking, use the match controller in the [project README](../../README.md).

## Run it

From the project root in a Python 3.12 environment with the [project requirements](../../requirements.txt) installed, run

```bash
python -m pip install onnxruntime==1.32.0
python assets/runner/download.py
python assets/runner/download.py --check
python runner_policy.py --pace --out runs/sonic-paced
python runner_policy.py --sync --out runs/sonic-cut
python assets/runner/film.py runs/sonic-cut.npz --out runs/sonic-cut.mp4
```

The downloader fetches three original ONNX files totaling 865 MB from a pinned public NVIDIA release. It verifies each SHA-256 checksum before replacing an existing file. Set `SONIC_DIR` for both the downloader and the simulation to use a different directory.

Run `python runner_policy.py --live` to open the OpenGL viewer. The wide camera is selected at startup. Press 2 for wide, 3 for overhead, Space to pause or Escape to close. The film command makes a 1280 × 720 H.264/AAC MP4 at 50 fps. It shows the entire 5.4-second drill at normal speed, then a labelled 0.5× replay following the orange runner. The speed meter samples the measured horizontal pelvis velocity every 80 ms of simulation time.

## What the controller does

* The pretrained SONIC planner takes four consecutive poses sampled at 30 Hz and a world-frame velocity and facing command. At each 100 ms update, it continues from a 100 ms lookahead on the previous reference. The new plan is resampled at 50 Hz and blended over eight frames. Quaternion interpolation uses normalized shortest-path blends.
* The G1 encoder consumes 10 samples of joint positions, rates and pelvis orientation relative to the current simulated body over a 0.9-second horizon. The decoder combines the 64-component motion token with ten samples of joint, IMU and action history. It generates 29 joint targets every 20 ms.
* MuJoCo applies torque-limited joint PD forces and integrates four 5 ms steps per command. Only initial setup writes poses. The two free roots have no motors. The SONIC deployment uses different joint gains, starting pose and passive joint properties from the regular match.
* The default CLI overlaps planning with control. The worker receives copies of the reference, never live MuJoCo state. The next fixed planner tick consumes its result, introducing one additional 100 ms command delay. The synchronous variant uses the newest command at each update. The two modes therefore follow different paths. The `--pace` flag limits wall-clock playback speed when possible. Inference can exceed the 20 ms control period, especially under CPU contention. The film follows simulated time.
* For direct integration, `runner_policy.create_sonic(pipelined=False)` returns model, data and players. Call `p.apply(p.act_world((vx, vy), (face_x, face_y)))` for both players before each `mujoco.mj_step(m, d, nstep=4)`. Velocity is in m/s. Facing is a horizontal direction. The optional `p.prime(velocity, facing)` builds the first plan before starting a wall clock. `p.preview(steps=16)` returns generated positions, wxyz quaternions and 29 joint references at 50 Hz, anchored to current pelvis translation. The physical base can lag the reference, especially during acceleration. The preview should be treated as a nominal motion.

## Checks

The CLI saves measured qpos, qvel and actuator targets at 50 Hz and a two-player airborne mask at 200 Hz. Each player must exceed 2 m/s, have at least 40 ms with both feet clear of turf contact after the first 0.3 seconds, change lateral position by over a metre and finish below 0.5 m/s. It also checks minimum pelvis height, numerical finiteness, MuJoCo warnings and a second simulation driven only by the recorded actuator commands. The JSON records timing and physical measurements separately.

## Sources and terms

The policy files come from [NVIDIA GEAR-SONIC, revision 6733128](https://huggingface.co/nvidia/GEAR-SONIC/tree/6733128a3d8a523b1418b06bca3cdf61c8b0987f). Licensed by NVIDIA Corporation under the NVIDIA Open Model License. See [the original license](LICENSE).

The NumPy inference adapter follows the [NVIDIA GR00T Whole-Body Control deployment](https://github.com/NVlabs/GR00T-WholeBodyControl) and the joint mappings, observation layouts and reference continuation described in [Jiarui Xie's MuJoCo SONIC example](https://github.com/Jiarui-Xie/robo_residual/tree/84dd629bb4097778ed4fcda4dc0472e59a465281/examples/sonic_energy_efficient). Its [MIT license](ROBO_RESIDUAL_LICENSE) is included. No residual model was used and no policy was trained here. The original [Unitree assets](../g1/NOTICE.md) and [visual shell](../../models/README.md) retain their respective licenses.
