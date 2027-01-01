import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const code=readFileSync(new URL('./src/worker.js',import.meta.url),'utf8').replace(/^import .*$/gm,'');
function simulation(){
  const messages=[];let callback=null,unblock;
  const sandbox={self:{},postMessage:m=>messages.push([m.generation,m.t,m.type,m.lunar,m.gravityChange,m.placement,m.requestId]),setTimeout:fn=>(callback=fn),clearTimeout:()=>callback=null,performance:{now:()=>100},console,gate:new Promise(resolve=>{unblock=resolve})};
  vm.runInNewContext(code+`
   match={
    start(seed,lunar){if(seed===0)throw new Error("bad seed");this.tick=0;this.lunar=lunar},
    changeGravity(lunar){if(typeof lunar!=="boolean")return false;this.lunar=lunar;return true},
    placeBall(){return true},
    async step(){await gate; this.tick=9000},
    packet(){return {type:'frame',lunar:this.lunar,xyz:new Float32Array(1),t:this.tick/50,done:this.tick===9000}}
   }`,sandbox);
  return {next(){const fn=callback;callback=null;return fn();},send(generation,seed=43){sandbox.self.onmessage({data:{type:'reset',generation,seed}})},cmd(data){sandbox.self.onmessage({data})},messages,unblock,scheduled(){return !!callback}};
}
import test from 'node:test';
import assert from 'node:assert/strict';
test('coalesced restarts and a reset during the final motor step',async()=>{
  const race=simulation();race.send(1);race.send(2);await race.next();
  assert.equal(race.messages[0][0],2);
  const pending=race.next();race.send(3);race.unblock();await pending;await race.next();
  assert.deepEqual(race.messages.at(-1).slice(0,3),[3,0,'frame']);
  assert.equal(race.scheduled(),true);
});
test('a failed startup stops instead of queueing an endless retry',async()=>{
  const failed=simulation();failed.send(1,0);await failed.next();
  assert.equal(failed.messages[0][2],'error');
  assert.equal(failed.scheduled(),false);
});

test('gravity, placement and a second gravity edit preserve order at the paused clock',async()=>{
  const race=simulation();
  race.cmd({type:'start',generation:1,seed:43,lunar:true});await race.next();
  assert.equal(race.messages[0][3],true);
  race.cmd({type:'pause'});
  race.cmd({type:'gravity',generation:1,requestId:11,lunar:false});
  race.cmd({type:'placeBall',generation:1,requestId:12,x:1,y:2});
  race.cmd({type:'gravity',generation:1,requestId:13,lunar:true});
  await race.next();await race.next();await race.next();
  assert.deepEqual(race.messages.slice(1).map(m=>m.slice(0,6)),[
    [1,0,'frame',false,11,undefined],
    [1,0,'frame',false,undefined,12],
    [1,0,'frame',true,13,undefined]
  ]);
  assert.equal(race.scheduled(),false);
  race.cmd({type:'gravity',generation:0,requestId:14,lunar:false});await race.next();
  assert.equal(race.messages.at(-1)[2],'gravityRejected');
  assert.equal(race.messages.at(-1)[6],14);
  assert.equal(race.scheduled(),false);
});
