// Observe the real worker and the visible ribbon across live and paused edits.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {mkdirSync} from 'node:fs';

const roots=[new URL(process.env.HOST_ORIGIN||'http://127.0.0.1:8866/')];
if(process.env.OFFLINE_PATH)roots.push(pathToFileURL(process.env.OFFLINE_PATH));
const out=process.env.CHECKS_DIR;
if(out)mkdirSync(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
try{
 for(const root of roots){
  const file=root.protocol==='file:',label=file?'offline':'web';
  const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  const errors=[];
  if(file)await page.context().setOffline(true);
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{
   window.edits=[];window.issues=[];
   window.Worker=class extends Worker{
    constructor(...args){
     super(...args);let last;
     this.addEventListener('message',({data:f})=>{
      if(f.type==='error'||f.type==='gravityRejected')issues.push(f.type);
      if(f.type!=='frame')return;
      const {red,blue,calls}=f.league??{red:'classic',blue:'classic',calls:[0,0]};
      window.current={red,blue,calls,lunar:f.lunar,boosters:f.boosters,t:f.t,gen:f.generation,style:f.style};
      if(f.gravityChange!==undefined){
       if(!last||f.t!==last.t||last.generation!==f.generation||last.play!==f.play||last.score.join()!==f.score.join()||
          f.xyz.some((v,i)=>v!==last.xyz[i])||f.ball.some((v,i)=>v!==last.ball[i]))issues.push('gravity edit changed the play');
       edits.push(current);
      }
      last=f;
     });
    }
   };
  });
  const tap=id=>page.locator('#'+id).tap();
  const shot=async name=>{if(out)await page.screenshot({path:out+'/'+label+'-auto-'+name+'.jpg',quality:91})};
  const names={coach:'Coach',vision:'Sight',lunar:'Lunar',memory:'Memory',sight:'Visual'};
  const check=async(red,blue,lunar,gen=1,editCount=0)=>{
   await page.waitForFunction(([gen,n])=>window.current?.gen===gen&&current.t>.4&&edits.length===n&&
     document.querySelector('#gravity').getAttribute('aria-busy')==='false',[gen,editCount],{timeout:15000});
   const {f,issues}=await page.evaluate(()=>({f:current,issues:window.issues}));
   assert.deepEqual(issues,[]);
   assert.deepEqual([f.red,f.blue,f.lunar,f.style],[red,blue,lunar,lunar?'first':'possession']);
   assert.ok(f.calls.every(n=>n>0));
   for(const [side,id] of [['red',red],['blue',blue]])assert.equal(await page.locator('#'+side+'Name').textContent(),names[id]);
   return f;
  };
  const open=async params=>{
    const u=new URL(root);u.search='?v=26&'+params;await page.goto(u.href,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>window.current?.t>.4&&document.querySelector('#load').hidden);
  };
  await open('scene=moon&boosters=on');
  assert.equal(await page.locator('#seed').inputValue(),'2620');
  await check('lunar','lunar',true);await shot('moon');
  await tap('quickBoost');const free=await check('lunar','lunar',true,1,1);assert.equal(free.boosters,false);
  await tap('play');await page.waitForTimeout(120);
  const paused=await page.evaluate(()=>current.t);
  await tap('gravity');const earth=await check('coach','vision',false,1,2);assert.equal(earth.t,paused);
  await tap('play');await page.waitForFunction(c=>current.calls.every((n,i)=>n>c[i]),earth.calls);
  await tap('gravity');await check('lunar','lunar',true,1,3);
  await tap('scenery');await check('coach','vision',false,1,4);
  await tap('matchup');await shot('lab');
  for(const side of ['red','blue'])assert.equal(await page.locator('#'+side+'Policy').inputValue(),'auto');
  await page.selectOption('#redPolicy','memory');await tap('kickoff');await check('memory','vision',false,2,4);
  if(!file)assert.equal(new URL(page.url()).searchParams.get('blue'),'auto');
  await tap('scenery');await check('memory','lunar',true,2,5);
  await tap('matchup');await tap('autoPolicies');await tap('kickoff');await check('lunar','lunar',true,3,5);
  if(!file)assert.ok(!new URL(page.url()).searchParams.has('red')&&!new URL(page.url()).searchParams.has('blue'));
  await tap('reset');await check('lunar','lunar',true,4,5);
  await open('scene=moon&gravity=earth');await check('coach','vision',false);
  assert.equal(await page.locator('#seed').inputValue(),'99');
  await open('scene=park');await check('coach','vision',false);await shot('park');
  await tap('matchup');await tap('swapPolicies');await tap('kickoff');await check('vision','coach',false,2);
  await tap('scenery');await check('vision','coach',true,2,1);
  assert.deepEqual(errors,[]);await page.close();
  console.log(label,'both defaults, live switches, paused gravity, booster independence, manual picks, swap and reset passed');
 }
}finally{await browser.close()}
