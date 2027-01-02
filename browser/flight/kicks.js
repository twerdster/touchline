// Experimental motor planner. It borrows Strikes' copied mjData, gait prediction,
// contact geometry and jet model, leaving production and baseline searches alone.
import {predict} from '../src/tactics.js';

const {abs, min, max, cos, sin, atan2, hypot, sqrt} = Math;
const clamp = (x,a,b) => max(a,min(b,x));
const DT=.02;
const smooth=x=>x<=0?0:x>=1?1:x*x*(3-2*x);
const bell=(t,c,left,right)=>smooth(1-abs(t-c)/(t<c?left:right));

// Every envelope has zero value and slope at the start and end. A late decision
// gets a shorter, weaker swing rather than snapping to a half-completed pose.
export function blendKick(m, angles, now) {
  const t=now-m.hit, age=now-m.start;
  if(age<=0 || t>=.21)return;
  const cut=smooth(age/.065)*smooth((.21-t)/.09);
  const j=m.side===1?0:6;
  const chip=m.kind==='chip', poke=m.kind==='tackle';
  const load=bell(t,-.116,.085,.075);
  const reach=bell(t,-.021,poke?.094:.119,poke?.115:.14);
  const sweep=bell(t,-.007,.178,.189);
  const follow=bell(t,.046,.088,.16);
  const p=m.power*cut;
  const x=p*(reach-(poke?.12:.34)*load);
  const lift=p*(chip?.013:poke?.015:.023)*sweep;
  const lateral=m.lateral*cut*sweep;
  // First fold the knee, then extend and let the hip follow through. For a
  // chip, keep the toe below the centre until the ankle rolls up through it.
  angles[j+1] += lateral;
  angles[j+2] += .72*lateral;
  if(chip){
    // Flex the knee to release the loaded sole before the instep swings
    // forwards. The opposite leg supports the body through the plant.
    const tuck=bell(t,-.106,.09,.085);
    const a=p/1.63;
    const low=m.profile==='low', mid=m.profile==='mid';
    angles[j]-=a*((low?.865:mid?.855:.93)*tuck+(low?.935:mid?.86:.866)*reach);
    angles[j+3]+=a*((low?.94:mid?.89:1)*tuck-(low?.32:mid?.28:.402)*reach+.051*follow);
    angles[j+4]+=a*((low?.25:mid?.235:.065)*tuck+(low?.56:mid?.42:.218)*reach+(low?-.24:mid?-.165:.027)*follow);
    angles[9-j]-=(low?.125:.065)*a*(tuck+reach);
  }else{
    angles[j]-=.211*x+lift+.037*p*follow;
    angles[j+3]+=p*((poke?.065:.154)*load-.15*reach+.085*follow)+1.6*lift;
    angles[j+4]+=.228*x-lift-.041*p*follow;
  }
  // Shoulder counter-swing and waist turn balance the striking leg.
  const turn=m.side*(x+.23*p*follow)*(poke?.72:1);
  angles[12]+=.062*turn;
  angles[15]+=.198*turn;angles[22]-=.198*turn;
  angles[16]+=.058*p*sweep;angles[23]-=.058*p*sweep;
}

const drives=[['drive',.8,0,-.02],['drive',1.28,0,0],['drive',1.43,-.074,0],['drive',1.43,.074,0]];
const straight=drives.concat([['drive',1.58,0,.03],['drive',1.06,0,.05]]);
// Keep the original six counterfactual trials. A receiver needs a softer
// contact than a shot from midfield and has no bonus for crossing the line.
const passes=[['pass',.36,0,-.02],['pass',.70,0,0],['pass',1.04,-.077,0],
              ['pass',1.04,.077,0],['pass',1.3,0,.024],['pass',.64,0,.05]];
const longDrives=[['drive',1.16,0,-.02],['drive',1.52,0,0],['drive',1.62,-.076,0],
                  ['drive',1.62,.076,0],['drive',1.76,0,.03],['drive',1.44,0,.05]];
const loft=drives.slice(0,2).concat([
  ['chip',1.4,0,-.021,'mid'],['chip',1.63,0,0,'regular'],
  ['chip',1.63,0,0,'mid'],['chip',1.4,0,-.021,'low']]);
