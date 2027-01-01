// Start browser_server.py, then run node browser/check-roles.mjs local host.
// OFFLINE_PATH=/path/to/Touchline.html enables the optional offline case.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const out=process.env.CHECKS_DIR;
const modes=process.argv.length>2?process.argv.slice(2):['local','host'];
const seed=Number(process.env.MATCH_SEED||2027);
const horizon=Number(process.env.ROLE_SECONDS||40);
assert(horizon>=5&&horizon<=180,'ROLE_SECONDS must be between 5 and 180');
if(out)fs.mkdirSync(out,{recursive:true});

// Attach listeners before the app starts. The audit never sends or edits packets.
function observe(){
  const a=window.roleAudit={frames:0,plays:0,plans:[0,0],threats:[0,0],attackingTicks:[0,0],
    approachTicks:[0,0],shotFrames:[0,0],turnovers:[],shown:[0,0],seconds:0,score:null,error:null};
  const frames=[],teams=['Red','Blue'];
  let last,plan,duration=180,displayed=-1;
  const check=(ok,message)=>{if(!ok)throw new Error(message)};
  function guard(fn){
    if(a.error)return;
    try{fn()}catch(e){a.error='At '+a.seconds+'s: '+e.message}
  }
  function inspect(f){
    if(f.type==='error')throw new Error(f.message);
    if(f.type==='ready')duration=f.duration;
    if(f.type!=='frame')return;
    const tick=Math.round(f.t*50),d=f.roles?.indexOf('Defend'),attack=1-d;
    a.seconds=f.t;
    check(tick===a.frames&&f.generation===1,'Transport restarted or skipped a tick');
    check(f.roles?.length===2&&d>=0&&f.roles[attack]==='Attack','Expected one attacker and one defender');
    check(f.intent?.length===2&&f.intent.every(x=>typeof x==='string'&&x.length),'Missing intent');
    check(f.xyz?.length===434&&f.xyz.every(Number.isFinite),'Invalid body transform');
    if(f.shotTarget!=null){
      const [x,y]=f.shotTarget;
      check(!f.done&&x===(attack?-7.5:7.5)&&Number.isFinite(y)&&Math.abs(y)<=1.08,
        'Shot arrow points outside the attacking goal or stayed visible after full time');
      a.shotFrames[attack]++;
    }
    const kickoff=last?.play!==f.play;
    if(kickoff){
      a.plays++;
      check(Math.hypot(f.xyz[427],f.xyz[428])<0.0001,'Kickoff missed centre');
    }else if(last.d!==d)a.turnovers.push({time:f.t,play:f.play,attacker:teams[attack]});
    if(kickoff||last.d!==d)check(f.plan,'No replacement plan on role change or kickoff');
    if(f.plan){
      plan=f.plan;
      check(plan.defender===d&&Math.abs(plan.t-f.t)<0.001,'Plan belongs to another player or clock tick');
      check(Number.isInteger(plan.index)&&plan.index>=0&&plan.index<7&&plan.choice,'Missing winning route');
      check(plan.routes.length===7&&plan.ball_paths.length===4,'Wrong candidate count');
      check(plan.weights.length===4&&Math.abs(plan.weights.reduce((x,y)=>x+y,0)-1)<0.0003,
        'Invalid forecast weights');
      for(const [paths,start,dims] of [[plan.routes,d?217:7,2],[plan.ball_paths,427,3]]){
        for(const path of paths){
          check(path.length===25&&path.every(p=>p.length===dims&&p.every(Number.isFinite)),'Invalid trajectory');
          check(path[0].every((v,i)=>Math.abs(v-f.xyz[start+i])<0.0001),'Trajectory starts at the wrong body');
        }
      }
      // In open space, sample the centre-shot branch just after impact.
      // A fixed +X goal would send Red's threat forecast the wrong way.
      const k=Math.ceil(plan.shot_delay*20)+1,shot=plan.ball_paths[2],p=shot[k];
      if(k+1<shot.length&&Math.abs(p[0])<4&&Math.abs(p[1])<2.8&&p[2]<0.6){
        check((shot[k+1][0]-p[0])*(d?1:-1)>0,'Forecast aimed toward the wrong goal');
        a.threats[d]++;
      }
      a.plans[d]++;
    }
    check(plan?.defender===d&&f.t-plan.t<0.221,'Stale defensive plan');
    const j=attack?217:7;
    if(!kickoff&&last.d===d){
      const dx=f.xyz[j]-last.x,dy=f.xyz[j+1]-last.y;
      const bx=f.xyz[427]-last.x,by=f.xyz[428]-last.y;
      if(dx*bx+dy*by>0.003*Math.hypot(bx,by))a.approachTicks[attack]++;
    }
    a.attackingTicks[attack]++;
    a.frames++;
    a.score=f.score;
    last={play:f.play,x:f.xyz[j],y:f.xyz[j+1],d};
    frames[tick]={d,choice:plan.choice,score:f.score.join()};
  }
  for(const key of ['Worker','WebSocket']){
    window[key]=class extends window[key]{
      constructor(...args){
        super(...args);
        this.addEventListener('message',e=>guard(()=>inspect(key==='Worker'?e.data:JSON.parse(e.data))));
      }
    };
  }
  addEventListener('DOMContentLoaded',()=>{
    const el=id=>document.getElementById(id);
    const text=id=>el(id).textContent.trim();
    // The renderer buffers poses. Match each visible update to the displayed
    // tick, which may be several frames older than the newest network message.
    new MutationObserver(()=>guard(()=>{
      const tick=Math.round(parseFloat(el('elapsed').style.transform.slice(7))*50*duration);
      if(!a.frames)return;
      check(tick>=displayed&&frames[tick],'Clock went backwards or displayed an unknown tick');
      displayed=tick;
      const {d,choice,score}=frames[tick];
      const [m,s]=text('clock').split(':').map(Number);
      check(m*60+s===Math.floor(tick/50),'Clock disagrees with the displayed pose');
      check([text('orange'),text('blue')].join()===score,'Score changed outside the engine');
      for(const [i,id] of ['orangeRole','blueRole'].entries()){
        check(text(id)===(d===i?'Defend':'Attack'),'Wrong '+teams[i]+' role at tick '+tick);
      }
      if(!el('legend').hidden){
        check(el('legend').dataset.defender===String(d)&&text('activeDefender')===teams[d],
          'Legend points to the wrong player at tick '+tick);
        check(text('mobileChoice')===choice&&text('defenseTeam')===teams[d]&&text('choice')===choice,
          'Stale route label at tick '+tick);
        a.shown[d]++;
      }
    })).observe(el('elapsed'),{attributes:true,attributeFilter:['style']});
  });
}

