// Release selection for the seven tactical continuations. A clean baseline
// can be extracted with git show v1.6.0:browser/league/models.json.
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {strict as assert} from 'node:assert';
import {ids} from './policy.js';
const [runs,baseline,output]=process.argv.slice(2);
const read=p=>JSON.parse(readFileSync(p));
const save=(f,x)=>writeFileSync(join(output,f),JSON.stringify(x)+'\n');
const models=read(baseline),rows=[];
for(const id of ids){
  const load=file=>read(join(runs,id,file+'.json'));
  const status=load('status'),result=load('result'),check=load('latest'),actor=load('policy');
  assert.equal(status.stage,'complete');
  assert.deepEqual(check.learner.net,actor);
  assert.deepEqual(load('prior'),models[id]);
  assert.equal(status.update,result.update);
  assert.equal(result.totals.games,6*result.update);
  for(const name in models[id]){
    assert.equal(actor[name].length,models[id][name].length);
    assert.ok(actor[name].every(Number.isFinite));
  }
  const before=load('compare-prior'),after=load('compare-policy');
  for(const test of [before,after]){
    assert.equal(test.rows.length,24);
    assert.equal(test.id,id);
    assert(Object.values(test.totals).every(Number.isFinite));
  }
  const a=before.totals,b=after.totals,diff=x=>x.goals-x.against;
  // Do not trade goals or falls for touches. On the same scoreline require
  // at least one extra controlled contact or repeat and stronger total play.
  const use=b.fall<=a.fall&&b.utility>a.utility+.1&&
    (diff(b)>diff(a)||diff(b)===diff(a)&&b.goals>=a.goals&&
       (b.controlled>a.controlled||b.repeats>a.repeats)&&b.repeats>=a.repeats);
  if(use)models[id]=actor;
  rows.push({id,use,updates:result.update,...result.totals,before:a,after:b});
  console.log(id,use?'use':'keep',result.update, ...[a,b].map(x=>[x.goals,x.against,x.fall,x.controlled,x.repeats,x.utility.toFixed(2)].join('/')));
}
save('models.json',models);
save('selection.json',rows);
