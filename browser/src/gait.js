import {plantMotors} from '../control/turn.js';
// Browser equivalent of cycle_stream.py, tracker.py and the extra lean in
// Athletic.control. This class never writes to the simulated pose or velocity.
const {abs, atan2, sin, cos, hypot, exp, min, max, PI} = Math;
const DT = .02, SAMPLES = 128, WIDTH = 36, WINDOW = 20, FUTURE = [1, 2, 4, 8];
const fade = Array.from({length: WINDOW}, (_, k) => exp(-DT * k / .16));
const leanFade = Array.from({length: WINDOW}, (_, k) => exp(-DT * k / .10));
const clip = (a, lo, hi) => min(hi, max(lo, a));
const wrap = a => a - 2 * PI * Math.floor((a + PI) / (2 * PI));

function mixWeights(w, vx, vy, speeds) {
  w.fill(0);
  if (vx >= 0) {
    let k = 1;
    while (k < 4 && vx >= speeds[k]) k++;
    const u = min(1, (vx - speeds[k-1]) / (speeds[k] - speeds[k-1]));
    w[k-1] = 1-u;
    w[k] = u;
  } else {
    w[5] = min(1, -vx);
    w[0] = 1-w[5];
  }
  const side = min(1, abs(vy)/max(1.1, abs(vx)+abs(vy)));
  for (let j = 0; j < 6; j++) w[j] *= 1-side;
  w[vy > 0 ? 6 : 7] = side;
}

// Torso orientation = pelvis quaternion times waist Euler rotation, intrinsic
// Z-X-Y (yaw, roll, pitch). MuJoCo uses wxyz, while BONES-SEED expects xyzw.
function anchor(dest, i, pose, q, waist, j) {
  const cz=cos(.5*waist[j]),   sz=sin(.5*waist[j]);
  const cx=cos(.5*waist[j+1]), sx=sin(.5*waist[j+1]);
  const cy=cos(.5*waist[j+2]), sy=sin(.5*waist[j+2]);
  const a=cz*cx*cy - sz*sx*sy, b=cz*sx*cy - sz*cx*sy;
  const c=sz*sx*cy + cz*cx*sy, d=sz*cx*cy + cz*sx*sy;
  const w=pose[q], x=pose[q+1], y=pose[q+2], z=pose[q+3];
  dest[i]   = w*b + x*a + y*d - z*c;
  dest[i+1] = w*c - x*d + y*a + z*b;
  dest[i+2] = w*d + x*c - y*b + z*a;
  dest[i+3] = w*a - x*b - y*c - z*d;
}

function orient(frame, yaw, pitch, roll, lx, ly) {
  const cp=cos(.5*pitch), sp=sin(.5*pitch), cr=cos(.5*roll), sr=sin(.5*roll);
  const cy=cos(.5*yaw), sy=sin(.5*yaw);
  const a=frame[3]*cp-frame[5]*sp, b=frame[4]*cp-frame[6]*sp;
  const c=frame[5]*cp+frame[3]*sp, d=frame[6]*cp+frame[4]*sp;
  const e=a*cr-b*sr, f=b*cr+a*sr, g=c*cr+d*sr, h=d*cr-c*sr;
  const w=cy*e-sy*h, x=cy*f-sy*g, y=cy*g+sy*f, z=cy*h+sy*e;
  // Both normalizations in the Python version collapse to one because the
  // velocity-error correction is linear in the reference quaternion.
  const W=w+ly*x-lx*y, X=x-ly*w+lx*z, Y=y+lx*w+ly*z, Z=z-ly*y-lx*x;
  const n=1/hypot(W,X,Y,Z);
  frame[3]=W*n; frame[4]=X*n; frame[5]=Y*n; frame[6]=Z*n;
}

