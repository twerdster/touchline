// Dynamic objects use ordinary free joints. The first 79 positions and the
// actuator tables stay in their original order. No player coordinate is edited.
const {min,max,hypot,abs,sqrt}=Math;
const clamp=(x,a,b)=>max(a,min(b,x));
const legs=(x,y,z,h,w,finish)=>[-1,1].flatMap(i=>[-1,1].map(j=>[i*x,j*y,z,w,w,h,finish]));
// Local centres, full dimensions and a material key. The renderer uses the
// same parts. Deliberately model the open spaces under the seat and table.
export const furniture={
  hurdle:{mass:1.1,h:.065,parts:[[0,0,0,.072,.94,.065,'yellow']]},
  chair:{mass:4.6,h:.86,parts:[
    [0,0,.015,.45,.46,.056,'oak'],[-.203,0,.303,.05,.455,.254,'oak'],
    ...legs(.183,.181,-.217,.426,.038,'iron'),...[-1,1].map(j=>[-.201,j*.18,.132,.038,.038,.24,'iron'])]},
  table:{mass:13,h:.72,parts:[[0,0,.333,.76,1.22,.054,'oak'],...legs(.304,.54,-.027,.666,.052,'iron')]},
  fridge:{mass:48,h:1.53,parts:[[0,0,0,.65,.68,1.53,'steel']]},
  // A farmhouse sink. Leave the bowl and the space beneath the spout open.
  // The rounded porcelain and gooseneck use simple compound collision boxes.
  sink:{mass:24,h:.62,parts:[
    [0,0,-.29,.58,.88,.04,'porcelain'],
    [-.268,0,-.165,.044,.88,.21,'porcelain'],
    [.227,0,-.165,.126,.88,.21,'porcelain'],
    ...[-1,1].map(s=>[-.041,s*.417,-.165,.41,.046,.21,'porcelain']),
    [.228,0,.058,.046,.046,.236,'chrome'],[.195,0,.221,.065,.044,.115,'chrome'],
    [.104,0,.28,.19,.044,.06,'chrome'],[.008,0,.212,.055,.044,.117,'chrome'],
    [-.018,0,.126,.053,.053,.087,'chrome'],
    ...[-1,1].map(s=>[.228,s*.155,-.013,.066,.066,.094,'chrome'])]}
};
const kinds=Object.keys(furniture);
export const PROP_COUNT=kinds.length;
const parked=i=>[16+2*i,0,2,1,0,0,0];
const joint=(kind,i)=>{
  const {mass,parts}=furniture[kind];
  const density=mass/parts.reduce((v,p)=>v+p[3]*p[4]*p[5],0);
  const geoms=parts.map(p=>'<geom type="box" pos="'+p.slice(0,3).join(' ')+'" size="'+p.slice(3,6).map(v=>v/2).join(' ')+
    '" density="'+density+'" conaffinity="3" friction=".78 .005 .0001" solref=".012 1" />');
  // Inactive bodies wait beyond the boards with their own gravity cancelled.
  // All active objects fall under the current field gravity, including edits.
  return '<body name="touchline_'+kind+'" pos="'+parked(i).slice(0,3).join(' ')+'" gravcomp="1"><freejoint/>'+geoms.join('')+'</body>';
};
export function withObstacles(xml){
  if(!xml.includes('</worldbody>')||xml.includes('name="touchline_hurdle"'))throw Error('Expected one unmodified obstacle layer');
  return xml.replace('</worldbody>',kinds.map(joint).join('')+'</worldbody>');
}
const rootQ=i=>i<2?36*i:79+36*(i-2);
const rootV=i=>i<2?35*i:76+35*(i-2);

