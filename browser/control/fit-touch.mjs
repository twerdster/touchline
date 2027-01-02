// Search parameters of the shared foot-placement controller. Closed-loop
// body and ball physics in every episode. Mirrored validation starts are new.
import fs from 'node:fs';
import {join} from 'node:path';
import {simulation} from '../league/sim.mjs';
import {random} from '../league/optimize.mjs';
import {touchParameters as gains} from './play.js';
import {reset} from '../league/episodes.mjs';
const dir=process.argv[2],start=Date.now(),seconds=()=>(Date.now()-start)/1000;
fs.mkdirSync(dir);
const save=(file,x)=>{const f=join(dir,file);fs.writeFileSync(f+'.tmp',JSON.stringify(x)+'\n');fs.renameSync(f+'.tmp',f)};
const status=(stage,n)=>save('status.json',{stage,n,pid:process.pid,seconds:seconds()});
const g=await simulation(),rng=random(28131);
const follow=process.argv[3]==='follow';
const base=[1,.42,1.15,1.6,.086];
async function trial(a,test=false){
  gains.splice(0,5,...a);
  const r=random(follow?(test?106525:48144):(test?69523:19122)),rows=[];
  for(let j=0;j<(test?(follow?8:12):6);j++){
    const sign=j%2?1:-1,lunar=j%3===2;
    const f={x:-(.55+2.25*r())*sign,y:(r()-.5)*4.2,near:.55+r()*.61,far:2.15+r()*1.58,
      sign,lunar,boosters:lunar,drift:(r()-.5)*.68,width:(r()-.5)*.63,cover:(r()-.5)*1.95};
    if(follow){
      // A longer run with room for a second touch before the defender arrives.
      f.x=-sign*(1.9+1.7*r());f.far=3.65+r();f.near=.44+.37*r();
      f.drift*=.48;f.width*=.64;f.cover*=.41;
    }
    for(const side of (test?[1,-1]:[1])){
      const s=f.sign*side,i=s>0?0:1;
      reset(g,{...f,sign:s,x:f.x*side,y:f.y*side,width:f.width*side,cover:f.cover*side,drift:f.drift*side});
      let count=0,touches=0,near=0,other=0,last=-2;
      for(let t=0;t<(follow?203:121);t++){
        await g.step();
        while(count<g.ballImpacts.length){
          const p=g.ballImpacts[count++];
          if(p.player!==i)other=1;
          else if(!other){if(p.t-last>.15)touches++;last=p.t}
        }
        const q=g.live.qpos;
        if(touches&&!other&&Math.hypot(q[72]-q[36*i],q[73]-q[36*i+1])<.85)near++;
        if(g.direction||g.falls||other)break;
      }
      const dx=s*(g.live.qpos[72]-f.x*side),progress=Math.max(-1,Math.min(1.9,dx));
      const value=(follow?(touches>=2?1.15:0)+.006*near:0)+.48*progress+Math.min(2,touches)*.65+.014*near-1.8*g.falls-.23*other;
      rows.push({j,i,lunar,dx,touches,near,other,falls:g.falls,value});
    }
  }
  const sum=k=>rows.reduce((a,r)=>a+r[k],0);
  return {a,rows,value:sum('value'),touches:sum('touches'),repeats:rows.filter(r=>r.touches>=2).length,
    closeSeconds:sum('near')*.02,falls:sum('falls'),progress:sum('dx')};
}
let best,n=0;
try{
 for(;n<(follow?14:20)&&seconds()<400;n++){
   const bounds=follow?[[.47,.98],[.24,.49],[1.2,4.2],[1.3,3.3],[.05,.16]]:[[.66,1.10],[.27,.56],[.8,3.4],[1.1,3.2],[.045,.17]];
   const a=n===0?base:bounds.map(([lo,hi],k)=>n<10?lo+rng()*(hi-lo):
     Math.max(lo,Math.min(hi,best.a[k]+(rng()-.5)*(hi-lo)*.5)));
   const x=await trial(a);
   if(!Number.isFinite(x.value))throw Error('nonfinite value');
   if(!best||x.value>best.value){best=x;save('latest.json',best)}
   fs.appendFileSync(join(dir,'metrics.jsonl'),JSON.stringify(x)+'\n');
   status('training',n+1);console.log(n,x.value,x.repeats,best.value);
 }
 status('evaluating',n);
 save('evaluation.json',{before:await trial(base,true),after:await trial(best.a,true)});
 status('complete',n);
}finally{await g.close()}