export class Gait {
  constructor(index, homeQpos, cfg, ort, session) {
    this.index=index;
    this.rate=1;
    this.cfg=cfg;
    this.ort=ort;
    this.session=session;
    this.player=cfg.players[index];
    const q = this.player.q0;
    this.home = new Float64Array(homeQpos.slice(q,q+WIDTH));
    const [w,x,y,z]=this.home.subarray(3,7);
    this.heading=atan2(2*(w*z+x*y), 1-2*(y*y+z*z));
    this.home.set([1,0,0,0], 3);
    this.count=0;
    this.phase=0;
    this.mx=this.my=this.pitch=this.roll=this.lx=this.ly=0;
    this.weights = new Float64Array(8);
    this.nextWeights = new Float64Array(8);
    this.desired = new Float64Array(8);
    this.w = new Float64Array(8);
    this.frames = Array.from({length:WINDOW}, () => new Float64Array(WIDTH));
    this.inputs = {};
    this.feeds = {};
    for (const [name,dims] of Object.entries(cfg.inputs)) {
      const data = new Float32Array(dims.reduce((a,b) => a*b,1));
      this.inputs[name] = data;
      this.feeds[name] = new ort.Tensor('float32',data,dims);
    }
    this.last = this.inputs.processed_action_history;
  }

  // Uses another set of input tensors. Candidate predictions cannot change
  // the live policy's recurrent history, gait phase or reference samples.
  fork() {
    const other = new Gait(this.index,this.cfg.qpos,this.cfg,this.ort,this.session);
    other.last.set(this.last);
    other.home.set(this.home);
    other.weights.set(this.weights);
    for (const key of ['heading','phase','count','mx','my','pitch','roll','lx','ly']) {
      other[key] = this[key];
    }
    return other;
  }

  // Return 20 reusable samples. The first entry is the current desired pose.
  // The tracker needs 10 samples per call, leaving 11 possible rollout offsets.
  advance(qpos, qvel, vel, face, filtered) {
    const {q0,v0}=this.player;
    const {clips,rates,speeds}=this.cfg;
    const {heading, count, frames, weights, desired, w, nextWeights, home}=this;
    const vx=vel[0], vy=vel[1];
    this.mx += .16 * (qvel[v0]/this.rate - this.mx);
    this.my += .16 * (qvel[v0+1]/this.rate - this.my);
    const speed=hypot(vx,vy);
    let target=atan2(face[1],face[0]);
    if (speed > .1) target += clip((speed-.38)/1.02,0,.94)*wrap(atan2(vy,vx)-target);
    if(this.plant)target=this.plant.heading;
    const angle=wrap(target-heading);
    const c=cos(heading), s=sin(heading);
    const forward=c*vx+s*vy, lateral=-s*vx+c*vy;
    const vf=c*this.mx+s*this.my, vl=-s*this.mx+c*this.my;
    mixWeights(desired,forward,lateral,speeds);
    if (!count) weights.set(desired);
    const pitch=clip(.045*forward+.11*(forward-vf),-.12,.20);
    const roll=clip(-.10*(lateral-vl),-.11,.11);
    const ax=(vx-filtered[0])*.11, ay=(vy-filtered[1])*.11;
    const scale=min(1,.10*min(count/35,1)/max(hypot(ax,ay),1e-6));
    this.lx += .15*(ax*scale-this.lx);
    this.ly += .15*(ay*scale-this.ly);
    // As the lead foot catches, ask the tracker to keep the pelvis behind
    // the plant in world coordinates even while turning to the new lane.
    const yawSpeed=this.plant?this.plant.gain[0]:2.5;
    const brake=this.plant?this.plant.depth*this.plant.gain[1]:0;
    const lx=.5*this.lx-brake*(this.plant?.x??0),ly=.5*this.ly-brake*(this.plant?.y??0);
    let phase=this.phase;
    for (let k=0;k<WINDOW;k++) {
      const out=frames[k];
      out.fill(0);
      const t=k*DT;
      const yaw=heading+clip(angle,-yawSpeed*t,yawSpeed*t);
      const phaseSample=(phase%1)*SAMPLES;
      const i=Math.floor(phaseSample), alpha=phaseSample-i;
      const from=i*WIDTH, to=((i+1)%SAMPLES)*WIDTH;
      let rate=0;
      for (let j=0;j<8;j++) {
        const u=desired[j]+fade[k]*(weights[j]-desired[j]);
        w[j]=u;
        if (!u) continue;
        rate += rates[j]*u;
        const src=clips[j];
        for (let n=2;n<WIDTH;n++) {
          const v=src[from+n];
          out[n] += u*(v+alpha*(src[to+n]-v));
        }
      }
      const launch=min(1,(count*DT+t)/.45);
      const smooth=launch*launch*(3-2*launch);
      for (let j=2;j<WIDTH;j++) out[j]=home[j]+smooth*(out[j]-home[j]);
      out[0]=qpos[q0]+t*vx;
      out[1]=qpos[q0+1]+t*vy;
      const p=pitch+leanFade[k]*(this.pitch-pitch);
      const r=roll+leanFade[k]*(this.roll-roll);
      orient(out,yaw,p,r,lx,ly);
      if (k===1) {
        this.phase=phase%1;
        this.heading=yaw;
        nextWeights.set(w);
      }
      phase+=rate*DT;
    }
    this.pitch=pitch+leanFade[1]*(this.pitch-pitch);
    this.roll=roll+leanFade[1]*(this.roll-roll);
    this.weights.set(nextWeights);
    this.count++;
    return frames;
  }

