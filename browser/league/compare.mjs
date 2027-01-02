// Paired, fixed, unseen tests. Each lead plays both colors versus Original.
// Run in the 1.6.0 solver to separate actor changes from changes to footwork.
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {simulation} from './sim.mjs';
import {scenario,play} from './episodes.mjs';
import {random} from './optimize.mjs';
import {ids} from './policy.js';
const [folder,which,group='0',split='1']=process.argv.slice(2);
if(!['prior','policy'].includes(which))throw Error('prior or policy');
const g=await simulation();
try{
  for(const [k,id] of ids.entries()){
    if(k%Number(split)!==Number(group))continue;
    const model=JSON.parse(readFileSync(join(folder,id,which+'.json')));
    const rng=random(280103),rows=[];
    for(let j=0;j<12;j++){
      const f=scenario(rng,28+j%3,j,id,true);
      f.lunar=id==='lunar'||j%2===0;
      f.boosters=f.lunar&&j%5!==0;
      if(j%3===1){f.drift=(j%2?1:-1)*1.4;f.width=-Math.sign(f.drift)*.43;f.run=.5}
      for(const side of [0,1]){
        const sign=1-2*side;
        const draw={...f,x:f.x*sign,y:f.y*sign,width:f.width*sign,cover:f.cover*sign,sign:f.sign*sign,drift:f.drift*sign};
        const r=await play(g,draw,{net:model},id,rng,{side:1-side},true);
        const q=g.live.qpos,b=g.ballImpacts;
        let last=-Infinity,prior=null,touches=0,repeats=0,controlled=0;
        for(const a of b){
          if(a.player!==prior||a.t-last>.14){
            if(a.player===side){
              touches++;
              if(prior===side&&a.t-last<1.6)repeats++;
              if(Math.hypot(...a.after.slice(0,2))<2.8)controlled++;
            }
            prior=a.player;
          }
          last=a.t;
        }
        const progress=Math.max(-5,Math.min(5,sign*(q[72]-draw.x)));
        const goals=r.score[side],against=r.score[1-side],fall=+!!g.assists[side];
        const utility=4*(goals-against)-2*fall+.2*progress+.09*repeats+.035*controlled;
        rows.push({j,side,goals,against,fall,progress,touches,repeats,controlled,utility,steps:r.steps});
      }
    }
    const totals=Object.fromEntries(Object.keys(rows[0]).slice(2).map(key=>[key,rows.reduce((n,r)=>n+r[key],0)]));
    if(!Object.values(totals).every(Number.isFinite))throw Error(id);
    console.log(id,which,JSON.stringify(totals));
    writeFileSync(join(folder,id,'compare-'+which+'.json'),JSON.stringify({id,which,totals,rows})+'\n');
  }
}finally{await g.close()}
