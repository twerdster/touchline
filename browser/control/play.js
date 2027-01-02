// Possession uses the same inertial state, role assignment, gait history and
// copied-model motor trials as a shot. It can only request motion and aim.
import {predict,shootingLane} from '../src/tactics.js';
import fitted from './touch-fit.json' with {type:'json'};
// Pace, lead distance, separation cost, lateral cost and boot offset.
export const touchParameters=fitted;
import {blendKick} from '../flight/kicks.js';
const {min,max,abs,hypot,cos,sin,atan2}=Math;
const clamp=(x,a,b)=>min(b,max(a,x));
const unit=(x,y)=>{const n=max(1e-8,hypot(x,y));return [x/n,y/n]};
const dist=(a,b)=>hypot(a[0]-b[0],a[1]-b[1]);
const add=(a,s,b)=>[a[0]+s*b[0],a[1]+s*b[1]];
const mix=(a,b,k)=>[a[0]+k*(b[0]-a[0]),a[1]+k*(b[1]-a[1])];
const vec=(a,b)=>unit(b[0]-a[0],b[1]-a[1]);
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1];
const delta=(a,b)=>[a[0]-b[0],a[1]-b[1]];
const bounds=p=>[clamp(p[0],-7.15,7.15),clamp(p[1],-4.74,4.74)];
function steer(a,p,dest,limit,blend){
 const target=bounds(dest),len=dist(target,p);
 const heading=vec(p,target),command=min(limit,2.8*len);
 a.vel=mix(a.vel,[command*heading[0],command*heading[1]],blend)
}

