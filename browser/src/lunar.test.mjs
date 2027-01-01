import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import {buildHabitat} from './habitat.js';

test('front faces point at the source through portrait, landscape and orbit transforms',()=>{
  const world=new T.Group(), parent=new T.Group(), base=buildHabitat();
  const light=new T.DirectionalLight(), lights=new T.Group();
  world.add(parent,lights);
  lights.add(light,light.target);
  parent.add(base);
  const wings=base.getObjectByName('Dual-axis solar arrays');
  assert.equal(wings.count,4);
  const pose=new T.Matrix4(), normal=new T.Matrix3();
  for (const yaw of [0,-1.13,Math.PI,-Math.PI/2,1.056]) {
    base.rotation.y=yaw;
    base.scale.setScalar(.92);
    for(const offset of [0,.81]){
      parent.rotation.set(.22*offset,offset,-offset*.2);
      parent.scale.set(1,1+offset*.07,1+offset*.05);
      lights.rotation.y=-offset;
      light.target.position.set(offset,0,.13*offset);
      for(const pos of [[-17,26,20],[0,26,0],[36,2,-15],[0,0,-22]]) {
        light.position.set(...pos);
        base.trackSun(light);
        const sun=light.getWorldPosition(new T.Vector3())
          .sub(light.target.getWorldPosition(new T.Vector3())).normalize();
        for(let i=0;i<wings.count;i++){
          wings.getMatrixAt(i,pose);
          normal.getNormalMatrix(pose.premultiply(wings.matrixWorld));
          const face=new T.Vector3(0,0,1).applyNormalMatrix(normal);
          assert.ok(face.dot(sun)>.9999999,'active laminate must face the directional light');
        }
      }
    }
  }
});

import {readFile} from 'node:fs/promises';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {buildSpectators} from './spectators.js';

async function fixture(){
  const file=await readFile(new URL('../public/arena.glb',import.meta.url));
  // Only the model under test is needed. Skip the pitch and its browser
  // image decoder so this can run in a plain Node process.
  const loader=new GLTFLoader().register(parser=>({
    name:'PlayerOnly',beforeRoot(){
      const nodes=parser.json.nodes;
      const match=nodes.find(n=>n.name==='Match');
      match.children=match.children.filter(i=>nodes[i].extras?.body<=30);
    },
  }));
  const {scene}=await loader.parseAsync(file.buffer.slice(file.byteOffset,file.byteOffset+file.byteLength),'');
  const bodies=[];
  scene.traverse(o=>{if(o.userData.body)bodies[o.userData.body]=o});
  return buildSpectators(bodies);
}

async function audience(){
  const {group,frame}=await fixture(), camera=new T.PerspectiveCamera();
  const score=[0,0],ball=new T.Vector3(0,.11,0);
  const players=[new T.Vector3(-3,.8,0),new T.Vector3(3,.8,0)];
  const step=(time,lunar=true)=>frame({time,score,lunar,camera,players,ball});
  const matrix=(name,i)=>{const m=new T.Matrix4();group.getObjectByName(name).getMatrixAt(i,m);return m};
  const point=(name,i)=>new T.Vector3().setFromMatrixPosition(matrix(name,i));
  const up=(name,i)=>new T.Vector3(0,1,0).transformDirection(matrix(name,i));
  const forward=(name,i)=>new T.Vector3(0,0,1).transformDirection(matrix(name,i));
  const snapshot=()=>group.children.map(m=>m.instanceMatrix.array.slice());
  const sole=(side,i)=>group.getObjectByName(side+' shoe').geometry.boundingBox.clone()
    .applyMatrix4(matrix(side+' shoe',i)).min.y;
  return {group,camera,score,ball,players,step,matrix,point,up,forward,snapshot,sole};
}
const sides=['Left','Right'];

