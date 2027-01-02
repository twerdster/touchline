// Ball-only MuJoCo rollouts for the online defensive planner. The live world
// supplies the starting pose, local spin and solver state, and is never stepped.
function nearestStep(value) {
  const floor = Math.floor(value);
  return value - floor === 0.5 && floor % 2 === 0 ? floor : Math.round(value);
}

export class Forecast {
  constructor(mj, xml) {
    this.mj = mj;
    this.model = mj.MjModel.from_xml_string(xml);
    this.data = new mj.MjData(this.model);
    this.rotation = new mj.DoubleBuffer(9);
    const opt = this.model.opt, ball = this.model.geom('ball');
    this.h = opt.timestep;
    this.radius = ball.size[0];
    this.substeps = nearestStep(0.05 / this.h);
    ball.delete();
    opt.delete();
  }

  project(live, kicks, steps = 24) {
    if (!Number.isInteger(steps) || steps < 0) throw new RangeError('Invalid forecast horizon');
    if (!kicks.length) return [];
    const {mj, model, data, h, substeps} = this;
    const n = steps * substeps;
    const starts = new Map();
    const branches = kicks.map(shot => {
      if (!shot) return n;
      if (shot.length !== 4 || shot[0] < 0 || !shot.every(Number.isFinite))
        throw new RangeError('Expected a nonnegative delay and three finite velocity components');
      const tick = nearestStep(shot[0] / h);
      if (tick < n) starts.set(tick, null);
      return tick;
    });

    // All kick hypotheses share one free trajectory until their impact times.
    mj.mj_resetData(model, data);
    data.time = live.time;
    const q = data.qpos, v = data.qvel;
    q.set(live.qpos.subarray(72,79));
    v.set(live.qvel.subarray(70,76));
    data.qacc_warmstart.set(live.qacc_warmstart.subarray(70,76));
    const free = [[q[0], q[1], q[2]]];
    for (let k = 0; k < n; k++) {
      if (starts.has(k)) starts.set(k, {time: data.time, pose: q.slice()});
      mj.mj_step(model, data);
      if ((k + 1) % substeps === 0) free.push([q[0], q[1], q[2]]);
    }

    return branches.map((tick, i) => {
      const path = free.slice(0, Math.floor(Math.min(tick, n) / substeps) + 1);
      if (tick >= n) return path;
      const {time, pose} = starts.get(tick);
      const [, vx, vy, vz] = kicks[i];
      mj.mj_resetData(model, data);
      data.time = time;
      q.set(pose);
      v[0] = vx;
      v[1] = vy;
      v[2] = vz;
      // MuJoCo free joints store angular velocity in body coordinates.
      // Transform the hypothetical rolling spin (-vy, vx, 0) / radius by R^T.
      mj.mju_quat2Mat(this.rotation, Array.from(pose.subarray(3)));
      const r = this.rotation.GetView();
      for (let j = 0; j < 3; j++) v[j + 3] = (vx * r[j + 3] - vy * r[j]) / this.radius;
      for (let k = tick; k < n; k++) {
        mj.mj_step(model, data);
        if ((k + 1) % substeps === 0) path.push([q[0], q[1], q[2]]);
      }
      return path;
    });
  }

  dispose() {
    if (!this.model) return;
    this.rotation.delete();
    this.data.delete();
    this.model.delete();
    this.model = null;
  }
}
