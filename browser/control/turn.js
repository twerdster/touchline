// Use measured momentum to catch a late change of direction on the next step.
// Commands affect only the existing gait reference and joint targets. In
// particular, neither foot nor the free pelvis is fixed to a world point.
import turnFit from './turn-fit.json' with {type:'json'};
// Reference yaw rate, pelvis brake, braking blend, free hip and torso yaw.
export const turnParameters=turnFit;
const {atan2,cos,hypot,max,min,sin}=Math;
const clamp=(x,a=0,b=1)=>max(a,min(b,x));
const smooth=x=>{x=clamp(x);return x*x*(3-2*x)};
const wrap=x=>atan2(sin(x),cos(x));

// The seven pads on each boot share a body. A floor constraint with no
// positive normal force, or a foot on the ball, cannot be the planted foot.
function load(g,i,m){
  const d=g.live,ids=g.model.geom_bodyid,cs=d.contact,F=d.efc_force;
  const left=ids[g.strikes.toes[2*i]/3],right=ids[g.strikes.toes[2*i+1]/3];
  m.left=m.right=0;
  try{
    for(let k=0;k<cs.size();k++){
      const c=cs.get(k),f=c.efc_address;
      const body=c.geom1===g.floor?ids[c.geom2]:c.geom2===g.floor?ids[c.geom1]:0;
      if(f>=0){
        if(body===left)m.left+=max(0,F[f]);
        if(body===right)m.right+=max(0,F[f]);
      }
      c.delete();
    }
  }finally{cs.delete()}
  const p=d.xpos;
  const forward=id=>(p[3*id]-d.qpos[m.q])*m.x+(p[3*id+1]-d.qpos[m.q+1])*m.y;
  const l=forward(left),r=forward(right);
  const weight=(g.lunar?4:12);
  const support=m.left>weight&&l>.01&&l>=r?1:m.right>weight&&r>.01?-1:0;
  if(!m.side){
    // Use the incoming swing leg, or a leading foot that already carries load.
    m.side=support||(m.left>weight?-1:m.right>weight?1:l>r?1:-1);
  }
  if(support){m.side=support;m.loaded=true}
  m.support=support;
  m.ahead=m.side===1?l:r;
}

export function plant(g,i,v,a){
  const gait=g.gait[i];
  let m=gait.plant;
  const q=gait.player?.q0;
  if(q==null||!g.pitch||!a.face||g.direction||a.wall||a.dive||a.drag||a.obstacle||a.jump||a.pass||
     g.strikes.swings[i]||g.lunar&&!g.boosters||
     ['release','separate','unpin','make room'].includes(a.intent)){
    gait.plant=null;return;
  }
  // Stronger cuts helped lunar jogs, but overshot at running speed.
  // In duels, keep the old straight-stop brake. Team defenders repeatedly
  // stop to switch markers, where the continuous step gave cleaner outlets.
  const speed=hypot(...v),wanted=hypot(...a.vel),now=g.tick;
  const prior=m?.prior??(g.turnBaseline||(!g.fitAllSpeeds&&(!g.squad&&wanted<.12||g.lunar&&speed>=1.36)));
  // Inside striking distance the two feet are already being sampled
  // against the ball. Never issue a second, conflicting reach command.
  if(hypot(g.live.qpos[q]-g.live.qpos[72],g.live.qpos[q+1]-g.live.qpos[73])<(prior ? .65:.51)){
    gait.plant=null;return;
  }
  if(m&&(m.tick!==now-1||m.lunar!==g.lunar))m=gait.plant=null;
  if(!m){
    if(speed<(prior ? (g.lunar?1.12:1.21):(g.lunar?.94:.86))||now<gait.nextPlant||gait.count<23||g.live.qpos[q+2]<.67)return;
    const x=v[0]/speed,y=v[1]/speed;
    const along=x*a.vel[0]+y*a.vel[1];
    // A defender easing into a screen still wants to move forward. Use
    // a plant only for a stop, a reversal or a sharp change of lane.
    if(wanted>.12&&along>(prior ? .17:.36)*wanted||cos(gait.heading)*x+sin(gait.heading)*y<.62)return;
    // In low gravity, release earlier on a full stop or near-reversal.
    // A sideways cut needs longer to transfer the load between feet.
    const short=g.lunar&&(wanted<.12||along<-.7*wanted);
    const gain=prior ? [3,.13,.7,.11,.075]:turnFit[g.lunar?'moon':'park'];
    m=gait.plant={gain,prior,start:now,x,y,speed,q,short,duration:short?24:31,
      lunar:g.lunar,stage:'reach',side:0,loaded:false};
    gait.nextPlant=now+40;
  }
  const k=now-m.start,forward=v[0]*m.x+v[1]*m.y;
  m.tick=now;
  if(k>=m.duration||forward<.16||k>3&&m.x*a.vel[0]+m.y*a.vel[1]>.65){
    gait.plant=null;return;
  }
  load(g,i,m);
  const angle=wanted>.48?atan2(a.vel[1],a.vel[0]):atan2(a.face[1],a.face[0]);
  m.heading=angle;
  m.turn=clamp(wrap(angle-gait.heading),-1,1);
  m.stage=m.loaded?'pivot':'reach';
  m.depth=clamp((m.speed-(prior ? .82:.60))/(prior ? 1.13:1.35))*(m.short?.85:g.lunar?.5:1)
    *smooth((k+1)/8)*smooth((m.duration-k)/14);
  const back=clamp((forward-.25)*.61,0,.95);
  const hold=(m.gain[2]-(m.short?.05:0))*(m.loaded?1-smooth((k-3)/16):1-smooth((k-7)/15));
  a.vel=[(1-hold)*a.vel[0]-hold*m.x*back,(1-hold)*a.vel[1]-hold*m.y*back];
}

export function plantMotors(m,targets){
  const amount=m.depth;
  const front=m.side===1?0:6;
  const stretch=.3*amount*(m.support?.074:.215)*clamp((.30-m.ahead)/.16);
  targets[front]-=stretch;
  targets[front+4]+=stretch*.73;
  // Open the free foot into the new lane, led by torso rotation. The
  // loaded ankle stays unrotated while friction transfers body weight.
  if(m.support)targets[6-front+2]+=m.gain[3]*m.turn*amount;
  targets[12]+=m.gain[4]*m.turn*amount;
  for(const j of [0,6])if((j?m.right:m.left)<=10){
    // Reach from the hip on an unloaded leg. Offset ankle pitch so the
    // contact patch can land flat instead of digging in toe first.
    targets[j]-=.07*amount;targets[j+4]+=.07*amount;
  }
  targets[16]+=.09*amount;targets[23]-=.09*amount;
}
