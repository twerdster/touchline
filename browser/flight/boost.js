import {Thrusters} from '../src/gravity.js';
// Training and inference deliberately share the existing actuator envelope.
export class Flight extends Thrusters{
 constructor(masses,w){
  super(masses);if(!w||w.length!==9||!w.every(Number.isFinite))throw Error('Invalid jet weights');
  this.w=w;this.cut=masses.map(()=>.6)
 }
 copyFrom(other){
  super.copyFrom(other);for(let i=0;i<this.cut.length;i++)this.cut[i]=other.cut[i]
 }
 apply(d,assists){
  const {min,max,tanh,hypot}=Math,{w}=this,q=d.qpos,v=d.qvel;
  for(let i=0;i<this.masses.length;i++){
   const n=36*i+(i>=2?7:0),j=35*i+(i>=2?6:0),z=q[n+2],vz=v[j+2],tilt=min(1,16*(q[n+4]**2+q[n+5]**2));
   if(assists[i]||z<.63){this.remaining[i]=0;this.cooldown[i]=3}
   else if(this.cooldown[i])this.cooldown[i]--;
   else if(!this.remaining[i]&&z>.754&&vz>.08){
    const speed=min(1.6,hypot(v[j],v[j+1])*.5),rotation=min(1.6,hypot(v[j+3],v[j+4])*.45);
    const apex=.85+.052*tanh(w[0]+w[1]*tilt+w[2]*speed);
    if(z+vz*vz/3.24>apex){
     const h=min(1.5,(z-.8)*12.5);
     const descent=.6+.56*tanh(w[3]+w[4]*h+w[5]*tilt+w[6]*speed+w[7]*rotation+w[8]*min(1.5,vz));
     this.remaining[i]=3;this.cut[i]=min(.6,descent*.76);
     this.level[i]=max(0,min(36,(vz+descent)/.06-1.62))/36
    }
   }
   if(this.remaining[i]){
    if(vz< -this.cut[i])this.remaining[i]=this.level[i]=0;
    else this.remaining[i]--;
    if(!this.remaining[i])this.cooldown[i]=3;
   }else this.level[i]=0;
   d.qfrc_applied[j+2]=-this.masses[i]*(this.level[i]*36)
  }
 }
}

// Sport, selected in generation 6 of the downward-thrust search.
export const SPORT=Object.freeze([-1.101892817743182, -0.3954078242401826, 0.015231299575702703, 1.0982661031295202, -0.10844839936531137, -0.37231283589748526, -0.10686004024465584, -0.08704041576634255, 0.2350210860034683]);
