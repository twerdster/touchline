// The real bodies are torque-driven throughout. Every foot trajectory and
// candidate contact is tested in a second MjData with its own solver state.
import {predict} from './tactics.js';
import {Thrusters} from './gravity.js';

const {abs, atan2, cos, hypot, max, min, PI, sin, sqrt} = Math;
const clamp = (x, lo, hi) => min(hi, max(lo, x));
const DT = 0.02;
const HORIZON = 11;
const ALTERNATIVES = [
  // Excludes the unmodified action sequence already evaluated by forecast().
  // Each row adjusts strength, lateral correction and contact time.
  [0.70,  0,    -0.020],
  [1.25,  0,     0],
  [1.40, -0.085, 0],
  [1.40,  0.085, 0],
  [1.62,  0,     0.035],
  [0.95,  0,     0.055],
];

function blend(motion, angles, now) {
  const {side, hit, power, lateral} = motion;
  const t = now - hit;
  if (t <= -0.19 || t >= 0.17) return;
  const reach = abs(t+0.015) < 0.125 ? 0.5 + 0.5*cos(PI*(t+0.015)/0.125) : 0;
  const load = abs(t+0.116) < 0.074 ? 0.5 + 0.5*cos(PI*(t+0.116)/0.074) : 0;
  const sweep = 0.5 + 0.5*cos(PI*(t+0.01)/0.175);
  const j = side === 1 ? 0 : 6;
  const extension = power*(reach - 0.39*load);
  const lift = 0.042*sweep;
  angles[j]   -= 0.21*extension + lift;
  angles[j+1] += lateral*sweep;
  angles[j+2] += lateral*sweep*0.8;
  angles[j+3] += 0.16*power*load - 0.16*power*reach + 1.8*lift;
  angles[j+4] += 0.22*extension - lift;
  angles[12]  += side*0.065*extension;
  angles[15]  += side*0.24*extension;
  angles[22]  -= side*0.24*extension;
  angles[16]  += 0.085*abs(extension);
  angles[23]  -= 0.085*abs(extension);
}

function score(trial, q0, ax, ay, closestSquared, power, shooting, i) {
  const vel = trial.qvel, pos = trial.qpos;
  const vx = vel[70], vy = vel[71];
  const tilt = pos[q0+4]**2 + pos[q0+5]**2;
  // Check whether each forecast actually sends the ball between the posts.
  // This is a scoring bonus on a trial, never an impulse on the live ball.
  let bonus=0;
  const sign=1-2*(i%2);
  if(shooting&&sign*vx>.35){
    const t=(sign*7.5-pos[72])/vx;
    if(t>=0&&t<3&&abs(pos[73]+t*vy)<1.24)bonus=.62+.13*min(4,sign*vx);
  }
  return bonus+vx*ax + vy*ay - 0.87*abs(ax*vy-ay*vx)
    - 3*sqrt(closestSquared) - 5*tilt - 0.046*power*power;
}

function distanceSquared(tip, j, toe) {
  return (tip[j]-toe[0])**2 + (tip[j+1]-toe[1])**2 + (tip[j+2]-toe[2])**2;
}

export class Strikes {
  constructor(mj, m, d, toes, mobile=false) {
    this.mobile=mobile;
    this.lastSearch=-Infinity;
    this.priority=0;
    this.mj = mj;
    this.m = m;
    this.d = d;
    this.toes = toes.map(id => 3*id);
    this.trial = new mj.MjData(m);
    this.mask = mj.mjtState.mjSTATE_INTEGRATION.value;
    const players=toes.length/2;
    this.swings = Array(players).fill(null);
    this.recheck = Array(players).fill(0);
    this.forks = Array(players).fill(null);
    this.feet = Array.from({length:HORIZON}, () => new Float64Array(6));
    this.controls = Array.from({length:HORIZON}, () => new Float32Array(29));
    this.angles = new Float32Array(29);
    this.searches = 0;
    this.rollouts = 0;
    this.kicks = 0;
  }

  dispose() {
    this.trial?.delete();
    this.trial = null;
    this.forks.fill(null);
  }

  copyTrial(){
    this.mj.mj_copyState(this.m,this.d,this.trial,this.mask);
    if(this.thrusters){
      this.trialJets??=new Thrusters(this.thrusters.masses);
      this.trialJets.copyFrom(this.thrusters);
    }
  }
  stepTrial() {
    if(this.thrusters)this.trialJets.apply(this.trial,this.assists);
    for (let k=0; k<4; k++) this.mj.mj_step(this.m,this.trial);
  }

