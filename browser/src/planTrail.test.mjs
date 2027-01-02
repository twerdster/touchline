import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Group} from 'three';
import {buildPlanTrail} from './planTrail.js';
import {PLAN_STRIDE,PLAN_STEPS} from './posePlan.js';

test('one broadcast draw fades all 19 poses, reuses paused data and skips recovering players',()=>{
  const group=new Group(),render=buildPlanTrail(group,3);
  const mesh=group.children[0],geo=mesh.geometry;
  const {startBone:a,endBone:b}=geo.attributes;
  const q=new Float32Array(PLAN_STEPS*PLAN_STRIDE*6);
  for(let t=0;t<PLAN_STEPS;t++)for(let player=0;player<6;player++){
    const offset=(6*t+player)*PLAN_STRIDE;
    q[offset]=t;q[offset+1]=player;q[offset+2]=.85;
  }
  render({posePlan:q});
  assert.equal(group.children.length,1);assert.equal(geo.instanceCount,6*19*14);
  assert.equal(mesh.layers.mask,1<<3);assert.equal(mesh.material.depthWrite,false);
  assert.equal(mesh.visible,true);
  for(let t=0;t<19;t++)for(let i=0;i<6;i++){
    const index=((18-t)*6+i)*14;
    assert.equal(a.getX(index),t);assert.equal(a.getY(index),i);
    assert.equal(Math.sign(a.getW(index)),i%2?-1:1);
    if(t>=4)assert.ok(b.getW(index)<b.getW(index+4*6*14));
  }
  const version=a.version;
  render({posePlan:q});assert.equal(a.version,version);
  render({posePlan:q.slice(),recovery:['rising']});
  assert.equal(geo.instanceCount,5*19*14);
  render({posePlan:new Float32Array(1)});assert.equal(mesh.visible,false);
  render(null);render({posePlan:q});assert.equal(mesh.visible,true);
  render(null);assert.equal(mesh.visible,false);
});
