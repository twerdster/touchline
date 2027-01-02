// Headless, local-only league comparison. Run from the repository root.
// JOBS=5 node browser/check-league-matches.mjs results
// POLICIES=league,duel SEEDS=43 VENUES=park DURATION=8 node browser/check-league-matches.mjs smoke
// AGGREGATE=1 node browser/check-league-matches.mjs results
// AUTO=1 requests both automatic slots and checks them against the specified pair.
// Repeat a command to resume it. Each directory may contain only one build,
// opponent, clock limit, coach setting, planning budget and playing style.
// The tables always include ALL completed games in that directory.
// 180 s games collect actual solver impacts. Short probes leave those columns blank.
// A projected effort checks lateral aim, ignoring height, bounce and obstruction.
// Recovery time is per player. Board idle time is a single game-wide measure.
import {automatic,resolveLineup} from './league/lineup.js';
import {chromium} from 'playwright-core';
import {createServer} from 'node:http';
import {readFileSync,writeFileSync,readdirSync,mkdirSync,renameSync,existsSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import assert from 'node:assert/strict';

const env=process.env, policies=['duel','sparse','league','memory','lunar','vision','coach','motor','sight'];
const all=['classic',...policies],number=(v,min,max)=>{
  const n=Number(v);
  assert(Number.isInteger(n)&&n>=min&&n<=max,'Invalid integer '+v);
  return n;
};
const select=(s,valid)=>{
  const a=[...new Set(s.split(','))];
  assert(a.every(k=>valid.includes(k)),'Expected a subset of '+valid.join(','));
  return a;
};
const output=resolve(process.argv[2]||'checks/league'),games=join(output,'games');
const digest=data=>createHash('sha256').update(data).digest('hex');
const write=(path,data)=>{
  const temp=path+'.'+process.pid+'.tmp';
  writeFileSync(temp,data);renameSync(temp,path);
};
const json=(path,data)=>write(path,JSON.stringify(data,null,2)+'\n');
const read=path=>JSON.parse(readFileSync(path,'utf8'));
const table=(name,rows)=>{
  if(!rows.length)return;
  const keys=Object.keys(rows[0]);
  // All columns are numbers, booleans or controlled identifiers.
  write(join(output,name+'.csv'),[keys.join(','),...rows.map(r=>keys.map(k=>r[k]).join(','))].join('\n')+'\n');
};
const round=x=>Math.round(1000*x)/1000;
const manifestPath=join(output,'manifest.json');
function aggregate(){
  const metadata=read(manifestPath),rows=[],groups=new Map();
  const paths=readdirSync(games).filter(name=>/^[a-z].*\.json$/.test(name)).sort();
  for(const name of paths){
    const g=read(join(games,name)),{red,blue,coach,venue,seed,side,challenger}=g.fixture;
    assert(g.run===metadata.run&&g.seconds===metadata.duration&&g.frames===metadata.duration*50+1,
      'Mismatched or incomplete result '+name);
    assert(name===[challenger,side,venue,seed].join('-')+'.json','Unexpected result filename '+name);
    const i=side==='red'?0:1,j=1-i,a=g.players[i],b=g.players[j];
    const row={challenger,opponent:metadata.opponent,venue,seed,side,red,blue,coach,seconds:g.seconds,
      full_match:g.complete,goals_for:g.score[i],goals_against:g.score[j],falls:a.falls,other_falls:b.falls,
      recovery_s:a.down,other_recovery_s:b.down,stands:a.stands,other_stands:b.stands,
      forward_efforts:a.forward,other_forward_efforts:b.forward,projected_on_frame:a.projected,
      other_projected_on_frame:b.projected,attack_s:a.attack,other_attack_s:b.attack,
      speed_p95_m_s:a.p95,other_speed_p95_m_s:b.p95,board_idle_s:g.boardIdle,
      returns:g.returns,first_goal_s:g.goalTimes[0]??null,policy_calls:a.calls,other_calls:b.calls,
      wall_s:g.wall,frames:g.frames};
    rows.push(row);
    for(const venueKey of [venue,'all']){
      const key=challenger+'/'+venueKey;
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(row);
    }
  }
  const totals=[];
  for(const [key,rows] of groups){
    const first=rows[0],sum=key=>round(rows.reduce((n,r)=>n+r[key],0));
    const sides=new Map();
    for(const r of rows){
      const id=r.venue+'-'+r.seed;
      if(!sides.has(id))sides.set(id,new Set());
      sides.get(id).add(r.side);
    }
    const pairs=[...sides.values()].filter(s=>s.size===2).length;
    const wins=rows.filter(r=>r.goals_for>r.goals_against).length;
    const losses=rows.filter(r=>r.goals_for<r.goals_against).length;
    const venue=key.split('/')[1];
    totals.push({challenger:first.challenger,opponent:first.opponent,venue,
      seconds_per_game:first.seconds,games:rows.length,pairs,unpaired_games:rows.length-2*pairs,
      wins:first.full_match?wins:null,draws:first.full_match?rows.length-wins-losses:null,losses:first.full_match?losses:null,
      goals_for:sum('goals_for'),goals_against:sum('goals_against'),falls:sum('falls'),other_falls:sum('other_falls'),
      recovery_s:sum('recovery_s'),other_recovery_s:sum('other_recovery_s'),
      forward_efforts:first.full_match?sum('forward_efforts'):null,other_forward_efforts:first.full_match?sum('other_forward_efforts'):null,
      projected_on_frame:first.full_match?sum('projected_on_frame'):null,
      other_projected_on_frame:first.full_match?sum('other_projected_on_frame'):null,
      board_idle_s:sum('board_idle_s'),policy_calls:sum('policy_calls')});
  }
  table('games',rows);table('summary',totals);
  console.log(rows.length+' games saved. '+totals.filter(r=>r.venue==='all').map(r=>
    r.challenger+' '+r.goals_for+'–'+r.goals_against+' ('+r.pairs+' pairs, '+r.unpaired_games+' unpaired)').join(', '));
}

// Unknown formation seeds in the shipped match fall
// back to 2027, so the harness must supply fresh kickoffs explicitly. Use the
// same ranges as full_match.kickoff with a local reproducible integer PRNG.
// No robot, ball, policy, dynamics, or clock code is modified.
function formations(seed){
  let x=seed;
  const random=()=>{x=(Math.imul(x,1664525)+1013904223)>>>0;return x/4294967296};
  return Array.from({length:100},()=>({
    lane:random()<.5?-1:1,start:round(3.25+random()),defense:round(3.65+.95*random()),
    width:round(.84*random()-.42),cover:round(1.94*random()-.97),
    pace:3.15,press:.58,strength:1,lean:true
  }));
}

async function runGame({fixture,metadata,formation,custom}){
  const {red,blue,coach,seed,venue}=fixture;
  const {mobile,duration,style}=metadata,lunar=venue!=='park',boosters=venue==='moon';
  const payload=Object.fromEntries(Object.entries(window.bins).map(([k,b])=>[k,b.slice(0)]));
  if(custom){
    const pitch=JSON.parse(new TextDecoder().decode(payload.pitch));
    pitch.formations[seed]=custom;
    payload.pitch=new TextEncoder().encode(JSON.stringify(pitch)).buffer;
  }
  const worker=new Worker(window.source);
  const started=performance.now(),players=[0,1].map(()=>({falls:0,stands:0,down:0,attack:0,jetTicks:0,speeds:[],calls:0}));
  const goalTimes=[];
  let prior=null,frames=0,restarts=0,boardIdle=0,returns=0,observedOpening;
  const check=(ok,why)=>{if(!ok)throw Error(why+' at tick '+frames)};
  try{
    return await new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(Error('No completion at tick '+frames)),600000);
      worker.onerror=e=>reject(Error(e.message||'Worker error'));
      worker.onmessage=({data:f})=>{
        try{
          if(f.type==='ready'){
            worker.postMessage({type:'speed',speed:1000});
            worker.postMessage({type:'start',seed,lunar,boosters,style,red,blue,coach,lab:metadata.auto?{red:'auto',blue:'auto',coach}:{red,blue,coach}});
            return;
          }
          check(f.type==='frame',f.message+' '+f.trace);
          check(f.t===frames/50&&f.done===(frames===9000),'Discontinuous match clock');
          check(f.xyz.length===434&&f.xyz.every(Number.isFinite)&&f.ball.every(Number.isFinite),'Invalid pose');
          check(f.lunar===lunar&&f.boosters===boosters,'Gravity or booster mismatch');
          check(f.score.length===2&&f.score.every(n=>Number.isInteger(n)&&n>=0),'Invalid score');
          check(f.roles.includes('Attack')&&f.roles.includes('Defend'),'Invalid role pair');
          const x=f.xyz[427],y=f.xyz[428];
          if(!prior){
            observedOpening=[f.xyz[7],f.xyz[8],f.xyz[217],f.xyz[218]];
            const expected=[-formation.start,formation.width,formation.defense,formation.cover];
            check(observedOpening.every((v,i)=>Math.abs(v-expected[i])<1e-5),'Unintended starting formation');
            check(Math.hypot(x,y)<1e-6&&f.play===0&&f.score[0]+f.score[1]===0,'Invalid kickoff');
          }else{
            const changes=f.score.map((n,i)=>n-prior.score[i]);
            check(changes.every(n=>n===0||n===1)&&changes[0]+changes[1]<=1,'Score jumped');
            if(changes[0]||changes[1])goalTimes.push(f.t);
          }
          if(f.reason){
            check(f.reason==='goal'&&goalTimes.length===restarts+1&&Math.hypot(x,y)<1e-6,'Unexpected restart');
            restarts++;
          }
          check(f.play===restarts,'Play changed without a goal');
          if(f.event==='return')returns++;
          if(f.league){
            check(f.league.red===red&&f.league.blue===blue,'Policy selection mismatch');
            if([red,blue].some(p=>p==='coach'||p==='sight'))check(f.league.coach===coach,'Coach command mismatch');
          }else check(red==='classic'&&blue==='classic','Missing policy telemetry');
          let closest=Infinity;
          for(const i of [0,1]){
            const p=players[i],k=7+210*i,h=f.xyz;
            const calls=f.league?.calls[i]??0;
            check(Number.isInteger(calls)&&calls>=p.calls,'Invalid cumulative inference count');
            p.calls=calls;
            check(f.jets[i]>=0&&f.jets[i]<=1&&(boosters||f.jets[i]===0),'Unexpected thrust');
            if(f.jets[i]>0)p.jetTicks++;
            if(f.recovery[i]&&(!prior?.recovery[i]||f.reason))p.falls++;
            if(prior){
              if(prior.roles[i]==='Attack')p.attack++;
              if(prior.recovery[i])p.down++;
              if(!f.reason&&prior.recovery[i]&&!f.recovery[i])p.stands++;
              if(!f.reason&&!prior.recovery[i]&&!f.recovery[i])
                p.speeds.push(50*Math.hypot(h[k]-prior.xyz[k],h[k+1]-prior.xyz[k+1]));
            }
            closest=Math.min(closest,Math.hypot(h[k]-x,h[k+1]-y));
          }
          if((Math.abs(y)>=4.54||(Math.abs(x)>=6.94&&Math.abs(y)>1.54))&&
             Math.hypot(f.ball[0],f.ball[1])<.36&&closest<.95)boardIdle++;
          prior=f;frames++;
          if(frames<=duration*50)return;
          clearTimeout(timeout);
          for(const i of [0,1]){
            const p=players[i];
            if([red,blue][i]!=='classic')check(p.calls>0,'Selected policy never evaluated');
            else check(!p.calls,'Classic player unexpectedly evaluated a policy');
            p.attack/=50;p.down/=50;
            p.speeds.sort((a,b)=>a-b);
            p.p95=p.speeds[Math.floor(.95*p.speeds.length)]??null;
            delete p.speeds;
            p.forward=p.projected=f.done?0:null;
          }
          if(f.done){
            const s=f.stats;
            check(Math.abs(players[0].attack+players[1].attack-180)<1e-6,'Lost attack time');
            check(s.jetTicks.every((n,i)=>n>=players[i].jetTicks&&n-players[i].jetTicks<=restarts),
              'Thrust counters disagree with the simulation');
            check(s.seconds===180&&s.placements===0&&s.returns===returns,'Unrequested edit or missing return');
            check(s.goalTimes.length===goalTimes.length&&s.goalTimes.every((t,i)=>
              Math.abs(goalTimes[i]-t)<.02),'Goal timing mismatch');
            check(s.plays===restarts+1&&(s.restarts.goal||0)===restarts,'Restart accounting mismatch');
            check(s.score.every((n,i)=>n===f.score[i]),'Score disagrees with final totals');
            if(red!=='classic'||blue!=='classic')check(s.league?.calls.every((v,i)=>v===players[i].calls),'Final policy counters disagree');
            // A fall or stand can occur during the last physics step of a
            // scoring play. The restart packet has already cleared that pose.
            for(const key of ['falls','stands']){
              const missed=s[key]-players[0][key]-players[1][key];
              check(missed>=0&&missed<=2*restarts,'Bad recovery accounting');
            }
            let last=null;
            for(const c of s.ballImpacts){
              if(c.player==='both')continue;
              const i=c.player,dir=1-2*i,[vx,vy]=c.after,[x,y]=c.xy;
              if(dir*vx<1.25||dir*(vx-c.before[0])<.5)continue;
              if(last?.player===i&&c.t-last.t<.35)continue;
              players[i].forward++;last=c;
              if(dir*x<7.5&&Math.abs(y+(7.5*dir-x)*vy/vx)<=1.35)players[i].projected++;
            }
          }
          resolve({run:metadata.run,fixture,players,observedOpening,formation,
            seconds:f.t,frames,complete:f.done,score:f.score,goalTimes:f.stats?.goalTimes??goalTimes,
            restarts,returns,boardIdle:boardIdle/50,wall:(performance.now()-started)/1000,stats:f.stats});
        }catch(e){clearTimeout(timeout);reject(e)}
      };
      worker.postMessage({type:'boot',data:{...payload,mobile}},Object.values(payload));
    });
  }finally{worker.terminate()}
}

