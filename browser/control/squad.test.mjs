import assert from 'node:assert/strict';
import test from 'node:test';
import {simulation} from '../league/sim.mjs';
import {automatic} from '../league/lineup.js';
import {Squad} from './squad.js';
import {PROP_COUNT} from './obstacles.js';
import {passFeatures,chance} from '../league/pass.js';
import model from '../league/pass-model.json' with {type:'json'};

test('an opponent in a passing lane reduces the fitted completion score',()=>{
  const score=y=>chance(model.weights,passFeatures(3,4,.43,[3,0,0,0],[[1.5,y,0,0]],1.85));
  assert.ok(score(0)<score(2.7));
});

test('a second kick, interference, off-axis or non-foot contact cannot earn a completed pass',()=>{
  function example(){
    const g={live:{qpos:[0,0,3,0]},cfg:{players:[{}, {},{q0:2}]},begin:0,tick:50,play:0,
      strikes:{swings:[{receiver:2,hit:1}]}};
    const s=new Squad(g);
    Object.assign(s,{completed:[],attempts:[],chasers:[0,1]});
    return s;
  }
  const kick={player:0,boot:true,t:1,xy:[0,0],before:[0,0],after:[3,0]};
  const receive={player:2,t:1.8,xy:[2.6,.1]};
  for(const change of [{player:1},{player:0},{player:'both'}]){
    const s=example();s.contact(kick);s.contact({...kick,t:1.21,...change});s.contact(receive);
    assert.equal(s.completed.length,0);
  }
  for(const change of [{boot:false},{t:.75},{after:[1,4]},{before:[4,0]}]){
    const s=example();s.contact({...kick,...change});s.contact(receive);
    assert.equal(s.attempts.length,0);assert.equal(s.completed.length,0);
  }
});

test('physical pass to a teammate, independent servos, opt-in diagnostics and paused edits',async()=>{
  const g=await simulation({size:2});
  try{
    g.start(704,false,true,'auto',automatic);
    assert.equal(new Set(g.cfg.players.flatMap(p=>p.aids)).size,116);
    assert.deepEqual(g.cfg.players.map(p=>p.q0),[0,36,79,115]);
    assert.equal(g.packet().future,undefined);
    g.targets=g.perception=true;
    for(let i=0;i<165;i++)await g.step();
    const completion=g.squad.completed[0];
    assert.ok(completion);assert.deepEqual([completion.from,completion.to],[0,2]);
    const impacts=g.ballImpacts.filter(e=>e.t>=completion.start&&e.t<=completion.t);
    assert.ok(impacts[0].boot);assert.equal(impacts.at(-1).player,2);
    assert.equal(g.falls,0);
    const d=g.live,q=d.qpos.slice(),v=d.qvel.slice(),t=g.tick,score=g.score.slice();
    const packet=g.packet();assert.equal(packet.future.length,122*3);
    assert.equal(packet.xyz.length,122*7);assert.equal(packet.aim.length,4);
    assert.ok(packet.seen[1].ball);
    g.changeLineup({red:'sight',blue:'memory'});
    assert.deepEqual(g.selection.ids,['sight','memory']);
    assert.deepEqual(d.qpos,q);assert.deepEqual(d.qvel,v);
    assert.ok(g.placeBall(5,-3));assert.equal(g.packet().future,undefined);
    assert.deepEqual(d.qpos.slice(79),q.slice(79));assert.deepEqual(d.qvel.slice(76),v.slice(76));
    assert.deepEqual(g.score,score);assert.equal(g.tick,t);
    assert.ok(g.changeGravity(true,false));assert.deepEqual(g.selection.ids,['sight','memory']);
    await g.step();assert.equal(g.packet().seen[0].image.length,560);
  }finally{await g.close()}
});

test('trios keep their ball and obstacle addresses, release tugs and re-resolve Auto',async()=>{
  const g=await simulation({size:3,props:true});
  try{
    g.start(2620,true,true,'auto',automatic);
    assert.equal(g.model.nq,223+7*PROP_COUNT);assert.equal(g.model.nbody,182+PROP_COUNT);assert.equal(g.pitch.toes.length,12);
    const o=g.obstacles;
    assert.ok(o.command({type:'throw',kind:'chair',x:5,y:-2}));
    assert.ok(o.command({type:'tug',player:5,x:3,y:4}));
    for(let i=0;i<12;i++)await g.step();
    o.release();
    const {v0:j}=g.cfg.players[5];
    assert.ok(Math.hypot(...g.live.qfrc_applied.slice(j,j+2))<1e-7);
    assert.ok(g.packet().xyz.every(Number.isFinite));
    assert.equal(g.packet().props.items.length,1);
    assert.deepEqual(g.selection.ids,['lunar','lunar']);
    assert.ok(g.changeGravity(false));assert.deepEqual(g.selection.ids,['coach','vision']);
    const tail=g.live.qpos.slice(79);assert.ok(g.placeBall(4.5,-2.5));
    assert.deepEqual(g.live.qpos.slice(79),tail);
    assert.equal(g.squad.still,0);
    assert.ok(o.command({type:'clearProps'}));assert.equal(o.snapshot(),null);
  }finally{await g.close()}
});

test('mobile kick previews isolate the nearest pair and restore the shared first step',async()=>{
  const g=await simulation({size:3});
  try{
    g.start(704,true,true,'auto',automatic);
    const {live:d,preview:p}=g;
    const places=[[-5,3],[.6,.1],[5,-3],[-5,-3],[-.4,0],[5,3]];
    for(const [i,xy] of places.entries())d.qpos.set(xy,g.cfg.players[i].q0);
    d.qpos.set([0,0],72);
    const {q0,v0}=g.cfg.players[4];
    g.thrusters.remaining[4]=2;
    g.thrusters.level[4]=.33;
    d.qfrc_applied[v0+1]=7;
    assert.equal(p.begin(g,4,false),p);
    assert.equal(p.m.nq,79);
    assert.deepEqual(p.d.qpos.slice(0,36),d.qpos.slice(q0,q0+36));
    assert.deepEqual(p.d.qpos.slice(36),d.qpos.slice(36,79));
    assert.equal(p.d.qfrc_applied[1],7);
    assert.deepEqual(p.d.ctrl.slice(0,29),d.ctrl.slice(116,145));
    assert.equal(p.thrusters.remaining[0],2);
    const before=d.qpos.slice();
    p.copyTrial();p.stepTrial();p.savePrefix();p.stepTrial();
    const expected=p.trial.qpos.slice();
    p.copyTrial();p.stepTrial();
    assert.deepEqual(p.trial.qpos,expected);
    assert.deepEqual(d.qpos,before);
    assert.equal(g.thrusters.remaining[4],2);
    d.qpos.set([0,.5],g.cfg.players[3].q0);
    assert.equal(p.begin(g,4,false),undefined);
    d.qpos.set(places[3],g.cfg.players[3].q0);
    g.objects(true);
    assert.equal(p.begin(g,4,false),undefined);
    g.disposeAlternate();
    assert.equal(g.preview,null);
  }finally{await g.close()}
});
