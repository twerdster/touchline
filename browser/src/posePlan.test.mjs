import {test} from 'node:test';
import assert from 'node:assert/strict';
import {simulation} from '../league/sim.mjs';
import {automatic} from '../league/lineup.js';

const joints=[1,2,5,7,8,11,13,16,17,20,23,24,27,30];
const stride=joints.length*3;
const empty=plan=>plan.every(x=>x===0);
const frame=(plan,n,k,i)=>plan.subarray((k*n+i)*stride,(k*n+i+1)*stride);
const history=g=>g.gait.map(a=>[a.count,a.phase,a.heading,a.last.slice(),...a.frames.map(x=>x.slice())]);

test('full plan packs 19 real reference skeletons in time and player order without moving the match',async()=>{
  const g=await simulation({size:3,props:true});
  const scratch=new g.mj.MjData(g.model);
  try{
    g.start(704,false,true,'auto',automatic);
    for(let n=0;n<25;n++)await g.step();
    const before=g.packet(),q=g.live.qpos.slice(),v=g.live.qvel.slice(),u=g.live.ctrl.slice(),prev=history(g);
    assert.equal(before.posePlan,undefined);
    g.fullPlan=true;
    const packet=g.packet(),plan=packet.posePlan;
    assert.ok(plan instanceof Float32Array);
    assert.equal(plan.length,19*6*stride);
    assert.equal(packet.future,undefined);
    assert.deepEqual(packet.xyz,before.xyz);
    // Compute the positions independently, including the extra body slot for
    // the ball between the first pair and the other four players.
    scratch.qpos.set(q);
    for(let k=0;k<19;k++){
      for(let i=0;i<6;i++)scratch.qpos.set(g.gait[i].frames[k+1],g.cfg.players[i].q0);
      g.mj.mj_kinematics(g.model,scratch);
      const pos=scratch.xpos;
      for(let i=0;i<6;i++){
        const expected=new Float32Array(stride);
        for(let j=0;j<joints.length;j++){
          const src=(30*i+(i>=2?1:0)+joints[j])*3;
          expected.set(pos.subarray(src,src+3),3*j);
        }
        assert.deepEqual(frame(plan,6,k,i),expected);
      }
    }
    const copy=structuredClone(plan,{transfer:[plan.buffer]});
    assert.equal(plan.byteLength,0);
    g.targets=true;
    const both=g.packet();
    assert.deepEqual(both.posePlan,copy);
    assert.equal(both.future.length,182*3);
    g.fullPlan=false;
    const single=g.packet();
    assert.equal(single.posePlan,undefined);
    assert.deepEqual(single.future,both.future);
    assert.equal(single.t,before.t);
    assert.deepEqual(history(g),prev);
    assert.deepEqual(g.live.qpos,q);assert.deepEqual(g.live.qvel,v);assert.deepEqual(g.live.ctrl,u);
  }finally{scratch.delete();await g.close()}
});

test('a held lunar reference survives paused reads and is hidden after an edit until replanned',async()=>{
  const g=await simulation();
  try{
    g.fullPlan=true;
    g.start(99,true,false,'auto',automatic);
    assert.ok(empty(g.packet().posePlan));
    await g.step();
    const first=g.packet().posePlan;
    assert.ok(!empty(first));
    assert.equal(g.gait[0].rate,.395);
    await g.step();
    assert.deepEqual(g.packet().posePlan,first);
    assert.ok(g.placeBall(3,2));
    assert.ok(empty(g.packet().posePlan));
    await g.step();
    assert.equal(g.gait[0].count,1);
    assert.ok(empty(g.packet().posePlan));
    await g.step();
    assert.ok(!empty(g.packet().posePlan));
    g.changeLineup({red:'coach',blue:'classic'});
    assert.ok(empty(g.packet().posePlan));
    assert.ok(g.changeGravity(false));
    assert.ok(empty(g.packet().posePlan));
    await g.step();
    assert.ok(!empty(g.packet().posePlan));
    g.live.qpos[73]=6;
    await g.step();
    assert.equal(g.returns,1);
    assert.ok(empty(g.packet().posePlan));
    await g.step();
    assert.ok(!empty(g.packet().posePlan));
    g.setup('goal');
    assert.ok(empty(g.packet().posePlan));
  }finally{await g.close()}
});

test('a recovering player has no gait preview while active teammates still have all 19 poses',async()=>{
  const g=await simulation({size:2});
  try{
    g.fullPlan=true;
    g.start(703,false,true,'auto',automatic);
    await g.step();
    const {recovery,posePlan}=g.packet();
    assert.deepEqual(recovery,['down','down',null,null]);
    for(let i=0;i<4;i++)for(let k=0;k<19;k++){
      assert.equal(empty(frame(posePlan,4,k,i)),i<2);
    }
    g.resetGait(2);
    const reset=g.packet().posePlan;
    assert.ok(empty(frame(reset,4,18,2)));
    assert.ok(!empty(frame(reset,4,18,3)));
  }finally{await g.close()}
});
