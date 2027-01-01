// Experimental defensive overlay. All motion goes through the existing 29 motors.
// Blue defends +X, Red defends -X. Local +Y is the robot's left.
const {min,max,abs,hypot,cos,sin,atan2,sign}=Math;
const clamp=(x,a,b)=>max(a,min(x,b));
const ease=t=>{t=clamp(t,0,1);return t*t*t*(10+t*(-15+6*t))};
const fresh=()=>({ready:0,chase:0,wait:0,v:null,face:null,dive:null,contest:false});
const yaw=(q,k)=>atan2(2*(q[k+3]*q[k+6]+q[k+4]*q[k+5]),1-2*(q[k+5]**2+q[k+6]**2));

// A straight flight test is enough for this last-chance reflex. Bounces and
// rail rebounds remain the job of the normal four-trajectory tactical planner.
export function saveWindow(i,q,v,lunar) {
 const n=36*i,own=2*i-1,x=own*q[n],speed=own*v[70];
 if(speed<1.45 || x<4.85 || x>7.42 || q[n+2]<.62 ||
    q[n+4]**2+q[n+5]**2>.082)return;
 const eta=(q[n]-q[72])/v[70],toGoal=(own*7.5-q[72])/v[70];
 if(eta<.15 || eta>.71 || toGoal<eta || toGoal>1.15)return;
 const gravity=lunar?1.62:9.81;
 const height=t=>q[74]+t*(v[72]-.5*gravity*t);
 if(abs(q[73]+v[71]*toGoal)>1.34 || height(toGoal)>1.70)return;
 const z=height(eta),facing=yaw(q,n);
 if(z<.25 || z>1.53 || own*cos(facing)>-.73)return;
 const dy=q[73]+eta*v[71]-q[n+1]-min(.25,eta)*v[35*i+1];
 if(abs(dy)<.32 || abs(dy)>min(.99,.54+.91*eta))return;
 return {eta,z,side:sign(dy*cos(facing)),dy};
}

