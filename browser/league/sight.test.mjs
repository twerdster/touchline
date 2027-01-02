import test from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import model from './sight.json' with {type:'json'};
import {pixels,encode,sight,N,TEXT,PIXELS,HIDDEN} from './sight.js';
import {memory,commands,K} from './policy.js';

function world(){
  const qpos=new Float64Array(79),qvel=new Float64Array(76);
  qpos.set([-1.7,.1,.77,1,0,0,0]);
  qpos.set([.9,-.73,.77,0,0,0,1],36);
  qpos.set([0,0,.11],72);
  return {live:{qpos,qvel},tick:57};
}

test('semantic camera crops targets behind the body and encodes sub-pixel motion',()=>{
  const g=world(),q=g.live.qpos;
  const mask=()=>pixels(g,0,'').slice(0,PIXELS/4);
  const first=mask();assert.ok(first.some(v=>v>0));
  q[73]+=.07;assert.notDeepEqual(first,mask());
  q[72]=-3.55;assert.ok(mask().every(v=>v===0));
  const before=pixels(g,0,'shoot');
  q[72]=-6.25;q[73]=1.3;
  assert.deepEqual(before,pixels(g,0,'shoot'),'hidden ball coordinates cannot leak into input');
});

test('mirrored players receive the same image and choose the same skill',()=>{
  const a=world(),b=world(),q=b.live.qpos;
  q[0]=-.9;q[1]=.73;q[36]=1.7;q[37]=-.1;
  for(const cmd of commands){
    const x=pixels(a,0,cmd),y=pixels(b,1,cmd);
    assert.ok(x.every((v,i)=>v===y[i])); // Ignore the sign of a zero velocity.
    assert.equal(sight(a,0,cmd,memory()),sight(b,1,cmd,memory()));
  }
});

test('model dimensions and coaching vocabulary match the release',()=>{
  assert.equal(model.w.length,N*HIDDEN);
  assert.equal(model.b.length,HIDDEN);
  assert.equal(model.out.length,K*HIDDEN);
  assert.equal(model.c.length,K);
  assert.ok(Object.values(model).every(a=>a.every(Number.isFinite)));
  assert.ok(gzipSync(JSON.stringify(model)).length<120000);
  assert.deepEqual(encode('SHOOT, now!'),encode('now shoot'));
  assert.notDeepEqual(encode('shoot now'),encode('defend deep'));
  assert.equal(encode('defend goal').reduce((a,b)=>a+b),2);
  const g=world();
  assert.deepEqual(pixels(g,0,'press').slice(0,TEXT),pixels(g,0,'defend').slice(0,TEXT));
});

test('the actor is read-only and each robot retains its own result',()=>{
  const g=world(),original=structuredClone(g),left=memory(),right=memory();
  const calls=new Set();
  for(const cmd of commands){
    const a=sight(g,0,cmd,left);
    calls.add(a);
    assert.ok(Number.isInteger(a)&&a>=0&&a<K);
    assert.equal(left.action,a);assert.equal(left.tick,g.tick);
    const before=structuredClone(left);
    sight(g,1,cmd,right);
    assert.deepEqual(before,left);assert.notEqual(left.h,right.h);
  }
  assert.ok(calls.size>1);
  assert.deepEqual(g,original);
});