const browser=await chromium.launch({
  executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless:true,args:['--enable-webgl','--ignore-gpu-blocklist','--enable-unsafe-swiftshader']
});
async function test(mode){
  assert(['local','host','offline'].includes(mode));
  const mobile=mode!=='local';
  const viewport=mobile?{width:393,height:852}:{width:1280,height:720};
  const page=await browser.newPage({viewport,isMobile:mobile,hasTouch:mobile});
  const url=mode==='offline'?pathToFileURL(process.env.OFFLINE_PATH||'Touchline.html')
    :new URL(process.env.HOST_ORIGIN||'http://127.0.0.1:8765/');
  if(mode!=='offline')url.searchParams.set('mode',mode);
  url.searchParams.set('scene','park');
  url.searchParams.set('seed',seed);
  const errors=[],engines={workers:0,sockets:0};
  page.on('pageerror',e=>errors.push(e.message));
  page.on('worker',()=>engines.workers++);
  page.on('websocket',()=>engines.sockets++);
  if(mode==='offline')page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push('Network request while offline')});
  const press=id=>mobile?page.locator('#'+id).tap():page.locator('#'+id).click();
  const snap=async name=>{
    if(out)await page.screenshot({path:path.join(out,mode+'-'+name+'.jpg'),quality:91});
  };
  const wait=async seconds=>{
    await page.waitForFunction(seconds=>window.roleAudit.error||window.roleAudit.seconds>=seconds,
      seconds,{timeout:Math.max(45000,seconds*2200)});
    assert.equal(await page.evaluate(()=>window.roleAudit.error),null);
  };
  try{
    await page.addInitScript(observe);
    await page.goto(url.href,{waitUntil:'domcontentloaded'});
    await wait(.1);
    await press('routes');
    await wait(1);
    for(const id of ['orangeRole','blueRole','activeDefender','mobileChoice']){
      const loc=page.locator('#'+id);
      assert(await loc.isVisible(),id+' is hidden');
      const box=await loc.boundingBox();
      assert(box.x>=0&&box.y>=0&&box.x+box.width<=viewport.width&&box.y+box.height<=viewport.height,
        id+' extends beyond the viewport');
    }
    await snap('park');
    await press('scenery');
    await page.waitForFunction(()=>document.body.dataset.scenery==='moon');
    await wait(3);
    await snap('moon');
    if(mobile)await page.setViewportSize({width:844,height:390});
    for(let i=0;i<3;i++)await press('speed'); // 2× via the regular match control.
    await wait(horizon);
    await snap('finish');
    const result=await page.evaluate(()=>window.roleAudit);
    assert.equal(result.error,null);
    assert.equal(engines.sockets,mode==='host'?1:0);
    assert.equal(engines.workers,mode==='host'?0:1);
    assert.deepEqual(errors,[]);
    for(const key of ['plans','threats','shown','approachTicks'])
      assert(result[key].every(x=>x>0),'Both players need evidence of '+key);
    assert(result.turnovers.length,'No open-play change of possession');
    console.log('PASS',mode,JSON.stringify({...result,turnovers:result.turnovers.length}));
    if(out)fs.writeFileSync(path.join(out,mode+'-roles.json'),JSON.stringify({seed,mode,engines,...result},null,2)+'\n');
  }catch(e){
    console.error(mode,errors,await page.evaluate(()=>window.roleAudit).catch(()=>null));
    await snap('failure').catch(()=>{});
    throw e;
  }finally{await page.context().close()}
}
try{
  for(const mode of modes)await test(mode);
}finally{await browser.close()}
