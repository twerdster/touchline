// Categorical PPO with a separate linear baseline. The recurrent variant
// backpropagates through a whole short play, detached at the episode boundary.
import {H,N,K,forward,clamp} from './policy.js';
const {min,max,sqrt,log,abs}=Math;
export function random(seed){
  let a=seed>>>0;
  return ()=>{a^=a<<13;a^=a>>>17;a^=a<<5;return (a>>>0)/4294967296};
}
export function sample(pi,rng){
  let u=rng();for(let k=0;k<K-1;k++){u-=pi[k];if(u<=0)return k}
  return K-1;
}
const array=(n,init=()=>0)=>Array.from({length:n},init);
const zeros=x=>Object.fromEntries(Object.entries(x).map(([k,v])=>[k,array(v.length)]));
export class Learner {
  constructor(rng,recurrent){
    const w=(n,s)=>array(n,()=>s*(rng()*2-1));
    this.net={w:w(N*H,.29),b:array(H),out:w(K*H,.075),c:array(K)};
    if(recurrent)this.net.rec=w(H*H,.125);
    this.avg=zeros(this.net);this.sq=zeros(this.net);this.t=0;
    this.v=array(N+1);
  }
  value(x){let y=this.v[N];for(let i=0;i<N;i++)y+=this.v[i]*x[i];return y}
  // For terminal mini-games there is no bootstrap across the next kickoff.
  returns(rolls){
    let n=0,sum=0,ss=0;
    for(const seq of rolls){
      let adv=0,next=0;
      for(let j=seq.length-1;j>=0;j--){
        const r=seq[j],v=this.value(r.x);
        adv=(r.reward+.988*next-v)+.988*.94*adv;
        next=v;r.adv=adv;r.target=adv+v;n++;sum+=adv;ss+=adv*adv;
      }
    }
    if(!n)throw Error('empty batch');
    const mean=sum/n,sd=sqrt(max(1e-6,ss/n-mean*mean));
    for(const seq of rolls)for(const r of seq)r.adv=clamp((r.adv-mean)/sd,-4,4);
    for(let e=0;e<5;e++){
      const dv=array(N+1);
      for(const seq of rolls)for(const r of seq){
        const err=clamp(this.value(r.x)-r.target,-2,2);
        for(let j=0;j<N;j++)dv[j]+=r.x[j]*err;
        dv[N]+=err;
      }
      for(let j=0;j<=N;j++)this.v[j]-=.055*dv[j]/n;
    }
    return {samples:n,meanAdv:mean,sd};
  }
  epoch(rolls,{rate=.003,teacher=0,bc=false}={}){
    const net=this.net,grad=zeros(net);let n=0,kl=0,hit=0,entropy=0,clipped=0;
    for(const seq of rolls){
      let prev=new Float64Array(H);
      const cache=seq.map(row=>{
        const {h,pi}=forward(net,row.x,prev),item={row,h,pi,prev};
        prev=h;return item;
      });
      let carry=new Float64Array(H);
      for(let j=cache.length-1;j>=0;j--){
        const {row,h,pi,prev}=cache[j];
        const ratio=bc?1:pi[row.a]/row.prob;
        const stop=!bc&&(row.adv>=0?ratio>1.2:ratio<.8);
        const scale=bc||stop?0:row.adv*ratio;
        n++;kl+=ratio-1-log(ratio);clipped+=+stop;
        const dh=carry;carry=new Float64Array(H);
        let ent=0;
        for(let k=0;k<K;k++)ent-=pi[k]*log(pi[k]);
        entropy+=ent;hit+=+(pi.indexOf(max(...pi))===row.label);
        for(let k=0;k<K;k++){
          const dy=scale*(pi[k]-+(row.a===k))+teacher*(pi[k]-+(row.label===k))
            +(bc?0:.012*pi[k]*(log(pi[k])+ent));
          grad.c[k]+=dy;
          for(let u=0;u<H;u++){grad.out[k*H+u]+=dy*h[u];dh[u]+=dy*net.out[k*H+u]}
        }
        for(let u=0;u<H;u++){
          const dz=dh[u]*(1-h[u]*h[u]);
          grad.b[u]+=dz;
          for(let v=0;v<N;v++)grad.w[u*N+v]+=dz*row.x[v];
          if(net.rec)for(let v=0;v<H;v++){
            grad.rec[u*H+v]+=dz*prev[v];carry[v]+=net.rec[u*H+v]*dz;
          }
        }
      }
    }
    const summary={kl:kl/n,entropy:entropy/n,agreement:hit/n,clipped:clipped/n};
    if(summary.kl>.03&&!bc)return {...summary,stop:true};
    let norm=0;
    for(const k in grad)for(const x of grad[k])norm+=(x/n)**2;
    if(!Number.isFinite(norm))throw Error('non-finite gradient');
    const clip=min(1,.6/sqrt(norm+1e-12))/n;
    const t=++this.t,lr=rate*sqrt(1-.999**t)/(1-.9**t);
    for(const k in net)for(let i=0;i<net[k].length;i++){
      const g=grad[k][i]*clip,a=this.avg[k],b=this.sq[k];
      a[i]=a[i]*.9+.1*g;b[i]=b[i]*.999+.001*g*g;
      net[k][i]-=lr*a[i]/(sqrt(b[i])+1e-8);
      if(!Number.isFinite(net[k][i]))throw Error('non-finite actor');
    }
    return summary;
  }
}
