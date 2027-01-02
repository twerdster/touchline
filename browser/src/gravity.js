// The ball and both robots share one gravitational field. A matched pair of
// downward-force jets has zero net moment about the pelvis. On a free joint,
// qfrc_applied[v0+2] is a world-frame vertical force in newtons.
export const EARTH=9.81, MOON=1.62;
const HEIGHT=.79, SPEED=.14, APEX=.84, LANDING=.95;
const PULSE=3, COOLDOWN=3, MAX_ACCEL=36, DT=.02;

export function gravity(model,lunar){
  // MjModel.opt is an embind handle to the model's options.
  const opt=model.opt;
  try{opt.gravity[2]=lunar?-MOON:-EARTH}finally{opt.delete()}
}

export class Thrusters {
  constructor(masses){
    this.masses=masses;
    this.remaining=masses.map(()=>0);this.cooldown=masses.map(()=>0);this.level=masses.map(()=>0);
  }
  copyFrom(other){
    for(let i=0;i<this.masses.length;i++){
      this.remaining[i]=other.remaining[i];
      this.cooldown[i]=other.cooldown[i];
      this.level[i]=other.level[i];
    }
  }
  // Choose the strength only on ignition. Braking is limited to a short
  // burst even if the other player hits us while we are in the air.
  apply(d,assists){
    for(let i=0;i<this.masses.length;i++){
      const j=35*i+2+(i>=2?6:0),z=d.qpos[36*i+2+(i>=2?7:0)],vz=d.qvel[j];
      if(assists[i]){
        this.remaining[i]=this.cooldown[i]=0;
      }else if(this.cooldown[i]){
        this.cooldown[i]--;
      }else if(!this.remaining[i]&&z>HEIGHT&&vz>SPEED&&z+vz*vz/(2*MOON)>APEX){
        this.remaining[i]=PULSE;
        const brake=(vz+LANDING)/(PULSE*DT)-MOON;
        this.level[i]=Math.max(4,Math.min(MAX_ACCEL,brake))/MAX_ACCEL;
      }
      if(this.remaining[i]){
        if(vz<-.6)this.remaining[i]=this.level[i]=0;
        else this.remaining[i]--;
        if(!this.remaining[i])this.cooldown[i]=COOLDOWN;
      }else this.level[i]=0;
      d.qfrc_applied[j]=-this.masses[i]*(this.level[i]*MAX_ACCEL);
    }
  }
}
