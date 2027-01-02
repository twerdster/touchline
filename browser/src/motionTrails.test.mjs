import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Group} from 'three';
import {buildMotionTrails} from './motionTrails.js';

test('five disjoint strips follow each player through every sample and terminate on their own dots',()=>{
  const root=new Group(),show=buildMotionTrails(root,3);
  const mesh=root.children[0],geo=mesh.geometry;
  const {position,trailStyle}=geo.attributes;
  const motionPaths=Float32Array.from({length:20*6*15},(_,i)=>1+i);
  show({motionPaths});
  assert.equal(mesh.visible,true);
  assert.equal(root.children.length,1);assert.equal(mesh.layers.mask,1<<3);
  assert.equal(geo.drawRange.count,6*5*20*6);
  const idx=geo.index.array;
  for(let path=0;path<30;path++){
    const player=Math.floor(path/5),point=path%5;
    const first=path*44;
    for(let k=0;k<20;k++){
      const section=first+2*k;
      const expected=(k*6+player)*15+point*3;
      assert.equal(position.getX(section),motionPaths[expected]);
      assert.equal(position.getZ(section+1),motionPaths[expected+2]);
      assert.ok(Math.abs(trailStyle.getZ(section)-k/19)<1e-6);
      assert.equal(Math.sign(trailStyle.getW(section)),player%2?-1:1);
      const offset=(path*20+k)*6,left=k===19?first+40:section;
      assert.deepEqual([...idx.subarray(offset,offset+6)],[left,left+1,left+2,left+2,left+1,left+3]);
    }
    for(let k=40;k<44;k++){
      assert.equal(position.getX(first+k),position.getX(first+39));
      assert.equal(trailStyle.getZ(first+k),-1);
    }
  }
  const version=position.version;
  show({motionPaths});assert.equal(position.version,version);
  show({motionPaths:motionPaths.slice(),recovery:[null,'rising']});
  assert.equal(geo.drawRange.count,5*600);
  assert.equal(idx[600],440);
  show({motionPaths:new Float32Array(600)});assert.equal(mesh.visible,false);
  show({motionPaths:motionPaths.slice(0,600)});assert.equal(geo.drawRange.count,2*600);
  show(null);assert.equal(mesh.visible,false);
});
