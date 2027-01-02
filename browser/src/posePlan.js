// Sample zero is the current gait target. Each remaining reference is 20 ms
// farther into the stride at normal cadence. These are the planner's inputs
// to tracking and strike search, before motor corrections or collisions.
import {rootBody} from '../control/squad.js';

export const PLAN_JOINTS=[1,2,5,7,8,11,13,16,17,20,23,24,27,30];
export const PLAN_STRIDE=3*PLAN_JOINTS.length;
export const PLAN_STEPS=19;

// Body IDs and metre offsets in the exported shell's link frames. See the
// casing, glove loft and widest forefoot section in models/optimus.py. The
// head is rigidly mounted to the torso and the palms follow wrist yaw.
const anchors=[
  [16,.009,0,.426],
  [23,.047,-.0015,0],[30,.047,.0015,0],
  [7,.104,0,0],[13,.104,0,0]
];
export const PATH_POINTS=anchors.length;
export const PATH_STRIDE=3*PATH_POINTS;
export const PATH_STEPS=1+PLAN_STEPS;

function readyMask(g){
  let mask=g.invalidatePose?0:g.planReady;
  for(let i=0;i<g.count;i++)if(g.assists[i])mask&=~(1<<i);
  return mask;
}

// Packed by time, player and point, with XYZ triples for the head, left
// and right palms, then left and right forefeet. Sample zero comes from
// the live body. Gait sample zero can differ after contact or a correction.
export function motionPaths(g,liveReady=false){
  const {count,gait,mj,model,fk}=g;
  const out=new Float32Array(PATH_STEPS*count*PATH_STRIDE);
  const mask=readyMask(g);
  if(!mask)return out;
  const q=fk.qpos,p=fk.xpos,r=fk.xmat;
  // The packet builder has already solved the live pose unless the
  // independent frame-eight overlay replaced the scratch state.
  if(!liveReady)q.set(g.live.qpos);
  for(let k=0;k<PATH_STEPS;k++){
    if(k)for(let i=0;i<count;i++)if(mask&(1<<i)){
      const a=gait[i];q.set(a.frames[k],a.player.q0);
    }
    if(k||!liveReady)mj.mj_kinematics(model,fk);
    for(let i=0;i<count;i++)if(mask&(1<<i)){
      const base=rootBody(i)-1;
      let dst=(k*count+i)*PATH_STRIDE;
      for(let j=0;j<PATH_POINTS;j++){
        const anchor=anchors[j],link=base+anchor[0],x=anchor[1],y=anchor[2],z=anchor[3];
        const a=3*link,b=9*link;
        out[dst++]=p[a]+r[b]*x+r[b+1]*y+r[b+2]*z;
        out[dst++]=p[a+1]+r[b+3]*x+r[b+4]*y+r[b+5]*z;
        out[dst++]=p[a+2]+r[b+6]*x+r[b+7]*y+r[b+8]*z;
      }
    }
  }
  return out;
}

// Time, then player, then joint XYZ. Each packet owns its transferable buffer.
// Reuse the match's scratch state and solve every player's FK in one call per
// sample. Skipping zeroed slots lets a teammate keep running during recovery.
export function posePlan(g,frameEight){
  const {count,gait,mj,model,fk}=g;
  const out=new Float32Array(PLAN_STEPS*count*PLAN_STRIDE);
  const mask=readyMask(g);
  if(!mask)return out;
  const q=fk.qpos,p=fk.xpos;
  for(let k=1;k<=PLAN_STEPS;k++){
    const selected=k===8&&frameEight;
    if(!selected){
      for(let i=0;i<count;i++)if(mask&(1<<i)){
        const a=gait[i];q.set(a.frames[k],a.player.q0);
      }
      mj.mj_kinematics(model,fk);
    }
    const xyz=selected||p;
    for(let i=0;i<count;i++)if(mask&(1<<i)){
      const base=rootBody(i)-1;
      let dst=((k-1)*count+i)*PLAN_STRIDE;
      for(let j=0;j<PLAN_JOINTS.length;j++){
        const src=3*(base+PLAN_JOINTS[j]);
        out[dst++]=xyz[src];out[dst++]=xyz[src+1];out[dst++]=xyz[src+2];
      }
    }
  }
  return out;
}
