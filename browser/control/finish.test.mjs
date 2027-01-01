import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Play} from './play.js';

function approach(i,lunar,range) {
  const s=1-2*i,n=36*i;
  const q=new Float64Array(79);
  q[72]=s*(7.5-range);q[73]=s*.47;q[74]=.11;
  q[n]=q[72]-s*.85;q[n+1]=s*.32;
  q[36-n]=q[72]+s*1.65;q[37-n]=-s*1.85;
  const a={intent:'shoot',vel:[1.25*s,0],face:[s,0],aim:[s*7.5,0]};
  const g={lunar,tick:108,play:0,live:{qpos:q,qvel:new Float64Array(76)},assists:[null,null],
    brain:{attacker:i,filtered:[[0,0],[0,0]],lane:1,goalY:0,tick:108,lastMove:100},
    decision:[{intent:'release'},{intent:'release'}],ballImpacts:[],opt:{follow:true}};
  g.decision[i]=a;
  const play=new Play(g);
  play.reset();play.lunar=lunar;
  g.ballImpacts.push({player:i,t:2,play:0});
  play.plan();
  return a;
}

test('either player keeps an open finishing lane after a controlled first touch',()=>{
  for(const lunar of [false,true]){
    const red=approach(0,lunar,4.5),blue=approach(1,lunar,4.5);
    for(const a of [red,blue]){
      assert.equal(a.intent,'shoot');
      assert.equal(a.carry,undefined);
      assert.ok(Math.hypot(...a.vel)<=1.25+1e-10);
      assert.ok(Math.abs(a.vel[1])>.005);
    }
    for(const key of ['face','vel'])for(let j=0;j<2;j++)
      assert.ok(Math.abs(red[key][j]+blue[key][j])<1e-10);
  }
});

test('an open lane deep in midfield still permits a dribble',()=>{
  for(const i of [0,1])assert.equal(approach(i,false,8.5).intent,'dribble');
});
