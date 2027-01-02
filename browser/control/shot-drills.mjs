// Open-lane drive with a prescribed run-up and a passive opponent. The
// production search selects the swing. Count the solver's actual shoe-ball
// constraints separately so that a selected swing is never counted as a hit.
import assert from 'node:assert/strict';
import {simulation} from '../league/sim.mjs';
import {Match} from '../src/match.js';

const g=await simulation(),trials=[];
const logImpact=g.logImpact.bind(g);
let touches;
g.logImpact=(sub,vx,vy)=>{
  logImpact(sub,vx,vy);
  const contacts=g.live.contact,ids=g.model.geom_bodyid;
  try{
    for(let k=0;k<contacts.size();k++){
      const c=contacts.get(k);
      const a=ids[c.geom1],b=ids[c.geom2],body=a===61?b:b===61?a:0;
      if(c.efc_address>=0&&g.pitch.toes.some(id=>ids[id]===body))touches.add((g.tick*4+sub)/200);
      c.delete();
    }
  }finally{contacts.delete()}
};

try{
  for(const i of [0,1])for(const start of [1.4,1.6,1.8,2,2.2,2.4,2.6,2.8,3,3.2,3.4,3.6,3.8]){
    const j=36*i,k=36-j,s=1-2*i;
    g.start(99,false,false);
    const d=g.live,q=d.qpos,v=d.qvel;
    q[72]=.45*s;q[73]=0;
    q[j]=(.45-start)*s;q[j+1]=-.10*s;q[k]=4*s;q[k+1]=3*s;
    g.mj.mj_forward(g.model,d);g.prepare(true);
    touches=new Set();
    let speed=0,progress=0;
    for(let t=0;t<275;t++){
      g.brain.attacker=i;
      for(const n of [0,1]){
        const vel=n===i&&g.ballImpacts.length===0?[1.75*s,0]:[0,0];
        g.decision[n]={vel,face:[1-2*n,0],aim:[7.5*s,0],filtered:g.brain.filtered[n],intent:'pursue'};
      }
      await Match.prototype.step.call(g);
      speed=Math.max(speed,s*v[70]);progress=Math.max(progress,s*q[72]-.45);
      if(g.score[i]||g.play)break;
    }
    const selection=g.kickEvents.find(e=>e.longRange);
    const touch=[...touches].find(t=>t>=selection?.t&&t<selection?.hit+.2);
    const last=g.ballImpacts.at(-1);
    const direct=!!(g.score[i]&&touch&&last?.player===i&&last.t-touch<.17);
    trials.push({i,start,selection,firstContact:[...touches][0],touch,speed,progress,goal:g.score[i],direct,falls:g.falls});
    assert.ok(Number.isFinite(speed));assert.equal(g.falls,0);
  }
  console.log(JSON.stringify(trials));
  for(const i of [0,1])assert.ok(trials.some(r=>r.i===i&&r.direct&&r.speed>3));
}finally{await g.close()}
