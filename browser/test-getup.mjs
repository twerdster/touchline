// Run the actual browser networks with the same 200 Hz solver and mobile planner.
// A drop initializes a trial only. The solver must own every subsequent pose.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import init from '@mujoco/mujoco';
import * as ort from 'onnxruntime-web/wasm';
import {Football} from './control/football.js';

const asset=path=>readFileSync(new URL(path,import.meta.url));
const read=name=>asset('./public/'+name).toString();
const mj=await init({wasmBinary:asset('./node_modules/@mujoco/mujoco/mujoco.wasm')});
ort.env.wasm.numThreads=1;
const session=await ort.InferenceSession.create(asset('./public/tracker.onnx'),{executionProviders:['wasm']});
const getup=await ort.InferenceSession.create(asset('../assets/getup/policy.onnx'),{executionProviders:['wasm']});
const game=new Football(mj,ort,session,JSON.parse(read('gait.json')),JSON.parse(read('pitch.json')),
  read('match.xml'),read('ball.xml'),{mobile:true,getup});
const d=game.live;
let post,steps;
function bodies(){return [...d.qpos.slice(0,72),...d.qvel.slice(0,70)]}
const instrumented=Object.create(mj);
instrumented.mj_step=(m,data)=>{
  if(data===d){
    assert.deepEqual(bodies(),post,'player state edited between solver steps');
    for(let i=0;i<2;i++)if(game.assists[i]){
      assert.ok(data.qfrc_applied[35*i+2]===0,'vertical assistance during recovery');
      assert.ok(data.xfrc_applied.subarray((1+30*i)*6,(31+30*i)*6).every(v=>v===0));
    }
  }
  mj.mj_step(m,data);
  if(data===d){post=bodies();steps++}
};
game.mj=instrumented;
async function trial(lunar,axis,dir){
  const drill=axis===undefined;
  game.start(drill?703:43,lunar,true);
  if(!drill){
    for(let i=0;i<2;i++){
      const j=36*i;
      d.qpos[j+2]=.5;d.qpos.set([Math.SQRT1_2,0,0,0],j+3);
      d.qpos[j+4+axis]=dir*(1-2*i)*Math.SQRT1_2;
      if(i)d.qvel.set([.14,.27,-.13,.21,.1,-.22],35);
    }
    // Keep the first player to stand from scoring while measuring the
    // second recovery. A real goal restarts both bodies by design.
    d.qpos[73]=4.65;
    mj.mj_forward(game.model,d);game.prepare(true);
  }
  post=bodies();steps=0;
  let clear=0;
  while(game.tick<900&&clear<20){
    await game.step();
    assert.deepEqual(bodies(),post,'player state edited after integration');
    clear=game.stands>=2&&!game.assists.some(Boolean)?clear+1:0;
  }
  const result={lunar,axis,dir,drill,falls:game.falls,stands:game.stands,retries:game.retries,
    times:game.standTimes,inferences:game.getupCalls};
  console.log(JSON.stringify(result));
  assert.equal(game.play,0);
  assert.equal(steps,4*game.tick);
  assert.equal(clear,20);
  assert.equal(game.stands,game.falls);
  assert.ok(game.getupCalls>30);
  for(const i of [0,36])assert(d.qpos[i+2]>.60);
}
try{
  for(const lunar of [false,true]){
    await trial(lunar);
    for(const axis of [0,1])for(const dir of [-1,1])await trial(lunar,axis,dir);
  }
}finally{
  await getup.release();await session.release();
  game.strikes.dispose();game.forecast.dispose();game.fk.delete();game.live.delete();game.model.delete();
}
