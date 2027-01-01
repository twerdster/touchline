// Full actuator/contact regression, with the same WASM physics and tracker as the site.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import init from '@mujoco/mujoco';
import * as ort from 'onnxruntime-web/wasm';
import {Football} from './control/football.js';
import {option} from './control/drag.js';

const asset=path=>readFileSync(new URL(path,import.meta.url));
const read=name=>asset('./public/'+name).toString();
const mj=await init({wasmBinary:asset('./node_modules/@mujoco/mujoco/mujoco.wasm')});
ort.env.wasm.numThreads=1;
const getup=await ort.InferenceSession.create(asset('../assets/getup/policy.onnx'),{executionProviders:['wasm']});
const session=await ort.InferenceSession.create(asset('./public/tracker.onnx'),{executionProviders:['wasm']});
const game=new Football(mj,ort,session,JSON.parse(read('gait.json')),JSON.parse(read('pitch.json')),
  read('match.xml'),read('ball.xml'),{mobile:true,getup});
const state=()=>[...game.live.qpos,...game.live.qvel,...game.live.ctrl,...game.live.qfrc_applied,game.live.time];
try{
  const results=[];
  for(const [lunar,boosters] of [[false,false],[true,false],[true,true]]){
    for(const seed of [701,702])for(const swap of [false,true]){
      game.start(seed,lunar,boosters);
      const q=game.live.qpos,i=seed-701,n=36*i,s=1-2*i;
      if(swap){
        // Only the fixture is reflected. Both robots act independently after the whistle.
        q[1]=-q[1];q[37]=-q[37];mj.mj_forward(game.model,game.live);game.prepare(true);
      }
      const m=option(game);
      assert.equal(m?.i,i);
      assert.equal(m.side,swap?-s:s);
      const prior=state();
      assert.ok(game.drag.check(m));
      assert.deepEqual(state(),prior);
      const toe=m.toe;
      let raised=0,loaded=0,returned=0,peak=0,back=0,space=0;
      const gap=()=>Math.hypot(q[72]-q[36-n],q[73]-q[37-n]);
      const before=gap();
      for(let tick=1;tick<=100;tick++){
        await game.step();
        if(tick<27)raised=Math.max(raised,game.live.geom_xpos[3*(toe-4)+2]);
        if(tick<=50){
          // Independently inspect the seven pad IDs against the ball collider.
          const contacts=game.live.contact,ids=game.model.geom_bodyid;
          let height=0;
          for(let k=0;k<contacts.size();k++){
            const c=contacts.get(k);
            const pad=ids[c.geom1]===61?c.geom2:ids[c.geom2]===61?c.geom1:-1;
            if(c.efc_address>=0&&pad>=toe-7&&pad<toe)height=Math.max(height,c.pos[2]);
            c.delete();
          }
          contacts.delete();
          if(height>.18)loaded++;
          peak=Math.max(peak,height);
          if(tick===50){back=-s*q[72];space=gap()-before}
        }else if(!game.drag.m)returned++;
      }
      assert.ok(raised>.23&&loaded>=2&&peak>.19&&back>.15&&space>.08);
      assert.ok(returned>=45&&game.placements===0&&game.returns===0);
      assert.equal(game.drag.events.length,1);
      assert.equal(game.falls,0);
      results.push({lunar,boosters,seed,side:m.side,raised,loaded,peak,back,space,falls:game.falls});
    }
  }
  game.start(43,false,false);
  assert.equal(option(game),undefined);
  for(const edit of ['placement','gravity','boosters']){
    game.start(701,true,true);
    for(let k=0;k<12;k++)await game.step();
    assert.ok(game.drag.m);
    assert.ok(edit==='placement'?game.placeBall(2,2):game.changeGravity(edit!=='gravity',edit!=='boosters'));
    assert.equal(game.drag.m,null);
    assert.ok(!game.packet().intent.includes('drag-back'));
  }
  game.start(701,false,false);
  game.live.qvel[70]=2;
  assert.equal(option(game),undefined);
  game.live.qvel[70]=0;
  game.live.qpos[36]=3;
  assert.equal(option(game),undefined);
  console.log(JSON.stringify(results,null,2));
}finally{
  await getup.release();await session.release();
  game.strikes.dispose();game.forecast.dispose();game.fk.delete();game.live.delete();game.model.delete();
}
