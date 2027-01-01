import test from 'node:test';
import assert from 'node:assert/strict';
import {Cadence} from './cadence.js';
import {pace} from './pace.js';

function fixture(){
  const m={nu:2,actuator_gainprm:new Float64Array(20),actuator_biasprm:new Float64Array(20),
    actuator_forcerange:new Float64Array([-90,90,-88,88])};
  for(let j=0;j<2;j++){
    m.actuator_gainprm[j*10]=75+j;
    m.actuator_biasprm[j*10+1]=-75-j;
    m.actuator_biasprm[j*10+2]=-3-j;
  }
  const g={model:m,tick:0,lunar:true,boosters:false,assists:[null,null],
    cfg:{players:[{aids:[0]},{aids:[1]}]},live:{qpos:new Float64Array(79),qvel:new Float64Array(76)},
    brain:{filtered:[[0,0],[0,0]]},gait:[0,1].map(()=>({advance(_q,_v,vel){return vel}})),
    decision:[0,1].map(()=>({vel:[.7,0],filtered:[.67,0]}))};
  return {g,c:new Cadence(m)};
}

test('unassisted steps slow the reference and motors independently for each player',()=>{
  const {g,c}=fixture(),original=structuredClone(g.model);
  const step=()=>c.advance(g,0,g.decision[0]);
  let calls=0;
  for(;g.tick<200;g.tick++)if(step())calls++;
  assert.equal(calls,79);
  assert.ok(g.model.actuator_gainprm[0]<original.actuator_gainprm[0]);
  assert.equal(g.model.actuator_gainprm[10],original.actuator_gainprm[10]);
  assert.equal(g.model.actuator_forcerange[3],88);
  g.assists[0]={stage:'rising'};
  assert.equal(step(),null);
  assert.deepEqual(g.model,original);
  g.assists[0]=null;
  step();
  g.lunar=false;
  assert.deepEqual(step(),[.7,0]);
  assert.deepEqual(g.model,original);
});

test('ankle support continues through the drag-back weight transfer',()=>{
  const {g,c}=fixture();
  c.advance(g,0,{...g.decision[0],drag:true});
  for(g.tick=1;g.tick<40;g.tick++){
    c.advance(g,0,g.decision[0]);
    assert.equal(c.rates[0],1);
  }
  c.advance(g,0,g.decision[0]);
  assert.ok(c.rates[0]<1);
});

test('both players brake toward a board without limiting a step back infield',()=>{
  const {g}=fixture();
  for(const [lunar,boosters,cap] of [[false,false,1.92],[true,true,1.6],[true,false,.77]]){
    Object.assign(g,{lunar,boosters});
    for(const i of [0,1]){
      const sign=1-2*i,q=g.live.qpos;
      q[i*36]=sign*7.28;g.brain.filtered[i]=[sign*1.7,0];
      const command=x=>{
        g.decision[i].vel=[sign*x,0];
        pace(g,i);
        return g.decision[i].vel[0]*sign;
      };
      assert.ok(command(3)<0);
      // Outward momentum can require a stronger braking command. Once
      // unloaded and moving inward the original request must pass through.
      assert.ok(Math.abs(command(-.6)+Math.min(cap,.85))<1e-12);
      g.brain.filtered[i]=[-sign*.2,0];
      assert.equal(command(-.6),-.6);
      q[i*36]=0;
      assert.ok(Math.abs(command(3)-cap)<1e-12);
    }
  }
});
