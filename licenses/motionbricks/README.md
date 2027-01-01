# MotionBricks G1 references

[MotionBricks-G1-RP-v1](https://github.com/NVlabs/motionbricks/blob/54fc563aeaaf819a753d72cc9fdc6713989cdd43/docs/unitree_g1_model.md) generated these eight cycles. The [ONNX interface](https://github.com/NVlabs/motionbricks/blob/54fc563aeaaf819a753d72cc9fdc6713989cdd43/docs/onnx_inference.md) accepts four recent poses, four target poses and conditioning masks. The inputs here are authored poses with a desired root velocity. They do not include any of the separately licensed example motion recordings.

## Reproduction

From the project root on Python 3.12, after installing the project dependencies, run

```sh
python mb_generate.py --download --check
python mb_generate.py
```

The first command installs the FP32 model at `assets/motionbricks/model.onnx` if missing. It checks the SHA-256 before installation. An existing file with a different hash is rejected without replacement. Set `MOTIONBRICKS_MODEL` to a local path to use an external model directory for the generator and streaming controller. The second command regenerates the clips. To compare them without replacing the packaged references, use `--output` with a scratch directory.

The 734,253,102-byte [FP32 weights](https://media.githubusercontent.com/media/NVlabs/motionbricks/54fc563aeaaf819a753d72cc9fdc6713989cdd43/motionbricks/assets/onnx/unitree_g1/mmm_v6_g1_fp32.onnx) have SHA-256 `79258d3613988b74ab84a530352ea600bbe78a1048584f059e231e44641cea16`. The model file is separate from this reference bundle. Use the model for live generation. Reading a saved cycle requires only NumPy.

## Reference data

Each compressed NPZ holds a single period with no repeated endpoint. The moving clips begin at a predicted left foot strike. Advance by `stride` in the local XY plane for every wrap.

| Key | Dimensions | Meaning |
| --- | --- | --- |
| `fps` | scalar | 30 poses per second |
| `qpos` | T × 36 | XYZ in metres, WXYZ pelvis quaternion, 29 hinge positions in radians ordered as in `../g1/policy.json` |
| `contacts` | T × 4 | Bounded model predictions for left heel, left toe, right heel and right toe |
| `stride` | 2 | Forward and left displacement in metres per period |

| Clip | Nominal velocity (m/s) | Samples |
| --- | ---: | ---: |
| idle | 0 | 36 |
| back | −1.00 forward | 23 |
| walk | 1.10 forward | 23 |
| trot | 1.65 forward | 17 |
| jog | 2.05 forward | 18 |
| cruise | 2.65 forward | 17 |
| run | 3.10 forward | 17 |
| strafe | 1.20 left | 20 |

`mb_generate.py` selects adjacent predicted left strikes from 64-frame inferences. It removes planar drift, crossfades adjacent strides, filters the periodic trajectory, normalizes the quaternions, enforces joint limits and checks the sole geometry by MuJoCo forward kinematics. A small vertical adjustment at predicted contacts accommodates the simulator's capsule soles. The 30 Hz arrays are desired trajectories. Actual speed, contact and flight depend on the physical controller. In particular, predicted foot contacts are separate from MuJoCo collision events.

All eight references reproduced exactly in a second CPU inference pass with ONNX Runtime 1.32.0 on the development Mac. Floating-point variation on other runtimes can affect discrete model decisions. The tests check the shipped references without downloading the model.

## Attribution

Wang et al., [MotionBricks: Scalable Real-Time Motions with Modular Latent Generative Model and Smart Primitives](https://nvlabs.github.io/motionbricks/), 2026. The weights are licensed by NVIDIA Corporation under the [NVIDIA Open Model Agreement](https://www.nvidia.com/en-us/agreements/enterprise-software/nvidia-open-model-agreement/). The unmodified [manifest](https://github.com/NVlabs/motionbricks/blob/54fc563aeaaf819a753d72cc9fdc6713989cdd43/motionbricks/assets/onnx/unitree_g1/unitree_g1_n1.json) and [model license notice](https://github.com/NVlabs/motionbricks/blob/54fc563aeaaf819a753d72cc9fdc6713989cdd43/motionbricks/assets/onnx/LICENSE.md) accompany this directory. NVIDIA's upstream repository terms are in [LICENSE](LICENSE). NVIDIA Corporation & Affiliates, copyright 2026.
