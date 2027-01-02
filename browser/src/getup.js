// ovc24 G1 getup_v8. See assets/getup for the upstream model and MIT license.
// The policy controls 23 motors. The two extra waist and four extra wrist
// axes are stabilized around neutral. There is no free-base actuator.
const joints=[0,1,2,3,4,5,6,7,8,9,10,11,12,15,16,17,18,19,22,23,24,25,26];
const rest=[-.1,0,0,.3,-.2,0,-.1,0,0,.3,-.2,0,0,.35,.18,0,.87,0,.35,-.18,0,.87,0];
const scale=[1.095,.701,1.095,.701,.877,.877,1.095,.701,1.095,.701,.877,.877,1.095,...Array(10).fill(.877)];
// G1 actuator gains follow those in the upstream deployment.
// Tune the response of the extra axes and downshift the network clock on
// the Moon. The authored joint ordering is unchanged.
const moonRate=.537;
// A failed roll can leave one shoulder pinned against the boards. On the
// next attempt reflect the observations and controls across the sagittal
// plane so that the policy can push with the opposite arm.
const opposite=[6,7,8,9,10,11,0,1,2,3,4,5,12,18,19,20,21,22,13,14,15,16,17];
const sign=[1,-1,-1,1,1,-1,1,-1,-1,1,1,-1,-1,1,-1,-1,1,-1,1,-1,-1,1,-1];
const {abs,hypot,min,max}=Math;

export function observation(r,q,v,i,rate){
  const n=i*36+(i>=2?7:0),j=i*35+(i>=2?6:0),h=r.obs;
  // Five oldest-first samples per signal, not five interleaved frames.
  for(const [offset,width] of [[0,3],[15,3],[30,23],[145,23],[260,23]]){
    h.copyWithin(offset,offset+width,offset+5*width);
  }
  for(let k=0;k<3;k++)h[12+k]=v[j+3+k]/rate;
  const w=q[n+3],x=q[n+4],y=q[n+5],z=q[n+6];
  h[27]=-2*(x*z-w*y); h[28]=-2*(y*z+w*x); h[29]=2*(x*x+y*y)-1;
  const mirrored=r.attempt%2===1;
  if(mirrored){h[12]*=-1;h[14]*=-1;h[28]*=-1}
  for(let k=0;k<23;k++){
    const src=mirrored?opposite[k]:k,dir=mirrored?sign[k]:1;
    h[122+k]=dir*(q[n+7+joints[src]]-rest[src]);
    h[237+k]=dir*v[j+6+joints[src]]/rate;
    h[352+k]=r.last[k];
  }
  if(!r.calls){
    for(const [offset,width] of [[0,3],[15,3],[30,23],[145,23]]){
      for(let t=0;t<4;t++)h.copyWithin(offset+t*width,offset+4*width,offset+5*width);
    }
  }
  return h;
}

function planted(g,i){
  const cs=g.live.contact,ids=g.model.geom_bodyid;
  try{
    for(let k=0;k<cs.size();k++){
      const c=cs.get(k),a=ids[c.geom1],b=ids[c.geom2];
      const foot=(c.geom1===g.floor?b:c.geom2===g.floor?a:-1)-30*i-(i>=2?1:0);
      const loaded=c.efc_address>=0&&(foot===7||foot===13);
      c.delete();
      if(loaded)return true;
    }
  }finally{cs.delete()}
  return false;
}

// Settle after impact, then start the neural policy from measured state.
// Time alone never completes a stand. A player knocked back over can retry.
export function recover(g,i){
  const q=g.live.qpos,v=g.live.qvel,n=36*i+(i>=2?7:0),j=35*i+(i>=2?6:0);
  const z=q[n+2],up=1-2*(q[n+4]**2+q[n+5]**2);
  const r=g.assists[i];
  if(!r){
    g.low[i]=z<.57?g.low[i]+1:0;
    if(z>=.41&&g.low[i]<65)return;
    g.low[i]=0;g.cancelStrike(i);g.gait[i].plant=null;g.falls++;
    const obs=new Float32Array(375);
    g.assists[i]={stage:'down',age:0,stable:0,settled:0,attempt:0,calls:0,clock:0,obs,
      input:new g.ort.Tensor('float32',obs,[1,375]),last:new Float32Array(23),
      target:new Float32Array(29),started:g.tick};
    return;
  }
  const rate=g.lunar?moonRate:1;
  r.age++;
  const omega=hypot(v[j+3],v[j+4],v[j+5]);
  if(r.stage==='down'){
    r.settled=omega<1.65*rate&&abs(v[j+2])<.38*rate?r.settled+1:0;
    if((r.settled>=8&&r.age*rate>=22)||r.age*rate>50){
      r.stage='rising';r.calls=0;r.last.fill(0);r.clock=0;r.age=0;
    }
    return;
  }
  const balanced=z>.694&&z<.89&&up>.9&&abs(v[j+2])<.46*rate&&omega<1.95*rate&&planted(g,i);
  r.stable=balanced?r.stable+1:0;
  if(r.stable>=12){
    g.stands++;g.standTimes.push((g.tick-r.started)/50);
    r.input.dispose?.();g.assists[i]=null;g.resetGait(i);
  }else if(r.age*rate>225&&r.stable===0){
    r.attempt++;r.stage='down';r.age=0;r.settled=0;g.retries++;
  }
}

export async function getUp(g,i){
  const r=g.assists[i],{qpos:q,qvel:v,ctrl}=g.live;
  if(r.stage==='down'){
    g.gait[i].apply(ctrl,q.subarray(g.gait[i].player.q0+7,g.gait[i].player.q0+36));
    return;
  }
  const rate=g.lunar?moonRate:1;
  if(r.clock<=1e-6){
    observation(r,q,v,i,rate);
    const {actions}=await g.getup.run({obs:r.input});
    try{
      if(!actions.data.every(Number.isFinite))throw Error('Non-finite get-up action');
      r.last.set(actions.data);r.calls++;g.getupCalls++;
      for(let k=0;k<23;k++){
        const action=r.attempt%2?sign[k]*r.last[opposite[k]]:r.last[k];
        r.target[joints[k]]=rest[k]+scale[k]*action*(g.lunar?1.105:1.14);
      }
    }finally{actions.dispose?.()}
    r.clock+=1;
  }
  r.clock-=rate;
}

// Express desired torque as a target for the existing position actuator.
// Re-evaluate PD and enforce motor effort limits at all 200 Hz solver steps.
export function driveRecovery(g,i){
  const r=g.assists[i];
  if(!r||r.stage!=='rising')return;
  const rate=g.lunar?moonRate:1,{qpos:q,qvel:v,ctrl}=g.live;
  const p=g.gait[i].player,m=g.model,kp=m.actuator_gainprm,kd=m.actuator_biasprm,lim=m.actuator_forcerange;
  for(let k=0;k<29;k++){
    const id=p.aids[k],a=q[p.qadr[k]],b=v[p.vadr[k]],K=kp[id*10],D=-kd[id*10+2];
    const factor=k===13||k===14?(g.lunar?15:17):k===20||k===21||k===27||k===28?2:1;
    const P=K*factor,B=D*Math.sqrt(factor),limit=lim[id*2+1];
    const tau=max(-limit,min(limit,P*(r.target[k]-a)-B*b/rate));
    ctrl[id]=a+(tau*rate*rate+D*b)/K;
  }
}
