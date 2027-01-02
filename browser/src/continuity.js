// Explicit referee interventions shared in design with continuity.py.
// Ball placement is the only in-play position edit.
const {cos,sin,hypot,abs,PI,min,max}=Math;
function* sites(x,y,bx,by,step,rings=12) {
  x=min(bx,max(-bx,x));y=min(by,max(-by,y));
  yield [x,y];
  for(let r=1;r<=rings;r++)for(let j=0;j<12;j++){
    const a=j*PI/6, px=x+r*step*cos(a),py=y+r*step*sin(a);
    if(abs(px)<=bx&&abs(py)<=by)yield [px,py];
  }
}
export function lost(x,y,z) {
  return abs(y)>5.6||abs(x)>8.55||(abs(x)>8.05&&(abs(y)>1.5||z>1.85));
}
export function place(match,x,y,kind='return') {
  const {live:d,model:m,fk:trial,mj}=match,q=d.qpos;
  if(!Number.isFinite(x)||!Number.isFinite(y)||match.direction||match.tick>=9000)return false;
  trial.qpos.set(q);
  for(const [a,b] of sites(x,y,7.28,4.90,.16)){
    if((match.cfg?.players.map(p=>p.q0)??[0,36]).some(j=>hypot(a-q[j],b-q[j+1])<.48))continue;
    trial.qpos.set([a,b,.11,1,0,0,0],72);
    mj.mj_fwdPosition(m,trial);
    const contacts=trial.contact,ids=m.geom_bodyid;
    let blocked=false;
    try {
      for(let k=0;k<contacts.size();k++){
        const c=contacts.get(k),u=ids[c.geom1],v=ids[c.geom2];c.delete();
        if((u===61&&v>0)||(v===61&&u>0)){blocked=true;break}
      }
    } finally {contacts.delete()}
    if(blocked)continue;
    q.set(trial.qpos.subarray(72,79),72);d.qvel.fill(0,70,76);d.qacc_warmstart.fill(0,70,76);
    match.pending=0;match.out=null;
    const brain=match.brain;
    brain.clearShot();brain.mark=[a,b];brain.reached=false;brain.lastMove=brain.tick;brain.next=brain.tick;brain.advantageTicks=0;brain.plan=null;
    match.squad?.interrupt();
    for(let i=0;i<(match.count??2);i++)match.cancelStrike(i);
    // Refresh FK on interactive edits without changing the players' solver state.
    if(kind==='placement')mj.mj_kinematics(m,d);
    else mj.mj_forward(m,d);
    return true;
  }
  return false;
}
