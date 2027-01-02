// Regenerate the examples from the checkout's actual browser actors.
// Run from the repository root after assembling the browser physics assets.
// node browser/public/guide/replay.mjs
import {readFileSync, writeFileSync} from 'node:fs';
import {simulation} from '../../league/sim.mjs';
import {ids, commands, decide, memory, state} from '../../league/policy.js';
import {pixels, classify} from '../../league/sight.js';
import {applyMotor} from '../../league/motor.js';
import models from '../../league/models.json' with {type:'json'};
import imageActor from '../../league/sight.json' with {type:'json'};

// Positions in metres, yaw in radians. The observed player attacks to the
// right in all diagrams. Colour changes mirror the assigned shirt, not the
// inputs. This is a single decision with fresh history, not a played match.
const drills=[
  {name:'Open lane',p:[1.12,-.88,.34],b:[2.32,-.52],o:[3.9,1.44],v:[.42,.13]},
  {name:'Under pressure',p:[-1.82,-.92,.26],b:[-.34,-.35],o:[.24,-.14],v:[-.5,.16]},
  {name:'Blind side',p:[.78,1.45,-.18],b:[-.76,.22],o:[3.12,-.23],v:[-.3,-.35]}
];
const softmax=x=>{const e=Array.from(x,n=>Math.exp(n-Math.max(...x))),sum=e.reduce((a,b)=>a+b);return e.map(y=>y/sum)};
const scores=a=>Array.from(a,v=>Math.round(v*1e5)/1e5);
const sim=await simulation();
try{
  for(const drill of drills){
    const {p,b,o,v}=drill;
    for(const mode of ['earth','lunar','free']){
      sim.start(99,mode!=='earth',mode==='lunar');
      const {qpos:q,qvel:u}=sim.live;
      u.fill(0);
      q[0]=p[0];q[1]=p[1];q[3]=Math.cos(p[2]/2);q[4]=q[5]=0;q[6]=Math.sin(p[2]/2);
      q[36]=o[0];q[37]=o[1];q[72]=b[0];q[73]=b[1];q[74]=.11;
      u[0]=.83;u[1]=.12;u[35]=-.64;u[36]=-.15;u[70]=v[0];u[71]=v[1];
      sim.gait[0].heading=p[2];
      sim.mj.mj_forward(sim.model,sim.live);
      sim.prepare(true);sim.possession.plan();sim.defense.plan();sim.drag.plan();
      const d=sim.decision[0],a=drill[mode]={classic:{intent:d.intent,vel:scores(d.vel)},coach:{}};
      const angles=new Float64Array(29);
      applyMotor(sim,0,angles);
      a.motor=scores(angles);
      // Store the normalized inputs as well as the decision. The seven
      // tactical actors share the state encoder except for detections and
      // command flags. Keep all four cue variants to make audits explicit.
      a.inputs={motor:scores(sim.gait[0].motorMemory.input),full:scores(state(sim,0,memory(),'duel').input),
        vision:scores(state(sim,0,memory(),'vision').input),coach:{}};
      for(const c of commands)a.inputs.coach[c]=scores(state(sim,0,memory(),'coach',c).input);
      for(const id of ids.filter(k=>k!=='coach'))a[id]=scores(decide(sim,0,memory(),id,models[id]).pi);
      for(const c of commands)a.coach[c]=scores(decide(sim,0,memory(),'coach',models.coach,c).pi);
      if(mode==='earth'){
        const view=state(sim,0,memory(),'vision');
        drill.visible=view.input.slice(33,35);
        drill.masks=[];
        const image=pixels(sim,0,'balanced');
        for(let k=0;k<560;k++)if(image[k]>.001)drill.masks.push([k,Number(image[k].toFixed(4))]);
        drill.sight={};
        drill.body=scores(image.slice(560,566));
        drill.words={};
        for(const c of commands)drill.words[c]=Array.from(pixels(sim,0,c).slice(566));
        for(const c of commands)drill.sight[c]=scores(softmax(classify(imageActor,pixels(sim,0,c)).logits));
      }
    }
  }
}finally{await sim.close()}
const file=new URL('./index.html',import.meta.url);
const page=readFileSync(file,'utf8');
const marker=/(<script id="examples" type="application\/json">)[\s\S]*?(<\/script>)/;
if(!marker.test(page))throw Error('Missing examples block');
const data=JSON.stringify(drills);
if(data.includes('null'))throw Error('Incomplete or nonfinite example');
writeFileSync(file,page.replace(marker,(_,open,close)=>open+data+close));
console.log('Replayed three single decisions in Earth, assisted Moon and free Moon gravity.');
