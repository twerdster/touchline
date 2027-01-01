import test from 'node:test';
import assert from 'node:assert/strict';
import {makeNet} from './net.js';

const idle={x:0,y:0,z:.11};
function fixture(side=1){
  const {mesh,frame}=makeNet(side);
  const buffer=mesh.geometry.attributes.position,rest=buffer.array.slice();
  const peak=axis=>{
    let d=0;
    for(let i=axis;i<rest.length;i+=3)d=Math.max(d,Math.abs(buffer.array[i]-rest[i]));
    return d;
  };
  frame(0,1,idle);
  return {frame,buffer,rest,peak};
}

test('the goal line is independent of net contact and idle frames need no uploads',()=>{
  const {buffer,frame}=fixture();
  for(let i=1;i<=50;i++)frame(i*.02,1,{x:7.55+i*.013,y:.28,z:.22});
  assert.equal(buffer.version,0);
});

test('both back nets stretch under load, remain pinned and settle after the shot',()=>{
  for(const side of [-1,1]){
    const {frame,buffer,rest,peak}=fixture(side);
    for(let i=1;i<=6;i++)frame(i*.02,1,{x:side*(8.16+i*.06),y:0,z:.85});
    assert.ok(peak(0)>.24&&peak(0)<.42);
    assert.equal(peak(1)+peak(2),0);
    const hold=buffer.array.slice();
    frame(.12,1,idle);
    assert.deepEqual(hold,buffer.array);
    for(let i=7;i<130;i++){
      frame(i*.02,1,idle);
      if(i===10)assert.ok(peak(0)>.01);
      // The attachment points on the back frame stay fixed as the wave spreads.
      for(let j=0;j<rest.length;j+=3){
        if(Math.abs(Math.abs(rest[j])-8.35)<.00001)assert.equal(buffer.array[j],rest[j]);
      }
    }
    assert.deepEqual(buffer.array,rest);
  }
});

test('glancing loads move the side and roof and clear on drag or restart',()=>{
  const {frame,buffer,rest,peak}=fixture();
  frame(.02,1,{x:7.9,y:-1.46,z:.8});
  assert.ok(peak(1)>.05);
  assert.equal(peak(0)+peak(2),0);
  frame(.04,1,idle,true);
  assert.deepEqual(buffer.array,rest);
  frame(.06,1,{x:7.9,y:0,z:1.81});
  assert.ok(peak(2)>.05);
  assert.equal(peak(0)+peak(1),0);
  frame(.08,2,idle);
  assert.deepEqual(buffer.array,rest);
});
