import assert from 'node:assert/strict';
import test from 'node:test';
import {Squad,reception} from './squad.js';

test('the receiving run cuts across a rolling ball and does not chase it through a board',()=>{
  const player={x:2,y:1,u:0,v:0};
  for(const lunar of [true,false]){
    const [x,y]=reception(player,0,0,3,.45,lunar,1.6);
    assert.ok(x>1.25&&x<2.65&&y>0&&y<.45);
    const [tx,ty]=reception(player,6,4,3,2,lunar,1.6);
    assert.ok(tx<=7.15&&ty<=4.72);
    assert.deepEqual(reception(player,0,0,0,0,lunar,1.6),[0,0]);
  }
});

test('team counters and the live pass line follow physical events for either color',()=>{
  for(const from of [0,1]){
    const to=from+2,q=new Float64Array(151);
    const players=[0,36,79,115].map(q0=>({q0}));
    q[players[to].q0]=2.4;
    const g={count:4,live:{qpos:q},cfg:{players},tick:50,play:0,begin:0,strikes:{swings:[]}};
    const s=new Squad(g);s.reset();q[players[to].q0]=2.4;q[players[to].q0+1]=0;
    s.order={from,to,x:2.4,y:.1,t:.9,pr:.73};
    assert.equal(s.snapshot().pass.phase,'setup');
    g.strikes.swings[from]={receiver:to,hit:1,aim:[2.4,.1],probability:.73};
    s.contact({t:1,player:from,boot:true,xy:[0,0],before:[0,.1],after:[2.7,.1]});
    const kick=s.snapshot();
    assert.deepEqual(kick.pass,{from,to,aim:[2.4,.1],start:[0,0],phase:'flight',t:1,probability:.73});
    assert.equal(kick.attemptsByTeam[from],1);
    assert.equal(kick.completed,0);
    g.tick=98;s.contact({t:1.96,player:to,boot:true,xy:[2.1,.1]});
    const receipt=s.snapshot();
    assert.equal(receipt.pass,null);
    assert.deepEqual(receipt.byTeam,from?[0,1]:[1,0]);
    assert.deepEqual(receipt.recent.origin,[0,0]);
    assert.deepEqual(receipt.recent.destination,[2.1,.1]);
    g.play++;s.reset();assert.equal(s.snapshot().recent,null);
    assert.equal(s.snapshot().completed,1);
    g.play=0;s.reset();assert.equal(s.snapshot().completed,0);
  }
});

test('a one-touch return closes the first leg before opening the second',()=>{
  const q=new Float64Array(151);
  const players=[0,36,79,115].map(q0=>({q0}));
  const g={count:4,live:{qpos:q},cfg:{players},tick:50,play:0,begin:0,strikes:{swings:[]}};
  const squad=new Squad(g);squad.reset();
  q[79]=2.5;q[80]=0;
  g.strikes.swings[0]={receiver:2,hit:1,aim:[2.5,0]};
  squad.contact({t:1,player:0,boot:true,xy:[0,0],before:[0,0],after:[2.4,0]});
  assert.equal(squad.snapshot().pass.to,2);
  // One physical impact controls the incoming ball and launches the return.
  g.tick=100;g.strikes.swings[2]={receiver:0,hit:2,aim:[.3,0],returned:true};
  squad.contact({t:2,player:2,boot:true,xy:[2.2,0],before:[2,0],after:[-2.5,.1]});
  const returnPass=squad.snapshot();
  assert.deepEqual(returnPass.attemptsByTeam,[2,0]);
  assert.deepEqual(returnPass.byTeam,[1,0]);
  assert.equal(returnPass.pass.phase,'flight');assert.equal(returnPass.pass.to,0);
  assert.equal(returnPass.recent.t,returnPass.pass.t);
  assert.deepEqual(returnPass.recent.destination,returnPass.pass.start);
  g.tick=133;
  squad.contact({t:2.66,player:0,boot:true,xy:[.65,.06],before:[-2.2,.1],after:[.25,0]});
  const completed=squad.snapshot();
  assert.equal(completed.pass,null);
  assert.deepEqual(completed.byTeam,[2,0]);
  assert.deepEqual(squad.completed.map(p=>[p.from,p.to]),[[0,2],[2,0]]);
});

test('a delayed, short or interrupted return cannot become a second completion',()=>{
  for(const fault of ['late','short','edit','opponent']){
    const q=new Float64Array(151);
    const players=[0,36,79,115].map(q0=>({q0}));
    const g={count:4,live:{qpos:q},cfg:{players},tick:50,play:0,begin:0,strikes:{swings:[]}};
    const squad=new Squad(g);squad.reset();
    g.strikes.swings[2]={receiver:0,hit:1,aim:[0,0],returned:true};
    squad.contact({t:1.005,player:2,boot:true,xy:[2,0],before:[2,0],after:[-2.4,.1]});
    assert.equal(squad.snapshot().pass.phase,'flight');
    if(fault==='edit')squad.interrupt();
    if(fault==='opponent')squad.contact({t:1.25,player:3,boot:true,xy:[1.5,0]});
    g.tick=fault==='late'?210:87;
    squad.contact({t:fault==='late'?4.215:1.75,player:0,boot:true,xy:[fault==='short'?1.3:.35,0]});
    assert.equal(squad.snapshot().completed,0);
    assert.equal(squad.snapshot().pass,null);
  }
});
