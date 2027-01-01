// Exercise the actual bundled worker in isolated Chrome, including its two WASM runtimes.
import {chromium} from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
process.chdir(fileURLToPath(new URL('.',import.meta.url)));
const distribution=process.env.MATCH_DIST||'dist';
const app=http.createServer((req,res)=>{
 if(!/^\/[a-z]+\.bin$/.test(req.url)){res.setHeader('Content-Type','text/html');return res.end('<title>Worker test</title>');}
 fs.createReadStream(distribution+req.url).pipe(res);
});
await new Promise(r=>app.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
try{
 const page=await browser.newPage();page.on('console',s=>console.log(s.text().slice(0,550)));page.on('pageerror',console.error);
 await page.goto('http://127.0.0.1:'+app.address().port);
 const result=await page.evaluate(async({seed,lunar,mobile,boosters})=>{
  const get=async k=>new Response((await fetch(k+'.bin')).body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const data={};await Promise.all(['gait','ort','mujoco','match','ball','tracker','getup','pitch'].map(async k=>data[k]=await get(k)));
  const worker=new Worker(URL.createObjectURL(new Blob([await get('worker')],{type:'text/javascript'})));
  return new Promise((ok,fail)=>{
    const activity=[],events=[],speedSamples=[];let prior=null,downtime=0,still=0,quiet=0,last=[0,0];
    const closeSpells=[], approach=[0,0],intentTicks=[{},{}];
    const observedJets=[0,0],jetBursts=[0,0],longestPulse=[0,0],streak=[0,0],highestPelvis=[0,0];
    const firstBurn=[null,null];
    let held=null,boardIdle=0,boardRun=0,longestBoard=0,boardCrowded=0;
    const finishSpell=()=>{
      if(held&&held.ticks>=25)closeSpells.push({start:held.start,seconds:held.ticks/50,place:held.place});
      held=null;
    };
    let start,lastPlay=-1,lastAttacker=-1,turnovers=0,frames=0,prev=-1,plans=0,changes=0,peak=0,ball=0,touch=0;
    const timeout=setTimeout(()=>fail(Error('Timeout '+prev)),400000);
    worker.onerror=e=>fail(Error(e.message||'worker load error'));
    worker.onmessage=e=>{
      const f=e.data;
      if(f.type==='ready'){start=performance.now();worker.postMessage({type:'speed',speed:1000});worker.postMessage({type:'start',seed,lunar,boosters});return}
      if(f.type!=='frame')return fail(Error(f.message+' '+f.trace));
      if(f.xyz.length!==434||!f.xyz.every(Number.isFinite)||Math.round(f.t*50)!==prev+1||Math.abs(f.xyz[429])>20)return fail(Error('Discontinuous / bad pose '+f.t));
      if(f.lunar!==lunar||f.jets?.length!==2||f.jets.some(u=>!Number.isFinite(u)||u<0||u>1))
        return fail(Error('Invalid gravity or thruster packet at '+f.t));
      // Count player-seconds. Exclude falls and discontinuities at goal restarts
      // from the distribution of horizontal pelvis speed (metres per second).
      for(let i=0;i<2;i++){
        const k=i*210+7;
        if(prior&&prior.play===f.play&&!f.recovery[i]&&!prior.recovery[i]&&!f.reason)
          speedSamples.push(Math.hypot(f.xyz[k]-prior.xyz[k],f.xyz[k+1]-prior.xyz[k+1])*50);
        if(f.recovery[i])downtime++;
      }
      prior=f;
      for(let i=0;i<2;i++){
        highestPelvis[i]=Math.max(highestPelvis[i],f.xyz[9+210*i]);
        if(f.jets[i]===0){streak[i]=0;continue}
        if(!lunar||!boosters)return fail(Error('Unexpected thrust with assistance disabled'));
        if(!streak[i])jetBursts[i]++;
        firstBurn[i]??=f.t;
        observedJets[i]++;
        longestPulse[i]=Math.max(longestPulse[i],++streak[i]);
      }
      const a=f.roles.indexOf('Attack');
      if(a<0||f.roles[1-a]!=='Defend'||(f.plan&&f.plan.defender!==1-a))
        return fail(Error('Inconsistent roles at '+f.t));
      if(f.play===lastPlay&&a!==lastAttacker)turnovers++;
      if((f.play!==lastPlay||a!==lastAttacker)&&!f.plan)return fail(Error('Missing new plan at '+f.t));
      lastPlay=f.play;lastAttacker=a;
      if(f.done&&turnovers!==f.stats.turnovers)return fail(Error('Turnover count disagrees with live frames'));
      prev++;frames++;if(f.reason)changes++;if(f.plan)plans++;
      if(f.t===0&&Math.hypot(f.xyz[427],f.xyz[428])>1e-6)return fail(Error('Ball off centre'));
      if(f.t===1)peak=Math.abs(f.xyz[7]+3.7);
      ball=Math.max(ball,Math.hypot(...f.ball));if(f.t<6&&Math.hypot(f.ball[0],f.ball[1])>0.2)touch++;
      if(f.reason&&f.reason!=='goal')return fail(Error('Non-goal restart at '+f.t));
      const p=[f.xyz[427],f.xyz[428]];
      // Count every continuous half-second in which the ball scarcely moves
      // and an upright player is close enough to make a short approach.
      const near=[0,1].map(i=>Math.hypot(f.xyz[i*210+7]-p[0],f.xyz[i*210+8]-p[1]));
      const board=Math.abs(p[1])>=4.54||(Math.abs(p[0])>=6.94&&Math.abs(p[1])>1.54);
      const idle=board&&Math.hypot(f.ball[0],f.ball[1])<.36&&Math.min(...near)<.95;
      if(idle){boardIdle++;longestBoard=Math.max(longestBoard,++boardRun)}else boardRun=0;
      if(board&&Math.max(...near)<1.05)boardCrowded++;
      const reachable=near.some((d,i)=>d<.85&&!f.recovery[i]);
      if(f.reason||f.event||!reachable||Math.hypot(f.ball[0],f.ball[1])>.32||
        Math.abs(p[0])>=7.5||Math.abs(p[1])>=5.1||f.xyz[429]>.23)finishSpell();
      else{
        if(!held)held={start:f.t,place:p,ticks:0};
        held.ticks++;
      }
      if(f.done)finishSpell();
      for(let i=0;i<2;i++)if(near[i]<.85){
        approach[i]++;const intent=f.intent[i];
        intentTicks[i][intent]=(intentTicks[i][intent]||0)+1;
      }
      if(f.event||f.reason)events.push([f.t,f.event||f.reason]);
      if(Math.hypot(p[0]-last[0],p[1]-last[1])>.18){last=p;still=0}
      else quiet=Math.max(quiet,++still);
      if(prev%50===0)activity.push([f.t,...p,...f.recovery]);
      if(prev%500===0||f.reason||[50,100,150].includes(prev))console.log(f.t,f.play,f.reason||'',f.score.join('-'),f.xyz[9].toFixed(2),f.xyz[219].toFixed(2),'wall',Math.round(performance.now()-start));
      if(f.done){
        clearTimeout(timeout);
        speedSamples.sort((a,b)=>a-b);
        ok({p95:speedSamples[Math.floor(speedSamples.length*.95)],p50:speedSamples[Math.floor(speedSamples.length*.5)],
          downtime:downtime/50,boardIdle:boardIdle/50,longestBoard:longestBoard/50,boardCrowded:boardCrowded/50,activity,events,closeSpells,approach,intentTicks,observedJets,jetBursts,longestPulse,firstBurn,highestPelvis,maxStationary:quiet/50,frames,plans,changes,peak,ball,touch,wall:(performance.now()-start)/1000,...f.stats});worker.terminate();}
    };
    worker.postMessage({type:'boot',data:{...data,mobile}},Object.values(data));
  });
 },{seed:Number(process.argv[3]||2027),lunar:process.env.MOON==='1',mobile:process.env.MOBILE==='1',boosters:process.env.BOOSTERS!=='0'});
 result.nearIdleSeconds=Number(result.closeSpells.reduce((sum,c)=>sum+c.seconds,0).toFixed(2));
 result.longestNearIdle=Math.max(0,...result.closeSpells.map(c=>c.seconds));
 // Read actual impulses, counting consecutive contacts from one swing only once.
 const efforts=[];const onFrame=[];
 for(const c of result.ballImpacts){
   if(c.player==='both')continue;
   const {player:i,after:[vx,vy],before:[ux,uy],xy:[x,y]}=c,sign=1-2*i;
   if(sign*vx<1.25||(vx-ux)*sign<.5)continue;
   if(efforts.at(-1)?.player===i&&c.t-efforts.at(-1).t<.35)continue;
   efforts.push(c);const end=y+(7.5*sign-x)*vy/vx;
   if(Math.abs(end)<=1.35&&sign*x<7.5)onFrame.push(c);
 }
 result.forwardContacts=efforts.map(c=>[c.t,c.player]);
 result.goalDirected=onFrame.map(c=>[c.t,c.player]);
 if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify(result,null,2));
 if(![0,1].every(i=>result.longestPulse[i]<=4 && (result.lunar&&result.boosters?result.observedJets[i]>0:result.observedJets[i]===0)
      && result.jetTicks[i]>=result.observedJets[i] && result.jetTicks[i]-result.observedJets[i]<=result.changes))
    throw Error('Thrust packets do not match bounded solver pulses');
 if(result.frames!==9001 || result.seconds!==180 || result.touch<=0||result.plans<880||result.kickTrials<=0||result.falls>20)throw Error('Match audit failed '+JSON.stringify({frames:result.frames,seconds:result.seconds,touch:result.touch,plans:result.plans,trials:result.kickTrials,falls:result.falls}));
 if(result.turnovers<1||Math.abs(result.attackSeconds[0]+result.attackSeconds[1]-180)>1e-6||
    result.defenseByPlayer[0]+result.defenseByPlayer[1]!==result.plans||
    ![0,1].every(i=>result.attackSeconds[i]>0&&result.defenseByPlayer[i]>0&&result.attackSwings[i]>0&&
      result.ballImpacts.some(c=>c.player===i&&c.attacker===i&&(c.after[0]-c.before[0])*(1-2*i)>.24)))
    throw Error('Did not verify two-way play');
 console.log(JSON.stringify({...result,activity:undefined,closeSpells:undefined,ballImpacts:result.ballImpacts.length,forwardContacts:efforts.length,goalDirected:onFrame.length},null,2));
}finally{await browser.close();app.closeAllConnections();app.close()}