const tackle=[['tackle',.81,0,-.026],['tackle',1.21,0,-.01],
              ['tackle',1.22,-.086,-.012],['tackle',1.22,.086,-.012],
              ['drive',1.27,0,.022],['drive',1.5,0,.046]];

const square=(p,j,a)=>(p[j]-a[0])**2+(p[j+1]-a[1])**2+(p[j+2]-a[2])**2;

function evaluate(d,s,near,m) {
  const q=d.qpos,v=d.qvel;
  const vx=v[70],vy=v[71],vz=v[72],z=q[74];
  const forward=vx*s.ax+vy*s.ay;
  const cross=abs(s.ax*vy-s.ay*vx);
  const tilt=q[s.q0+4]**2+q[s.q0+5]**2;
  const power=m?.power||0;
  let result=forward-.86*cross-3*sqrt(near)-5.9*tilt-.045*power*power;
  if(s.passSpeed){
    if(s.meet){
      // Predict the closest approach to the receiver's stride. A strong
      // pass which flies past a teammate is worse than a slower, clean one.
      const dx=s.tx-q[72],dy=s.ty-q[73];
      const speed2=vx*vx+vy*vy;
      const dt=clamp((dx*vx+dy*vy)/max(.05,speed2),0,1.5);
      const miss=hypot(dx-vx*dt,dy-vy*dt);
      const controlled=clamp(forward/.95,0,1);
      return -.93*abs(forward-s.passSpeed)-.77*cross-.78*max(0,vz-.72)
        -1.6*sqrt(near)-5.9*tilt-.04*power*power+.19*min(forward,s.passSpeed)
        +controlled*(1.35-1.8*min(1.7,miss));
    }
    const crossMiss=abs((q[72]-s.tx)*s.ay-(q[73]-s.ty)*s.ax);
    return -1.2*abs(forward-s.passSpeed)-1.45*cross-.85*max(0,vz-.75)-crossMiss
      -2*sqrt(near)-5.9*tilt-.04*power*power+.16*min(forward,s.passSpeed);
  }
  if(s.escape){
    // Reward distance gained away from the board in each real trial.
    const distance=min(7.65-abs(q[72]),5.25-abs(q[73]));
    return result+2.8*min(.75,distance);
  }
  // The same ballistic height test applies to nominal and skill rollouts.
  // A low trajectory can bounce, whereas a ball above the crossbar misses.
  const goalTime=(s.sign*7.5-q[72])/vx;
  const toGoal=goalTime>0 && goalTime<3 && s.sign*vx>.35;
  if(toGoal){
    // A fast miss used to beat a slower finish. Estimate the whole ball
    // crossing the line, with one radius of clearance to post and bar.
    // Value accuracy once the ball has enough pace to roll all the way.
    const wide=abs(q[73]+goalTime*vy);
    const h=z+goalTime*vz-.5*s.g*goalTime*goalTime;
    if(wide<1.24 && h>1.59)result-=min(4,1.4+2*(h-1.59));
    else if(s.shooting||s.sign*vx>1.55){
      const pace=hypot(vx,vy);
      // Rolling deceleration is 0.43 m/s², as in predict().
      const reach=clamp((pace-2*.43*goalTime)/.85,0,1);
      const margin=min(1.24-wide,1.59-h);
      const firm=s.g>5&&s.shooting&&!s.blocked;
      if(s.rangeShot){
        // A slow, well-aimed ball from distance can stop short. Reward
        // kinetic energy left at the line after a complete rolling approach.
        const remaining=pace*pace-2*.43*pace*goalTime;
        result+=margin>0?clamp(remaining/13,-2,2):-1.35;
      }else result-=(firm?.96:.72)*max(0,forward-(firm?3.1:4.2));
      result+=reach*clamp(.94+margin*1.6,-.85,1.75)*(firm?4.5:2.65);
    }
  }
  if(m?.kind==='chip'){
    // Require the trial to produce a forward, rising ball; don't reward the
    // player's foot rising above a stationary ball or an existing rebound.
    const apex=z+max(vz,0)**2/(2*s.g);
    if(forward<.85 || vz<.23 || apex<.245 || apex>2.2 ||
       vz<s.vz+.20 || near>.235**2 || cross>forward*.72)return -Infinity;
    const clearanceTime=clamp(s.blockDistance/max(forward,.4),0,.78);
    const h=z+clearanceTime*vz-.5*s.g*clearanceTime**2;
    result+=s.blocked ? 1.55*clamp((h-.16)/.48,0,1) : .18;
    result-=.28*max(0,apex-1.17);
  }
  if(m?.kind==='tackle'){
    // Win possession by taking pace off an incoming ball or by diverting it.
    const changed=hypot(vx-s.vx,vy-s.vy);
    if(changed>.25 && near<.245**2 && forward>s.incoming+.12)
      result+=.38+.22*clamp(-s.incoming,0,2);
  }
  return result;
}

