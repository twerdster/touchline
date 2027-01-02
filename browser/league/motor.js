// The shared residual actor changes joint targets only. The tracker keeps
// its own raw action history. Each gait instance owns a separate memory,
// so a new kickoff or a handoff from the get-up policy clears old offsets.
import actor from './motor.json' with {type:'json'};

const {min,max,tanh}=Math;
if(actor.version!==1 || actor.obs!==114 || actor.actions!==29 || actor.hold!==3 ||
   actor.w1.length!==114*64 || actor.w2.length!==64*29 || actor.b1.length!==64 ||
   actor.b2.length!==29 || actor.scale.length!==29)
  throw Error('Unsupported motor checkpoint');

function observe(game,i,m){
  const q=game.live.qpos,v=game.live.qvel,cmd=game.decision[i].vel;
  const n=36*i,j=35*i,s=1-2*i,p=36-n,u=35-j;
  const x=q[n],y=q[n+1],w=q[n+3],a=q[n+4],b=q[n+5],c=q[n+6];
  const input=m.input;
  input.set([
    +game.lunar,(q[n+2]-.8)*4,2*(a*c-w*b),2*(b*c+w*a),1-2*(a*a+b*b),
    s*(1-2*(b*b+c*c)),s*2*(a*b+w*c),
    s*v[j]/3,s*v[j+1]/3,v[j+2]/2,v[j+3]/5,v[j+4]/5,v[j+5]/5,
    s*cmd[0]/3,s*cmd[1]/3,
    s*(q[72]-x)/3,s*(q[73]-y)/3,q[74]-.11,s*v[70]/5,s*v[71]/5,v[72]/4,
    s*(q[p]-x)/6,s*(q[p+1]-y)/6,s*v[u]/3,s*v[u+1]/3,s*x/7.5,s*y/5.1,
  ]);
  for(let k=0;k<29;k++){
    input[27+k]=q[n+7+k];
    input[56+k]=v[j+6+k]/12;
    input[85+k]=m.history[k];
  }
  for(let k=0;k<114;k++)input[k]=max(-4,min(4,input[k]));
}

function infer(m){
  const {input,h,history}=m;
  h.set(actor.b1);
  for(let k=0;k<114;k++){
    const x=input[k],base=64*k;
    for(let j=0;j<64;j++)h[j]+=actor.w1[base+j]*x;
  }
  for(let j=0;j<64;j++)h[j]=tanh(h[j]);
  for(let k=0;k<29;k++){
    let x=actor.b2[k];
    for(let j=0;j<64;j++)x+=actor.w2[29*j+k]*h[j];
    history[k]=.45*history[k]+.55*tanh(x);
  }
}

export function applyMotor(game,i,angles){
  if(game.assists[i])return;
  const gait=game.gait[i];
  let m=gait.motorMemory;
  if(!m || game.tick!==m.tick+1 || m.lunar!==game.lunar || m.placements!==game.placements){
    gait.motorMemory=m={input:new Float64Array(114),h:new Float64Array(64),
      history:new Float64Array(29),left:0,lunar:game.lunar,placements:game.placements};
  }
  m.tick=game.tick;
  if(m.left===0){
    observe(game,i,m);
    infer(m);
    m.left=actor.hold;
  }
  m.left--;
  for(let k=0;k<29;k++)angles[k]+=actor.scale[k]*m.history[k];
}
