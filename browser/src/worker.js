import init from '@mujoco/mujoco';
import * as ort from 'onnxruntime-web/wasm';
import {Football as Match} from '../control/football.js';
let match, initArgs, defaults, timer, running=false, busy=false, speed=1, due=0, reset, generation=0;
// Yield overdue batches to the browser without the nested-timer delay.
// Invalidate queued messages if a pause, edit or reset supersedes them.
const pump=typeof MessageChannel==='function'?new MessageChannel():null;
let ticket=0;
if(pump)pump.port1.onmessage=e=>{if(e.data===ticket)run()};
const fail=e=>{running=false;reset=undefined;edits.length=0;clearTimeout(timer);postMessage({type:'error',message:String(e?.message||e),trace:e?.stack})};
const read=buf=>new TextDecoder().decode(buf);
async function boot(data){
  const physics=init({locateFile:path=>path,wasmBinary:new Uint8Array(data.mujoco)});
  ort.env.wasm.numThreads=1; ort.env.wasm.proxy=false;
  ort.env.wasm.wasmBinary=data.ort;
  const tracker=ort.InferenceSession.create(new Uint8Array(data.tracker),{executionProviders:['wasm'],graphOptimizationLevel:'all'});
  const recovery=ort.InferenceSession.create(new Uint8Array(data.getup),{executionProviders:['wasm']});
  const [mj,session,getup]=await Promise.all([physics,tracker,recovery]);
  initArgs=[mj,ort,session,JSON.parse(read(data.gait)),JSON.parse(read(data.pitch)),read(data.match),read(data.ball)];
  defaults={mobile:!!data.mobile,getup};
  // Compile both models up front. Empty fields run the smaller solver.
  match=new Match(...initArgs,{...defaults,size:data.size});
  match.prepareObjects();
  postMessage({type:'ready',duration:180});
}
const edits=[];
function setViews(cmd){
  match.perception=!!cmd.perception;
  match.targets=!!cmd.targets;
  match.showTrails=!!cmd.showTrails;
  match.fullPlan=!match.showTrails&&!!cmd.fullPlan;
}
function send(placement,gravityChange){
  const msg=match.packet();msg.generation=generation;if(placement!==undefined)msg.placement=placement;
  if(gravityChange!==undefined)msg.gravityChange=gravityChange;
  const buffers=[msg.xyz.buffer];
  if(msg.motionPaths)buffers.push(msg.motionPaths.buffer);
  if(msg.posePlan)buffers.push(msg.posePlan.buffer);
  if(msg.future)buffers.push(msg.future.buffer);
  postMessage(msg,buffers);
  if(msg.done&&reset===undefined)running=false;
}
function schedule(){
  if(!match||busy||(!running&&!edits.length&&reset===undefined))return;
  clearTimeout(timer);
  const delay=due-performance.now(),id=++ticket;
  if(pump&&delay<=0)pump.port2.postMessage(id);
  else timer=setTimeout(run,Math.max(0,delay));
}
async function run(){
  if(busy||(!running&&!edits.length&&reset===undefined))return;
  busy=true;
  try{
    if(reset!==undefined){
      const lab=reset.lab??{red:reset.red,blue:reset.blue,coach:reset.coach};
      const size=[2,3].includes(reset.size)?reset.size:1;
      if(initArgs&&size!==match.size){
        const old=match;
        match=new Match(...initArgs,{...defaults,size});
        old.disposeAlternate();match.prepareObjects();
        for(const r of old.assists||[])r?.input.dispose?.();
        old.strikes?.dispose();old.forecast.dispose();old.fk.delete();old.live.delete();old.model.delete();
      }
      if(match.props)match.objects(false);
      setViews(reset);
      match.start(reset.seed,reset.lunar===true,reset.boosters!==false,reset.style,lab);
      if(reset.props&&reset.drop){match.objects(true);match.obstacles.command({type:'throw',kind:reset.drop,x:reset.drop==='hurdle'?-1.44:-1.8,y:.1})}
      generation=reset.generation??(generation+1);reset=undefined;
      send();due=performance.now()+20/speed;
    }else if(edits.length){
      const cmd=edits.shift(),{type,requestId,lunar,boosters,x,y,generation:g}=cmd;
      if(type==='gravity'){
        if(g===generation&&Number.isInteger(requestId)&&match.changeGravity(lunar,boosters))send(undefined,requestId);
        else postMessage({type:'gravityRejected',requestId,generation});
      }else if(type!=='placeBall'){
        if(g===generation){
          if(type==='view')setViews(cmd);
          else if(type==='lineup')match.changeLineup(cmd.lab);
          else if(type==='clearProps')match.objects(false);
          else{
            if(type==='throw')match.objects(true);
            match.obstacles.command(cmd);
          }
          send();
        }
      }else if(g===generation&&match.placeBall(x,y))send(requestId);
      else postMessage({type:'placementRejected',requestId,generation});
      due=performance.now()+20/speed;
    }else{
      const until=performance.now()+14;
      do{
        await match.step();send(); due+=20/speed;
      }while(running&&!edits.length&&reset===undefined&&due<=performance.now()&&performance.now()<until);
      due=Math.max(due,performance.now()-220);
    }
  }catch(e){fail(e)}
  finally{busy=false;schedule()}
}
self.onmessage=({data:cmd})=>{
  if(cmd.type==='boot'){boot(cmd.data).catch(fail);return}
  if(cmd.type==='start'||cmd.type==='reset'){edits.length=0;reset=cmd;running=true}
  if(cmd.type==='placeBall'||cmd.type==='gravity')edits.push(cmd);
  if(['view','lineup','throw','clearProps'].includes(cmd.type))edits.push(cmd);
  // The spring target is sampled by the next physics substep. Pointer movement
  // must never reschedule the timer or it could starve the simulation.
  if(cmd.type==='tug'||cmd.type==='pull'){
    if(match&&cmd.generation===generation&&(running||cmd.release))match.obstacles.command(cmd);
    return;
  }
  if(cmd.type==='pause'){running=false;match?.obstacles?.release()}
  if(cmd.type==='resume'&&match?.tick<9000)running=true;
  if(cmd.type==='speed')speed=cmd.speed;
  if(cmd.type==='pause'){ticket++;clearTimeout(timer)}
  due=performance.now();schedule();
};
