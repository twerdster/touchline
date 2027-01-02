// Each player reads the same pre-action world in a frame with its goal at +X.
// Two robots may share weights but never estimates, recurrent state or commands.
const {min,max,abs,hypot,tanh,exp}=Math;
export const clamp=(x,a=-1,b=1)=>max(a,min(x,b));
export const skills=['intercept','screen','press','shoot left','shoot right','carry left','carry right'];
export const ids=['duel','sparse','league','memory','lunar','vision','coach'];
export const commands=['balanced','press','defend','shoot'];
export const H=32,N=40,K=skills.length,PERIOD=8;
export const memory=()=>({h:new Float64Array(H),last:-1,seen:[null,null],tick:-Infinity,action:0});
export function state(g,i,m,kind,command='balanced'){
  const q=g.live.qpos,v=g.live.qvel,s=1-2*i,n=36*i,j=35*i;
  const x=q[n]*s,y=q[n+1]*s,wx=v[j]*s,wy=v[j+1]*s;
  const fx=s*(1-2*(q[n+5]**2+q[n+6]**2)),fy=2*s*(q[n+3]*q[n+6]+q[n+4]*q[n+5]);
  // Limited sight uses simulated detections and dead reckoning, not RGB.
  function detect(slot,p,k){
    const dx=s*q[p]-x,dy=s*q[p+1]-y;
    const seen=kind!=='vision'||hypot(dx,dy)<.58||dx*fx+dy*fy>.49*hypot(dx,dy);
    if(seen){
      const scale=kind==='vision'?20:0,measure=a=>scale?Math.round(a*scale)/scale:a;
      m.seen[slot]=[measure(s*q[p]),measure(s*q[p+1]),measure(s*v[k]),measure(s*v[k+1]),g.tick,q[p+2]];
    }
    const z=m.seen[slot];
    if(!z)return [0,0,0,0,0,slot?.8:.11];
    const dt=min(.48,(g.tick-z[4])*.02),fade=seen?1:max(0,1-(g.tick-z[4])/40);
    return [z[0]+dt*z[2],z[1]+dt*z[3],fade*z[2],fade*z[3],+seen,z[5]];
  }
  const [bx,by,u,w,ballSeen,height]=detect(0,72,70);
  const [ox,oy,ou,ow,otherSeen,oh]=detect(1,36-n,35-j);
  const d=hypot(bx-x,by-y),od=hypot(bx-ox,by-oy),dist=hypot(7.5-bx,by);
  const c=kind==='coach'?commands.indexOf(command):0;
  const aligned=((bx-x)*(7.5-bx)-(by-y)*by)/max(.01,d*dist);
  const ray=((ox-bx)*(7.5-bx)-(oy-by)*by)/max(.01,dist);
  const gap=ray<0||ray>dist?2:abs((ox-bx)*by+(oy-by)*(7.5-bx))/max(.01,dist);
  const input=[x/7.5,y/5,wx/2,wy/2,fx,fy,(q[n+2]-.75)*3,v[j+5]/5,
    bx/7.5,by/5,u/5,w/5,(height-.11)*2,(bx-x)/3,(by-y)/3,d/5,
    ox/7.5,oy/5,ou/2,ow/2,(ox-x)/4,(oy-y)/4,od/5,(od-d)/2,
    (ox-bx)/2,(oy-by)/2,aligned,gap/1.4,oh<.55?1:0,+g.lunar,
    +(g.lunar&&g.boosters),(g.score[i]-g.score[1-i])/3,g.tick/9000,ballSeen,otherSeen,
    +(c===1),+(c===2),+(c===3),1/(.65+d),dist/8];
  return {input:input.map(z=>clamp(z)),s,x,y,bx,by,ox,oy,u,w,d,od,dist,aligned,gap,c};
}
export function forward(net,input,prev){
  const h=new Float64Array(H),pi=new Float64Array(K);
  for(let r=0;r<H;r++){
    let y=net.b[r];
    for(let j=0;j<N;j++)y+=net.w[r*N+j]*input[j];
    if(net.rec)for(let j=0;j<H;j++)y+=net.rec[r*H+j]*prev[j];
    h[r]=tanh(y);
  }
  for(let k=0;k<K;k++){
    let y=net.c[k];
    for(let j=0;j<H;j++)y+=net.out[k*H+j]*h[j];
    pi[k]=y;
  }
  const peak=max(...pi);
  let z=0;
  for(let k=0;k<K;k++)z+=pi[k]=exp(pi[k]-peak);
  for(let k=0;k<K;k++)pi[k]/=z;
  return {h,pi};
}
export function argmax(pi){return pi.indexOf(max(...pi))}

// Hierarchical action decoder. Aim, intercept position and travel direction
// are commands only. The strike search and dynamics still determine contact.
export function steer(g,i,action,t){
  const a=g.decision[i];
  if(g.direction||g.assists[i]||a.drag||a.dive||a.wall||g.drag?.m?.i===i||
      ['unpin','make room','separate','release'].includes(a.intent))return;
  const {x,y,bx,by,u,w,d,s}=t;
  const lead=clamp((d-.29)/2.35,.025,.46);
  let tx=bx+lead*u,ty=by+lead*w;
  let blend=.45,speed=1.95;
  const shoot=action===3||action===4,carry=action===5||action===6;
  const side=action===3||action===5?1:-1;
  if(action===1){
    const depth=clamp((tx+7.5)*.22,.38,1.72),r=max(.1,hypot(tx+7.5,ty));
    tx-=depth*(tx+7.5)/r;ty-=depth*ty/r;
    speed=clamp(hypot(tx-x,ty-y)*2.35,0,1.78);blend=.78;
  }else if(shoot||carry){
    const gy=side*.91,dx=max(.1,7.5-tx),dy=gy-ty;
    const length=max(.1,hypot(dx,dy));
    const ax=dx/length,ay=dy/length;
    const offset=d>.88?-.23:.14;
    tx+=offset*ax;ty+=offset*ay+side*(carry?.18:.065);
    blend=.53;
    if(d<1.7){
      if(shoot){
        a.aim=[s*7.5,s*gy];a.intent='shoot';delete a.carry;
      }else{
        const cx=ax-.41*side*ay,cy=ay+.41*side*ax,n=hypot(cx,cy);
        a.aim=[s*(bx+cx/n),s*(by+cy/n)];a.intent='dribble';
        a.carry={ray:[s*cx/n,s*cy/n],speed:1.32};speed=1.38;
      }
    }
  }else if(action===2){
    blend=.73;speed=2.18;
    if(d<1.2){a.challenge=true;delete a.carry}
  }
  const r=max(.16,hypot(tx-x,ty-y)),vx=(tx-x)/r,vy=(ty-y)/r;
  // Keep existing balance and separation reflexes. Do not override an
  // airborne landing or write to the body, the ball or a motor directly.
  a.vel=[(1-blend)*a.vel[0]+blend*s*speed*vx,(1-blend)*a.vel[1]+blend*s*speed*vy];
  const hx=.68*a.face[0]+.32*s*vx,hy=.68*a.face[1]+.32*s*vy,n=max(.001,hypot(hx,hy));
  a.face=[hx/n,hy/n];
  if(shoot&&d<1.7&&g.brain.attacker===i)g.brain.shotTarget=a.aim;
}
export function decide(g,i,m,kind,net,command,choose=argmax){
  const t=state(g,i,m,kind,command);
  const old=m.h;
  const {h,pi}=forward(net,t.input,old);
  m.h=h;m.action=choose(pi);m.tick=g.tick;m.view=t;
  return {t,pi,old,action:m.action};
}
