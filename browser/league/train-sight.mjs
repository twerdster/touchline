// Usage: node browser/league/train-sight.mjs /path/to/a/fresh/sight
import fs from 'node:fs';
import os from 'node:os';
import {join} from 'node:path';
import {gzipSync} from 'node:zlib';
import {random} from './optimize.mjs';
import {teacher} from './episodes.mjs';
import {state,memory,clamp,K,argmax,commands} from './policy.js';
import {pixels,classify,phrases,HIDDEN as H,N,PIXELS,TEXT,encode} from './sight.js';
const dir=process.argv[2];
if(!dir)throw Error('provide a fresh output directory');
fs.mkdirSync(dir,{recursive:false});
const start=Date.now(),seconds=()=>(Date.now()-start)/1000;
const resume=process.env.START_SIGHT;
const cfg={id:'sight',seed:resume?7659211:7620211,validationSeed:9183,device:'cpu',pid:process.pid,host:os.hostname(),cost:0,
  started:new Date(start).toISOString(),continuation:!!resume,budgetSeconds:resume?300:150,steps:resume?8500:2900,batch:96,N,H,K,validationScenes:1500,
  progressEvery:100,checkpointEvery:500};
function save(name,data){
  const p=join(dir,name);
  fs.writeFileSync(p+'.tmp',JSON.stringify(data,(_,v)=>{
    if(typeof v==='number'&&!Number.isFinite(v))throw Error('non-finite result');
    return v;
  })+'\n');fs.renameSync(p+'.tmp',p);
}
let update=0,checkpoint=0;
function report(stage,extra={}){
  const data={id:'sight',pid:process.pid,stage,update,checkpoint,seconds:seconds(),time:new Date().toISOString(),...extra};
  save('status.json',data);
  fs.appendFileSync(join(dir,'metrics.jsonl'),JSON.stringify(data)+'\n');
  console.log(JSON.stringify(data));
}
save('config.json',cfg);report('starting');
const rng=random(cfg.seed);
const vec=(size,r=0)=>Array.from({length:size},()=>r?(rng()*2-1)*r:0);
const net=resume?JSON.parse(fs.readFileSync(resume)):{w:vec(N*H,.16),b:vec(H),out:vec(H*K,.17),c:vec(K)};
const empty=()=>Object.fromEntries(Object.entries(net).map(([k,a])=>[k,new Float64Array(a.length)]));
const grad=empty(),m=empty(),v=empty(),keys=Object.keys(net);
const g={live:{qpos:new Float64Array(79),qvel:new Float64Array(76)},score:[0,0],tick:0};
const q=g.live.qpos,vel=g.live.qvel;
function scene(r){
  const i=+(r()<.5),s=1-2*i,n=i*36;
  const close=r()<.54,range=close?.36+r()*1.54:.52+r()*4.2;
  const bx=q[72]=s*(r()*13-6.5),by=q[73]=s*(r()*8.6-4.3);
  q[74]=r()<.92?.11:.11+r()*.44;
  const angle=(r()-.5)*(r()<.72?1.85:6.28);
  q[n]=clamp(bx-s*range*Math.cos(angle),-7.15,7.15);
  q[n+1]=clamp(by-s*range*Math.sin(angle),-4.82,4.82);
  const off=(r()<.52?1.7:4.2)*r()+.35,az=(r()-.5)*5.7;
  q[36-n]=clamp(bx+s*off*Math.cos(az),-7.15,7.15);
  q[37-n]=clamp(by+s*off*Math.sin(az),-4.82,4.82);
  q[2]=.71+.1*r();q[38]=.71+.1*r();
  const yaw=Math.atan2(by-q[n+1],bx-q[n])+(r()-.5)*(r()<.88?1.5:5.6);
  q[n+3]=Math.cos(yaw/2);q[n+6]=Math.sin(yaw/2);
  for(const k of [0,1,5,35,36,40])vel[k]=3*r()-1.5;
  const frame=pixels(g,i,'',.61+.1*r(),4.4+.5*r());
  return [frame,state(g,i,memory(),'duel')];
}
const tokens=phrases.map(items=>items.map(encode));
function learn(x,y){
  const {h,logits:p}=classify(net,x),top=argmax(p),peak=p[top];
  let z=0;
  for(let k=0;k<K;k++)z+=p[k]=Math.exp(p[k]-peak);
  loss-=Math.log(p[y]/z);hits+=+(top===y);
  for(let k=0;k<K;k++){p[k]=p[k]/z-(k===y?1:0);grad.c[k]+=p[k]}
  for(let j=0;j<H;j++){
    let d=0;
    for(let k=0;k<K;k++){
      grad.out[j*K+k]+=h[j]*p[k];d+=net.out[j*K+k]*p[k];
    }
    h[j]=(1-h[j]*h[j])*d;grad.b[j]+=h[j];
  }
  for(let p=0;p<N;p++)if(x[p]){
    for(let j=0;j<H;j++)grad.w[p*H+j]+=h[j]*x[p];
  }
}
function step(){
  const rate=(resume?.0025:.006)*(1-.78*update/cfg.steps);
  const lr=rate*Math.sqrt(1-.999**update)/(1-.9**update);
  for(const k of keys){
    const a=net[k],b=grad[k],mean=m[k],sq=v[k];
    for(let j=0;j<a.length;j++){
      const d=b[j]/cfg.batch;
      mean[j]=.9*mean[j]+.1*d;sq[j]=.999*sq[j]+.001*d*d;
      a[j]-=lr*mean[j]/(Math.sqrt(sq[j])+1e-8);
    }
    b.fill(0);
  }
}
const rounded=()=>Object.fromEntries(keys.map(k=>[k,net[k].map(v=>Math.round(v*1e5)/1e5)]));
let loss=0,hits=0;
for(let iter=1;iter<=cfg.steps&&seconds()<cfg.budgetSeconds-20;iter++){
  update=iter;
  for(let j=0;j<cfg.batch;j++){
    const [x,t]=scene(rng),c=j%4;
    x.set(tokens[c][Math.floor(4*rng())],TEXT);learn(x,teacher(t,c));
  }
  step();
  if(update%500===0){save('checkpoint.json',rounded());checkpoint=update}
  if(update%100===0){
    report('training',{loss:loss/(100*cfg.batch),accuracy:hits/(100*cfg.batch)});
    loss=0;hits=0;
  }
}
const packed=rounded();save('checkpoint.json',packed);checkpoint=update;
report('evaluating');
const samples=cfg.validationScenes*4,dist=vec(K),confusion=Array.from({length:K},()=>vec(K));
const correct={full:0,noWords:0,noImage:0,paraphrase:0};
let changed=0,follow=0;
const alt=['play balanced','press challenge','defend goal','shoot finish'].map(encode);
const valid=random(cfg.validationSeed);
for(let sample=0;sample<cfg.validationScenes;sample++){
  const [frame,t]=scene(valid);
  const pred=x=>argmax(classify(packed,x).logits);
  let first;
  for(let c=0;c<4;c++){
    const y=teacher(t,c);dist[y]++;
    const x=frame.slice();x.set(encode(commands[c]),TEXT);
    const a=pred(x);
    if(!c)first=a;
    if(c&&teacher(t,0)!==y){changed++;follow+=+(a===y&&first===teacher(t,0))}
    confusion[y][a]++;correct.full+=+(a===y);
    correct.noWords+=+(pred(frame)===y);
    correct.noImage+=+(pred(x.slice().fill(0,0,PIXELS))===y);
    x.set(alt[c],TEXT);correct.paraphrase+=+(pred(x)===y);
  }
}
const accuracy=Object.fromEntries(Object.entries(correct).map(([k,v])=>[k,v/samples]));
const result={samples,scenes:cfg.validationScenes,accuracy,uniform:1/K,majority:Math.max(...dist)/samples,
  changed,follow,pairedAccuracy:follow/changed,dist,confusion,bytesGzip:gzipSync(JSON.stringify(packed)).length};
save('eval.json',result);
if(!(accuracy.full>result.majority&&accuracy.full>accuracy.noImage&&accuracy.full>accuracy.noWords))
  throw Error('did not pass ablation gate');
save('model.json',packed);
report('complete',{samples,accuracy,bytesGzip:result.bytesGzip});