  observe(qpos,qvel,frames,offset=0) {
    if (frames.length-offset<10) throw new RangeError('BONES-SEED needs at least 10 reference samples');
    const {q0,v0,qadr,vadr}=this.player;
    const x=this.inputs;
    anchor(x.current_anchor_rot,0,qpos,q0+3,qpos,qadr[12]);
    for (let j=0;j<29;j++) {
      x.current_dof_pos[j]=qpos[qadr[j]];
      x.current_dof_vel[j]=qvel[vadr[j]]/this.rate;
    }
    for (let j=0;j<3;j++) x.current_root_local_ang_vel[j]=qvel[v0+3+j]/this.rate;
    for (let j=0;j<4;j++) {
      const k=offset+FUTURE[j], row=frames[k], prev=frames[k-1], next=frames[k+1];
      anchor(x.mimic_future_anchor_rot,4*j,row,3,row,19);
      for (let n=0;n<29;n++) {
        x.mimic_future_dof_pos[j*29+n]=row[n+7];
        x.mimic_future_dof_vel[j*29+n]=(next[n+7]-prev[n+7])/.04;
      }
    }
  }
  async act(qpos,qvel,frames,offset=0,targets=new Float32Array(29)) {
    this.observe(qpos,qvel,frames,offset);
    const out = await this.session.run(this.feeds,['joint_pos_targets']);
    const tensor=out.joint_pos_targets;
    // Save unmodified policy output before applying any residual kick.
    this.last.set(tensor.data);
    tensor.dispose?.();
    targets.set(this.last);
    return targets;
  }

  apply(ctrl,angles) {
    if(this.plant){
      this.braced??=new Float32Array(29);
      this.braced.set(angles);angles=this.braced;
      plantMotors(this.plant,angles);
    }
    const ids=this.player.aids;
    for (let j=0;j<29;j++) ctrl[ids[j]]=angles[j];
  }
}

// Both players use the same dynamic-batch tracker. Reuse the input tensors
// across control ticks and keep a separate history and command for each body.
// The ONNX backend only needs to dispatch the shared network once per tick.
export class PairedTracker {
  constructor(cfg,ort,session){
    this.session=session;
    this.feeds={};
    this.arrays=[];
    this.targets=[new Float32Array(29),new Float32Array(29)];
    for (const [key,dims] of Object.entries(cfg.inputs)){
      const n=dims.reduce((a,b)=>a*b,1);
      const data=new Float32Array(2*n);
      this.feeds[key]=new ort.Tensor('float32',data,[2,...dims.slice(1)]);
      this.arrays.push({key,data,n});
    }
  }
  async act(a,b){
    for(const {key,data,n} of this.arrays){
      data.set(a.inputs[key]);data.set(b.inputs[key],n);
    }
    const {joint_pos_targets:t}=await this.session.run(this.feeds,['joint_pos_targets']);
    a.last.set(t.data.subarray(0,29));b.last.set(t.data.subarray(29));
    t.dispose?.();
    this.targets[0].set(a.last);
    this.targets[1].set(b.last);
    return this.targets;
  }
}