// Perception proxy: project each oriented part onto the ground and find
// its height. This works with tipped furniture and sliding obstacles.
function footprint(o,d){
  const r=d.xmat,j=o.b*9,q=d.qpos,n=o.q;
  const ex=abs(r[j]),ey=abs(r[j+1]),ez=abs(r[j+2]),fx=abs(r[j+3]),fy=abs(r[j+4]),fz=abs(r[j+5]);
  let width=0,depth=0,high=-Infinity,low=Infinity;
  for(const p of furniture[o.kind].parts){
    const dx=p[0],dy=p[1],dz=p[2],hx=p[3]*.5,hy=p[4]*.5,hz=p[5]*.5;
    width=max(width,abs(r[j]*dx+r[j+1]*dy+r[j+2]*dz)+hx*ex+hy*ey+hz*ez);
    depth=max(depth,abs(r[j+3]*dx+r[j+4]*dy+r[j+5]*dz)+hx*fx+hy*fy+hz*fz);
    const mid=r[j+6]*dx+r[j+7]*dy+r[j+8]*dz,half=abs(r[j+6])*hx+abs(r[j+7])*hy+abs(r[j+8])*hz;
    high=max(high,mid+half);low=min(low,mid-half);
  }
  o.x=q[n];o.y=q[n+1];o.w=width;o.d=depth;o.top=q[n+2]+high;o.bottom=q[n+2]+low;
}
// A low ankle can still be in flight. Require actual floor support before
// requesting the more forceful takeoff. This runs only in the launch window.
function planted(g,foot){
  const d=g.live,contacts=d.contact,ids=g.model.geom_bodyid,forces=d.efc_force;
  try{
    for(let k=0;k<contacts.size();k++){
      const c=contacts.get(k),a=c.geom1,b=c.geom2,index=c.efc_address;
      c.delete();
      if(index>=0&&forces[index]>0&&
        ((a===g.floor&&ids[b]===foot)||(b===g.floor&&ids[a]===foot)))return true;
    }
    return false;
  }finally{contacts.delete()}
}

