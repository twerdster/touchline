// Deterministic unit checks. check-worker and check-roles exercise real MuJoCo.
import test from 'node:test';
import assert from 'node:assert/strict';
import {Tactics} from './src/tactics.js';

function state(attack=0) {
  const q=new Float64Array(79),v=new Float64Array(76),h=[0,Math.PI];
  q[0]=-2.45;q[1]=.35;q[36]=.58;q[37]=-.17;q[72]=.26;q[73]=-.04;
  const project=kicks=>kicks.map(kick=>Array.from({length:25},(_,j)=>{
    const t=j*.05,u=kick?Math.max(0,t-kick[0]):0;
    return [q[72]+v[70]*(t-u)+(kick?.[1]||0)*u,q[73]+v[71]*(t-u)+(kick?.[2]||0)*u,.11];
  }));
  const brain=new Tactics({attacker:attack,lane:1},project);
  return {q,v,h,brain,step:(goal=false)=>brain.step(q,v,h,goal)};
}
const near=(a,b)=>assert(Math.abs(a-b)<1e-6,a+' vs '+b);
function rotated(a,b) {near(a[0],-b[0]);near(a[1],-b[1]);if(a.length===3)near(a[2],b[2])}

test('half-turn swaps attacks, routes and shot threats, preserving height and weights',()=>{
  const a=state(), b=state(1);
  a.v[0]=1.2;a.v[35]=-.42;a.v[70]=.5;a.v[71]=.19;
  for(const [s,t] of [[0,36],[36,0],[72,72]])for(let j=0;j<2;j++)b.q[t+j]=-a.q[s+j];
  for(const [s,t] of [[0,35],[35,0],[70,70]])for(let j=0;j<2;j++)b.v[t+j]=-a.v[s+j];
  const u=a.step(),w=b.step();
  for(const i of [0,1])for(const key of ['aim','vel','face','filtered'])rotated(u[i][key],w[1-i][key]);
  const A=a.brain.plan,B=b.brain.plan;
  assert.equal(A.defender,1);assert.equal(B.defender,0);
  assert.deepEqual(A.weights,B.weights);assert.deepEqual(A.scores,B.scores);
  assert.equal(A.index,B.index);
  for(const key of ['ball_paths','routes'])A[key].forEach((path,j)=>path.forEach((p,k)=>rotated(p,B[key][j][k])));
  A.targets.forEach((p,j)=>rotated(p,B.targets[j]));
});
test('five consecutive ticks after the hold period switch roles and replace the route immediately',()=>{
  const a=state();
  for(let j=0;j<26;j++)a.step();
  assert.equal(a.brain.plan.defender,1);
  const old=a.brain.plan;
  const d=a.step();
  assert.equal(a.brain.attacker,1);
  assert.notEqual(a.brain.plan,old);assert.equal(a.brain.plan.defender,0);
  assert.equal(a.brain.plan.t,.52);assert.equal(d[1].aim[0],-7.5);
  a.q[0]=.03;a.q[36]=4.3;
  for(let j=0;j<25;j++)a.step();
  assert.equal(a.brain.attacker,1);
  a.step();assert.equal(a.brain.attacker,0);assert.equal(a.brain.plan.defender,1);
});
test('short feints, shots toward home, and post-goal rebounds do not flip possession',()=>{
  const a=state();a.q[0]=-4.2;
  a.v[70]=1.3;
  for(let j=0;j<50;j++)a.step();
  assert.equal(a.brain.attacker,0);
  a.v[70]=0;for(let j=0;j<4;j++)a.step();
  a.q[0]=-.1;a.q[36]=2.15;a.step();
  a.q[0]=-4.2;a.q[36]=.58;for(let j=0;j<4;j++)a.step();
  assert.equal(a.brain.attacker,0);
  for(let j=0;j<35;j++)a.step(true);
  assert.equal(a.brain.attacker,0);
});

