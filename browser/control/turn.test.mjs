import test from 'node:test';
import assert from 'node:assert/strict';
import {plant,plantMotors} from './turn.js';
import {longShot} from './shot.js';
import {Cadence} from '../src/cadence.js';

function match(i=0,count=2){
  const qpos=new Float64Array(79+36*(count-2)),qvel=new Float64Array(76+35*(count-2));
  const gait=Array.from({length:count},(_,k)=>{
    const q0=k*36+(k<2?0:7),v0=k*35+(k<2?0:6);
    qpos[q0+2]=.75;qpos[q0+1]=3;
    return {player:{q0,v0},count:70,heading:k%2?Math.PI:0};
  });
  const n=gait[i].player.q0,s=1-2*(i%2);
  qpos[72]=s*.45;qpos[74]=.11;qpos[n]=s*(-.35);qpos[n+1]=-.10*s;
  const a={vel:[s*1.6,0],face:[s,0],aim:[s*1.1,.1],intent:'dribble',carry:{}};
  const g={gait,pitch:{},brain:{attacker:i},assists:[],strikes:{swings:[]},tick:100,live:{qpos,qvel}};
  return {g,a};
}

test('both teams use a clear lane from midfield, including added chasers',()=>{
  for(const i of [0,1,2,3]){
    const {g,a}=match(i,4),s=1-2*(i%2);
    g.brain.attacker=1-i%2;g.squad={chasers:[2,3]};g.squad.chasers[i%2]=i;
    const before=g.live.qvel.slice();
    longShot(g,i,a);
    assert.equal(a.intent,'shoot');assert.equal(a.carry,undefined);
    assert.equal(a.aim[0],s*7.5);assert.equal(a.rangeShot,7.05);
    assert.deepEqual(g.live.qvel,before);
  }
});

test('a body in the way or a committed skill prevents a speculative long shot',()=>{
  for(const flag of ['pass','jump','obstacle','wall','drag','dive','challenge','body']){
    const {g,a}=match();
    if(flag==='body'){g.live.qpos[36]=1.8;g.live.qpos[37]=0}
    else a[flag]=true;
    const old=structuredClone(a);longShot(g,0,a);assert.deepEqual(a,old);
  }
});

test('boot load requires a floor constraint with positive force before the pivot',()=>{
  const {g,a}=match();g.floor=0;
  const d=g.live;
  d.qpos[72]=4;d.xpos=new Float64Array(9);d.xpos[3]=-.19;d.xpos[6]=-.49;
  g.model={geom_bodyid:[0,1,2,3]};
  g.strikes.toes=[3,6];d.efc_force=[60];
  let floor=3,freed=0;
  d.contact={size:()=>1,get:()=>({geom1:floor,geom2:1,efc_address:0,delete(){freed++}}),delete(){freed++}};
  const turn=()=>{a.vel=[0,1.1];plant(g,0,[1.8,0],a);g.tick++};
  turn();assert.equal(g.gait[0].plant.stage,'reach');
  floor=0;d.efc_force[0]=0;turn();assert.equal(g.gait[0].plant.stage,'reach');
  d.efc_force[0]=70;turn();const m=g.gait[0].plant;
  assert.equal(m.stage,'pivot');assert.equal(m.side,1);assert.equal(freed,6);
  const joints=new Float64Array(29);plantMotors(m,joints);
  assert.equal(joints[2],0);assert.ok(joints[8]>0);assert.ok(joints[0]<0);
  a.obstacle='step';turn();assert.equal(g.gait[0].plant,null);
});

test('six humanoids each own independent cadence and recovery clocks',()=>{
  const n=6*29;
  const c=new Cadence({nu:n,actuator_gainprm:new Float64Array(n*10),
    actuator_biasprm:new Float64Array(n*10),actuator_forcerange:new Float64Array(n*2)});
  assert.deepEqual(c.rates,[1,1,1,1,1,1]);assert.deepEqual(c.release,[0,0,0,0,0,0]);
  c.next[5]=.8;assert.equal(c.next[1],0);
});
