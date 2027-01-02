// A semantic camera and a short coaching vocabulary. This tiny classifier
// selects one skill. The downstream controller still gets geometric state.
import model from './sight.json' with {type:'json'};
import {argmax,clamp,commands,K} from './policy.js';

export const phrases=[
  ['balanced','stay balanced','play normally','normal play'],
  ['press','press now','close down','challenge now'],
  ['defend','defend deep','protect goal','drop back'],
  ['shoot','shoot now','take shot','finish now']
];
const words=[...new Set(phrases.flat().join(' ').split(' '))];
const W=14,H=10,P=W*H;
export const PIXELS=4*P,TEXT=PIXELS+6,N=TEXT+words.length,HIDDEN=36;
export const encode=command=>{
  const tokens=String(command).toLowerCase().match(/[a-z]+/g)||[];
  return words.map(w=>tokens.includes(w)?1:0);
};
const {cos,sin,max,hypot}=Math;
export function pixels(g,i,command,pitch=.66,focal=4.65){
  const q=g.live.qpos,v=g.live.qvel,n=36*i,j=35*i,side=1-2*i;
  const x=new Float32Array(N);
  // Yaw-stabilized pinhole camera above the pelvis, pitched toward the turf.
  const fx=1-2*(q[n+5]**2+q[n+6]**2),fy=2*(q[n+3]*q[n+6]+q[n+4]*q[n+5]);
  const norm=max(1e-4,hypot(fx,fy)),a=fx/norm,b=fy/norm;
  const cp=cos(pitch),sp=sin(pitch),eye=q[n+2]+.73;
  function point(plane,wx,wy,z,strength=1){
    const dx=wx-q[n],dy=wy-q[n+1],f=dx*a+dy*b,l=dy*a-dx*b,d=eye-z;
    const depth=f*cp+d*sp;
    if(depth<=.06||f<-.08)return;
    const u=(W-1)/2-focal*l/depth,w=(H-1)/2+focal*(d*cp-f*sp)/depth;
    const col=Math.floor(u),row=Math.floor(w);
    for(let r=row;r<=row+1;r++)for(let c=col;c<=col+1;c++){
      if(c<0||c>=W||r<0||r>=H)continue;
      const k=plane*P+r*W+c;
      x[k]=max(x[k],(1-Math.abs(u-c))*(1-Math.abs(w-r))*strength);
    }
  }
  // Separate masks overlap, so an occluded object can remain visible.
  point(0,q[72],q[73],q[74],3);
  const o=36-n;
  for(let h=-.69;h<=.72;h+=.14)point(1,q[o],q[o+1],q[o+2]+h,1.8);
  for(let h=0;h<=1.71;h+=.17)for(const y of [-1.35,1.35])point(2,side*7.5,y,h,1.5);
  for(let k=0;k<=32;k++){
    const t=k/16-1;
    for(const s of [-1,1]){
      point(3,s*7.5,t*5.1,0,.55);
      point(3,t*7.5,s*5.1,0,.55);
    }
    point(3,0,t*5.1,0,.55);
  }
  x.set([side*a,side*b,clamp((q[n+2]-.77)*3),clamp((v[j]*a+v[j+1]*b)/2),
    clamp((v[j+1]*a-v[j]*b)/2),clamp(v[j+5]/4)],PIXELS);
  x.set(encode(command),TEXT);
  return x;
}
export function classify(net,x){
  const h=Float64Array.from(net.b),logits=Float64Array.from(net.c);
  for(let p=0;p<N;p++)if(x[p]){
    for(let r=0;r<HIDDEN;r++)h[r]+=x[p]*net.w[p*HIDDEN+r];
  }
  for(let r=0;r<HIDDEN;r++){
    h[r]=Math.tanh(h[r]);
    for(let k=0;k<K;k++)logits[k]+=h[r]*net.out[r*K+k];
  }
  return {h,logits};
}
export function sight(g,i,command,m){
  const x=pixels(g,i,command||commands[0]);
  m.image=x.slice(0,PIXELS);
  const {h,logits}=classify(model,x);
  m.h=h;m.tick=g.tick;m.action=argmax(logits);
  return m.action;
}
