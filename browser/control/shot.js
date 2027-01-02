// A clear early shot can beat a dribble even from the far side of midfield.
// Test both corners and the centre against the finite line to goal. All
// distances are in metres. Only the strike search can select a physical kick.
import {predict} from '../src/tactics.js';
const {min,max,hypot,abs,cos,sin}=Math;

export function longShot(g,i,a){
  const p=g.gait[i].player;
  const chaser=g.squad?.chasers?.[i%2]??g.brain.attacker;
  if(!p||!g.pitch||g.direction||chaser!==i||g.assists[i]||g.strikes.swings[i]||
     a.wall||a.drag||a.jump||a.pass||a.dive||a.obstacle||a.challenge||
     ['receive','turn','unpin','separate','release','run-up','make room'].includes(a.intent))return;
  const {qpos:q,qvel:v}=g.live,n=p.q0,sign=1-2*(i%2);
  const dx=q[72]-q[n],dy=q[73]-q[n+1],gap=hypot(dx,dy);
  if(gap>1.3||gap<.16||q[74]>.225||hypot(v[70],v[71])>2.3||q[n+2]<.68)return;
  // The ordinary opening kick already has a drive plan. Keep its first touch.
  if(!g.placements&&hypot(q[72],q[73])<.15&&hypot(v[70],v[71])<.25)return;
  const ball=predict([q[72],q[73]],[v[70],v[71]],max(.03,min(.29,(gap-.3)/2)));
  const toGoal=7.5*sign-ball[0],range=hypot(toGoal,ball[1]);
  if(range<5.4||range>10.5||sign*toGoal<4.3)return;
  const h=g.gait[i].heading;
  let best;
  for(const y of [0,sign*.88,-sign*.88]){
    const len=hypot(toGoal,y-ball[1]),x=toGoal/len,z=(y-ball[1])/len;
    const approach=(dx*x+dy*z)/gap;
    if(approach<.76||cos(h)*x+sin(h)*z<.70||abs(dx*z-dy*x)>.40)continue;
    let room=2;
    for(let j=0;j<g.gait.length;j++)if(j!==i){
      const {q0:k,v0:l}=g.gait[j].player;
      const u=q[k]-ball[0],w=q[k+1]-ball[1],t=max(0,min(.42,(u*x+w*z)/5.7));
      const ox=u+v[l]*t,oy=w+v[l+1]*t;
      const along=max(0,min(len,ox*x+oy*z));
      room=min(room,hypot(ox-x*along,oy-z*along));
    }
    if(room<.57)continue;
    const score=approach+.68*min(room,1.05)-.11*abs(y);
    if(!best||score>best.score)best={score,x,z,y,len};
  }
  if(!best)return;
  const {x,z,y,len}=best;
  a.aim=[7.5*sign,y];a.intent='shoot';delete a.carry;
  a.rangeShot=len;g.brain.shotTarget=a.aim;
  // Keep the approach through the ball and line it up beside the support foot.
  const speed=min(g.lunar?1.55:1.84,max(.9,hypot(...a.vel)));
  const side=dx*z-dy*x>0?1:-1;
  const tx=ball[0]-q[n]+.15*x-.14*side*z,ty=ball[1]-q[n+1]+.15*z+.14*side*x;
  const scale=speed/max(.06,hypot(tx,ty));
  a.vel=[.46*a.vel[0]+.54*scale*tx,.46*a.vel[1]+.54*scale*ty];
  a.face=[x,z];
}
