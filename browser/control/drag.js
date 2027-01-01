// A sole roll is a sustained tangential contact, unlike an instep strike.
// These knots express motor position targets (radians), never body poses.
// Time, hip pitch/roll/yaw, knee flexion, ankle pitch/roll. The other leg
// takes the load first, then the sole clears the crown and sweeps back.
const path=[
  [0,   -.10,.15,   0, .18,-.20,-.24],
  [.16, -.10,.13,   0, .20,-.20,-.18],
  [.25,-2.50,.22,   0,2.32,-.63,-.18],
  [.34,-2.44,.31,-.10,1.94,-.19,-.18],
  [.40,-1.74,.19,-.16,1.42,-.13,-.18],
  [.45,-1.30,.15,-.18,1.10,   0,-.18],
  [.57, -.55,.11,-.08,1.32,-.67,-.18],
  [.68, -.44,.03,   0,1.30,-.70,-.18],
  [.80,  .06,.09,   0, .30,-.20,-.18]
];
const {abs,hypot,sin,cos,atan2,min,max}=Math;
const clamp=x=>max(0,min(1,x));
const ease=x=>{x=clamp(x);return x*x*(3-2*x)};

export function dragPose(a,home,m,t){
  const j=m.side===1?0:6,support=6-j;
  let k=0;
  while(k<path.length-2 && t>path[k+1][0])k++;
  const lo=path[k],hi=path[k+1],w=ease((t-lo[0])/(hi[0]-lo[0]));
  // On a moving approach the stance leg has less time to support the
  // body. Give balance control back progressively as the ball rolls free.
  const release=m.lunar ? .72 : (m.moving ? .62 : .82);
  const fade=m.lunar ? (m.jet ? .14 : .35) : (m.moving ? .35 : .20);
  const blend=1-ease((t-release)/fade);
  const plant=[-.1,.2-.3*clamp((t-.16)/.08),0,.2,.06,-.21];
  // Less impulse is needed for clearance on the Moon. Flex the standing
  // hip to counter the reaction torque with or without landing assistance.
  if(m.lunar){
    plant[0]-=.75*clamp((t-.30)/.12);
    plant[1]=.4*plant[1]+.15;
  }
  for(let p=0;p<6;p++){
    const sign=p===1||p===2||p===5?m.side:1;
    let v=lo[p+1]+(hi[p+1]-lo[p+1])*w;
    if(m.lunar){
      if(p===0)v=-.1+.8*(v+.1);
      if(p===1)v=.4*v-.09;
      if(p===3)v=.30+.8*(v-.30);
    }
    a[j+p]+=blend*(sign*v-a[j+p]);
    a[support+p]+=blend*(sign*plant[p]-a[support+p]);
  }
  for(let p=12;p<29;p++)a[p]+=blend*(home[p+7]-a[p]);
}

// Read the solver's active foot-ball constraints, including low-impulse
// rolling contacts that would not appear in the normal kick log.
export function soleContact(model,d,toe){
  const ids=model.geom_bodyid,contacts=d.contact;
  let height=0;
  try{
    for(let k=0;k<contacts.size();k++){
      const c=contacts.get(k);
      try{
        const u=ids[c.geom1],v=ids[c.geom2];
        // Each exported toe is preceded by the seven collision pads of
        // its own outsole. Reject the instep, toe cap and shin.
        const pad=u===61?c.geom2:v===61?c.geom1:-1;
        if(c.efc_address>=0 && pad>=toe-7 && pad<toe)
          height=max(height,c.pos[2]-d.qpos[74]);
      }finally{c.delete()}
    }
  }finally{contacts.delete()}
  return height;
}