test('real GLB fans track both ends, shift weight and plant before and after stepping in',async()=>{
  const {group,camera,players,ball,step,point,up,forward,snapshot,sole}=await audience();
  assert.equal(group.children.length,15);
  step(0);
  for(const mesh of group.children){
    assert.equal(mesh.count,8);
    assert.ok(mesh.geometry.index.count>0);
    assert.ok(mesh.geometry.attributes.position.array.every(Number.isFinite));
    assert.ok(mesh.instanceMatrix.array.every(Number.isFinite));
  }
  const idle=up('Chest',2),look=forward('Visor',2);
  const shoes=sides.map(s=>point(s+' shoe',2));
  ball.x=6.15;
  for(let i=1;i<=20;i++)step(i/20);
  assert.ok(forward('Visor',2).x>look.x+.25,'head follows the dragged ball');
  players[0].x=-.27;players[1].x=.27;ball.x=0;
  let lifted=false;
  for(let i=21;i<=56;i++){
    step(i/20);
    lifted||=sole('Left',2)>.012;
    assert.ok(point('Right shoe',2).distanceTo(shoes[1])<1e-6,'support foot planted');
  }
  assert.ok(lifted);
  assert.ok(point('Left shoe',2).distanceTo(shoes[0])>.12,'step advances the free foot');
  assert.ok(up('Chest',2).angleTo(idle)>.18,'a tight challenge causes a lean');
  const still=snapshot();step(2.8);
  assert.deepEqual(snapshot(),still,'paused body transforms stay fixed');
  players[0].x=-3;players[1].x=3;
  for(let i=57;i<=125;i++)step(i/20);
  for(const [k,s] of sides.entries())assert.ok(point(s+' shoe',2).distanceTo(shoes[k])<1e-6);
  assert.ok(up('Chest',2).angleTo(idle)<.09);
  step(6.35,false);
  for(let i=0;i<8;i++)for(const s of sides)assert.ok(Math.abs(sole(s,i)-.002)<1e-5);
  camera.position.set(0,1,-7);step(6.6,false);
  assert.equal(group.visible,false);
  camera.position.set(0,1,5);step(0,false);
  assert.equal(group.visible,true);
});

test('goals trigger delayed claps, a fist pump and two-foot jumps that land and settle',async()=>{
  const {score,step,point,sole,snapshot}=await audience();
  step(0);score[1]++;step(.2);
  let highest=0,closes=0,open=true,apart=0;
  const starts=Array(8).fill(Infinity);
  for(let tick=1;tick<=225;tick++){
    const time=.2+tick/50;step(time);
    for(let i=0;i<8;i++){
      if(point('Left hand',i).y>1.05||point('Right hand',i).y>1.05)starts[i]=Math.min(starts[i],time);
      for(const s of sides)assert.ok(sole(s,i)>=-.02301,'shoes never go through the surface');
    }
    if(tick<135){
      highest=Math.max(highest,Math.min(sole('Left',2),sole('Right',2)));
      const gap=point('Left hand',1).distanceTo(point('Right hand',1));
      if(open&&gap<.079){open=false;closes++}
      if(!open&&gap>.2)open=true;
      apart=Math.max(apart,Math.abs(point('Left hand',6).y-point('Right hand',6).y));
    }
    if(tick===59){const paused=snapshot();step(time);assert.deepEqual(snapshot(),paused)}
  }
  assert.ok(starts.every(Number.isFinite)&&Math.max(...starts)-Math.min(...starts)>.15,'individual reaction delays');
  assert.ok(highest>.075&&Math.abs(sole('Left',2)+.023)<1e-5,'jump and landing');
  assert.ok(closes>=3&&apart>.23,'clapping and one-arm pumping use different trajectories');
  assert.ok(point('Left hand',2).y<1);
  score[0]++;step(5);step(5.85);
  score[0]=score[1]=0;step(0);
  assert.ok(point('Left hand',2).y<1,'restart clears the previous celebration');
});

test('a fast ball toward goal causes anticipation and a blocked shot gets its own reaction',async()=>{
  const {step,ball,point,up}=await audience();
  step(0);
  const idle=up('Chest',3);
  for(let k=1;k<=52;k++){ball.x=6.95*k/52;step(k/50)}
  assert.ok(up('Chest',3).angleTo(idle)>.12,'fans anticipate a shot before it reaches the line');
  for(let k=1;k<=40;k++){ball.x=6.95-.073*k;step((52+k)/50)}
  assert.ok(point('Left hand',2).y>1.15&&point('Right hand',2).y>1.15,'hands rise toward the face on a block');
  for(let k=93;k<=190;k++)step(k/50);
  assert.ok(point('Left hand',2).y<1,'a miss does not leave fans celebrating');
});
