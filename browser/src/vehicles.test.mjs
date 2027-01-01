import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PerspectiveCamera} from 'three';
import {buildVehicles} from './vehicles.js';

test('the distant Roadster makes one closed orbit in 180 match seconds',()=>{
  const {frame,car}=buildVehicles(),camera=new PerspectiveCamera();
  for(const portrait of [false,true]){
    const pose=t=>{
      frame(camera,portrait,portrait?-1.13:0,t);
      return {r:car.position.clone().sub(camera.position),q:car.quaternion.clone()};
    };
    const samples=Array.from({length:180},(_,i)=>pose(i));
    for(const [i,{r,q}] of samples.entries()){
      assert(r.length()>(portrait?88:66));
      if(i>0)assert(r.distanceTo(samples[0].r)>.1);
      const repeat=pose(i+180);
      assert(repeat.r.distanceTo(r)<1e-9);
      assert(repeat.q.angleTo(q)<1e-6);
    }
    const center=samples[0].r.clone().lerp(samples[90].r,.5);
    assert(center.distanceTo(samples[45].r.clone().lerp(samples[135].r,.5))<1e-9);
    camera.position.set(2,4,-8);
    assert(pose(45).r.distanceTo(samples[45].r)<1e-9);
  }
});
