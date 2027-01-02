// Gravity changes the natural time scale of an unassisted stride. Slow the
// walking network, reference phase and PD motors as one system. Time on the
// scoreboard, ball dynamics and the 5 ms physics step remain unchanged.
export class Cadence {
  constructor(model,players=Math.max(2,Math.floor(model.nu/29))){
    const m=model;
    this.servos=Array.from({length:m.nu},(_,j)=>[m.actuator_gainprm[j*10],m.actuator_biasprm[j*10+2],m.actuator_forcerange[j*2+1]]);
    this.rates=Array(players).fill(1);this.next=Array(players).fill(0);this.release=Array(players).fill(0);
  }
  set(g,i,rate){
    if(this.rates[i]===rate)return;
    const m=g.model;
    for(const j of g.cfg.players[i].aids){
      const [p,d,t]=this.servos[j];
      m.actuator_gainprm[10*j]=p*rate*rate;
      m.actuator_biasprm[10*j+1]=-p*rate*rate;
      m.actuator_biasprm[10*j+2]=d*rate;
      m.actuator_forcerange[2*j]=-t*rate*rate;
      m.actuator_forcerange[2*j+1]=t*rate*rate;
    }
    this.rates[i]=rate;this.next[i]=0;
  }
  advance(g,i,decision){
    const gait=g.gait[i],{qpos:q,qvel:v}=g.live;
    // A loaded sole pull needs normal ankle authority until weight transfers
    // back to the standing foot. Do not cut the gains at toe release.
    if(decision.drag)this.release[i]=g.tick+40;
    const freeStride=g.lunar&&!g.boosters&&!g.assists[i]&&g.tick>=this.release[i];
    const rate=freeStride ? .395 : 1;
    this.set(g,i,rate);
    if(g.assists[i])return null;
    gait.rate=rate;
    const due=this.next[i]<=1e-6;
    if(due)this.next[i]++;
    this.next[i]-=rate;
    if(!due)return null;
    if(rate===1)return gait.advance(q,v,decision.vel,decision.face,decision.filtered);
    return gait.advance(q,v,decision.vel.map(x=>x/rate),decision.face,decision.filtered.map(x=>x/rate));
  }
}
