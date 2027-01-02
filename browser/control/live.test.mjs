// Run with node --test browser/control/live.test.mjs. These tests exercise
// the same MuJoCo WASM, ONNX tracker and 50 Hz controller as the local game.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {simulation} from '../league/sim.mjs';

test('live grab keeps play running and releases under inertia',async t=>{
  const g=await simulation({props:true,size:2}),o=g.obstacles,d=g.live;
  const advance=async n=>{for(let i=0;i<n;i++)await g.step()};
  try{
    for(const lunar of [false,true])await t.test(lunar?'Moon':'Park',async()=>{
      g.start(99,lunar,lunar,'auto',{red:'auto',blue:'auto'});
      const pull=(x,y)=>o.command({type:'pull',kind:'ball',x,y});
      const before=Array.from(d.qpos),calls=g.selection.calls.slice(),plans=g.decisions;
      assert.equal(pull(Infinity,0),false);
      assert.ok(pull(0,3.5));
      o.forces();
      assert.deepEqual(Array.from(d.qpos),before);
      assert.ok(o.snapshot().pull.force<=42*g.model.body_mass[61]+1e-6);
      await g.step();
      assert.ok(d.qpos[73]>0&&d.qpos[73]<.05,'no teleport');
      o.removeForce();
      g.strikes.copyTrial();
      assert.ok(Math.abs(g.strikes.trial.qfrc_applied[71])<1e-7,'live force leaked into shot trials');
      assert.equal(o.pull.kind,'ball','clearing a stale force released the grab');
      await advance(39);
      assert.equal(g.tick,40);
      assert.equal(g.placements,0);
      assert.ok(Math.abs(d.qpos[73]-3.5)<.09,'brakes near a stationary target');
      assert.equal(g.brain.ball[1],d.qpos[73]);
      assert.ok(g.decisions>plans&&g.selection.calls.every((count,i)=>count>calls[i]));
      assert.ok(Math.hypot(d.qpos[0]-before[0],d.qpos[1]-before[1],d.qpos[2]-before[2])>.01);
      assert.ok(pull(-2,3.5));await advance(6);
      const x=d.qpos[72],vx=d.qvel[70];
      assert.ok(vx<-1);
      assert.ok(o.command({type:'pull',release:true}));
      assert.equal(d.qvel[70],vx);
      assert.ok(Math.hypot(d.qfrc_applied[70],d.qfrc_applied[71])<1e-7);
      assert.equal(o.snapshot(),null);
      await advance(6);
      assert.ok(d.qpos[72]<x-.1,'released ball retains momentum');
    });
    await t.test('all props react to force and reject stale grabs after a rethrow',async()=>{
      g.start(99,false,false);
      for(const {kind,i} of o.items)assert.ok(o.command({type:'throw',kind,x:-5+2.5*i,y:3.5}));
      await advance(94);
      for(const slot of o.items){
        const {kind,serial,q,v}=slot,x=d.qpos[q],y=d.qpos[q+1];
        const cmd={type:'pull',kind,serial,x,y:y-1.4};
        assert.equal(o.command({...cmd,serial:serial+10}),false);
        assert.ok(o.command(cmd));
        assert.equal(d.qpos[q+1],y);
        await advance(20);
        assert.ok(d.qpos[q+1]<y-.15,kind);
        assert.ok(o.command({type:'throw',kind,x,y}));
        assert.equal(o.pull,null);
        assert.ok(Math.hypot(d.qfrc_applied[v],d.qfrc_applied[v+1])<1e-7);
        assert.equal(o.command(cmd),false);
      }
      const {kind,serial}=o.items[0];
      assert.ok(o.command({type:'pull',kind,serial,x:0,y:0}));o.forces();
      assert.ok(o.command({type:'clearProps'}));
      assert.equal(o.snapshot(),null);
      assert.ok(d.qfrc_applied.every(f=>Math.abs(f)<1e-6));
    });
  }finally{await g.close()}
});

test('pointer traffic never reschedules the worker and pause drops the spring',async()=>{
  const code=readFileSync(new URL('../src/worker.js',import.meta.url),'utf8').replace(/^import .*$/gm,'');
  let timeout,scheduled=0,released=0;
  const messages=[];
  const sandbox={self:{},performance:{now:()=>100},postMessage:()=>{},
    setTimeout:fn=>{scheduled++;timeout=fn},clearTimeout:()=>{timeout=null},
    obstacles:{command:c=>messages.push(c),release:()=>released++}};
  vm.runInNewContext(code+`
    match={start(){this.tick=0},obstacles,packet(){return {xyz:new Float32Array(1)}}}
  `,sandbox);
  const send=data=>sandbox.self.onmessage({data});
  send({type:'start',generation:4,seed:99});await timeout();
  const current=scheduled,cmd={type:'pull',kind:'ball',generation:4,x:0,y:1};
  send({...cmd,generation:3});
  for(let i=0;i<100;i++)send(cmd);
  assert.equal(messages.length,100);assert.equal(scheduled,current);
  send({type:'pause'});send(cmd);
  assert.equal(released,1);assert.equal(messages.length,100);
  send({...cmd,release:true});
  assert.equal(messages.at(-1).release,true);
  assert.equal(timeout,null);
});

test('first throw and clear preserve a running field, actuator state and AI memories',async()=>{
  const g=await simulation({size:2});
  try{
    g.prepareObjects();
    g.start(704,true,false,'auto',{red:'memory',blue:'lunar'});
    for(let j=0;j<27;j++)await g.step();
    const n=g.model.nq,v=g.model.nv;
    for(const on of [true,false,true,false]){
      const q=Array.from(g.live.qpos.slice(0,n)),vel=Array.from(g.live.qvel.slice(0,v));
      const ctrl=Array.from(g.live.ctrl),rate=Array.from(g.model.actuator_gainprm);
      const time=g.live.time,step=g.tick,play=g.play;
      const policy=g.selection.mem[0],gait=g.gait[2];
      g.objects(on);
      assert.equal(g.props,on);assert.equal(g.tick,step);assert.equal(g.live.time,time);
      assert.equal(g.play,play);assert.equal(g.selection.mem[0],policy);assert.equal(g.gait[2],gait);
      assert.deepEqual(Array.from(g.live.qpos.slice(0,n)),q);
      assert.deepEqual(Array.from(g.live.qvel.slice(0,v)),vel);
      assert.deepEqual(Array.from(g.live.ctrl),ctrl);
      assert.deepEqual(Array.from(g.model.actuator_gainprm),rate);
      if(on)assert.ok(g.obstacles.command({type:'throw',kind:'chair',x:1,y:2}));
      for(let j=0;j<7;j++)await g.step();
      assert.equal(g.tick,step+7);
      assert.ok(g.live.qvel.every(Number.isFinite));
      g.changeGravity(!g.lunar,true);
    }
  }finally{await g.close()}
});
