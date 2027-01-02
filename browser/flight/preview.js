// A short two-player model can preview a kick when the other players are
// outside the contact neighbourhood. The live model always keeps every body.
import {Strikes} from '../src/strike.js';
import {Flight,SPORT} from './boost.js';
import {surface} from '../control/sole.js';
import {gravity} from '../src/gravity.js';

export class Preview extends Strikes {
  constructor(game){
    const {mj,pitch}=game;
    const m=mj.MjModel.from_xml_string(game.duelScene);
    surface(m,'stable');
    super(mj,m,new mj.MjData(m),pitch.toes.slice(0,4),game.mobile);
    this.assists=[false,false];
    this.trialJets=new Flight(game.thrusters.masses.slice(0,2),SPORT);
    this.jets=new Flight(game.thrusters.masses.slice(0,2),SPORT);
  }
  dispose(){
    super.dispose();this.d.delete();this.m.delete();
  }
  // Kick envelopes have zero amplitude at the first sample. Reuse the
  // resulting 20 ms of integration for all candidates, including jet state.
  // Only this scratch model can overwrite d. The match has its own MjData.
  savePrefix(){
    this.mj.mj_copyState(this.m,this.trial,this.d,this.mask);
    this.thrusters?.copyFrom(this.trialJets);
  }
  begin(g,i,carry){
    if(g.props)return;
    const {live:d,cfg,model:m}=g,q=d.qpos,v=d.qvel,k=i%2;
    let other=-1,best=Infinity;
    const first=cfg.players[i].q0;
    // Include the closest player of either team. Extrapolate the remaining
    // runners to the end of the 220 ms forecast when testing for traffic.
    for(let j=0;j<g.count;j++)if(i!==j){
      const n=cfg.players[j].q0;
      const gap=Math.min(Math.hypot(q[n]-q[72],q[n+1]-q[73]),Math.hypot(q[n]-q[first],q[n+1]-q[first+1]));
      if(gap<best){best=gap;other=j}
    }
    if(carry&&other!==1-i)return;
    const second=cfg.players[other].q0;
    for(let j=0;j<g.count;j++)if(j!==i&&j!==other){
      const {q0:n,v0:r}=cfg.players[j];
      const pad=.22*Math.hypot(v[r],v[r+1]);
      if(Math.hypot(q[n]-q[72],q[n+1]-q[73])<.90+pad||
        Math.hypot(q[n]-q[first],q[n+1]-q[first+1])<1.03+pad||
        Math.hypot(q[n]-q[second],q[n+1]-q[second+1])<.72+pad)return;
    }
    const s=this.d;
    if(this.lunar!==g.lunar){gravity(this.m,g.lunar);this.lunar=g.lunar}
    s.time=d.time;
    for(const key of ['qpos','qvel','qacc_warmstart','qfrc_applied']){
      const base=key==='qpos'?72:70;
      s[key].set(d[key].subarray(base,base+(key==='qpos'?7:6)),base);
    }
    this.thrusters=g.lunar&&g.boosters?this.jets:null;
    for(let slot=0;slot<2;slot++){
      const src=slot===k?i:other;
      const {q0:n,v0:r}=cfg.players[src];
      s.qpos.set(q.subarray(n,n+36),36*slot);
      for(const key of ['qvel','qacc_warmstart','qfrc_applied'])s[key].set(d[key].subarray(r,r+35),35*slot);
      s.ctrl.set(d.ctrl.subarray(29*src,29*src+29),29*slot);
      for(const key of ['actuator_gainprm','actuator_biasprm','actuator_forcerange']){
        const len=key==='actuator_forcerange'?58:290;
        this.m[key].set(m[key].subarray(len*src,len*src+len),len*slot);
      }
      this.assists[slot]=g.assists[src];
      if(this.thrusters)for(const key of ['remaining','level','cut','cooldown'])
        this.jets[key][slot]=g.thrusters[key][src];
    }
    return this;
  }
}
