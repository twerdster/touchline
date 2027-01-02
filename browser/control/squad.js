// Append pairs *after* the ball so the released actors keep their original
// state layout. The extra bodies have independent sensors, servos and contacts.
import model from '../league/pass-model.json' with {type:'json'};
import {chance,passFeatures} from '../league/pass.js';
const {min,max,abs,hypot}=Math;
const clamp=(x,l,h)=>max(l,min(h,x));
const unit=(x,y)=>{const r=hypot(x,y)||1;return [x/r,y/r]};
export const prefix=i=>i===0?'a':i===1?'d':'team'+i;
export const rootBody=i=>1+i*30+(i>=2?1:0);
export function extend(scene,cfg,count){
 if(count===2)return {scene,cfg};
 const starts=['a_pelvis','d_pelvis','ball'].map(k=>scene.indexOf('<body name="'+k+'"'));
 const pairs=scene.match(/<(?:exclude|pair)\b[^>]*\/>/g),motors=scene.match(/<general\b[^>]*\/>/g);
 const {players,qpos,ctrl}=cfg={...cfg,players:cfg.players.slice(),qpos:[...cfg.qpos],ctrl:[...cfg.ctrl]};
 for(let i=2;i<count;i++){
   const k=i%2,p=players[k],old=prefix(k)+'_',next=prefix(i)+'_';
   const rename=s=>s.replaceAll('"'+old,'"'+next).replaceAll('"turf_'+old,'"turf_'+next);
   const section=(name,rows)=>scene.replace('</'+name+'>',()=>rename(rows.filter(s=>s.includes('"'+old)).join(''))+'</'+name+'>');
   scene=scene.replace('</worldbody>',()=>rename(scene.slice(starts[k],starts[k+1]))+'</worldbody>');
   scene=section('contact',pairs);scene=section('actuator',motors);
   const q0=qpos.length,v0=35*i+6;
   players.push({q0,v0,qadr:p.qadr.map(j=>j-p.q0+q0),vadr:p.vadr.map(j=>j-p.v0+v0),aids:p.aids.map(j=>j+29*(i-k))});
   qpos.push(...qpos.slice(p.q0,p.q0+36));ctrl.push(...ctrl.slice(29*k,29*k+29));
 }
 return {scene,cfg};
}

// Use the same speed targets and ball-frame features for an ordinary pass
// and for a one-touch return. The fitted estimate ranks the proposed lane.
// Real pass attempts and completions are counted separately by contact().
const passSpeed=(lunar,range)=>clamp((lunar?1.38:1.94)+.51*range,2.05,4.6);
function laneScore(bx,by,ax,ay,range,speed,lunar,run,receiver,others){
 const local=o=>[ax*(o.x-bx)+ay*(o.y-by),ax*(o.y-by)-ay*(o.x-bx),ax*o.u+ay*o.v,ax*o.v-ay*o.u];
 return chance(model.weights,passFeatures(range,speed,lunar?.1:.43,local(receiver),others.map(local),run));
}

// Choose the first reachable spot on the actual pass line. Move to the ball
// as it slows and leave space for the boot to cushion the first contact.
export function reception(o,bx,by,vx,vy,lunar,run){
 const speed=hypot(vx,vy),drag=lunar?.1:.43;
 let x=bx,y=by;
 for(let j=1;j<=15;j++){
   const dt=j*.08,t=min(dt,speed/drag);
   const travel=t*(1-.5*drag*t/max(speed,.01));
   x=clamp(bx+travel*vx,-7.15,7.15);y=clamp(by+travel*vy,-4.72,4.72);
   const drift=min(.21,t);
   if(hypot(x-o.x-o.u*drift,y-o.y-o.v*drift)<.22+run*max(0,dt-.17))break;
 }
 return [x,y];
}