// Check space both en route and at the next receiving point. A lane that
// reaches the board or lets the opponent get there first scores poorly.
export function carryLane(i,b,p,o,ov,prev){
 const s=1-2*i,goal=[s*7.5,0],axis=vec(b,goal),future=add(o,.38,ov);
 let best;
 for(const turn of [0,.36,-.36,.69,-.69,.98,-.98]){
  const ray=[axis[0]*cos(turn)-axis[1]*sin(turn),axis[1]*cos(turn)+axis[0]*sin(turn)];
  const pt=add(b,1.02,ray);
  const foot=add(b,clamp(dot(delta(future,b),ray),0,1.2),ray);
  const room=min(dist(future,foot),dist(o,pt));
  const field=min(4.88-abs(pt[1]),7.32-abs(pt[0]));
  const score=1.48*min(room,1.32)+.71*dot(ray,axis)+.36*dot(ray,vec(p,b))
    +.37*min(.6,field)-3.2*max(0,.23-field)+.32*(prev?dot(ray,prev):0);
  if(!best||score>best.score)best={ray,turn,score,room};
 }
 return best;
}
// Hip/knee amplitude, lateral adjustment, and timing relative to predicted
// contact. The last control pulls back for an incoming ball.
const touches=[
 [.18,0,-.025],[.39,0,.01],[.63,0,-.01],[.38,.073,0],[.38,-.073,0],[-.16,0,-.015]
];
// Value a ball the same player can reach again after a touch. The free-running forecast competes
// with six motor sequences. Do not outrun the next step or launch over the toe.
function carryValue(d,n,a,nearest,forwardBefore){
 const q=d.qpos,v=d.qvel,r=a.carry.ray,i=n/36;
 const u=v[70]*r[0]+v[71]*r[1],side=abs(v[70]*r[1]-v[71]*r[0]);
 const player=[q[n]+.23*v[35*i],q[n+1]+.23*v[35*i+1]];
 const pt=predict([q[72],q[73]],[v[70],v[71]],.23);
 const lead=dot(delta(pt,player),r);
 const separation=abs(lead-fitted[1])+max(0,dist(pt,player)-.67)*1.85;
 const danger=max(0,.55-hypot(pt[0]-q[36-n],pt[1]-q[37-n]));
 const height=max(0,q[74]-.16)+.14*max(0,v[72]-.25);
 return 1.75*min(.72,max(0,u))-.8*abs(u-a.carry.speed)-fitted[3]*side-fitted[2]*separation-1.6*danger
  -1.85*nearest-6*(q[n+4]**2+q[n+5]**2)-4*height-1.4*max(0,abs(pt[1])-4.75)
  -.12*max(0,forwardBefore-u);
}
async function chooseCarry(i,gait,window,a,nominal){
 const {d,skillGame:g}=this;
 const now=d.time;
 if(now+1e-8<this.recheck[i])return;
 this.recheck[i]=now+.06;
 const n=i*36,q=d.qpos,v=d.qvel,b=[q[72],q[73]],u=[v[70],v[71]],r=a.carry.ray;
 if(dist(b,[q[n],q[n+1]])>.91||q[74]>.25)return;
 if(this.lastSearch===now){this.priority=i;this.recheck[i]=now+.02;return}
 this.lastSearch=now;
 const local=g.preview?.begin(g,i,true),plan=local||this;
 const {trial,feet,controls,toes}=plan;
 await plan.forecast(i,gait,window,nominal);
 this.searches++;
 let gap=Infinity,offset,tau,target;
 for(let k=1;k<feet.length;k++){
  const t=(k+1)*.02,spot=add(predict(b,u,t),-.129,r),z=.082;
  for(const j of [0,3]){
   const p=feet[k],cost=hypot(p[j]-spot[0],p[j+1]-spot[1],p[j+2]-z)+.04*t;
   if(cost<gap){gap=cost;offset=j;tau=t;target=[...spot,z]}
  }
 }
 if(gap>.233)return;
 const side=offset===0?1:-1;
 const draft=dot(r,u);
 // Use exactly the same foot-to-target distance for the free gait. The
 // timing preference above only picks an interception point and support leg.
 let nearestFree=Infinity;
 for(const p of feet)nearestFree=min(nearestFree,hypot(p[offset]-target[0],p[offset+1]-target[1],p[offset+2]-target[2]));
 let best=carryValue(trial,n,a,nearestFree,draft),winner=null;
 const initial=best;this.rollouts++;
 const face=atan2(2*(q[n+3]*q[n+6]+q[n+4]*q[n+5]),1-2*(q[n+5]**2+q[n+6]**2));
 const steer=clamp((cos(face)*r[1]-sin(face)*r[0])*.145,-.12,.12);
 for(const [power,lateral,delay] of touches){
  const m={start:now,hit:now+max(.064,tau+delay),kind:'dribble',side,power,lateral:steer+lateral,toe:target};
  plan.copyTrial();
  const f=feet[0];
  let nearest=local?hypot(f[offset]-target[0],f[offset+1]-target[1],f[offset+2]-target[2]):Infinity;
  const j=toes[2*i+(side<0?1:0)];
  for(let k=local?1:0;k<controls.length;k++){
   this.angles.set(controls[k]);blendKick(m,this.angles,trial.time);gait.apply(trial.ctrl,this.angles);plan.stepTrial();
   const p=trial.geom_xpos;
   nearest=min(nearest,hypot(p[j]-target[0],p[j+1]-target[1],p[j+2]-target[2]))
  }
  this.rollouts++;
  const value=carryValue(trial,n,a,nearest,draft)-.05*abs(power);
  if(value>best){best=value;winner=m}
 }
 if(winner&&best>initial+.035){
  this.swings[i]=winner;this.kicks++;
  g.kickEvents.push({t:g.tick/50,player:i,kind:'dribble',hit:g.tick/50+winner.hit-now,role:'attack',side})
 }
}
export class Play {
 constructor(game){
  this.g=game;this.decisions=[{},{}];this.events=[];
 }
 setup(){
  const strikes=this.g.strikes,original=strikes.choose;
  strikes.choose=function(i,gait,window,a,nominal){
   // A finished swing must not send the next dribble through the shot menu.
   if(this.swings[i]&&this.d.time>=this.swings[i].hit+.21)this.swings[i]=null;
   if(!a.carry||a.dive||this.swings[i])return original.call(this,i,gait,window,a,nominal);
   return chooseCarry.call(this,i,gait,window,a,nominal)
  };
  this.reset()
 }
 reset(){this.afterImpact=this.g.ballImpacts?.length||0;this.memory=[null,null];this.last=['',''];this.owner=-1}
 mode(i,label){
  this.decisions[i][label]=(this.decisions[i][label]||0)+1;
  if(this.last[i]!==label){
   this.last[i]=label;this.events.push({player:i,t:this.g.tick/50,mode:label})
  }
 }
 plan(){
  const g=this.g,q=g.live.qpos,v=g.live.qvel;
  if(this.placements!==g.placements||this.returns!==g.returns||this.lunar!==g.lunar){
   this.reset();this.placements=g.placements;this.returns=g.returns;this.lunar=g.lunar;
  }
  if(g.direction)return;
  const b=[q[72],q[73]],u=[v[70],v[71]],speed=hypot(...u),brain=g.brain;
  if(this.owner!==brain.attacker){
   this.memory=[null,null];this.owner=brain.attacker;
  }
  for(let i=0;i<2;i++){
   const j=36*i,p=[q[j],q[j+1]],o=[q[36-j],q[37-j]],ov=brain.filtered[1-i],a=g.decision[i];
   const s=1-2*i,d=dist(b,p),od=dist(o,b),gap=dist(p,o);
   if(a.wall){this.memory[i]=null;this.mode(i,a.intent);continue}
   if(g.assists[i]||['release','separate','run-up','unpin','make room'].includes(a.intent)||gap<.68){
    this.mode(i,'reset');continue
   }
   // In the possession experiment, follow the last controlled impact to a
   // second receiving spot. Stale contacts cannot survive a placement/reset.
   const chase=!!g.opt?.follow;
   const last=chase&&g.ballImpacts.length>this.afterImpact?g.ballImpacts.at(-1):null;
   const repeat=last&&last.player===i&&last.play===g.play&&g.tick*.02-last.t<1.12&&d<1.65&&od>d+.28;
   if(i!==brain.attacker){
    // Preserve fast goal-line forecasts and committed tackles. Step out
    // early only for a genuinely exposed ball or a heavy touch.
    if(q[74]>.37||speed>3.1||d<(chase?1.18:.76)||d>4.65){this.mode(i,'intercept');continue}
    const spot=predict(b,u,clamp((d-.32)/2.75,.09,.52));
    const axis=vec(spot,[-7.5*s,0]);
    const behind=dot(delta(p,spot),axis)<-.06;
    const loose=d+.22<od||od>1.1&&speed>.62;
    const pressure=!behind&&(loose||!chase&&d<1.6&&od>.67);
    const depth=behind?1.12:pressure?.12:clamp(.24*dist(spot,[-7.5*s,0]),.48,1.04);
    const dest=add(spot,depth,axis);
    if(behind){
     const wing=p[1]>b[1]?1:-1;
     dest[1]+=.46*wing;
    }else if(!pressure)dest[1]+=clamp(.18*ov[1],-.23,.23);
    steer(a,p,dest,pressure?2.72:2.35,behind?.65:pressure?.42:.27);
    this.mode(i,behind?'recover':pressure?'press':'screen');continue
   }
   if(q[74]>.28||d>1.92||speed>(repeat?3.15:2.55)||a.intent==='turn'||g.assists[1-i]){
    this.mode(i,'pursue');continue
   }
   const goal=[7.5*s,0],range=dist(goal,b),lane=shootingLane(i,b,p,o,ov,brain.lane,brain.goalY);
   const open=lane.clearance>.48&&lane.alignment>.45;
   // Defer to the existing shot, pressure release and anti-stall logic.
   const stuck=brain.tick>145&&brain.tick-brain.lastMove>45;
   // The shot planner already checked the predicted contact point. Keep a
   // committed finish through its last step, including a return touch. A
   // defender well outside the lane should not force a dribble.
   const finish=a.intent==='shoot'&&(range<5.4||open&&range<6.8&&lane.alignment>.78);
   if(finish||stuck||range<2.15||od<.82||open&&range<5.4||s*u[0]<-1.5){
    if(finish&&open&&lane.alignment>.55&&d<1.55){
      // Leave the ball off the centreline so the inside of the approaching
      // boot, rather than the outside edge, can meet it. Redirect only some
      // of the commanded velocity to retain the planner’s braking limits.
      const ray=lane.ray,left=[-ray[1],ray[0]];
      const side=dot(delta(b,p),left)>=0?1:-1;
      const spot=predict(b,u,clamp((d-.31)/1.9,.04,.5));
      const through=add(add(spot,.18-.16*d,ray),-.10*side,left);
      const direction=vec(p,through);
      const speed=hypot(...a.vel);
      if(!g.lunar)a.face=unit(.78*ray[0]+.22*direction[0],.78*ray[1]+.22*direction[1]);
      a.vel=mix(a.vel,[speed*direction[0],speed*direction[1]],.38);
    }
    this.mode(i,a.intent==='shoot'?'shoot':'challenge');continue
   }
   if(s*(b[0]-p[0])<-.05){this.mode(i,'turn');continue}
   let mem=this.memory[i];
   if(!mem||g.tick>=mem.until||dist(mem.b,b)>.52){
     const chosen=carryLane(i,b,p,o,ov,mem?.ray);
     mem=this.memory[i]={...chosen,until:g.tick+11,b}
   }
   const r=mem.ray,underPressure=od<1.48;
   const next=predict(b,u,clamp((d-.30)/2.1,.05,.32));
   const side=(r[0]*(next[1]-p[1])-r[1]*(next[0]-p[0]))>=0?1:-1;
   const left=[-r[1],r[0]],shield=underPressure?clamp(dot(delta(o,b),left)*.21,-.14,.14):0;
   const body=add(add(next,d<.65?.17:-.05,r),-fitted[4]*side+shield,left);
   const speedTarget=fitted[0]*(repeat?clamp(1.32+.65*speed-.28*underPressure,1.1,2.2)
       :clamp(1.15+.39*speed-.29*underPressure,.9,1.86));
   steer(a,p,body,clamp(speedTarget+.96*(d-.35),.95,2.35),.81);
   const look=vec(p,next);
   a.face=unit(.49*r[0]+.51*look[0],.49*r[1]+.51*look[1]);
   a.aim=add(b,.95,r);a.intent='dribble';a.carry={ray:r,speed:speedTarget};
   brain.shotTarget=null;
   this.mode(i,underPressure?'shield':repeat?'follow':'carry')
  }
 }
 report(){return {decisions:this.decisions,events:this.events}}
}
