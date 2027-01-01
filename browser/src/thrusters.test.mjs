import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Object3D,Vector3} from 'three';
import {buildThrusters} from './thrusters.js';

test('the descent packs only fire on their own live jet samples and exhaust stays world-up',()=>{
  const bodies=Array.from({length:62},()=>new Object3D());
  bodies[16].rotation.set(.23,.54,-1.97);bodies[46].rotation.set(-.41,-.08,2.7);
  const {frame,packs}=buildThrusters(bodies);
  frame({lunar:false,jets:[1,1],t:12});
  assert(packs.every(x=>!x.pack.visible));
  for(const jets of [[.7,0],[0,.56],[.08,1],[0,0]]){
    frame({lunar:true,jets,t:13});
    packs.forEach(({pack,ports},i)=>{
      assert(pack.visible);
      for(const {bell,core,exhaust} of ports){
        assert.equal(core.visible,!!jets[i]);assert.equal(exhaust.visible,!!jets[i]);
        if(exhaust.visible){
          const scale=exhaust.getWorldScale(new Vector3());
          assert(.36*scale.z<.09,'shorter than nine centimetres at peak thrust');
          assert(.05*scale.x<.023,'narrower than the nozzle');
        }
        assert(bell.getWorldDirection(new Vector3()).distanceTo(new Vector3(0,0,1))<1e-6);
      }
    });
  }
  frame();assert(packs.every(x=>!x.pack.visible));
});
