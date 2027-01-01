import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {Object3D} from 'three';
import init from '@mujoco/mujoco';
import {Match} from './match.js';
import {buildThrusters} from './thrusters.js';

test('disabling boosters hides both packs even with a stale firing sample',()=>{
  const {frame,packs}=buildThrusters(Array.from({length:62},()=>new Object3D()));
  const burn={lunar:true,boosters:true,t:1,jets:[1,.5]};
  frame(burn);
  assert(packs.every(p=>p.pack.visible&&p.ports.every(port=>port.exhaust.visible)));
  frame({...burn,boosters:false});
  assert(packs.every(p=>!p.pack.visible));
  frame({...burn,lunar:false});
  assert(packs.every(p=>!p.pack.visible));
  frame({...burn,jets:[0,0]});
  assert(packs.every(p=>p.pack.visible&&p.ports.every(port=>!port.exhaust.visible)));
});

test('turning off a live pulse preserves state, removes thrust and survives kickoff',async()=>{
  const read=name=>gunzipSync(readFileSync(new URL('../dist/'+name+'.bin',import.meta.url))).toString();
  const mj=await init();
  // Hold joint angles constant so changes come from the actual MuJoCo solver
  // and flight control. The end-to-end browser check uses the real tracker.
  const ort={Tensor:class{constructor(type,data){this.data=data}}};
  const session={async run(feeds){return {joint_pos_targets:{data:feeds.current_dof_pos.data}}}};
  const m=new Match(mj,ort,session,JSON.parse(read('gait')),JSON.parse(read('pitch')),read('match'),read('ball'));
  try{
    m.start(43,true,true);
    const d=m.live;
    d.qpos[2]=d.qpos[38]=d.qpos[74]=1.6;
    d.qvel[2]=d.qvel[37]=1.4;
    mj.mj_forward(m.model,d);
    await m.step();
    const burn=m.packet();
    assert.deepEqual(burn.jets,[1,1]);
    assert(d.qfrc_applied[2]<0&&d.qfrc_applied[37]<0);
    const q=d.qpos.slice(),v=d.qvel.slice();
    assert.equal(m.changeGravity(true,'off'),false);
    assert(m.changeGravity(true,false));
    const off=m.packet();
    assert.equal(off.lunar,true);
    assert.equal(off.boosters,false);
    assert.deepEqual(off.jets,[0,0]);
    assert.deepEqual(off.xyz,burn.xyz);
    assert.deepEqual(off.score,burn.score);
    assert.equal(off.t,burn.t);
    assert.deepEqual(d.qpos,q);
    assert.deepEqual(d.qvel,v);
    assert(!d.qfrc_applied.some(Boolean));
    await m.step();
    assert.equal(m.strikes.thrusters,null);
    assert.deepEqual(m.packet().jets,[0,0]);
    assert(!d.qfrc_applied.some(Boolean));
    assert(Math.abs(d.qvel[72]-v[72]+1.62*.02)<1e-9);
    assert(m.changeGravity(false));
    assert(m.changeGravity(true));
    m.setup('goal');
    assert.equal(m.packet().boosters,false);
    assert.equal(m.stats().boosters,false);
  }finally{
    m.strikes?.dispose();m.forecast.dispose();m.fk.delete();m.live.delete();m.model.delete();
  }
});
