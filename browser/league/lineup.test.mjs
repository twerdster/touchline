import test from 'node:test';
import assert from 'node:assert/strict';
import {automatic,classic,readLineup,writeLineup,resolveLineup} from './lineup.js';
import {Selection} from './selection.js';

test('a new game uses gravity, while old one-sided links retain the original opponent',()=>{
  for(const query of ['','?v=26&scene=moon','?gravity=earth&seed=99','?red=auto&blue=auto','?red=auto']){
    const picks=readLineup(new URLSearchParams(query));
    assert.equal(picks.red,'auto');assert.equal(picks.blue,'auto');
    const selection=new Selection(picks);
    assert.deepEqual(selection.ids,['coach','vision']);
    selection.setGravity(true);assert.deepEqual(selection.ids,['lunar','lunar']);
    selection.setGravity(false);assert.deepEqual(selection.ids,['coach','vision']);
  }
  assert.equal(readLineup(new URLSearchParams('red=memory')).blue,'classic');
  assert.equal(readLineup(new URLSearchParams('blue=duel')).red,'classic');
  assert.deepEqual(new Selection().ids,['classic','classic']); // Native test harness.
});
test('manual overrides survive gravity changes on either team',()=>{
  for(const side of ['red','blue']){
    const s=new Selection({...automatic,[side]:'memory'});
    s.calls=[4,5];
    for(const lunar of [true,false,true,false]){
      s.setGravity(lunar);s.reset();
      assert.equal(s.ids[side==='red'?0:1],'memory');
      assert.equal(s.ids[side==='red'?1:0],lunar?'lunar':side==='red'?'vision':'coach');
      assert.deepEqual(s.calls,[4,5]);
    }
  }
});
test('round trip automatic, pinned and coached matches without losing non-policy settings',()=>{
  const params=new URLSearchParams('seed=43&red=league&coach=shoot');
  for(const pair of [classic,{...automatic,red:'motor'},{...automatic,coach:'press'},automatic]){
    writeLineup(params,pair);
    assert.equal(params.get('seed'),'43');
    for(const lunar of [false,true]){
      const s=new Selection(readLineup(params));s.setGravity(lunar);
      const live=resolveLineup(pair,lunar);
      assert.deepEqual([...s.ids,s.coach],[live.red,live.blue,live.coach]);
    }
  }
  assert.equal(params.toString(),'seed=43');
});