// Offer a short diagonal on the ball carrier's forward side. Keep the next
// player wide enough to receive, leaving a return lane for the original passer.
function outlet(o,bx,by,s,others,back,attacking,lead){
 if(!attacking)return back?[s*clamp(s*bx-3.6,-6.1,-1.55),by*.34]:
   [clamp(bx-s*1.74,-6.5,6.5),by*.61+(abs(by)>1.15?-Math.sign(by):s)*.73];
 let best=-Infinity,spot;
 const wing=abs(by)>2?-Math.sign(by):o.y>=by?1:-1;
 const [ax,ay]=unit(bx-lead.x,by-lead.y);
 for(const side of [wing,-wing]){
   for(const depth of back?[-1.45,-2.25]:[1.25,2.15,2.82,0]){
     const x=clamp(bx+(depth?s*depth:2.15*ax-.35*ay*side),-6.33,6.33);
     const y=clamp(by+(depth?side*(back?1.64:1.18):2.15*ay+.35*ax*side),-4.1,4.1);
     const vx=x-bx,vy=y-by,r2=vx*vx+vy*vy;
     let room=2;
     for(const a of others){
       const u=a.x+.27*a.u-bx,v=a.y+.27*a.v-by;
       const at=clamp((vx*u+vy*v)/max(.01,r2),.15,1);
       room=min(room,hypot(u-vx*at,v-vy*at));
     }
     const distance=hypot(o.x+.26*o.u-x,o.y+.26*o.v-y);
     const alignment=(ax*vx+ay*vy)/max(.1,Math.sqrt(r2));
     const score=room-.26*distance+.24*s*vx-.12*abs(y)-.4*max(0,1.6-Math.sqrt(r2))+.85*alignment;
     if(score>best){best=score;spot=[x,y]}
   }
 }
 return spot;
}

