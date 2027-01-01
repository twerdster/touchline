// Explicit referee interventions shared in design with continuity.py.
// The 200 Hz solver continues to run throughout a recovery.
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
    if([0,36].some(j=>hypot(a-q[j],b-q[j+1])<.48))continue;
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
    q.set(trial.qpos.subarray(72),72);d.qvel.fill(0,70);d.qacc_warmstart.fill(0,70);
    match.pending=0;match.out=null;
    const brain=match.brain;
    brain.clearShot();brain.mark=[a,b];brain.reached=false;brain.lastMove=brain.tick;brain.next=brain.tick;brain.advantageTicks=0;brain.plan=null;
    for(let i=0;i<2;i++)match.cancelStrike(i);
    // Refresh FK on interactive edits without changing the players' solver state.
    if(kind==='placement')mj.mj_kinematics(m,d);
    else mj.mj_forward(m,d);
    return true;
  }
  return false;
}
function target(match,i,from){
  const q=match.live.qpos,n=36*(1-i),to=match.cfg.qpos.slice(i*36,i*36+36);
  for(const [x,y] of sites(from[0],from[1],7.05,4.72,.30,6)){
    if(hypot(x-q[n],y-q[n+1])<.90||hypot(x-q[72],y-q[73])<.56)continue;
    to[0]=x;to[1]=y;break;
  }
  const half=.5*Math.atan2(q[73]-to[1],q[72]-to[0]);
  const sign=from[3]*cos(half)+from[6]*sin(half)<0?-1:1;
  to[3]=sign*cos(half);to[4]=to[5]=0;to[6]=sign*sin(half);
  return to;
}
export function recover(match,i){
  const {live:d,model:m,mj,fk}=match,j=36*i,q=d.qpos;
  const r=match.assists[i];
  if(!r){
    // A robot stuck on both knees can remain higher than a prone one.
    match.low[i]=q[j+2]<.57?match.low[i]+1:0;
    if(q[j+2]>=.41&&match.low[i]<65)return;
    match.low[i]=0;
    match.assists[i]={age:0,stage:'down'};match.falls++;match.cancelStrike(i);
    return;
  }
  if(++r.age<35)return;
  if(r.age===35){
    r.from=q.slice(j,j+36);r.to=target(match,i,r.from);r.stage='rising';
  }
  const u=(r.age-35)/55,h=u*u*(3-2*u);
  for(let k=0;k<36;k++)q[j+k]=(1-h)*r.from[k]+h*r.to[k];
  const norm=hypot(...q.subarray(j+3,j+7));
  for(let k=j+3;k<j+7;k++)q[k]/=norm;
  if(u<1){
    q[j+2]+=.13*sin(PI*u);fk.qpos.set(q);mj.mj_fwdPosition(m,fk);
    const pos=fk.geom_xpos,rot=fk.geom_xmat,sz=m.geom_size,ids=m.geom_bodyid;
    let floor=0;
    for(let k=0;k<ids.length;k++)if(ids[k]>30*i&&ids[k]<=30*(i+1)){
      floor=min(floor,pos[k*3+2]-sz[k*3]-abs(rot[k*9+8])*sz[k*3+1]);
    }
    q[j+2]-=floor;
  }
  d.qvel.fill(0,35*i,35*i+35);d.qacc_warmstart.fill(0,35*i,35*i+35);
  match.gait[i].apply(d.ctrl,q.subarray(j+7,j+36));
  if(u===1){
    match.assists[i]=null;match.stands++;match.resetGait(i);
  }
}