import {shootingLane} from './src/tactics.js';
test('a clear chance sends the runner through the ball in either direction',()=>{
  for(const i of [0,1]){
    const a=state(i),sign=1-2*i;
    a.q[36*i]=sign*2.45;a.q[36*i+1]=-.08*sign;
    a.q[36*(1-i)]=sign*1.8;a.q[36*(1-i)+1]=-sign;
    a.q[72]=sign*3;a.q[73]=0;a.q[74]=.11;
    const decision=a.step()[i];
    assert.equal(decision.intent,'shoot');
    assert.equal(decision.aim[0],sign*7.5);
    assert(Math.abs(decision.aim[1])<=1.08);
    assert(decision.vel[0]*sign>1.2);
    assert.deepEqual(decision.aim,a.brain.shotTarget);
    // The last planted step has a stable aim despite a late defender feint.
    a.q[36*(1-i)]=sign*4;a.q[36*(1-i)+1]=0;
    assert.deepEqual(a.step()[i].aim,decision.aim);
    // Dragging behind the player must clear any outstanding aim immediately.
    a.q[72]=-sign*2.1;
    a.brain.step(a.q,a.v,a.h,false,true);
    assert.equal(a.brain.shotTarget,null);
    assert.equal(a.brain.finishTo,-1);
  }
});
test('a defender covers one post and both teams read the free side',()=>{
  for(const sign of [1,-1]){
    const i=sign===1?0:1;
    const open=shootingLane(i,[sign*5.5,0],[sign*5,0],[sign*6.7,sign*.18],[0,0],1);
    assert(open.clearance>.39);
    assert(open.y*sign<0);
    const behind=shootingLane(i,[sign*3,0],[sign*2.5,0],[sign*1.2,0],[0,0],1);
    assert.equal(Math.abs(behind.y),0);
  }
});
test('blocked, high and post-whistle balls never display an open shot',()=>{
  const a=state();a.q[72]=2.9;a.q[73]=a.q[1]=a.q[37]=0;
  a.q[0]=2.35;a.q[36]=3.1;
  a.step();assert.equal(a.brain.shotTarget,null);
  a.q[36]=.4;a.q[74]=.81;
  a.step();assert.equal(a.brain.shotTarget,null);
  a.q[74]=.11;a.step(true);assert.equal(a.brain.shotTarget,null);
});
test('a long kickoff approach never asks the closest player to yield before reaching the ball',()=>{
  const a=state();
  a.q[0]=-2.2;a.q[36]=1.62;a.q[72]=0;
  a.brain.lunar=true;a.brain.tick=187;
  for(const d of a.step())assert(!['make room','run-up','unpin'].includes(d.intent));
  assert.equal(a.brain.reached,false);
  assert.equal(a.brain.lastMove,187);
  a.q[36]=.72;a.step();assert.equal(a.brain.reached,true);
  a.brain.tick+=95;a.step();assert.equal(a.brain.lastMove,187);
});
test('an upright taker keeps the corner approach through a timer change and yields on a fall',()=>{
  const a=state();
  a.q[0]=3.7;a.q[1]=2.60;a.q[36]=2;a.q[37]=2.18;
  a.q[72]=4.37;a.q[73]=2.71;
  Object.assign(a.brain,{tick:210,lunar:true,lastMove:0,reached:true,mark:[4.37,2.71]});
  a.step();assert.equal(a.brain.taker,0);
  a.brain.tick=325;
  a.q[36]=3.95;a.q[37]=2.68;
  a.step();assert.equal(a.brain.taker,0);
  a.brain.step(a.q,a.v,a.h,false,false,[{stage:'down'},null]);
  assert.equal(a.brain.taker,1);
});

test('both teams can dig the ball out from either rail and corners',()=>{
  for(const i of [0,1])for(const [x,y] of [[2.5,4.9],[7.26,-2.5],[7.25,4.9]]){
    const {q,v,brain,step}=state(1-i),sign=1-2*i;
    q.set([sign*x,sign*y,.11],72);
    q.set([sign*(x-.55),sign*(y-.14)],36*i);
    q.set([sign*(x-1.05),sign*(y-.91)],36*(1-i));
    const before=[...q,...v];
    const d=step();
    assert.equal(d[i].wall,'escape');
    assert.equal(d[1-i].wall,'screen');
    assert.equal(brain.attacker,i);
    assert.equal(brain.shotTarget,null);
    if(Math.abs(x)>7)assert(d[i].aim[0]*sign<x);
    if(y>4.7)assert(d[i].aim[1]*sign<y);
    assert.deepEqual([...q,...v],before);
  }
});
test('the taker keeps a run-up, retries from another angle, and yields on a fall',()=>{
  const {q,v,h,brain,step}=state();
  q.set([0,4.9,.11],72);
  q.set([-.64,4.69]);q.set([1,4.65],36);
  const first=step()[0];
  q.set([.25,4.7],36);
  for(let k=0;k<80;k++)step();
  assert.equal(step()[0].wall,'approach');
  for(let k=0;k<24;k++)step();
  assert(first.aim[0]*step()[0].aim[0]<0);
  assert.equal(brain.step(q,v,h,false,false,[true,false])[1].wall,'escape');
  q.set([0,0,.11],72);
  assert(brain.step(q,v,h,false,true).every(d=>!d.wall));
  assert.equal(brain.wall,null);
});
test('incoming shots, airborne balls and quick rebounds keep their normal routes',()=>{
  for(const [x,y,z,vx,vy] of [[7.39,.8,.11,.3,0],[1,5.0,.38,0,0],[1,5.0,.11,0,-.7],[1,5.1,.11,2.5,0]]){
    const {q,v,step}=state();
    q.set([x,y,z],72);v.set([vx,vy],70);
    assert(step().every(d=>!d.wall));
  }
});