export function option(g){
  const i=g.brain.attacker,n=36*i,o=36-n,r=35*i,a=g.decision[i];
  const {qpos:q,qvel:v}=g.live;
  if(g.direction||g.assists.some(Boolean)||a.wall||a.dive||g.strikes.swings[i]||
     q[74]>.135||hypot(v[70],v[71])>.75||abs(v[72])>.48||
     q[n+2]<.66||q[n+2]>.85||hypot(q[n+4],q[n+5])>.19||
     hypot(v[r],v[r+1])>1.42||abs(v[r+2])>.63)return;
  const dx=q[72]-q[n],dy=q[73]-q[n+1],ox=q[o]-q[72],oy=q[o+1]-q[73];
  const gap=hypot(ox,oy);
  if(gap<.36||gap>1.48||hypot(dx,dy)>.58||abs(q[72])>6.35||abs(q[73])>4.55)return;
  const yaw=atan2(2*(q[n+3]*q[n+6]+q[n+4]*q[n+5]),1-2*(q[n+5]**2+q[n+6]**2));
  const x=cos(yaw),y=sin(yaw),ahead=x*dx+y*dy,lateral=x*dy-y*dx;
  if(ahead<.205||ahead>.53||abs(lateral)>.255||ox*x+oy*y<.38*gap)return;
  // Prefer an open shooting lane. A defender closing directly along the
  // line of the shot is the exception.
  const goal=(1-2*i)*7.5-q[72],range=hypot(goal,q[73]);
  if(range<2.2 || (range<5.4 && (goal*ox-q[73]*oy<=0||abs(goal*oy+q[73]*ox)>.48*range)))return;
  const closing=-(v[35-r]*ox+v[36-r]*oy)/gap;
  if(gap-.43*max(0,closing)<.30)return;
  const side=lateral>=0?1:-1;
  const moving=hypot(v[r],v[r+1])>.08||hypot(q[n+4],q[n+5])>.025;
  return {i,n,x,y,side,moving,toe:g.pitch.toes[2*i+(side===1?0:1)],tick:g.tick,bx:q[72],by:q[73],lunar:g.lunar,jet:g.lunar&&g.boosters};
}

const distance=(m,q)=>m.x*(m.bx-q[72])+m.y*(m.by-q[73]);

export class Drag{
  constructor(g){this.g=g;this.events=[];this.trials=0;this.reset()}
  reset(){this.m=null;this.next=0}
  cancel(i){
    if(this.m?.i===i){this.m=null;this.next=this.g.tick+25}
  }
  check(m){
    // Reuse the strike solver's second mjData. No extra network inference,
    // policy history edits, live impulses, or player/ball teleports.
    const g=this.g,s=g.strikes,{trial:d,angles}=s,q=d.qpos;
    s.assists=g.assists;
    s.copyTrial();
    let touches=0;
    for(let k=0;k<45;k++){
      dragPose(angles,g.cfg.qpos,m,k/50);
      g.gait[m.i].apply(d.ctrl,angles);
      s.stepTrial();
      if(q[m.n+2]<.63||hypot(q[m.n+4],q[m.n+5])>.34)return false;
      if(k>=19&&k<=40&&soleContact(g.model,d,m.toe)>.058)touches++;
      if(k===37&&touches<2)return false;
    }
    return touches>=2&&distance(m,q)>.095&&hypot(q[72]-q[m.n],q[73]-q[m.n+1])<.88;
  }
  plan(){
    const g=this.g;
    if(!this.m&&g.tick>=this.next){
      const m=option(g);
      if(!m)return;
      this.next=g.tick+9;
      this.trials++;
      if(!this.check(m))return;
      g.cancelStrike(m.i);g.brain.clearShot();
      this.m=m;this.next=g.tick+130;
      this.events.push({t:g.tick/50,player:m.i,side:m.side,peak:0,loaded:0,retreat:0});
    }
    const m=this.m;
    if(!m)return;
    const q=g.live.qpos,a=g.decision[m.i],age=g.tick-m.tick;
    const event=this.events.at(-1);
    if(g.direction||g.assists[m.i]||a.wall||age>=51||
       (age<25&&hypot(q[72]-m.bx,q[73]-m.by)>.26)){
      this.m=null;return;
    }
    if(age>=18&&age<46){
      const h=soleContact(g.model,g.live,m.toe);
      event.peak=max(event.peak,h);
      if(h>.058)event.loaded++;
    }
    if(event.loaded)event.retreat=max(event.retreat,distance(m,q));
    a.vel=[0,0];a.face=[m.x,m.y];a.intent='drag-back';a.drag=true;
  }
  pose(i,angles){
    dragPose(angles,this.g.cfg.qpos,this.m,(this.g.tick-this.m.tick)/50);
    return 'drag-back';
  }
}
