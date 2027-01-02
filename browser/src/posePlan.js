// Sample zero is the current gait target. Each remaining reference is 20 ms
// farther into the stride at normal cadence. These are the planner's inputs
// to tracking and strike search, before motor corrections or collisions.
import {rootBody} from '../control/squad.js';

export const PLAN_JOINTS=[1,2,5,7,8,11,13,16,17,20,23,24,27,30];
export const PLAN_STRIDE=3*PLAN_JOINTS.length;
export const PLAN_STEPS=19;

// Time, then player, then joint XYZ. Each packet owns its transferable buffer.
// Reuse the match's scratch state and solve every player's FK in one call per
// sample. Skipping zeroed slots lets a teammate keep running during recovery.
export function posePlan(g,frameEight){
  const {count,gait,assists,mj,model,fk}=g;
  const out=new Float32Array(PLAN_STEPS*count*PLAN_STRIDE);
  let mask=g.invalidatePose?0:g.planReady;
  for(let i=0;i<count;i++)if(assists[i])mask&=~(1<<i);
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
