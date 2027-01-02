// Only a completed run accompanied by its matching checkpoint is eligible.
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {strict as assert} from 'node:assert';
import {ids,N,H,K} from './policy.js';
const dir=process.argv[2];
if(!dir)throw Error('Pass the directory containing the seven training folders');
const models={},records={};
for(const id of ids){
  const read=f=>JSON.parse(readFileSync(join(dir,id,f),'utf8'));
  const status=read('status.json'),r=read('result.json'),model=read('policy.json');
  const check=read('latest.json');
  assert.equal(status.stage,'complete');
  assert.equal(r.id,id);
  assert.equal(status.update,check.update);
  assert.equal(status.update,r.update);
  assert.deepEqual(check.learner.net,model);
  assert.deepEqual(check.totals,r.totals);
  assert.equal(r.totals.games,6*r.update);
  const metrics=readFileSync(join(dir,id,'metrics.jsonl'),'utf8').trim().split('\n').map(x=>JSON.parse(x));
  assert.equal(metrics.length,r.update);
  assert(metrics.every((row,i)=>row.update===i+1&&row.samples>0&&Number.isFinite(row.kl)));
  for(const [k,l] of Object.entries({w:N*H,b:H,out:H*K,c:K,...(id==='memory'?{rec:H*H}:{})})){
    assert.equal(model[k].length,l);
    assert(model[k].every(Number.isFinite));
  }
  assert(r.totals.goalBatches>0);
  assert.notDeepEqual(model,read('prior.json'));
  assert.equal(r.final.scores.length,8);
  assert.equal(r.prior.scores.length,8);
  const {seed,updates,seconds,gamesPerUpdate}=read('config.json');
  models[id]=model;records[id]={seed,updates,budgetSeconds:seconds,gamesPerUpdate,...r};
  console.log(id,r.update,r.totals.samples,r.totals.goals,'drills',r.prior.totals,r.final.totals);
}
writeFileSync(new URL('./models.json',import.meta.url),JSON.stringify(models)+'\n');
writeFileSync(new URL('./training.json',import.meta.url),JSON.stringify(records,null,2)+'\n');
