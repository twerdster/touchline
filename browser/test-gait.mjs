import test from 'node:test';
import assert from 'node:assert/strict';
import {Gait,PairedTracker} from './src/gait.js';
import {Strikes} from './src/strike.js';

const ort={Tensor:class {
  constructor(type,data,dims){Object.assign(this,{type,data,dims})}
}};

test('one paired inference keeps histories separate from residual kicks and from each other',async()=>{
  let calls=0,disposed=0;
  const session={async run(feeds){
    calls++;
    assert.deepEqual(feeds.history.dims,[2,1,29]);
    assert.deepEqual(feeds.orientation.dims,[2,4]);
    assert.deepEqual([...feeds.orientation.data],[1,0,0,0,0,0,0,1]);
    return {joint_pos_targets:{data:feeds.history.data.map(x=>x+1),dispose(){disposed++}}};
  }};
  const pair=new PairedTracker({inputs:{history:[1,1,29],orientation:[1,4]}},ort,session);
  const players=[0,1].map(i=>{
    const last=new Float32Array(29).fill(i*10);
    return {last,inputs:{history:last,orientation:i?[0,0,0,1]:[1,0,0,0]}};
  });
  const controls=await pair.act(...players);
  controls[0][2]=100;
  assert.equal(players[0].last[2],1);
  assert.equal(players[1].last[2],11);
  assert.equal(controls[1][2],11);
  await pair.act(...players);
  assert.equal(controls[0][2],2);
  assert.equal(controls[1][2],12);
  assert.equal(calls,2);
  assert.equal(disposed,2);
});

test('forecast uses the live command once and follows all ten remaining feedback steps',async()=>{
  const offsets=[],actions=[];
  const tracker={last:new Float32Array(29),async act(q,v,frames,k,out){
    offsets.push(k);
    assert.equal(this.last[0],k-1);
    this.last.fill(k);
    out.set(this.last);
  },apply(ctrl,angles){actions.push(angles[0])}};
  const trial={geom_xpos:new Float64Array(12)};
  const strikes=Object.assign(Object.create(Strikes.prototype),{
    trial,toes:[0,3,6,9],copyTrial(){},forks:[],stepTrial(){},
    feet:Array.from({length:11},()=>new Float64Array(6)),
    controls:Array.from({length:11},()=>new Float32Array(29))
  });
  const gait={last:new Float32Array(29),fork(){return tracker}};
  await strikes.forecast(0,gait,[],gait.last);
  assert.deepEqual(offsets,[1,2,3,4,5,6,7,8,9,10]);
  assert.deepEqual(actions,[0,...offsets]);
  assert.equal(gait.last[0],0);
  assert.throws(()=>Gait.prototype.observe.call({},[],[],new Array(20),11),RangeError);
});

test('coincident mobile searches run on adjacent ticks with current state',async()=>{
  const d={qpos:new Float64Array(79),qvel:new Float64Array(76),time:1};
  const searches=[];
  const strikes=Object.assign(Object.create(Strikes.prototype),{
    mobile:true,d,lastSearch:-Infinity,priority:0,recheck:[0,0],swings:[null,null],
    toes:[0,3,6,9],feet:Array.from({length:11},()=>new Float64Array(6).fill(4)),
    async forecast(i){searches.push([i,d.time,d.qpos[72]])}
  });
  const choose=i=>strikes.choose(i,{player:{q0:i*36}},[],{filtered:[0,0],aim:[1,0],intent:'shoot'});
  await choose(0);await choose(1);
  assert.deepEqual(searches,[[0,1,0]]);
  assert.equal(strikes.priority,1);
  d.time+=.02;d.qpos[72]=.1;
  await choose(0);await choose(1);
  assert.deepEqual(searches,[[0,1,0],[1,1.02,.1]]);
  d.time=1.10;
  await choose(1);await choose(0);
  assert.equal(strikes.priority,0);
});
