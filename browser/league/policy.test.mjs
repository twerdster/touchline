import test from 'node:test';
import assert from 'node:assert/strict';
import models from './models.json' with {type:'json'};
import report from './training.json' with {type:'json'};
import {ids,memory,state,decide,forward,argmax,N,H,K,PERIOD,steer} from './policy.js';
import {Learner,random} from './optimize.mjs';
import {Selection} from './selection.js';

function fixture(){
  const q=new Float64Array(79),v=new Float64Array(76);
  q[2]=q[38]=.78;q[3]=q[42]=1;
  q[0]=-1.3;q[1]=.6;q[36]=2.1;q[37]=-.45;q[72]=.1;q[73]=-.3;q[74]=.11;
  const d=s=>({vel:[s*1.2,0],face:[s,0],aim:[s*7.5,.68],intent:'pursue'});
  return {lunar:false,boosters:true,live:{qpos:q,qvel:v},score:[0,0],tick:0,assists:[null,null],
    decision:[d(1),d(-1)],brain:{attacker:0}};
}
test('all tactical checkpoints have finite normalized action distributions',()=>{
  const g=fixture(),hashes=new Set();
  for(const id of ids){
    const net=models[id],m=memory();
    const before=structuredClone(g.live);
    for(let n=0;n<60;n++){
      const {t,pi,action}=decide(g,n%2,m,id,net,'press');
      assert.equal(t.input.length,N);assert.equal(pi.length,K);
      assert.ok(Math.abs(pi.reduce((s,x)=>s+x,0)-1)<1e-10);
      assert.ok(pi.every(p=>p>=0&&Number.isFinite(p)));
      steer(g,n%2,action,t);g.tick+=PERIOD;
    }
    assert.deepEqual(g.live,before);
    assert.equal(report[id].totals.games,report[id].update*6);
    hashes.add(JSON.stringify(net));
  }
  assert.equal(hashes.size,ids.length);
});
test('rotating the world and swapping teams preserves canonical observations',()=>{
  const a=fixture(),b=fixture(),q=b.live.qpos,p=a.live.qpos;
  for(const k of [0,1]){q[k]=-p[36+k];q[36+k]=-p[k];q[72+k]=-p[72+k]}
  const one=state(a,0,memory(),'duel'),two=state(b,1,memory(),'duel');
  assert.ok(one.input.every((val,j)=>Math.abs(val-two.input[j])<1e-10));
});
test('sight-limited detections cannot read a ball that has not been seen',()=>{
  const g=fixture(),q=g.live.qpos;
  q[72]=-3;const a=state(g,0,memory(),'vision');
  q[72]=-6;g.live.qvel[70]=1.23;
  assert.deepEqual(a.input,state(g,0,memory(),'vision').input);
  assert.notDeepEqual(a.input,state(g,0,memory(),'duel').input);
});
test('policy history is independent, clears on edit and pauses while fallen',()=>{
  const s=new Selection({red:'memory',blue:'duel'}),g=fixture();
  s.plan(g);assert.deepEqual(s.calls,[1,1]);
  const a=s.mem[0].h;g.tick++;s.plan(g);assert.equal(s.mem[0].h,a);
  g.assists[0]={stage:'down'};g.tick=PERIOD;s.plan(g);
  assert.deepEqual(s.calls,[1,2]);assert.equal(s.mem[0].view,undefined);
  assert.notEqual(s.mem[0].h,s.mem[1].h);s.reset();assert.ok(!s.mem[1].view);
  const clean=new Selection({red:'constructor',blue:'missing'});
  clean.plan(g);assert.deepEqual(clean.calls,[0,0]);
});
test('a terminal reward changes the selected action probability in the right direction',()=>{
  const agent=new Learner(random(444),false),x=Array(N).fill(.15);
  const evalNet=()=>forward(agent.net,x,new Float64Array(H)).pi;
  const old=evalNet(),a=argmax(old);
  const rows=[[{x,a,prob:old[a],reward:1}],[{x,a:(a+1)%K,prob:old[(a+1)%K],reward:-1}]];
  agent.returns(rows);agent.epoch(rows);
  assert.ok(evalNet()[a]>old[a]);assert.ok(evalNet()[(a+1)%K]<old[(a+1)%K]);
});
test('the coach can change plans for the same observed position',()=>{
  const g=fixture();let changed=0;
  for(let j=0;j<60;j++){
    g.live.qpos[72]=j/10-2;
    const actions=['press','defend','shoot'].map(cmd=>decide(g,0,memory(),'coach',models.coach,cmd).action);
    changed+=+(new Set(actions).size>1);
  }
  assert.ok(changed>0);
});
