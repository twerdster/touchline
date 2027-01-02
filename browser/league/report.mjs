// Publish only complete, side-swapped games recorded from this exact worker.
import fs from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {strict as assert} from 'node:assert';
import {createHash} from 'node:crypto';
import {ids} from './policy.js';

const dir=process.argv[2],out=fileURLToPath(new URL('../public/league/',import.meta.url));
const keys=[...ids,'motor','sight'];
const meta=JSON.parse(fs.readFileSync(join(dir,'manifest.json')));
assert.equal(meta.opponent,'classic');
assert.equal(meta.style,'auto');assert.equal(meta.coach,'balanced');
assert.equal(meta.duration,180);assert.equal(meta.mobile,true);
for(const [k,sum] of Object.entries(meta.hashes)){
  const payload=fs.readFileSync(new URL('../dist/'+k+'.bin',import.meta.url));
  assert.equal(createHash('sha256').update(payload).digest('hex'),sum,k+' changed');
}
// The harness emits only unquoted, controlled identifiers and numbers.
function read(file){
  const text=fs.readFileSync(join(dir,file),'utf8').trim().split(/\r?\n/);
  const names=text.shift().split(',');
  return text.map(line=>{
    const data=line.split(',');assert.equal(data.length,names.length);
    return Object.fromEntries(names.map((key,i)=>[key,data[i]!==''&&Number.isFinite(Number(data[i]))?Number(data[i]):data[i]]));
  });
}
const matches=read('games.csv'),report=read('summary.csv');
assert.equal(matches.length,keys.length*4);assert.equal(report.length,3*keys.length);
for(const id of keys)for(const venue of ['all','park','moon']){
  const games=matches.filter(r=>r.challenger===id&&(venue==='all'||r.venue===venue));
  const row=report.find(r=>r.challenger===id&&r.venue===venue);
  assert.equal(games.length,venue==='all'?4:2);
  assert.equal(row.games,games.length);assert.equal(row.pairs,row.games/2);assert.equal(row.unpaired_games,0);
  assert.equal(row.wins+row.draws+row.losses,row.games);
  for(const key of ['goals_for','goals_against','falls','policy_calls'])assert.equal(row[key],games.reduce((a,g)=>a+g[key],0));
  for(const g of games){
    assert.equal(g.frames,9001);assert.equal(g.seconds,180);assert.ok(g.policy_calls>0);assert.equal(g.other_calls,0);
    assert.equal(g.seed,g.venue==='park'?25019:25781);
    assert(games.some(r=>g.seed===r.seed&&g.red===r.blue&&g.blue===r.red));
  }
}
for(const f of ['summary.csv','games.csv','manifest.json'])fs.copyFileSync(join(dir,f),join(out,f));
fs.writeFileSync(join(out,'scores.js'),'window.results='+JSON.stringify(report)+';\n');
console.log('Verified',matches.length,'matches and',report.length,'summary rows.');
