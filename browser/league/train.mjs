// node browser/league/train.mjs <id> <fresh-output-folder> [updates] [seconds]
import fs from 'node:fs';
import {join} from 'node:path';
import os from 'node:os';
import {simulation} from './sim.mjs';
import {ids,H,K,N,PERIOD} from './policy.js';
import {Learner,random} from './optimize.mjs';
import {scenario,warmup,play} from './episodes.mjs';
const [id,dir,rounds='36',limit='340']=process.argv.slice(2);
const updates=Number(rounds),seconds=Number(limit);
// A wall-clock cap can end a run early. Replay its final batch without
// shortening the schedule used to calculate the learning rate.
const stopAfter=Number(process.env.STOP_AFTER??updates);
if(!Number.isInteger(stopAfter)||stopAfter<1||stopAfter>updates)throw Error('Invalid STOP_AFTER');
if(!ids.includes(id)||!dir||!Number.isInteger(updates)||updates<1||!(seconds>0))throw Error('Unknown policy or budget');
fs.mkdirSync(dir,{recursive:false});
const continuation=process.env.START_MODELS;
const config={id,updates,stopAfter,seconds,continuation:!!continuation,seed:(continuation?28000:0)+82017+237*ids.indexOf(id),host:os.hostname(),pid:process.pid,
  cost:0,device:'cpu',N,H,K,PERIOD,started:new Date().toISOString(),gamesPerUpdate:6};
const start=Date.now(),elapsed=()=>+(0.001*(Date.now()-start)).toFixed(3);
function save(file,obj){
  const path=join(dir,file);
  const data=JSON.stringify(obj,(_,x)=>{if(typeof x==='number'&&!Number.isFinite(x))throw Error('nonfinite output');return x});
  fs.writeFileSync(path+'.tmp',data+'\n');fs.renameSync(path+'.tmp',path);
}
save('config.json',config);
let update=0,checkpoint=0;
function status(stage,extra={}){
  const info={id,pid:process.pid,stage,update,checkpoint,seconds:elapsed(),time:new Date().toISOString(),...extra};
  save('status.json',info);console.log(JSON.stringify(info));
}
const learner=new Learner(random(config.seed),id==='memory'),rng=random(config.seed+1),pool=[];
const totals={games:0,samples:0,ticks:0,goals:0,falls:0,impacts:0,goalBatches:0};
let g;
async function evaluate(net,tag){
  const rand=random(96317),scores=[];
  for(let j=0;j<8;j++){
    const side=(j>>1)%2,f=scenario(rand,51,j,id,true);
    // Test each side as both attacker and defender.
    f.sign=j%2?1:-1;f.x=Math.abs(f.x)*f.sign;
    const r=await play(g,f,{net},id,rand,{side},true);
    scores.push([r.score[1-side],r.score[side],r.falls,r.impacts,r.steps]);
  }
  const result={id,tag,scores,totals:scores.reduce((a,b)=>a.map((x,j)=>x+b[j]),[0,0,0,0,0])};
  save('eval-'+tag+'.json',result);return result;
}
try{
  status('starting');g=await simulation();
  if(continuation)learner.net=JSON.parse(fs.readFileSync(continuation))[id];
  const imitation=continuation?null:warmup(learner,rng,id);
  save('prior.json',learner.net);
  status('evaluating prior',{imitation});
  const prior=await evaluate(learner.net,'prior');
  pool.push(structuredClone(learner.net));
  for(let epoch=1;epoch<=stopAfter&&elapsed()<seconds;epoch++){
    const rolls=[],hist=Array(K).fill(0);let steps=0,goals=0,falls=0,impacts=0,against=0;
    for(let j=0;j<config.gamesPerUpdate;j++){
      const f=scenario(rng,epoch,j,id);
      if(continuation&&j%3===1){
        // Chase an across-body ball and brake before turning to meet it.
        f.drift=(rng()<.5?-1:1)*(.8+1.8*rng());
        f.width=-Math.sign(f.drift)*(.25+.6*rng());
        f.run=.25+.6*rng();
      }
      f.control=!!continuation;
      let opponent=null;
      if(id==='league'&&j!==5){
        const net=j===0?null:pool[Math.floor(rng()*pool.length)];
        opponent={side:(epoch+j)%2,net};against++;
      }else if(id==='sparse'&&j%3===2){
        opponent={side:epoch%2,net:pool[pool.length-1]};against++;
      }
      const r=await play(g,f,learner,id,rng,opponent);
      steps+=r.steps;goals+=r.score[0]+r.score[1];falls+=r.falls;impacts+=r.impacts;
      rolls.push(...r.seq);
      for(let k=0;k<K;k++)hist[k]+=r.hist[k];
    }
    const returns=learner.returns(rolls);
    // The sparse actor gets no auxiliary loss after initialization.
    const teacher=id==='sparse'?0:id==='vision'?.47:id==='coach'?.38:.095;
    let stats;
    for(let pass=0;pass<5;pass++){
      stats=learner.epoch(rolls,{rate:(continuation?.001:.003)*(1-.6*epoch/updates),teacher});
      if(stats.stop)break;
    }
    update=epoch;
    totals.games+=6;totals.samples+=returns.samples;totals.ticks+=steps;totals.goals+=goals;
    totals.falls+=falls;totals.impacts+=impacts;totals.goalBatches+=+(goals>0);
    const row={update,seconds:elapsed(),steps,goals,falls,impacts,against,hist,...returns,...stats};
    fs.appendFileSync(join(dir,'metrics.jsonl'),JSON.stringify(row)+'\n');
    if(epoch%4===0||epoch===1||epoch===updates){
      checkpoint=epoch;pool.push(structuredClone(learner.net));
      save('actor-'+epoch+'.json',learner.net);
      save('latest.json',{update,totals,learner});
    }
    status('training',{totals,kl:stats.kl});
  }
  if(!update)throw Error('no completed PPO batch');
  checkpoint=update;
  save('latest.json',{update,totals,learner});save('policy.json',learner.net);
  status('evaluating',{totals});
  const final=await evaluate(learner.net,'final');
  save('result.json',{id,update,totals,imitation,prior,final,seconds:elapsed()});
  status('complete',{totals,prior:prior.totals,final:final.totals});
}catch(e){status('error',{error:e.stack});throw e}
finally{if(g)await g.close()}