async function main(){
  if(env.AGGREGATE==='1'){aggregate();return}
  const chosen=select(env.POLICIES||policies.join(','),all);
  const opponent=env.OPPONENT||'classic',coach=env.COACH||'balanced',style=env.STYLE||'auto';
  assert(all.includes(opponent)&&['balanced','press','defend','shoot'].includes(coach));
  assert(['auto','first','possession'].includes(style));
  const venues=select(env.VENUES||'park,moon',['park','moon','free']);
  const sides=select(env.SIDES||'red,blue',['red','blue']);
  const jobs=number(env.JOBS??3,1,24),duration=number(env.DURATION??180,1,180);
  const dist=resolve(env.MATCH_DIST||fileURLToPath(new URL('dist',import.meta.url)));
  const bins=['worker','gait','ort','mujoco','match','ball','tracker','getup','pitch'];
  const data=Object.fromEntries(bins.map(k=>[k,readFileSync(join(dist,k+'.bin'))]));
  const hashes=Object.fromEntries(bins.map(k=>[k,digest(data[k])]));
  const pitch=JSON.parse(gunzipSync(data.pitch));
  const metadata={schema:1,hashes,opponent,coach,style,duration,mobile:env.MOBILE!=='0'};
  if(env.AUTO==='1')metadata.auto=true;
  metadata.run=digest(JSON.stringify(metadata));
  mkdirSync(games,{recursive:true});
  if(existsSync(manifestPath))assert.deepEqual(read(manifestPath),metadata,'Use a fresh result directory for different inputs');
  else json(manifestPath,metadata);
  const queue=[];
  for(const venue of venues){
    const seeds=env.SEEDS?.split(',')??[venue==='park'?25019:25781];
    for(const seed of new Set(seeds.map(s=>number(s,1,0xffffffff)))){
      assert(![701,702,703].includes(seed),'Choose regular kickoffs only');
      const custom=pitch.formations[seed]?null:formations(seed);
      const formation=(custom||pitch.formations[seed])[0];
      for(const challenger of chosen)for(const side of sides){
        if(challenger===opponent&&side!==sides[0])continue;
        const red=side==='red'?challenger:opponent,blue=side==='blue'?challenger:opponent;
        if(metadata.auto){
          const expected=resolveLineup(automatic,venue!=='park');
          assert.deepEqual([red,blue],[expected.red,expected.blue],'Specify the Auto players in lineup order');
        }
        const fixture={red,blue,challenger,side,venue,seed,coach};
        const path=join(games,[challenger,side,venue,seed].join('-')+'.json');
        if(existsSync(path)){
          const r=read(path);assert.deepEqual(r.fixture,fixture);assert.deepEqual(r.formation,formation);
          continue;
        }
        queue.push({path,fixture,formation,custom});
      }
    }
  }
  // Interleave venues for each challenger so early progress includes both
  // colors and gravities. Only complete pairs should inform comparisons.
  queue.sort((a,b)=>chosen.indexOf(a.fixture.challenger)-chosen.indexOf(b.fixture.challenger));
  if(!queue.length){aggregate();return}
  const server=createServer((req,res)=>{
    const k=/^\/([a-z]+)\.bin$/.exec(req.url)?.[1];
    if(k&&Object.hasOwn(data,k))res.end(data[k]);
    else{res.setHeader('Content-Type','text/html');res.end('<title>Local match evaluation</title>')}
  });
  await new Promise(done=>server.listen(0,'127.0.0.1',done));
  let browser;
  try{
    browser=await chromium.launch({executablePath:env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      headless:true,args:['--disable-gpu']});
    const count=queue.length;
    let done=0;
    const lane=async()=>{
      const page=await browser.newPage();
      try{
        await page.goto('http://127.0.0.1:'+server.address().port);
        await page.evaluate(async keys=>{
          const get=async k=>new Response((await fetch(k+'.bin')).body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
          window.source=URL.createObjectURL(new Blob([await get('worker')],{type:'text/javascript'}));
          window.bins=Object.fromEntries(await Promise.all(keys.filter(k=>k!=='worker').map(async k=>[k,await get(k)])));
        },bins);
        while(queue.length){
          const {path,fixture,formation,custom}=queue.shift();
          try{
            const g=await page.evaluate(runGame,{fixture,metadata,formation,custom});
            json(path,g);
            console.log(++done+'/'+count,fixture.venue,fixture.seed,fixture.red,fixture.blue,g.score.join('–'),
              'falls',g.players.map(p=>p.falls).join('/'),'calls',g.players.map(p=>p.calls).join('/'),round(g.wall)+'s');
          }catch(e){throw Error(JSON.stringify(fixture)+' '+e.message)}
        }
      }finally{await page.close()}
    };
    const lanes=await Promise.allSettled(Array.from({length:Math.min(count,jobs)},lane));
    aggregate();
    const errors=lanes.filter(x=>x.status==='rejected').map(x=>x.reason);
    if(errors.length)throw new AggregateError(errors,'Some lanes failed. Resume the same command after investigating.');
  }finally{
    await browser?.close();server.closeAllConnections();server.close();
  }
}
await main();
