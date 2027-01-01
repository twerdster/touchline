// Physical paired board drills. From the repository root, run
// MOON=both node browser/test-walls.mjs > walls.jsonl
// Repeat with DRILLS=6,7,8,9 for additional positions closer to the rail.
// Each pair changes just the wall planner. Both use the same mobile budget.
// Fixtures initialize the solver once. A goal or a referee return ends the
// observation, so a kick-in can never earn a successful extraction.
import assert from 'node:assert/strict';
import {readFileSync as read} from 'node:fs';
import init from '@mujoco/mujoco';
import * as ort from 'onnxruntime-web/wasm';
import {Match} from './src/match.js';
import {surface} from './control/sole.js';

const load=file=>read(new URL('./public/'+file,import.meta.url),'utf8');
const mj=await init({wasmBinary:read(new URL('./node_modules/@mujoco/mujoco/mujoco.wasm',import.meta.url))});
ort.env.wasm.numThreads=1;
const opt=process.env;
const getup=await ort.InferenceSession.create(read(new URL('../assets/getup/policy.onnx',import.meta.url)),{executionProviders:['wasm']});
const session=await ort.InferenceSession.create(read(new URL('./public/tracker.onnx',import.meta.url)),{executionProviders:['wasm']});
const cfg=JSON.parse(load('gait.json')),pitch=JSON.parse(load('pitch.json'));
const engine=opt.STOCK==='1'?Match:(await import('./control/football.js')).Football;
const drills=[
  ['side', [0,4.89],[-.93,4.54],[.89,4.42]],
  ['press',[2.4,-4.78],[1.75,-4.49],[2.96,-4.3]],
  ['corner',[7.25,4.90],[6.41,4.64],[6.83,3.68]],
  ['end',[7.27,-2.7],[6.28,-2.79],[6.55,-1.92]],
  ['wide',[-3.24,4.84],[-3.85,3.41],[-1.85,3.9]],
  ['trap',[-7.26,-4.84],[-6.39,-4.38],[-6.8,-3.52]],
  // Additional starts chosen after the approach parameters were fixed.
  ['pressed',[-2.5,-5.04],[-3.15,-4.72],[-1.60,-4.43]],
  ['byline',[7.37,3.86],[6.7,3.98],[6.35,2.74]],
  ['diagonal',[7.44,-5.02],[6.17,-4.22],[7.08,-4.21]],
  ['paint',[3.7,5.14],[2.61,4.58],[4.65,4.65]]
];
class Board extends engine {
  prepare(edit){
    if(this.initial){
      const {red,blue,ball,attacker,walls}=this.initial;
      this.initial=null;
      const d=this.live;
      d.qpos.set(red);d.qpos.set(blue,36);d.qpos.set([...ball,.11],72);
      this.mj.mj_forward(this.model,d);
      this.brain.attacker=attacker;this.brain.disableWalls=!walls;
    }
    super.prepare(edit)
  }
}
const rows=[];
const game=new Board(mj,ort,session,cfg,pitch,load('match.xml'),load('ball.xml'),{mobile:true,getup});
async function drill(index,mirror,walls,lunar){
 const [name,ball,red,blue]=drills[index];
 const flip=p=>p.map(x=>-x);
 const sides=mirror?{ball:flip(ball),red:flip(blue),blue:flip(red)}:{red,blue,ball};
 game.initial={...sides,attacker:+mirror,walls};
 if(engine===Match)surface(game.model,'stable');
 game.start(43,lunar,lunar);
 const q=game.live.qpos;
 assert.equal(game.brain.tick,1);
 const starting=Array.from(q),distance=i=>Math.hypot(q[i]-q[72],q[i+1]-q[73]);
 let stuck=0,crowded=0,exited=null,modes={},contact=null;
 const steps=Number(opt.STEPS||300);
 for(let j=0;j<steps;j++){
   const trapped=Math.abs(q[73])>=4.54||Math.abs(q[72])>=6.94&&Math.abs(q[73])>1.54;
   if(trapped){
    const v=game.live.qvel;
    if(Math.hypot(v[70],v[71])<.36&&Math.min(distance(0),distance(36))<.95)stuck++;
    if(Math.max(distance(0),distance(36))<1.05)crowded++;
   }
   if(opt.TRACE&&j%10===0)console.error(name,j,game.decision.map(d=>d.intent),[...q.slice(0,2),...q.slice(36,38),q[72],q[73]].map(x=>x.toFixed(2)).join(' '));
   for(const a of game.decision)modes[a.intent]=(modes[a.intent]||0)+1;
   await game.step();
   if(game.ballImpacts.length)contact=game.ballImpacts[0].t;
   if(game.returns||game.direction)break;
   if(contact!==null&&Math.abs(q[73])<4.54&&Math.abs(q[72])<6.94){exited=game.tick/50;break}
 }
 const stats=game.stats();
 assert(q.every(Number.isFinite));assert(!game.placements);
 return {name,index,mirror,lunar,walls,contact,exited,stuck:stuck/50,crowded:crowded/50,returns:stats.returns,falls:game.falls,swings:game.swingsByPlayer,modes,starting};
}
try{
 const list=(opt.DRILLS||'0,1,2,3,4,5').split(',').map(Number);
 for(const lunar of opt.MOON==='both'?[false,true]:[opt.MOON==='1']){
  for(const i of list)for(const mirror of opt.MIRROR==='0'?[false]:[false,true]){
   let prev;
   for(const enabled of opt.NEW_ONLY?[true]:[false,true]){
    const {starting,...result}=await drill(i,mirror,enabled,lunar);
    if(prev)assert.deepEqual(starting,prev);prev=starting;
    rows.push(result);
    console.log(JSON.stringify(result))
   }
  }
 }
 for(const lunar of [false,true])for(const walls of [false,true]){
   const group=rows.filter(d=>d.lunar===lunar&&d.walls===walls);
   if(!group.length)continue;
   const total=key=>Number(group.reduce((sum,row)=>sum+row[key],0).toFixed(2));
   console.error(JSON.stringify({lunar,walls,n:group.length,exits:group.filter(r=>r.exited!=null).length,
     stuck:total('stuck'),crowded:total('crowded'),returns:total('returns'),falls:total('falls')}));
 }
}finally{
 await getup.release();await session.release();game.strikes.dispose();game.forecast.dispose();game.fk.delete();game.live.delete();game.model.delete();
}
