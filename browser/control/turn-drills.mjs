// Run in Node, using the complete WebAssembly match and paired ONNX tracker.
// Prescribe desired speed/heading only. Sample actual body and foot motion.
import {simulation} from '../league/sim.mjs';
import {Match} from '../src/match.js';
import assert from 'node:assert/strict';
const {max,min,hypot,cos,sin,abs,atan2,asin,PI}=Math;
import {pathToFileURL} from 'node:url';
export async function drills({game,venues,starts=[88,95,102,109],speedIn=1.92,baseline=false,strict=true}={}){
const g=game||await simulation();
g.turnBaseline=baseline;
// Sample the active floor constraints independently of the controller. An
// unloaded toe passing near the ground does not count as a plant.
const loaded=new Float64Array(g.model.nbody);
function feet(){
  loaded.fill(0);
  const d=g.live,contacts=d.contact,ids=g.model.geom_bodyid,force=d.efc_force;
  try{
    for(let k=0;k<contacts.size();k++){
      const c=contacts.get(k);
      const s=c.geom1===g.floor?c.geom2:c.geom2===g.floor?c.geom1:-1;
      if(s>=0&&c.efc_address>=0)loaded[ids[s]]+=max(0,force[c.efc_address]);
      c.delete();
    }
  }finally{contacts.delete()}
}
const out=[];
const wrap=a=>atan2(sin(a),cos(a));
try{
for(const lunar of venues??(process.env.VENUE==='moon'?[true]:process.env.VENUE==='park'?[false]:[false,true]))
for(const angle of [0,90,165])for(const start of starts){
  g.start(99,lunar,lunar);
  const d=g.live,q=d.qpos,v=d.qvel;
  // Parallel opposite lanes, both cutting towards the touchlines. The ball
  // stays on the far flank and no player contacts it in a valid drill.
  q[0]=-3.75;q[1]=.72;q[36]=3.75;q[37]=-.72;q[72]=-5.9;q[73]=3.6;
  g.mj.mj_forward(g.model,d);g.prepare(true);
  const rows=[0,1].map(i=>({lunar,start,angle,i,drift:0,peakTilt:0,tilt:0,wobble:0,heading:0,extension:0,stop:null,turn:null,stages:[],travel:0}));
  for(let tick=0;tick<start+97;tick++){
    const k=tick-start,t=k*.02,rad=k<0?0:angle*PI/180;
    if(k>=0&&k<32)feet();
    for(const i of [0,1]){
      const dir=1-2*i,r=rows[i],n=i*36,j=i*35;
      const face=[dir*cos(rad),dir*sin(rad)],speed=k>=0&&!angle?0:speedIn;
      g.decision[i]={vel:face.map(x=>speed*x),face,aim:[dir*7.5,0],filtered:g.brain.filtered[i],intent:'pursue'};
      if(k<0)continue;
      if(!k){r.x=q[n];r.y=q[n+1];r.incoming=dir*g.brain.filtered[i][0]}
      const tilt=2*asin(min(1,hypot(q[n+4],q[n+5])));
      const yaw=atan2(2*(q[n+3]*q[n+6]+q[n+4]*q[n+5]),1-2*(q[n+5]**2+q[n+6]**2));
      const error=abs(wrap(yaw-atan2(face[1],face[0])));
      r.drift=max(r.drift,dir*(q[n]-r.x));
      r.peakTilt=max(r.peakTilt,tilt);
      r.tilt+=tilt/97;
      r.wobble+=hypot(v[j+3],v[j+4])/97;
      r.heading+=error/97;
      if(r.turn===null&&error<.26)r.turn=t;
      if(r.stop===null&&dir*g.brain.filtered[i][0]<.2)r.stop=t;
      r.travel=(q[n]-r.x)*face[0]+(q[n+1]-r.y)*face[1];
      const st=g.gait[i].plant?.stage;
      if(st&&r.stages.at(-1)!==st)r.stages.push(st);
      if(k<32){
        const p=d.xpos;
        for(const j of [2*i,2*i+1]){
          const body=g.model.geom_bodyid[g.pitch.toes[j]];
          if(loaded[body]>(lunar?4:12))r.extension=max(r.extension,dir*(p[3*body]-q[n]));
        }
      }
    }
    await Match.prototype.step.call(g);
  }
  assert.equal(g.ballImpacts.length,0);
  if(strict)assert.equal(g.falls,0);
  assert.ok(rows.every(r=>Number.isFinite(r.wobble)&&(!strict||r.peakTilt<.65)));
  for(const r of rows){r.falls=g.falls;out.push(r)}
}
return out;
}finally{if(!game)await g.close()}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(await drills({baseline:!!process.env.BASELINE})));
