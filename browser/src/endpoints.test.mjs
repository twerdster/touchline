import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Quaternion,Vector3} from 'three';
import {automatic} from '../league/lineup.js';
import {simulation} from '../league/sim.mjs';
import {motionPaths,posePlan,PATH_STEPS,PATH_STRIDE,PATH_POINTS} from './posePlan.js';

const empty=q=>q.every(x=>x===0);
const sample=(q,n,k,i)=>q.subarray(15*(k*n+i),15*(k*n+i+1));
const snapshot=g=>[g.tick,g.live.qpos.slice(),g.live.qvel.slice(),g.live.ctrl.slice(),
  ...g.gait.map(a=>[a.count,a.phase,a.heading,a.last.slice(),...a.frames.map(x=>x.slice())])];

test('five paths start on the live shell, then follow 19 rotated reference poses for all six players',async()=>{
  const g=await simulation({size:3,props:true});
  const scratch=new g.mj.MjData(g.model);
  try{
    g.start(704,false,true,'auto',automatic);
    for(let i=0;i<27;i++)await g.step();
    const before=snapshot(g);
    // Leave the scratch data at the last skeleton target, far from the live pose.
    posePlan(g);
    const paths=motionPaths(g);
    assert.deepEqual([PATH_STEPS,PATH_POINTS,PATH_STRIDE],[20,5,15]);
    assert.ok(paths instanceof Float32Array);
    assert.equal(paths.length,20*6*15);
    assert.ok(paths.every(Number.isFinite));
    // Verify the renderer-space points via quaternions instead of using
    // the worker's rotation matrices. Player 2 follows the ball body.
    const local=[[16,.009,0,.426],[23,.047,-.0015,0],[30,.047,.0015,0],[7,.104,0,0],[13,.104,0,0]];
    scratch.qpos.set(g.live.qpos);
    for(let k=0;k<=19;k++){
      if(k)for(let i=0;i<6;i++)scratch.qpos.set(g.gait[i].frames[k],g.cfg.players[i].q0);
      g.mj.mj_kinematics(g.model,scratch);
      const p=scratch.xpos,r=scratch.xquat;
      for(let i=0;i<6;i++){
        const actual=sample(paths,6,k,i);
        for(let j=0;j<5;j++){
          const [link,x,y,z]=local[j],id=i*30+(i>=2?1:0)+link,q=4*id;
          const point=new Vector3(x,y,z).applyQuaternion(new Quaternion(r[q+1],r[q+2],r[q+3],r[q]));
          point.add(new Vector3().fromArray(p,3*id));
          assert.ok(point.distanceTo(new Vector3().fromArray(actual,3*j))<1e-6,
            'Incorrect anchor at sample '+k+', player '+i+', point '+j);
        }
      }
    }
    assert.notDeepEqual(sample(paths,6,0,0),sample(paths,6,1,0));
    const transferred=structuredClone(paths,{transfer:[paths.buffer]});
    assert.equal(paths.byteLength,0);
    assert.deepEqual(motionPaths(g),transferred);
    g.showTrails=true;
    assert.deepEqual(g.packet().motionPaths,transferred);
    g.targets=true;
    const both=g.packet();
    assert.deepEqual(both.motionPaths,transferred);
    assert.ok(both.future);assert.equal(both.posePlan,undefined);
    g.showTrails=false;
    assert.equal(g.packet().motionPaths,undefined);
    assert.deepEqual(snapshot(g),before);
  }finally{scratch.delete();await g.close()}
});

test('held lunar paths refresh the live endpoint and clear stale targets on edits, resets and recovery',async()=>{
  const g=await simulation({size:2});
  try{
    g.start(704,true,false,'auto',automatic);
    assert.ok(empty(motionPaths(g)));
    await g.step();
    const a=motionPaths(g);
    assert.ok(!empty(a));
    await g.step();
    const b=motionPaths(g);
    assert.notDeepEqual(b.subarray(0,60),a.subarray(0,60));
    assert.deepEqual(b.subarray(60),a.subarray(60));
    assert.ok(g.placeBall(3,2));assert.ok(empty(motionPaths(g)));
    await g.step();assert.ok(empty(motionPaths(g)));
    await g.step();assert.ok(!empty(motionPaths(g)));
    assert.ok(g.changeGravity(false));assert.ok(empty(motionPaths(g)));
    await g.step();assert.ok(!empty(motionPaths(g)));
    g.setup('goal');assert.ok(empty(motionPaths(g)));
    g.start(703,false,true,'auto',automatic);await g.step();
    const recovery=motionPaths(g);
    for(let k=0;k<20;k++)for(let i=0;i<4;i++)assert.equal(empty(sample(recovery,4,k,i)),i<2);
    g.resetGait(2);
    const reset=motionPaths(g);
    assert.ok(empty(sample(reset,4,19,2)));
    assert.ok(!empty(sample(reset,4,19,3)));
  }finally{await g.close()}
});
