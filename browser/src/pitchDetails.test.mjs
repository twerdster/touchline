import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Object3D,PerspectiveCamera} from 'three';
import {leafPose,newFootprint} from './pitchDetails.js';
import {buildThrusters} from './thrusters.js';
import {buildCoachView,sensorColor,trackView} from './coachView.js';

test('foot contacts leave individual prints, with hysteresis for planted shoes',()=>{
  const track={};
  assert.equal(newFootprint(track,1,1,.1,0),false);
  assert.equal(newFootprint(track,1,1,.01,0),true);
  for(let i=0;i<90;i++)assert.equal(newFootprint(track,1.02,1,.02*Math.sin(i),0),false);
  assert.equal(newFootprint(track,1.02,1,0,.86),true);
  assert.equal(newFootprint(track,1.15,1,0,.86),true);
  assert.equal(newFootprint(track,1.15,1,.04,.86),false);
  assert.equal(newFootprint(track,1.15,1,0,.86),true);
  assert.equal(newFootprint(track,8,1,0,0),false);
});

test('leaves drift, settle and resume from the match clock without frame history',()=>{
  const a=new Object3D(),b=new Object3D();
  for(let i=0;i<12;i++){
    for(let t=0;t<180;t+=.25){
      leafPose(i,t,a);
      assert.ok(a.position.z>=0&&a.scale.x>=0);
      assert.ok(a.matrix.elements.every(Number.isFinite));
    }
  }
  leafPose(0,1,a);leafPose(0,14,b);
  assert.ok(a.position.z>b.position.z);
  leafPose(0,13,a);assert.deepEqual(a.matrix,b.matrix);
  leafPose(0,7.3,b);leafPose(0,26,a);leafPose(0,7.3,a);
  assert.deepEqual(a.matrix,b.matrix);
});

function fixture(){
  const xyz=new Float32Array(434);
  xyz.set([-1,.1,.8,1,0,0,0],7);xyz.set([2,.3,.8,0,0,0,1],217);
  xyz.set([4,1,.11,1,0,0,0],427);
  return {xyz,league:{red:'coach',blue:'vision'}};
}
test('limited sight never substitutes actual coordinates for a missing detection',()=>{
  const f=fixture();
  assert.equal(trackView(f,0).ball[0],4);
  assert.equal(trackView(f,1).ball,undefined);
  f.seen=[null,{ball:[1,1],ballVisible:false,other:[-1,.1],otherVisible:true}];
  const view=trackView(f,1);
  assert.deepEqual(view.ball,[1,1]);
  assert.equal(view.ballVisible,false);assert.equal(view.otherVisible,true);
  assert.equal(view.heading,Math.PI);
  assert.equal(view.arc,Math.acos(.49));
  f.xyz.set([Math.SQRT1_2,0,Math.SQRT1_2,0],220);
  assert.equal(trackView(f,1).arc,0);
});

test('the 14 by 10 semantic view reads the four supplied planes without world labels',()=>{
  const f=fixture(),image=new Float32Array(560);
  image[3]=1;image[140+7]=1;image[280+8]=1;image[420+9]=.55;
  f.league.red='sight';f.seen=[{image}];
  const view=trackView(f,0);
  assert.equal(view.image,image);assert.equal(view.ball,null);
  assert.equal(view.other,null);
  assert.equal(sensorColor(image,3,0),'rgb(255,231,73)');
  assert.equal(sensorColor(image,7,0),'rgb(80,176,255)');
  assert.equal(sensorColor(image,7,1),'rgb(255,78,106)');
  assert.equal(sensorColor(image,8,0),'rgb(54,108,206)');
  assert.notEqual(sensorColor(image,9,0),sensorColor(image,11,0));
});

test('predicted poses and guides stay out of the visor, drag and recovery views',()=>{
  const g={camera:new PerspectiveCamera(),root:new Object3D(),targets:true};
  const update=buildCoachView(g),f=fixture();
  const mesh=g.root.getObjectByName('Next commanded poses and aiming points');
  f.future=Float32Array.from({length:3*62},(_,i)=>i*.001);f.aim=[[6,0],[-6,0]];
  update(f);
  assert.ok(mesh.visible&&mesh.count>80);
  assert.ok(g.camera.layers.test(mesh.layers));
  assert.ok(!new PerspectiveCamera().layers.test(mesh.layers));
  assert.ok(mesh.instanceMatrix.array.every(Number.isFinite));
  g.previewing=true;update(f);assert.equal(mesh.visible,false);
  g.previewing=false;f.recovery=['stand','stand'];update(f);assert.equal(mesh.visible,false);
  f.recovery=[null,null];g.targets=false;update(f);assert.equal(mesh.visible,false);
});

test('six simultaneous FK poses use the roster indices after the ball',()=>{
  const g={camera:new PerspectiveCamera(),root:new Object3D(),targets:true};
  const f=fixture(),update=buildCoachView(g);
  f.xyz=new Float32Array(182*7);
  f.future=Float32Array.from({length:182*3},(_,i)=>i*.001);
  f.aim=Array.from({length:6},(_,i)=>[i%2?-7:7,1]);
  update(f);
  const mesh=g.root.getObjectByName('Next commanded poses and aiming points');
  assert.equal(mesh.count,6*(23+25+16));
  assert.ok(mesh.instanceMatrix.array.every(Number.isFinite));
  f.recovery=[null,null,null,null,'fall','stand'];
  update(f);assert.equal(mesh.count,4*(23+25+16));
  assert.equal(trackView(f,1).roster,null);
});

test('each extra torso has one independent pack sharing the lead geometry',()=>{
  const bodies=Array.from({length:62},()=>new Object3D());
  const controller=buildThrusters(bodies);
  for(let i=2;i<6;i++){
    const torso=bodies[i%2?46:16].clone(true);
    controller.add(torso);
    const {pack}=controller.packs[i];
    assert.deepEqual(torso.children,[pack]);
    assert.equal(pack.geometry,controller.packs[0].pack.geometry);
  }
  const packet={t:4,lunar:true,jets:[0,0,0,.5,0,.3]};
  controller.frame(packet);
  assert.deepEqual(controller.packs.map(p=>p.ports[0].exhaust.visible),[false,false,false,true,false,true]);
  controller.packs[5].torso.visible=false;
  controller.frame(packet);assert.ok(!controller.packs[5].pack.visible);
  controller.frame({...packet,lunar:false});assert.ok(controller.packs.every(p=>!p.pack.visible));
});