  async forecast(i, gait, window, nominal, source=gait) {
    const {trial, feet, controls, toes} = this;
    // mj_copyState takes source before destination. Include opponent targets,
    // time and warm starts so all trials begin at the same physical state.
    this.copyTrial();
    const tracker = this.forks[i] ??= gait.fork();
    tracker.last.set(source.last);
    tracker.plant=source.plant;
    const rate=tracker.rate=source.rate??1;
    const left = toes[2*i], right = toes[2*i+1];
    for (let k=0; k<HORIZON; k++) {
      const angles = controls[k];
      if (k===0) angles.set(nominal);
      else {
        const sample=Math.floor(k*rate+1e-6);
        if(sample===Math.floor((k-1)*rate+1e-6))angles.set(controls[k-1]);
        else await tracker.act(trial.qpos,trial.qvel,window,sample,angles);
      }
      tracker.apply(trial.ctrl,angles);
      this.stepTrial();
      if(k===0)this.savePrefix?.();
      const tips = trial.geom_xpos;
      for (let j=0; j<3; j++) {
        feet[k][j] = tips[left+j];
        feet[k][j+3] = tips[right+j];
      }
    }
  }

  async choose(i, gait, window, steering, nominal) {
    const {d, trial, feet, controls, toes} = this;
    const now = d.time;
    if (this.swings[i]) {
      if (now < this.swings[i].hit + 0.155) return;
      this.swings[i] = null;
    }
    if ((steering.wall&&steering.wall!=='escape')||now + 1e-8 < this.recheck[i]) return;
    const shooting=steering.intent==='shoot';
    this.recheck[i] = now+(shooting?.04:.06);
    const q0 = gait.player.q0;
    const q = d.qpos, v = d.qvel;
    const ball = [q[72], q[73]], speed = [v[70], v[71]];
    const dx = ball[0]-q[q0], dy = ball[1]-q[q0+1];
    const rx = steering.filtered[0]-speed[0], ry = steering.filtered[1]-speed[1];
    const eta = clamp((dx*rx+dy*ry)/(rx*rx+ry*ry+1e-6),0,0.22);
    if (hypot(dx-rx*eta,dy-ry*eta)>0.66) return;

    // When both searches are due together, spread the work over adjacent
    // ticks on phones. A search has at least a two-tick cooldown, so the
    // second player gets the next slot and rechecks the latest ball state.
    if (this.mobile && now===this.lastSearch) {
      this.priority=i; // Alternate priority on the next tie.
      this.recheck[i]=now+DT;
      return;
    }
    this.lastSearch=now;
    const x = steering.aim[0]-ball[0], y = steering.aim[1]-ball[1];
    const len = max(1e-8,hypot(x,y)), ax = x/len, ay = y/len;
    const w0=q[q0+3], x0=q[q0+4], y0=q[q0+5], z0=q[q0+6];
    const yaw=atan2(2*(w0*z0+x0*y0),1-2*(y0*y0+z0*z0));
    await this.forecast(i,gait,window,nominal);
    this.searches++;

    let gap=Infinity, foot, tau, toe, lateral;
    for (let k=2; k<HORIZON; k++) {
      const t=(k+1)*DT;
      const future=predict(ball,speed,t);
      const target=[future[0]-0.136*ax, future[1]-0.136*ay, 0.085];
      for (let j=0; j<=3; j+=3) {
        const tip=feet[k], prev=feet[k-1];
        const approach=(tip[j]-prev[j])*ax+(tip[j+1]-prev[j+1])*ay;
        const cost=sqrt(distanceSquared(tip,j,target))+max(0,0.003-approach)+0.05*t;
        if (cost < gap) {
          gap=cost;
          foot=j;
          tau=t;
          toe=target;
          const err=-(target[0]-tip[j])*sin(yaw)+(target[1]-tip[j+1])*cos(yaw);
          lateral=clamp(err/0.56,-0.20,0.20);
        }
      }
    }
    if (gap>((shooting||steering.wall) ? .28 : .238)) return;

    // The closed-loop forecast is the zero-power rollout. Its recorded
    // nominal motor targets are shared by the other six candidate motions.
    let nearest=Infinity;
    for (const tip of feet) nearest=min(nearest,distanceSquared(tip,foot,toe));
    const baseline=score(trial,q0,ax,ay,nearest,0,shooting,i);
    this.rollouts++;
    let best=baseline, winner=null;
    const side=foot===0 ? 1 : -1;
    const offset=toes[2*i+(side<0 ? 1 : 0)];
    const angles=this.angles;
    for (const [power,correction,shift] of ALTERNATIVES) {
      const motion={side,hit:now+tau+shift,power,lateral:lateral+correction,toe};
      this.copyTrial();
      nearest=Infinity;
      for (const reference of controls) {
        angles.set(reference);
        blend(motion,angles,trial.time);
        gait.apply(trial.ctrl,angles);
        this.stepTrial();
        nearest=min(nearest,distanceSquared(trial.geom_xpos,offset,toe));
      }
      const value=score(trial,q0,ax,ay,nearest,power,shooting,i);
      this.rollouts++;
      if (value>best) {
        best=value;
        winner=motion;
      }
    }
    if (winner && best>baseline+0.035) {
      this.swings[i]=winner;
      this.kicks++;
    }
  }

  apply(i,angles) {
    const motion=this.swings[i];
    if (!motion) return null;
    blend(motion,angles,this.d.time);
    return this.d.time < motion.hit+0.03 ? 'strike' : 'recover';
  }
}
