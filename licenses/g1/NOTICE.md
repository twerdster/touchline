# G1 dynamics and locomotion weights

The physical proxy is Unitree's G1 29-DoF rev 1.0. Its inertia, link dimensions,
torque limits and pretrained velocity controller are specific to that robot.
They do not describe Tesla hardware. The exterior rendering is separate.

The source is [Unitree Robotics, unitree_rl_mjlab at 1425b15](https://github.com/unitreerobotics/unitree_rl_mjlab/tree/1425b15),
under Apache 2.0 (see LICENSE.unitree). The policy is
`deploy/robots/g1/config/policy/velocity/v0`. The compiled XML and NumPy-ready
weights were downloaded unchanged from
[Dundy, center-of-mass at a00633f](https://github.com/dundysm/center-of-mass/tree/a00633fd42655a0c931d40d34b50c3315b4a6fd5/public/g1),
under Apache 2.0 (see LICENSE). The controller uses that project's
[reference observation and inference convention](https://github.com/dundysm/center-of-mass/blob/a00633fd42655a0c931d40d34b50c3315b4a6fd5/tools/sim_check.py).
The corresponding [Unitree ROS robot description notice](https://github.com/unitreerobotics/unitree_ros/blob/master/LICENSE)
is included as LICENSE.robot.

At load time, `engine.py` keeps the G1 inertias, hinge limits, foot contacts and
PD actuators. It discards references to the original display meshes and cameras,
duplicates the robot under two namespaces, encloses each foot with toe and
instep collision surfaces for the ball, and places both robots and the ball in
a new MuJoCo scene with elliptic friction. Unused Unitree STL files are omitted.
The supplied XML is an input to that loader, so use `engine.create()` to load it.

| File | SHA-256 |
| --- | --- |
| g1.xml | `15bbe1aa9636d0f5a65ad6759b0fc2ef5d3bf6dee1fe0bd0b2d6668e28839b7a` |
| policy.bin | `31732435840cf46c239af3108fc19b8fd5da251a6e5e8ba6ee14f54141a349e1` |
| policy.json | `9b66b05542f8b9190ccad2bd006138307adab87491c145c3a2d1bfbb2c478ac4` |
