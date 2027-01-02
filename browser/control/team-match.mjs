// Run one complete 180-second fixture with the same WASM assets as the player.
// Example: node browser/control/team-match.mjs 3 moon 704 > match.json
import {simulation} from '../league/sim.mjs';
import {automatic} from '../league/lineup.js';
import assert from 'node:assert/strict';
const [sizeArg='2',venue='park',seedArg='704']=process.argv.slice(2);
const size=Number(sizeArg),seed=Number(seedArg);
assert.ok([2,3].includes(size)&&['park','moon','free'].includes(venue)&&Number.isSafeInteger(seed));
const g=await simulation({size});
try{
  g.start(seed,venue!=='park',venue!=='free','auto',automatic);
  for(let t=0;t<9000;t++){
    await g.step();
    if(process.env.PROGRESS&&t%500===499)console.error(JSON.stringify({t:g.tick/50,score:g.score,falls:g.falls,attempts:g.squad.attempts.length,passes:g.squad.completed.length}));
    if(t%50===49)assert.ok(g.live.qpos.every(Number.isFinite)&&g.live.qvel.every(Number.isFinite));
  }
  const stats=g.stats();
  assert.equal(stats.seconds,180);
  assert.equal(stats.goalTimes.length,stats.score[0]+stats.score[1]);
  assert.equal(stats.stands+g.assists.filter(Boolean).length<=stats.falls,true);
  for(const p of stats.completed){
    const chain=stats.ballImpacts.filter(c=>c.play===p.play&&c.t>=p.start&&c.t<=p.t);
    assert.equal(chain[0].player,p.from);assert.ok(chain[0].boot);
    assert.equal(chain.at(-1).player,p.to);
    assert.ok(chain.slice(1,-1).every(c=>c.player===p.from&&c.t-p.start<=.095));
    assert.notEqual(p.from,p.to);assert.equal(p.from%2,p.to%2);
  }
  console.log(JSON.stringify({size,venue,seed,stats,kickEvents:g.kickEvents}));
}finally{await g.close()}
