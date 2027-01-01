// Exercise actual MuJoCo WASM models and the pulse logic. No network or UI.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import init from '@mujoco/mujoco';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {gravity,Thrusters,EARTH,MOON} from './src/gravity.js';
import {Forecast} from './src/forecast.js';
import {Match} from './src/match.js';

const mj=await init();
const read=name=>gunzipSync(readFileSync(new URL('./dist/'+name+'.bin',import.meta.url))).toString();
const near=(x,y,eps=1e-9)=>assert.ok(Math.abs(x-y)<eps,'Expected '+x+' to equal '+y);
test('gravity changes live free fall and every isolated forecast without advancing the match',()=>{
  const m=mj.MjModel.from_xml_string(read('match')),d=new mj.MjData(m);
  const forecast=new Forecast(mj,read('ball'));
  try{
    for(const lunar of [false,true,false]){
      const g=lunar?MOON:EARTH;
      gravity(m,lunar);gravity(forecast.model,lunar);
      mj.mj_resetData(m,d);
      d.qpos[0]=-2;d.qpos[36]=2;d.qpos[74]=2;
      mj.mj_forward(m,d);
      const q=d.qpos.slice(),v=d.qvel.slice();
      const branches=forecast.project(d,[null,[0,0,0,0],[0,0,0,1]],4);
      assert.deepEqual(d.qpos,q);assert.deepEqual(d.qvel,v);
      for(let j=0;j<40;j++)mj.mj_step(m,d);
      near(d.qvel[72],-g*.2);
      near(d.qpos[74],2-.5*g*.20*.205);
      near(branches[0][4][2],d.qpos[74]);
      near(branches[1][4][2],d.qpos[74]);
      near(branches[2][4][2],d.qpos[74]+.2);
    }
  }finally{forecast.dispose();d.delete();m.delete()}
});

test('only high projected jumps receive bounded, short downward impulses',()=>{
  const m=mj.MjModel.from_xml_string(read('match')),d=new mj.MjData(m);
  try{
    const jets=new Thrusters([m.body_subtreemass[1],m.body_subtreemass[31]]);
    d.qpos[2]=d.qpos[38]=.77;d.qvel[2]=d.qvel[37]=.03;
    jets.apply(d,[null,null]);assert.deepEqual(jets.level,[0,0]);
    d.qpos[2]=.90;d.qvel[2]=1.4;d.qpos[38]=.91;d.qvel[37]=-.2;
    const levels=[];
    for(let j=0;j<6;j++){
      jets.apply(d,[null,null]);levels.push(jets.level[0]);
      assert.equal(jets.level[1],0);
      assert.ok(d.qfrc_applied.every((a,k)=>k===2?a<=0:!a));
      assert.ok(levels[j]>=0&&levels[j]<=1);
    }
    assert.ok(levels[0]>0&&levels[1]>0&&levels.some(x=>x===0));
    d.qvel[37]=2;
    jets.apply(d,[{},{}]);assert.deepEqual(jets.level,[0,0]);
    jets.apply(d,[{},null]);assert.ok(jets.level[1]>0);
    const fork=new Thrusters(jets.masses);fork.copyFrom(jets);
    fork.apply(d,[{},{}]);assert.ok(jets.level[1]>0);
    d.qvel[37]=-1;
    jets.apply(d,[null,null]);assert.equal(jets.level[1],0);
  }finally{d.delete();m.delete()}
});

test('switching gravity in place preserves poses and velocities and invalidates pending swings',()=>{
  const m=mj.MjModel.from_xml_string(read('match')),d=new mj.MjData(m);
  const forecast=new Forecast(mj,read('ball'));
  const game=Object.assign(Object.create(Match.prototype),{
    model:m,live:d,forecast,tick:312,play:2,score:[1,1],brain:{tick:88,plan:{},next:100},
    strikes:{swings:[{},{}],forks:[{},{}],recheck:[42,42]},prepare(edit){assert.equal(edit,true)}
  });
  try{
    d.qpos[74]=1.32;d.qvel[72]=3.7;d.time=3.02;
    const q=d.qpos.slice(),v=d.qvel.slice();
    assert.ok(game.changeGravity(true));
    assert.equal(game.brain.plan,null);
    assert.deepEqual(game.strikes.swings,[null,null]);
    d.qfrc_applied[2]=-400;
    assert.ok(game.changeGravity(false));
    assert.equal(d.qfrc_applied[2],0);
    assert.deepEqual(d.qpos,q);assert.deepEqual(d.qvel,v);
    assert.equal(d.time,3.02);assert.equal(game.tick,312);assert.equal(game.play,2);
    assert.deepEqual(game.score,[1,1]);
    assert.equal(game.changeGravity('on'),false);
    game.tick=9000;assert.equal(game.changeGravity(true),false);
  }finally{forecast.dispose();d.delete();m.delete()}
});

test('a measured flight impulse slows only the firing robot while the other robot and ball coast',()=>{
  const m=mj.MjModel.from_xml_string(read('match')),d=new mj.MjData(m);
  try{
    gravity(m,true);
    const jets=new Thrusters([m.body_subtreemass[1],m.body_subtreemass[31]]);
    // Both players and ball are well clear of contacts. Only Red is above
    // the ascent threshold, so Blue and the ball act as free-fall controls.
    d.qpos[2]=d.qpos[38]=d.qpos[74]=2;
    d.qvel[2]=1.4;d.qvel[37]=d.qvel[72]=.1;
    mj.mj_forward(m,d);assert.equal(d.ncon,0);
    jets.apply(d,[null,null]);assert.deepEqual(jets.level,[1,0]);
    const brake=-d.qfrc_applied[2]/m.body_subtreemass[1];
    assert.ok(brake>0&&brake<=36);
    for(let k=0;k<4;k++)mj.mj_step(m,d);
    mj.mj_forward(m,d);mj.mj_subtreeVel(m,d);
    assert.equal(d.ncon,0);
    near(d.subtree_linvel[5],1.4-(MOON+brake)*.02,.001);
    near(d.subtree_linvel[95],.1-MOON*.02);
    near(d.qvel[72],.1-MOON*.02);
  }finally{d.delete();m.delete()}
});
