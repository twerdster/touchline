import test from 'node:test';
import assert from 'node:assert/strict';
import {grokDispatch} from './src/grok.js';

test('grokDispatch cycles four distinct lines',()=>{
  const lines=[0,1,2,3].map(grokDispatch);
  assert.equal(new Set(lines).size,4);
  assert.equal(grokDispatch(4),lines[0]);
  assert.equal(grokDispatch(5),lines[1]);
  assert.equal(grokDispatch(-1),lines[3]);
});

test('each dispatch line is a string of at most 65 characters',()=>{
  for(let i=0;i<4;i++){
    const line=grokDispatch(i);
    assert.equal(typeof line,'string');
    assert.ok(line.length>0&&line.length<=65);
  }
});

test('grokDispatch is pure for a given index',()=>{
  assert.equal(grokDispatch(2),grokDispatch(2));
  assert.equal(grokDispatch(2),grokDispatch(6));
});

import {PerspectiveCamera,Object3D} from 'three';
import {BallControl} from './src/cameras.js';

test('an invisible ball cannot steal a drag, and edge and in-view targets recover',()=>{
  const camera=new PerspectiveCamera(90,2,.01,300),ball=new Object3D();
  camera.updateMatrixWorld();
  const control=Object.assign(Object.create(BallControl.prototype),{
    ground:{camera,bodies:{61:ball}},handle:{
      classList:{contains:name=>name==='hint',toggle(){}},
      style:{setProperty(name,value){this[name]=value}}
    }
  });
  globalThis.innerWidth=1000;globalThis.innerHeight=500;
  try{
    ball.position.set(0,0,-2);control.frame();
    assert.deepEqual(control.xy,{x:500,y:250});
    assert.equal(control.handle.style['--shift'],'0px');
    ball.position.z=2;control.frame();
    assert.equal(control.xy,null);assert(control.handle.hidden);
    ball.position.set(4.02,0,-2);control.frame();
    assert(control.xy.x>1000&&control.xy.x<1000+control.radius);
    assert(!control.handle.hidden);
    assert(control.xy.x+parseFloat(control.handle.style['--shift'])<=892,'hint stays inside the viewport');
    control.active={id:1};control.frame();assert.equal(control.xy,null);
  }finally{delete globalThis.innerWidth;delete globalThis.innerHeight}
});