async function chooseKick(i,gait,window,steering,nominal) {
  const {d,skillGame:game}=this;
  const now=d.time;
  if(this.swings[i]){
    if(now<this.swings[i].hit+.21)return;
    this.swings[i]=null;
  }
  if(steering.obstacle||steering.jump||steering.dive||(steering.wall&&steering.wall!=='escape')||now+1e-8<this.recheck[i])return;
  const passing=steering.pass,rangeShot=!passing&&steering.rangeShot;
  const escape=steering.wall==='escape',shooting=escape||!!passing||steering.intent==='shoot';
  this.recheck[i]=now+(shooting?.04:.06);
  const q0=gait.player.q0,q=d.qpos,v=d.qvel;
  const ball=[q[72],q[73]],speed=[v[70],v[71]];
  const dx=ball[0]-q[q0],dy=ball[1]-q[q0+1];
  const rx=steering.filtered[0]-speed[0],ry=steering.filtered[1]-speed[1];
  const eta=clamp((dx*rx+dy*ry)/(rx*rx+ry*ry+1e-6),0,.22);
  if(hypot(dx-rx*eta,dy-ry*eta)>.66)return;
  // Stagger simultaneous searches on every device. The second player can
  // react to the updated contact state one control tick later.
  if(now===this.lastSearch){
    this.priority=i;this.recheck[i]=now+DT;return;
  }
  this.lastSearch=now;
  // One search already looks 220 ms ahead. In team games, space out
  // repeated previews by five ticks while the body tracker keeps running.
  const quick=game.size===3||game.size===2&&!passing;
  if(quick)this.recheck[i]=now+.1-1e-6;
  const x=steering.aim[0]-ball[0],y=steering.aim[1]-ball[1];
  const len=max(1e-8,hypot(x,y)),ax=x/len,ay=y/len;
  const w0=q[q0+3],x0=q[q0+4],y0=q[q0+5],z0=q[q0+6];
  const yaw=atan2(2*(w0*z0+x0*y0),1-2*(y0*y0+z0*z0));
  let nearestRival=Infinity,ox,oy;
  for(let j=1-i%2;j<game.gait.length;j+=2){
    const other=game.gait[j].player.q0,rx=q[other]-ball[0],ry=q[other+1]-ball[1];
    const distance=rx*rx+ry*ry;
    if(distance<nearestRival){nearestRival=distance;ox=rx;oy=ry}
  }
  const along=ax*ox+ay*oy, across=abs(ax*oy-ay*ox);
  const blocked=along>.32 && along<min(3.2,len) && across<.65;
  const contest=(game.squad?.attacker??game.brain.attacker)!==i &&
    (steering.challenge || hypot(ox,oy)<1.55 || speed[0]*ax+speed[1]*ay<-.3);
  const g=game.lunar?1.62:9.81;
  // Keep the six-trial budget. Use lateral and timing variations on an
  // open lane, reserving the four lofted alternatives for a real blocker.
  const menu=passing?passes:rangeShot?longDrives:escape?straight:contest?tackle:q[74]<.185 && len>1.0 && blocked?loft:straight;
  const context={q0,ax,ay,escape,shooting,sign:1-2*(i%2),g,blocked,blockDistance:along,
    meet:passing&&!passing.opening,passSpeed:passing?clamp(passing.speed??1.8+.44*len,1,6):0,rangeShot,tx:steering.aim[0],ty:steering.aim[1],
    vx:v[70],vy:v[71],vz:v[72],incoming:v[70]*ax+v[71]*ay};
  const local=game.preview?.begin(game,i,false);
  const plan=local||this,index=local?i%2:i;
  const {trial,feet,controls,toes}=plan;
  if(local)context.q0=index*36;
  await plan.forecast(index,local?game.gait[index]:gait,window,nominal,gait);
  this.searches++;
  let gap=Infinity,foot,tau,toe,lateral;
  for(let k=2;k<feet.length;k++){
    const t=(k+1)*DT,future=predict(ball,speed,t);
    const z=max(.11,q[74]+v[72]*t-.5*g*t*t);
    const target=[future[0]-.136*ax,future[1]-.136*ay,z-(menu===loft?.048:.025)];
    for(let j=0;j<=3;j+=3){
      const tip=feet[k],prev=feet[k-1];
      const approach=(tip[j]-prev[j])*ax+(tip[j+1]-prev[j+1])*ay;
      const cost=sqrt(square(tip,j,target))+max(0,.003-approach)+.05*t;
      if(cost<gap){
        gap=cost;foot=j;tau=t;toe=target;
        lateral=clamp((-(target[0]-tip[j])*sin(yaw)+(target[1]-tip[j+1])*cos(yaw))/.56,-.18,.18);
      }
    }
  }
  if(gap>(shooting?.28:.238))return;
  let nearest=Infinity;
  for(const tip of feet)nearest=min(nearest,square(tip,foot,toe));
  const baseline=evaluate(trial,context,nearest,null);
  this.rollouts++;
  let best=baseline,winner=null,bias;
  const side=foot===0?1:-1,offset=toes[2*index+(side<0?1:0)];
  // A trial advances four or six bodies at 200 Hz. Compare the unmodified
  // step with a straight and an off-axis strike in crowded games. Retain
  // all six timings for two-a-side passes and the original duel.
  const trials=quick?[menu[1],menu[2+(game.tick+i)%2]]:menu;
  for(const [kind,power,correction,shift,profile] of trials){
    const motion={side,kind,profile,start:now,hit:now+max(kind==='chip'?.18+shift:.064,tau+shift),power,
                  lateral:clamp(lateral+correction,-.23,.23),toe};
    plan.copyTrial();
    nearest=local?square(feet[0],foot,toe):Infinity;
    for(let k=local?1:0;k<controls.length;k++){
      this.angles.set(controls[k]);
      blendKick(motion,this.angles,trial.time);
      (local?plan.forks[index]:gait).apply(trial.ctrl,this.angles);
      plan.stepTrial();
      nearest=min(nearest,square(trial.geom_xpos,offset,toe));
    }
    const value=evaluate(trial,context,nearest,motion);
    this.rollouts++;
    if(value>best){best=value;winner=motion;bias=correction}
  }
  if(winner && best>baseline+.035){
    // The solver can round the same foot placement slightly differently
    // with fewer contacts. Refine only the chosen strike against the whole
    // team before sending its lateral target to the live robot.
    if(local){
      await this.forecast(i,gait,window,nominal);
      const tip=this.feet[Math.round(tau/DT)-1];
      const err=-(toe[0]-tip[foot])*sin(yaw)+(toe[1]-tip[foot+1])*cos(yaw);
      winner.lateral=clamp(clamp(err/.56,-.18,.18)+bias,-.23,.23);
    }
    this.swings[i]=winner;
    this.kicks++;
    if(passing){
      winner.receiver=passing.receiver;
      winner.aim=steering.aim.slice();
      winner.probability=passing.probability;
      winner.opening=passing.opening;
      winner.returned=passing.returned;
    }
    if(rangeShot)winner.longRange=true;
    game.kickEvents.push({t:game.tick/50,player:i,kind:winner.kind,hit:game.tick/50+winner.hit-now,
      ...(passing?{receiver:passing.receiver,passTarget:steering.aim.slice()}:{}),
      ...(rangeShot?{longRange:true,range:rangeShot,shotTarget:steering.aim.slice()}:{}),
      role:(game.squad?.attacker??game.brain.attacker)===i?'attack':'defend',side:winner.side});
  }
}

function applyKick(i,angles) {
  const motion=this.swings[i];
  if(!motion)return null;
  blendKick(motion,angles,this.d.time);
  return this.d.time<motion.hit+.03?'strike':'recover';
}

// Install immediately after Match.setup and before any adapter wraps apply().
export function installKicks(game) {
  if(game.play===0||!game.kickEvents)game.kickEvents=[];
  Object.assign(game.strikes,{skillGame:game,choose:chooseKick,apply:applyKick});
}
