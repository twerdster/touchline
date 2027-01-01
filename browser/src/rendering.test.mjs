import {test} from 'node:test';
import assert from 'node:assert/strict';
import {BoxGeometry,BufferAttribute,DirectionalLight,HemisphereLight,Mesh,
  MeshStandardMaterial,Object3D,Scene} from 'three';
import {bakePark,placeContacts} from './lighting.js';
import {RenderBudget} from './resolution.js';

test('sustained load adjusts pixels with hysteresis, ignoring tab pauses',()=>{
  const budget=new RenderBudget();
  const run=(fps,seconds)=>{for(let i=0;i<fps*seconds;i++)budget.sample(1/fps)};
  run(60,4);budget.sample(8);run(48,1);
  assert.equal(budget.scale,1);
  run(48,7);assert.equal(budget.scale,.78125);
  run(57,5);assert.equal(budget.scale,.78125);
  run(60,3);assert.equal(budget.scale,.78125);
  run(60,10);assert.equal(budget.scale,1);
  run(22,12);assert.equal(budget.scale,.625);
});

test('baked foliage saturates normalized colors while retaining geometry and clipping',()=>{
  const scene=new Scene(),geo=new BoxGeometry();
  const src=new BufferAttribute(new Uint8Array(3*geo.attributes.position.count).fill(255),3,true);
  geo.setAttribute('color',src);
  const tree=new Mesh(geo,new MeshStandardMaterial({vertexColors:true}));tree.name='foliage';
  const planes=tree.material.clippingPlanes=[];
  scene.add(tree);
  bakePark(scene,[new HemisphereLight(0xffffff,0xffffff,4),new DirectionalLight(),new DirectionalLight()]);
  assert.equal(tree.geometry,geo);
  assert.equal(tree.material.clippingPlanes,planes);
  assert.notEqual(geo.attributes.color,src);
  assert.ok(geo.attributes.color.array.every(n=>n===255));
});

test('shoe and ball contacts follow support points, fading with height without editing poses',()=>{
  const bodies=Array.from({length:62},()=>new Object3D());
  const marks=[7,61].map(i=>[i,new Mesh()]);
  bodies[7].position.set(1,2,.035);bodies[7].rotation.z=Math.PI/2;
  bodies[61].position.set(-1,3,.11);
  placeContacts(marks,bodies);
  const [,foot]=marks[0],[,ball]=marks[1];
  assert.ok(foot.position.distanceTo({x:1,y:2.039,z:.006})<1e-6);
  assert.deepEqual(bodies[7].position.toArray(),[1,2,.035]);
  assert.equal(ball.material.opacity,.98);
  bodies[61].position.z=2;placeContacts(marks,bodies);
  assert.equal(ball.visible,false);
  assert.equal(bodies[61].position.z,2);
});
