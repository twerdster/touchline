// Two independent bounded pattern searches, each with a paired holdout set.
// Only reference commands change. Both ONNX networks and solver stay frozen.
import fs from 'node:fs';
import {join} from 'node:path';
import {simulation} from '../league/sim.mjs';
import {drills} from './turn-drills.mjs';
import {turnParameters} from './turn.js';
const [venue,dir,phase='mixed']=process.argv.slice(2);
if(!['park','moon'].includes(venue))throw Error('park or moon required');
fs.mkdirSync(dir);
const start=Date.now(),seconds=()=>(Date.now()-start)/1000;
const save=(name,data)=>{const f=join(dir,name);fs.writeFileSync(f+'.tmp',JSON.stringify(data)+'\n');fs.renameSync(f+'.tmp',f)};
const status=(stage,n)=>save('status.json',{stage,n,pid:process.pid,seconds:seconds(),venue});
const game=await simulation(),venues=[venue==='moon'];
function assess(rows){
 const cost=fast?rows.reduce((s,r)=>s+30*r.falls+.82*r.drift+.37*(r.stop??2)+.42*r.wobble+
   .6*r.peakTilt+(r.angle?.68*(r.turn??2)+.38*r.heading-.14*r.travel:0),0)/rows.length:rows.reduce((s,r)=>s+30*r.falls+1.1*r.drift+.47*(r.stop??2)+1.28*r.wobble+
   1.8*r.peakTilt+(r.angle?.94*(r.turn??2)+.68*r.heading-.14*r.travel:0),0)/rows.length;
 if(!Number.isFinite(cost))throw Error('invalid cost');
 return {cost,rows};
}
game.fitAllSpeeds=true;
const fitted=turnParameters[venue],original=[3,.13,.7,.11,.075];
const fast=phase==='fast';
const bounds=fast?[[2.7,4.6],[.085,.19],[.52,.92],[.05,.25],[.04,.20]]:[[2.35,4.5],[.07,.2],[.52,.92],[.05,.25],[.04,.20]];
let best,seed=fast?98117:98118,n=0;
const rand=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
try{
 status('baseline',0);
 for(;n<(fast?32:26)&&seconds()<(fast?540:460);n++){
   const a=n===0?original:n===1?[3.85,.14,.79,.17,.10]:
     bounds.map(([lo,hi],j)=>n<10?lo+(hi-lo)*rand():
        Math.min(hi,Math.max(lo,best.a[j]+(rand()-.5)*(hi-lo)*(n<21?.65:.28))));
   fitted.splice(0,5,...a);
   const train=assess(await drills({game,venues,starts:[92,106],strict:false}).then(async rows=>fast?rows:rows.concat(await drills({game,venues,starts:[97,113],speedIn:1.28,strict:false}))));
   if(!best||train.cost<best.cost){best={a,cost:train.cost,n};save('latest.json',best)}
   const row={n,a,seconds:seconds(),cost:train.cost,best:best.cost};
   fs.appendFileSync(join(dir,'metrics.jsonl'),JSON.stringify(row)+'\n');console.log(row);
   status('training',n+1);
 }
 status('evaluating',n);
 fitted.splice(0,5,...best.a);
 const report={best};
 for(const baseline of [true,false]){
   const a=[];
   for(const speedIn of [1.28,1.92])
     a.push(...await drills({game,venues,speedIn,baseline,strict:false}));
   report[baseline?'before':'after']=assess(a);
 }
 save('evaluation.json',report);status('complete',n);
}finally{await game.close()}
