// Supervised interception model. This is a rollout of a rolling ball against
// bounded runners, not full-body physics. Only live contacts count in matches.
import {readFileSync,writeFileSync,appendFileSync,mkdirSync,existsSync,renameSync} from 'node:fs';
import {join} from 'node:path';
import {passFeatures,chance} from './pass.js';
import assert from 'node:assert/strict';
const out=process.argv[2];assert(out&&!existsSync(join(out,'status.json')),'Use a fresh output directory');
mkdirSync(out,{recursive:true});
const now=Date.now(),elapsed=()=> (Date.now()-now)/1000;
const save=(name,x)=>{writeFileSync(join(out,name+'.tmp'),JSON.stringify(x,null,2)+'\n');renameSync(join(out,name+'.tmp'),join(out,name))};
const status=(stage,epoch)=>save('status.json',{stage,epoch,pid:process.pid,elapsed:elapsed(),epochs:80,started:now});
let seed=777028;
const rnd=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296};
function example(){
 const lunar=rnd()<.4,run=lunar?(.75+.85*rnd()):1.85,drag=lunar?.10:.43;
 const range=1.12+4.08*rnd()**1.6,speed=Math.min(4.6,Math.max(2.05,(lunar?1.38:1.94)+.51*range));
 const runner=(x,y)=>[x,y,(rnd()-.5)*run,(rnd()-.5)*run];
 const mate=runner(range+(rnd()-.5)*1.45,(rnd()-.5)*1.65);
 const opponents=Array.from({length:rnd()<.5?2:3},()=>runner((range+3)*rnd()-1.4,(rnd()-.5)*8));
 const features=passFeatures(range,speed,drag,mate,opponents,run);
 const kick=speed*(.5+.62*rnd()),spin=Math.tan((rnd()-.5)*(rnd()<.44?.28:1.05)),delay=.16+.22*rnd();
 let hit=0;
 for(let j=1;j<=58;j++){
  const t=j*.05,ball=kick*(.84*t+.16*Math.min(.18,t))-.5*drag*t*t,side=ball*spin;
  if(ball>range+.7||t*drag>=kick)break;
  const reach=([x,y,u,v],reaction)=>Math.hypot(x+u*Math.min(t,reaction)-ball,y+v*Math.min(t,reaction)-side)-run*Math.max(0,t-reaction);
  if(opponents.some(o=>reach(o,delay)<.39))break;
  if(ball>.75&&reach(mate,.29)<.41){hit=1;break}
 }
 return [features,hit];
}
status('rollouts',0);
const samples=Array.from({length:160000},example),test=Array.from({length:24000},example),w=Array(8).fill(0);
function evaluate(weights=w){
 let brier=0,good=0,loss=0,yes=0;
 for(const [x,y] of test){
  const p=chance(weights,x);brier+=(p-y)**2;good+=Number((p>=.5)===Boolean(y));yes+=y;
  loss-=Math.log(Math.max(1e-10,y?p:1-p));
 }
 return {brier:brier/test.length,accuracy:good/test.length,constant:Math.max(yes,test.length-yes)/test.length,crossEntropy:loss/test.length};
}
for(let epoch=1;epoch<=80;epoch++){
 const a=.022/(1+epoch*.14);
 for(const [x,y] of samples){
  const diff=y-chance(w,x);
  for(let i=0;i<w.length;i++)w[i]+=a*(diff*x[i]-1e-5*w[i]);
 }
 assert(w.every(Number.isFinite)&&elapsed()<120);
 const metrics={epoch,elapsed:elapsed(),...evaluate()};
 appendFileSync(join(out,'metrics.jsonl'),JSON.stringify(metrics)+'\n');
 if(epoch===1||epoch%5===0){save('latest.json',{epoch,w});status('training',epoch);console.log(metrics)}
}
const final={previous:process.argv[3]?evaluate(JSON.parse(readFileSync(process.argv[3])).weights):null,train:samples.length,heldOut:test.length,epochs:80,...evaluate()};
save('evaluation.json',final);save('pass-model.json',{weights:w});status('complete',80);