export class Defense {
 constructor(game) {
  this.g=game;
  this.players=[fresh(),fresh()];
  this.events=[];this.dives=0;this.challenges=0;this.readyTicks=0;
 }
 event(i,type,details={}){
  this.events.push({t:this.g.tick/50,player:i,type,...details});
 }
 plan(){
  const g=this.g,q=g.live.qpos,v=g.live.qvel;
  if(this.play!==g.play || this.placements!==g.placements || this.returns!==g.returns){
   this.play=g.play;this.placements=g.placements;this.returns=g.returns;
   this.players=[fresh(),fresh()];
  }
  for(let i=0;i<2;i++){
   if(g.assists[i]||g.direction){ this.players[i]=fresh();continue }
   const p=this.players[i],a=g.decision[i],n=36*i;
   if(a.wall){
    // The setup foot needs working room. Never override it with a tackle.
    if(p.dive||p.ready||p.v)this.players[i]=fresh();
    continue;
   }
   if(p.dive && g.tick>=p.dive.end)p.dive=null;
   const save=!p.dive&&g.tick>=p.wait&&saveWindow(i,q,v,g.lunar);
   if(save){
    g.cancelStrike(i);
    const seconds=max(.70,save.eta+.34);
    p.dive={...save,start:g.tick,end:g.tick+Math.ceil(seconds*50)};
    p.wait=p.dive.end+30;
    g.strikes.recheck[i]=g.live.time+seconds;
    this.dives++;this.event(i,'dive',save);
   }
   const dx=q[72]-q[n],dy=q[73]-q[n+1],dist=hypot(dx,dy);
   const defender=g.brain.attacker!==i&&!p.dive&&a.intent!=='make room';
   const close=defender?(1-ease((dist-.46)/1.72)):0;
   // Anticipate the passing lane, then decelerate into a low, side-on stance.
   const near=defender&&q[74]<.40&&dist<.97&&
     hypot(q[n]-q[36-n],q[n+1]-q[37-n])>.59&&
     !['separate','turn','Recover'].includes(a.intent);
   const contest=near&&dist<.78;
   if(contest&&!p.contest&&g.tick>=(p.next||0)){
    this.challenges++;this.event(i,'tackle approach',{distance:dist});p.next=g.tick+24;
   }
   p.contest=contest;
   a.challenge=contest;a.dive=!!p.dive;
   p.ready+=.16*(close-p.ready);
   p.chase+=.20*(+near-p.chase);
   if(p.ready>.2)this.readyTicks++;
   let [vx,vy]=a.vel;
   let face=atan2(a.face[1],a.face[0]);
   if(near){
    const lead=clamp((dist-.14)/2.1,.04,.22);
    const x=dx+lead*v[70],y=dy+lead*v[71],gain=min(2.55,1.55/max(.01,hypot(x,y)));
    const mix=.35*p.chase;
    vx+=mix*(x*gain-vx);vy+=mix*(y*gain-vy);
    face=atan2(y,x);
   }
   if(p.dive){
    const t=(g.tick-p.dive.start)/50;
    vx=0;vy=sign(p.dive.dy)*1.16*(1-ease((t-p.dive.eta*.52)/.35));
    face=(i?Math.PI:0);
   }
   // Smooth a new tactical command in velocity space. The tracker continues
   // advancing gait phase and can still respond to impacts through feedback.
   if(p.v){
    const ax=vx-p.v[0],ay=vy-p.v[1],r=hypot(ax,ay);
    const cap=p.dive?.32:near?.29:defender?.20:.26;
    const f=min(1,cap/max(1e-8,r));
    vx=p.v[0]+ax*f;vy=p.v[1]+ay*f;
    face=p.face+clamp(atan2(sin(face-p.face),cos(face-p.face)),-.14,.14);
   }
   p.v=a.vel=[vx,vy];p.face=face;a.face=[cos(face),sin(face)];
  }
 }
 pose(i,a){
  const g=this.g,p=this.players[i];
  if(g.assists[i]||g.direction)return;
  if(p.dive)return divePose(a,p.dive,(g.tick-p.dive.start)/50);
  const w=p.ready;
  if(w<.002)return;
  // Keep the kick planner's leg geometry intact during the contact window.
  const brace=g.strikes.swings[i]?0:w;
  for(const side of [1,-1]){
   const l=side===1?0:6,b=side===1?15:22;
   a[l]-=.038*brace;a[l+3]+=.078*brace;a[l+4]-=.040*brace;
   a[b]-=.11*w;a[b+1]+=side*.16*w;a[b+3]-=.13*w;
  }
  a[14]+=.036*w;
 }
 report(){return {dives:this.dives,challenges:this.challenges,readyTicks:this.readyTicks,events:this.events}}
}

function divePose(a,d,t){
 const {side,eta,z}=d,lead=side===1?0:6,trail=6-lead;
 const load=ease(t/.12)*(1-ease((t-.12)/.14));
 // Blend from a compact lateral step to a committed push and trailing-leg
 // sweep as the shot approaches the edge of the standing reach envelope.
 const wide=ease((abs(d.dy)-.68)/.05);
 const drive=ease((t-(.015-.01*wide))/(.15-.06*wide))*(1-ease((t-eta)/.24));
 const reach=ease((t-.04)/min(.29,.66*eta))*(1-ease((t-eta-.025)/.29));
 const blend=(index,value,w)=>{a[index]+=w*(value-a[index])};
 a[lead]-=.18*load;a[lead+3]+=.35*load;a[lead+4]-=.17*load;
 // Load, push against the ground with the outside leg and tuck the other.
 blend(lead,-.54,drive);blend(lead+1,(.12-.35*wide)*side,drive);
 blend(lead+3,1.05,drive);blend(lead+4,-.34,drive);
 blend(trail,-.05,drive);blend(trail+1,(-.28+wide*(.05+.35*ease((t-.095)/.19)))*side,drive);
 blend(trail+2,0,drive);blend(lead+2,0,drive);blend(trail+3,.08,drive);blend(trail+4,.24,drive);
 blend(trail+5,.25*side,drive);
 blend(13,-side*.46,reach);blend(14,.13,reach);
 const arm=side===1?15:22,back=37-arm;
 blend(arm,-.24,reach);blend(arm+1,side*clamp(1.20+.31*wide+1.68*(z-.9),.51,2.22),reach);
 blend(arm+2,side*.10,reach);blend(arm+3,1.31,reach);
 blend(back,-.47,reach);blend(back+1,-side*.81,reach);blend(back+3,.21,reach);
 return 'dive';
}