export class Obstacles {
  constructor(game){
    this.g=game;this.serial=0;this.active=0;this.steps=[];this.responses=[];this.tug=this.pull=null;
    const m=game.model;
    this.items=game.props?kinds.map((kind,i)=>{
      const b=m.nbody-PROP_COUNT+i;
      return {kind,i,b,q:m.body_jntadr?m.jnt_qposadr[m.body_jntadr[b]]:m.nq-7*(PROP_COUNT-i),v:m.body_dofadr[b],active:false};
    }):[];
  }
  reset(){
    // Called just after mj_resetData, which has already zeroed the applied forces.
    this.tug=this.pull=null;this.steps=[];this.responses=[];this.active=0;
    for(const o of this.items)this.park(o);
  }
  park(o){
    const {live:d,model:m}=this.g;
    if(this.pull?.slot===o)this.release();
    if(o.active)this.active=max(0,this.active-1);
    o.active=false;o.bypass=o.takeoff=null;
    d.qpos.set(parked(o.i),o.q);d.qvel.fill(0,o.v,o.v+6);d.qacc_warmstart.fill(0,o.v,o.v+6);
    m.body_gravcomp[o.b]=1;
  }
  // mjSTATE_INTEGRATION includes applied forces. Before the next planning
  // tick, let previews inherit the current velocity without repeating the
  // last hand force throughout every hypothetical shot.
  removeForce(){
    const t=this.tug||this.pull;
    if(t){
      const {j,fx,fy}=t,f=this.g.live.qfrc_applied;
      f[j]-=fx;f[j+1]-=fy;
      t.fx=t.fy=0;
    }
  }
  release(){
    this.removeForce();
    this.tug=this.pull=null;
  }
  command(c){
    const g=this.g,d=g.live;
    if((c.type==='tug'||c.type==='pull')&&c.release){this.release();return true}
    if(!g.gait||g.tick>=9000||g.direction)return false;
    if(c.type==='clearProps'){
      for(const o of this.items)this.park(o);
      this.steps=[];this.responses=[];
      if(this.items.length)g.mj.mj_forward(g.model,d);
      return this.items.length>0;
    }
    if(!Number.isFinite(c.x)||!Number.isFinite(c.y))return false;
    const x=clamp(c.x,-7.32,7.32),y=clamp(c.y,-4.91,4.91);
    if(c.type==='tug'){
      const i=c.player;
      if(!Number.isInteger(i)||i<0||i>=(g.squad?.count??2))return false;
      if(this.tug?.player===i){this.tug.x=x;this.tug.y=y;return true}
      this.release();
      this.tug={player:i,x,y,j:rootV(i),fx:0,fy:0};
      return true;
    }
    if(c.type==='pull'){
      // An old pointer event must never move a replacement occupying the
      // same free joint. The ball is the one permanent slot in every model.
      const slot=c.kind==='ball'?null:this.items.find(o=>o.active&&o.kind===c.kind&&o.serial===c.serial);
      if(slot===undefined)return false;
      if(this.pull?.slot===slot){this.pull.x=x;this.pull.y=y;return true}
      this.release();
      this.pull={slot,kind:c.kind,x,y,j:slot?.v??70,n:slot?.q??72,
        mass:g.model.body_mass[slot?.b??61],fx:0,fy:0};
      if(!slot){
        g.squad?.interrupt();
        g.brain.next=g.brain.tick;
      }
      return true;
    }
    if(c.type!=='throw')return false;
    const o=this.items.find(item=>item.kind===c.kind);
    if(!o)return false;
    if(o.active)this.park(o);
    const size=furniture[o.kind],gravity=g.lunar?1.62:9.81;
    const vx=clamp(Number.isFinite(c.vx)?c.vx:0,-4,4),vy=clamp(Number.isFinite(c.vy)?c.vy:0,-4,4);
    const speed=hypot(vx,vy),vz=g.lunar?-.8:-.24,drop=1.05;
    const t=(vz+sqrt(vz*vz+2*gravity*drop))/gravity;
    const sx=clamp(x-vx*t,-6.65,6.65),sy=clamp(y-vy*t,-4.23,4.23);
    // Start above occupied space rather than spawning through a head or an
    // existing prop. Contact can happen normally on the way down.
    let bottom=drop;
    for(let i=0;i<(g.squad?.count??2);i++){
      const n=rootQ(i);
      if(hypot(d.qpos[n]-sx,d.qpos[n+1]-sy)<1.25)bottom=max(bottom,d.qpos[n+2]+1.15);
    }
    if(hypot(d.qpos[72]-sx,d.qpos[73]-sy)<1)bottom=max(bottom,d.qpos[74]+.28);
    for(const other of this.items)if(other.active&&hypot(d.qpos[other.q]-sx,d.qpos[other.q+1]-sy)<1.75)
      bottom=max(bottom,d.qpos[other.q+2]+1.10);
    const spin=o.kind==='hurdle'?0:min(.45,speed*.12);
    d.qpos.set([sx,sy,bottom+size.h/2,1,0,0,0],o.q);
    d.qvel.set([vx,vy,vz,-vy*spin,vx*spin,spin*.4],o.v);
    g.model.body_gravcomp[o.b]=0;o.active=true;o.serial=++this.serial;
    this.active++;
    g.mj.mj_forward(g.model,d);
    return true;
  }
  // The drag is a damped, finite spring at the free base, in newtons.
  // Remove only our last horizontal contribution. Jets own the vertical axis.
  forces(){
    const t=this.tug||this.pull;if(!t)return;
    if(this.g.direction){this.release();return}
    const d=this.g.live,q=d.qpos,v=d.qvel,f=d.qfrc_applied,j=t.j;
    if(this.pull){
      // Speed-limited spring in the plane. The cap is an acceleration, so
      // a 48 kg fridge and a light ball both respond to a finger. Friction,
      // impacts, tipping, gravity and release momentum all stay in MuJoCo.
      const dx=t.x-q[t.n],dy=t.y-q[t.n+1],distance=max(.001,hypot(dx,dy));
      // Reserve room to brake before the target after a large swipe.
      const rate=t.slot?min(10,4.4/distance,sqrt(24/distance)):min(16,8/distance,sqrt(50/distance));
      const ax=rate*dx-v[j],ay=rate*dy-v[j+1];
      const k=t.mass*min(t.slot?26:37,(t.slot?20:42)/max(.001,hypot(ax,ay)));
      f[j]+=ax*k-t.fx;f[j+1]+=ay*k-t.fy;t.fx=ax*k;t.fy=ay*k;
      return;
    }
    const n=rootQ(t.player);
    const dx=225*(t.x-q[n])-35*v[j],dy=225*(t.y-q[n+1])-35*v[j+1];
    const limit=this.g.lunar?83:185,k=min(1,limit/max(1,hypot(dx,dy)));
    f[j]+=dx*k-t.fx;f[j+1]+=dy*k-t.fy;t.fx=dx*k;t.fy=dy*k;
  }
  plan(){
    if(!this.active)return;
    const g=this.g,d=g.live,q=d.qpos,v=d.qvel;
    this.responses.length=0;
    for(const o of this.items)if(o.active){
      footprint(o,d);
      if(abs(o.x)>10||abs(o.y)>7.5||o.top<-.4)this.park(o);
    }
    for(let i=0;i<(g.squad?.count??2);i++){
      const n=rootQ(i),j=rootV(i),a=g.decision[i],x=q[n],y=q[n+1];
      this.steps[i]=null;
      if(!a||g.assists[i]||g.direction)continue;
      const vx=a.vel[0],vy=a.vel[1],speed=hypot(vx,vy);
      if(speed<.12)continue;
      const ax=vx/speed,ay=vy/speed;
      let best=Infinity,pick;
      for(const o of this.items)if(o.active){
        const t=clamp(((o.x-x)*ax+(o.y-y)*ay)/max(.65,speed),0,.42);
        const dx=o.x+.78*t*v[o.v]-x,dy=o.y+.78*t*v[o.v+1]-y;
        const ahead=dx*ax+dy*ay,cross=dy*ax-dx*ay;
        const along=o.w*abs(ax)+o.d*abs(ay),across=o.d*abs(ax)+o.w*abs(ay);
        if(ahead < -along-.18||ahead>along+.73+.48*speed||abs(cross)>across+.29)continue;
        const score=ahead-along;
        if(score<best){best=score;pick={o,cross,across,ahead,along}}
      }
      if(!pick)continue;
      const {o,cross,across,ahead,along}=pick;
      if(o.kind==='hurdle'&&o.top<.15&&o.bottom<.065&&along<.26){
        if(best>.81||speed<.5)continue;
        this.steps[i]={o,ax,ay,ahead};
        a.obstacle='step';a.intent='step over';
      }else{
        // Keep one bypass side until the obstacle is behind the hips.
        const prev=o.bypass?.[i];
        let sign=prev&&prev.until>=g.tick?prev.sign:cross>0?-1:1;
        const space=s=>min(7.05-abs(x-s*ay*(across+.64)),4.75-abs(y+s*ax*(across+.64)));
        if(space(sign)<0&&space(-sign)>space(sign))sign=-sign;
        (o.bypass??=[])[i]={until:g.tick+18,sign};
        const turn=clamp((across+.39-abs(cross))/max(.2,ahead-along-.16),.18,3.7);
        const limit=min(speed,g.lunar?1.23:1.48),pace=limit/hypot(1,turn);
        a.vel=[pace*(ax-sign*ay*turn),pace*(ay+sign*ax*turn)];
        a.face=[a.vel[0]/limit,a.vel[1]/limit];
        a.obstacle='avoid';a.intent='go around';
      }
      this.responses.push({player:i,kind:o.kind,action:a.obstacle});
    }
  }
  pose(i,angles){
    const step=this.steps[i];
    if(!step)return false;
    const {o,ax,ay}=step,g=this.g,d=g.live,r=d.xpos;
    const base=i<2?1+30*i:62+30*(i-2);
    const j=rootV(i),v=d.qvel;
    const speed=clamp(v[j]*ax+v[j+1]*ay,.87,2.4);
    const t=(step.ahead-.015)/speed;
    const pulse=(mid,r)=>max(0,1-abs(t-mid)/r);
    // Commit only when the running step puts a bent leg under the hips
    // about 0.1–0.2 s before the beam. Keep the lighter step under lunar
    // gravity or if a foot is out of phase. No force is applied at the root.
    const n=rootQ(i),q=d.qpos,takeoff=(o.takeoff??=[]);
    const since=g.tick-(takeoff[i]??-Infinity);
    if(since>40&&!g.lunar&&speed>1.28&&t<.215&&t>.10&&
       hypot(q[n+4],q[n+5])<.19&&q[n+2]>.67&&q[n+2]<.725){
      for(let side=0;side<2;side++){
        const foot=base+6+6*side;
        if(r[3*foot+2]<.051&&q[n+10+6*side]>.91&&planted(g,foot)){
          takeoff[i]=g.tick;break;
        }
      }
    }
    const hop=!g.lunar&&g.tick-takeoff[i]<15;
    const drive=hop?.70*pulse(.147,.059):.48*pulse(.151,.06);
    const jump=pulse(.226,.085)*(hop?.26:.30)+pulse(.034,.106)*(hop?.34:.36);
    // Timed knee flexion, push-off and tuck. Add hip flexion only for a
    // foot already swinging. The leg motors supply the actual impulse.
    for(let side=0;side<2;side++){
      const foot=3*(base+6+6*side),k=6*side;
      const gap=ax*(o.x-r[foot])+ay*(o.y-r[foot+1]);
      const z=r[foot+2];
      const reach=clamp((.85-gap)/.21,0,1)*clamp((gap+.23)/.18,0,1);
      const lift=clamp((z-.044)/.048,0,1)*reach;
      const load=1-clamp((z-.042)/.079,0,1);
      const push=hop?drive*(.66+.34*load):drive;
      // After takeoff a low trailing toe can still clip the bar. Fold the
      // knee while the boot crosses it and let the ankle unwind on landing.
      const tuck=hop?clamp((.23-gap)/.14,0,1)*clamp((gap+.2)/.14,0,1)*
        clamp((z-.06)/.08,0,1)*clamp((.12-t)/.08,0,1):0;
      const h=.25*lift+jump-push+.18*tuck;
      const lead=clamp((.65-gap)/.35,0,1)*clamp((gap+.28)/.16,0,1);
      const inAir=clamp((z-.04)/.045,0,1);
      const forward=lead*inAir*.35;
      angles[k]-=h+forward;angles[k+3]+=1.85*h;angles[k+4]+=-.85*h+.6*forward;
      if(hop){
        angles[k]-=.33*push;
        angles[k+4]+=.27*push+.10*jump-.31*lead*inAir*clamp((.09-t)/.07,0,1);
      }
    }
    return true;
  }
  snapshot(){
    if(!this.active&&!this.tug&&!this.pull)return null;
    const d=this.g.live,t=this.tug,n=t?rootQ(t.player):0,p=this.pull;
    return {items:this.items.filter(o=>o.active).map(o=>({kind:o.kind,serial:o.serial,q:Array.from(d.qpos.subarray(o.q,o.q+7))})),
      pull:p?{kind:p.kind,x:p.x,y:p.y,from:Array.from(d.qpos.subarray(p.n,p.n+3)),force:hypot(p.fx,p.fy)}:null,
      responses:this.responses.slice(),tug:t?{player:t.player,x:t.x,y:t.y,from:Array.from(d.qpos.subarray(n,n+3)),force:hypot(t.fx,t.fy)}:null};
  }
}
