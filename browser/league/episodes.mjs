import {memory,state,decide,steer,PERIOD,commands,clamp,argmax} from './policy.js';
import {sample} from './optimize.mjs';

const {abs,max,min,hypot}=Math;
// This geometry teacher supplies the initial skill prior and DAgger labels.
// It is never called by a deployed actor.
export function teacher(t,c=0){
  const {bx,by,ox,oy,d,od,x,dist,aligned,gap}=t;
  const left=oy<by*.66,shot=left?3:4,carry=left?5:6;
  if(c===2&&od<d+.8&&d>.82)return 1;
  if(c===1&&d<4&&od<d+.38)return 2;
  if(c===3&&dist<6.7&&x<bx+.06)return shot;
  if(od+.17<d)return d<1.42||ox<bx-.2?2:1;
  if(x>bx+.1||d>2.6)return 0;
  if(aligned>.42&&dist<5.9&&gap>.35)return shot;
  return od<.76?2:d<1.7?carry:0;
}
// Warm up the classifier using randomized static configurations. Distances
// and viewing directions use the same features as the dynamic rollouts.
export function warmup(learner,rng,kind){
  const g={live:{qpos:new Float64Array(79),qvel:new Float64Array(76)},score:[0,0]};
  const q=g.live.qpos,v=g.live.qvel;
  let metrics;
  for(let e=0;e<96;e++){
    const rows=[];
    for(let b=0;b<96;b++){
      const x=q[72]=rng()*12-6,y=q[73]=rng()*8-4;
      q[74]=.11; q[2]=q[38]=.78;
      q[0]=clamp(x-rng()*3.6+.35,-7,7);q[1]=clamp(y+rng()*2.8-1.4,-4.9,4.9);
      q[36]=clamp(x+rng()*4-.6,-7,7);q[37]=clamp(y+rng()*3.8-1.9,-4.9,4.9);
      const a=Math.atan2(y-q[1],x-q[0])+(rng()-.5)*2.8;
      q[3]=Math.cos(a/2);q[6]=Math.sin(a/2);
      for(const k of [0,1,35,36,70,71])v[k]=rng()*3-1.5;
      g.lunar=rng()<.5;g.boosters=rng()<.7;g.tick=Math.floor(rng()*9000);
      const cmd=commands[Math.floor(rng()*4)],m=memory();
      const partial=state(g,0,m,kind,cmd),full=state(g,0,memory(),'duel');
      rows.push([{x:partial.input,label:teacher(full,partial.c)}]);
    }
    metrics=learner.epoch(rows,{bc:true,teacher:1,rate:.012});
  }
  return metrics;
}
export function scenario(rng,round,index,kind,valid=false){
  const lunar=kind==='lunar'||((round+index)%2===1),boosters=lunar&&(kind!=='lunar'||(round+index)%3!==0);
  const short=valid?index%3===0:index%3===0||round<3||kind==='sparse'&&index%2===0;
  const sign=(round+index)%4<2?1:-1;
  const x=sign*(short?4.7+rng()*1.9:round<9?1.8+rng()*2.8:rng()*4.4);
  const y=(rng()-.5)*(short?2.05:5.8);
  const near=.49+rng()*(short?.57:1.37);
  const far=short?.74+rng()*.72:1.17+rng()*1.48;
  const cover=(rng()<.5?-1:1)*(short?.44+rng()*1.3:rng()*1.28);
  return {x,y,sign,near,far,cover,width:(rng()-.5)*.48,lunar,boosters,
    drift:short?0:(rng()-.5)*1.45,cmd:commands[(round+index)%4],steps:short?176:valid?336:round<8?223:300};
}
export function reset(g,f){
  g.start(43,f.lunar,f.boosters);
  const q=g.live.qpos,v=g.live.qvel;
  // Initial conditions only. No edits to a body or the ball after step zero.
  const i=f.sign===1?0:1;
  q[72]=f.x;q[73]=f.y;v[71]=f.drift;
  if(f.run)v[35*i]=f.sign*f.run;
  q[36*i]=f.x-f.sign*f.near;q[36*i+1]=f.y+f.width;
  q[36*(1-i)]=clamp(f.x+f.sign*f.far,-7.05,7.05);
  q[36*(1-i)+1]=f.y+f.cover;
  g.mj.mj_forward(g.model,g.live);
  g.brain.attacker=i;g.prepare(true);
}
function potential(g,i){
  const q=g.live.qpos,s=1-2*i,n=36*i;
  const d=hypot(q[72]-q[n],q[73]-q[n+1]),od=hypot(q[72]-q[36-n],q[73]-q[37-n]);
  return .16*s*q[72]+.15*clamp(od-d,-1.8,1.8)-.055*min(d,4);
}
export async function play(g,f,learner,kind,rng,opp,testing=false){
  reset(g,f);
  const mem=[memory(),memory()],seq=[[],[]],training=[true,true],hist=Array(7).fill(0);
  if(opp)training[opp.side]=false;
  const last=[null,null];
  let hit=0,contact=0;
  function complete(i){
    const r=last[i];
    if(!r)return;
    let reward=3*(g.score[i]-g.score[1-i]);
    if(kind!=='sparse'){
      reward+=potential(g,i)-r.potential;
      reward-=g.assists[i]?.72:0;
      for(let j=r.contact;j<g.ballImpacts.length;j++){
        const p=g.ballImpacts[j];
        if(p.player===i)reward+=.035*clamp((1-2*i)*(p.after[0]-p.before[0]),-2,3);
      }
      if(f.control){
        const q=g.live.qpos,v=g.live.qvel,n=36*i,k=35*i;
        const dx=q[72]-q[n],dy=q[73]-q[n+1],d=hypot(dx,dy);
        const closing=(dx*v[k]+dy*v[k+1])/max(d,.15);
        const ballSpeed=hypot(v[70],v[71]);
        const tilt=hypot(q[n+4],q[n+5]);
        // Stay over the support foot, brake on overruns and keep the ball
        // in stride. Never reward stopping the ball on its way to goal.
        reward-=.045*max(0,tilt-.12)+.004*max(0,abs(v[k+5])-2.25);
        if(d<1.05&&ballSpeed<3.5){
          reward-=.012*max(0,-closing-.12);
          if(d<.76&&(1-2*i)*dx>.05)reward+=.009*clamp(1+(1-2*i)*v[70],0,2);
        }
        if(d<.92&&g.ballImpacts.length>r.contact&&ballSpeed<2.8&&g.ballImpacts.at(-1).player===i)
          reward+=.036;
      }
      if(kind==='coach'&&r.cmd>0)reward+=.035*(r.a===r.label?1:-.25);
      if(kind==='lunar')reward-=.004*(g.jetTicks[i]-r.jets);
    }
    if(!Number.isFinite(reward))throw Error('invalid reward');
    r.reward=reward;last[i]=null;
  }
  g.selection.plan=()=>{
    for(let i=0;i<2;i++){
      if(!training[i]&&!opp.net)continue;
      const m=mem[i];
      if(g.tick%PERIOD===0){
        complete(i);
        if(g.assists[i])continue;
        const active=training[i],net=active?learner.net:opp.net;
        const choose=testing||!active?argmax:pi=>sample(pi,rng);
        const {t,pi,action:a}=decide(g,i,m,kind,net,f.cmd,choose);
        if(active){
          const label=teacher(kind==='vision'?state(g,i,memory(),'duel'):t,t.c);
          const r={x:t.input,a,prob:pi[a],label,cmd:t.c,potential:potential(g,i),
            jets:g.jetTicks[i],contact:g.ballImpacts.length};
          seq[i].push(r);last[i]=r;hist[a]++;
          hit+=+(a===label);contact++;
        }
      }
      if(m.view)steer(g,i,m.action,m.view);
    }
  };
  for(let step=0;step<f.steps;step++){
    await g.step();
    if(g.direction||g.falls)break;
  }
  complete(0);complete(1);
  return {seq:seq.filter(s=>s.length),hist,hit,contact,steps:g.tick,score:g.score,falls:g.falls,
    impacts:g.ballImpacts.length,learnerSide:opp?1-opp.side:null};
}