export class Squad{
 constructor(g){this.g=g;this.count=g.count}
 reset(){
   const g=this.g;
   this.chasers=[0,1];this.attacker=g.live.qpos[0]**2<g.live.qpos[36]**2?0:1;this.order=this.flight=null;this.cool=0;this.still=0;this.reached=false;this.mark=[0,0];
   this.outlets=[];this.motion=g.cfg.players.map(()=>[0,0]);
   if(!g.play){this.attempts=[];this.completed=[]}
   const q=g.live.qpos;
   for(let i=2;i<this.count;i++){
     const j=g.cfg.players[i].q0,s=1-2*(i%2);
     q[j]=s*(i<4?1.65:-3.6);q[j+1]=s*(i<4?2.06:-1.6);
   }
   // The diagonal opening is a formation only. No pass is scheduled or forced.
   if(!g.play&&g.seed===704){
     const yaw=g.lunar?.31:.18,x=Math.cos(yaw),y=Math.sin(yaw);
     const start=g.lunar?.79:.94,range=g.lunar?(this.count===4?2.47:3.26):3.3;
     q[0]=-start*x;q[1]=-start*y;q[3]=Math.cos(.5*yaw);q[6]=Math.sin(.5*yaw);
     q[36]=4.56;q[37]=-.97;q[79]=range*x;q[80]=range*y;
     if(g.lunar&&this.count===4){
       // Face the slower, shallow approach before the first controlling touch.
       q[82]=Math.sin(-yaw*.5);q[85]=Math.cos(yaw*.5);
     }
     q[115]=4.2;q[116]=-2.6;
   }
 }
 interrupt(){
   this.order=this.flight=null;this.outlets=[];this.cool=this.g.tick+10;
   this.reached=false;this.still=0;this.mark=Array.from(this.g.live.qpos.slice(72,74));
 }
 // Count a pass only when the ball departs on the intended line after a real
 // pass swing. The next independent impact must belong to the receiver.
 contact(e){
   const g=this.g,i=e.player,f=this.flight;
   if(f&&i===f.from&&e.t-f.t>.095)this.flight=null;
   if(f&&i!==f.from){
     if(i===f.to&&g.tick<=f.end&&e.t-f.t<=3.2+1e-9&&hypot(e.xy[0]-f.x,e.xy[1]-f.y)>.75){
       this.completed.push({from:f.from,to:i,t:e.t,play:g.play,start:f.t,origin:[f.x,f.y],destination:e.xy.slice()});
       this.cool=min(this.cool,g.tick+9);
       this.chasers[i%2]=i;
     }
     this.flight=null;
   }
   const swing=g.strikes.swings[i];
   if(swing?.receiver==null||swing.counted||Math.abs(e.t-g.begin/50-swing.hit)>.19)return;
   const n=g.cfg.players[swing.receiver].q0,q=g.live.qpos,[x,y]=e.xy;
   const [dx,dy]=unit(q[n]-x,q[n+1]-y);
   const out=dx*e.after[0]+dy*e.after[1],incoming=dx*e.before[0]+dy*e.before[1];
   if(!e.boot||out<.72||out-incoming<.2||out<.65*hypot(...e.after))return;
   swing.counted=true;
   this.flight={from:i,to:swing.receiver,x,y,t:e.t,end:g.tick+160,opening:swing.opening,returned:swing.returned,
     aim:swing.aim??[q[n],q[n+1]],probability:swing.probability};
   this.attempts.push({from:i,to:swing.receiver,play:g.play,t:e.t});
   this.chasers[i%2]=swing.receiver;this.cool=g.tick+48;this.order=null;
 }
 plan(){
   const g=this.g,{qpos:q,qvel:v}=g.live,t=g.tick,bx=q[72],by=q[73],p=g.cfg.players;
   // Keep the kickoff formation while the ball is untouched or in its
   // first flight. A live edit immediately releases the opening shape.
   const opening=!!(!g.play&&!g.placements&&t<155&&(!g.ballImpacts.length||this.flight?.opening));
   const run=g.lunar?(g.boosters?1.6:.75):1.85;
   const bodies=p.map(({q0:n,v0:j},i)=>{
     const vel=this.motion[i];
     for(let a=0;a<2;a++)vel[a]+=.18*(v[j+a]-vel[a]);
     return {i,x:q[n],y:q[n+1],u:vel[0],v:vel[1],gap:hypot(q[n]-bx,q[n+1]-by),down:!!g.assists[i]};
   });
   if(hypot(bx-this.mark[0],by-this.mark[1])>.2||hypot(v[70],v[71])>.34){
     this.still=0;this.mark=[bx,by];this.reached=false;
   }else{
     if(bodies.some(o=>!o.down&&o.gap<.8))this.reached=true;
     if(this.reached)this.still++;
   }
   if(this.flight&&t>this.flight.end)this.flight=null;
   if(this.order&&(t>this.order.end||bodies[this.order.from].gap>(opening?1.45:1.78)||bodies[this.order.to].down))this.order=null;
   const sides=[0,1].map(k=>bodies.filter(o=>o.i%2===k));
   for(const k of [0,1]){
     const cost=o=>o.gap+(o.down?30:0)-(o.i===this.chasers[k] ? .56 : 0)+.22*max(0,(o.x-bx)*(1-2*k));
     const f=this.flight;
     this.chasers[k]=f&&f.to%2===k&&!bodies[f.to].down?f.to:sides[k].reduce((a,b)=>cost(a)<=cost(b)?a:b).i;
   }
   const owner=+(bodies[this.chasers[1]].gap<bodies[this.chasers[0]].gap);
   this.attacker=this.chasers[owner];
   if(this.order&&(this.order.from!==this.attacker||bodies[this.order.from].down))this.order=null;
   for(const k of [0,1]){
     const s=1-2*k,team=sides[k],lead=bodies[this.chasers[k]],others=sides[1-k];
     if(k===owner&&t>=this.cool&&!this.order&&!this.flight&&lead.gap<(opening?1.48:1.71)&&q[74]<.24&&
       !g.strikes.swings[lead.i]&&!g.direction&&!g.assists[lead.i]&&!g.decision[lead.i]?.drag&&(7.5-s*bx>3.1||!opening&&abs(by)>2.5)){
       let best=opening?.23:.10;
       for(const r of team)if(r!==lead&&!r.down&&r.gap>(opening?1.4:1.18)&&r.gap<6.9){
         const dt=opening?.26:.33;
         const x=clamp(r.x+r.u*dt,-6.8,6.8),y=clamp(r.y+r.v*dt,-4.55,4.55);
         const [ax,ay]=unit(x-bx,y-by),range=hypot(x-bx,y-by);
         const speed=opening?clamp(2.4+.49*range,3,5.5):passSpeed(g.lunar,range);
         const pr=laneScore(bx,by,ax,ay,range,speed,g.lunar,run,r,others);
         const forward=s*(x-bx),align=((bx-lead.x)*ax+(by-lead.y)*ay)/max(.1,lead.gap);
         const pressure=clamp(2.4-min(...others.map(a=>a.gap)),0,1.5);
         const utility=opening?pr+.095*forward+.14*pressure+.12*align-.07*range:
           pr+.09*forward+.16*pressure+.32*align-.05*range;
         const useful=opening?pr>.34&&align>-.2&&(forward>.38||pressure>.46):
            pr>.12&&align>.17&&(forward>.08||pressure>.18||align>.76&&forward>-3.5||abs(by)>3.35&&abs(y)<abs(by)-.62);
         if(useful&&utility>best){
           best=utility;this.order={from:lead.i,to:r.i,x,y,speed,pr,t:t/50,end:t+(opening?55:48)};
         }
       }
     }
     let rank=0;
     for(const o of team){
       const i=o.i,prev=g.decision[i],f=this.flight,order=this.order;
       const command=(tx,ty,fx,fy,intent,aim,limit=1.8)=>{
         const dx=tx-o.x,dy=ty-o.y,r=hypot(dx,dy);
         const speed=min(limit,r*2.15),vel=unit(dx,dy).map(a=>a*speed);
         for(const a of bodies)if(a!==o){
           const d=hypot(a.x-o.x,a.y-o.y);
           if(d<.86){const w=(.86-d)*2.45/max(.08,d);vel[0]+=(o.x-a.x)*w;vel[1]+=(o.y-a.y)*w}
         }
         g.decision[i]={vel,filtered:this.motion[i],face:unit(fx,fy),intent,aim};
       };
       const goal=[7.58*s,by>0?-.48:.48];
       if(g.direction||o.down){command(o.x,o.y,s,0,'hold',goal,0);continue}
       if(i!==lead.i){
         if(prev?.drag)g.drag.cancel(i);
         if(order?.to===i){command(order.x,order.y,bx-o.x,by-o.y,'receive',[bx,by]);continue}
         const back=rank++===1;
         const x=back?s*clamp(s*bx-3.8,-6.12,-1.6):clamp(bx+s*(owner===k?2.35:-2.12),-6.26,6.26);
         const wing=abs(by)>1.15?-Math.sign(by):s;
         const y=back?by*.34:owner===k?wing*2.18:by*.61+wing*.73;
         let spot=this.outlets[i];
         const attack=owner===k||(f&&f.to%2===k)||(lead.gap<3.4&&lead.gap<1.15+bodies[this.attacker].gap);
         if(!opening&&(!spot||spot.until<t||spot.back!==back||spot.attack!==attack)){
           spot=this.outlets[i]={xy:outlet(o,bx,by,s,others,back,attack,lead),until:t+15,back,attack};
         }
         const [tx,ty]=opening?[x,y]:spot.xy;
         command(tx,ty,bx-o.x,by-o.y,back?'cover':owner===k?'support':'screen',[tx,ty],1.52);
         g.decision[i].hold=true;
         continue;
       }
       // A dead ball can trap the two nearest boots against one another.
       // Let one clear a lane and give the other a run-up, alternating sides.
       if(this.still>110&&o.gap<1.52){
         const phase=(this.still-111)%120,side=Math.floor((this.still-111)/120)%2;
         if(k!==side||phase<42){
           const [ax,ay]=unit(o.x-bx,o.y-by);
           command(clamp(bx+1.24*ax,-6.97,6.97),clamp(by+1.24*ay,-4.6,4.6),-ax,-ay,'make room',[bx,by]);
           g.decision[i].hold=true;continue;
         }
         command(bx+.2*s,by,bx-o.x,by-o.y,'shoot',goal);continue;
       }
       if(order?.from===i&&!prev?.drag){
         const {x,y,speed,to}=order,[ax,ay]=unit(x-bx,y-by);
         const dt=opening?0:clamp((o.gap-.16)/1.70,0,.34);
         // Arrive just behind the ball on an oblique approach. Once the
         // boot is on the ray, stride through a moving ball instead of
         // following it at a fixed gap.
         const along=(bx-o.x)*ax+(by-o.y)*ay;
         const setback=opening?.225:clamp(.32-.27*along/max(o.gap,.15)-.20*max(0,v[70]*ax+v[71]*ay),-.16,.27);
         const side=opening?0:clamp((ax*(by-o.y)-ay*(bx-o.x))*.65,-.09,.09);
         command(bx+dt*v[70]-setback*ax+side*ay,by+dt*v[71]-setback*ay-side*ax,ax,ay,'pass',[x,y],1.55);
         g.decision[i].pass={speed,receiver:to,probability:order.pr,opening};continue;
       }
       if(i<2&&f?.to!==i)continue;
       if(f?.to===i){
         const [x,y]=reception(o,bx,by,v[70],v[71],g.lunar,run);
         const [ax,ay]=unit(bx-o.x,by-o.y);
         command(x-.14*ax,y-.14*ay,ax,ay,'receive',[x,y],run);
         // A short return is available while the original passer is still
         // in stride. Ask for a one-touch layoff only on an open line, with
         // a teammate facing the ball. Otherwise cushion the incoming pass.
         const r=bodies[f.from],tx=r.x+.34*r.u,ty=r.y+.34*r.v;
         const [ux,uy]=unit(tx-bx,ty-by),range=hypot(tx-bx,ty-by);
         if(!f.returned&&!r.down&&o.gap<.79&&range>1.18&&range<3.65&&q[74]<.2&&
             ax*ux+ay*uy>.78&&s*bx<4.2&&s*(tx-bx)>-2.5&&Math.cos(g.gait[i].heading)*ux+Math.sin(g.gait[i].heading)*uy>.68){
           const speed=passSpeed(g.lunar,range);
           const pr=laneScore(bx,by,ux,uy,range,speed,g.lunar,run,r,others);
           if(pr>.58){
             g.decision[i].pass={speed,receiver:r.i,probability:pr,returned:true};
             g.decision[i].aim=[tx,ty];continue;
           }
         }
         g.decision[i].hold=true;continue;
       }
       const dt=clamp((o.gap-.34)*.33,.02,.55),x=clamp(bx+dt*v[70],-7.2,7.2),y=clamp(by+dt*v[71],-4.85,4.85);
       const [ax,ay]=unit(goal[0]-x,goal[1]-y),front=(o.x-x)*ax+(o.y-y)*ay;
       const arc=front>.03&&o.gap<1.45?(o.y>y?.55:-.55):0;
       const dx=x-.21*ax,dy=y-.21*ay+arc;
       command(dx,dy,o.gap<.95?ax:x-o.x,o.gap<.95?ay:y-o.y,'shoot',goal);
     }
   }
 }
 snapshot(){
   const last=this.completed.at(-1),f=this.flight,o=this.order,q=this.g.live.qpos;
   const tally=items=>{
     const red=items.reduce((n,a)=>n+(a.from%2===0),0);
     return [red,items.length-red];
   };
   const pass=f?{from:f.from,to:f.to,aim:f.aim,start:[f.x,f.y],phase:'flight',t:f.t,probability:f.probability}:
     o?{from:o.from,to:o.to,aim:[o.x,o.y],start:[q[72],q[73]],phase:'setup',t:o.t,probability:o.pr}:null;
   return {attacker:this.attacker,chasers:this.chasers.slice(),attempts:this.attempts.length,completed:this.completed.length,
     pass,byTeam:tally(this.completed),attemptsByTeam:tally(this.attempts),
     recent:last&&last.play===this.g.play&&this.g.tick/50-last.t<1.5?last:null,receiver:this.flight?.to??this.order?.to};
 }
}
