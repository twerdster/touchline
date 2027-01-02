// Use the unmodified player and observe messages crossing the live worker.
// Checks the same gestures and layout on Pages and network-blocked file://.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {mkdirSync} from 'node:fs';

const out=process.env.CHECKS_DIR;
if(out)mkdirSync(out,{recursive:true});
const roots=[new URL(process.env.HOST_ORIGIN||'http://127.0.0.1:8867/')];
if(process.env.OFFLINE_PATH)roots.push(pathToFileURL(process.env.OFFLINE_PATH));
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
try{
 for(const root of roots){
   const offline=root.protocol==='file:',label=offline?'file':'site';
   const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
   if(offline)await page.context().setOffline(true);
   const errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   await page.addInitScript(()=>{
     window.f=null;window.issues=[];window.tugs=0;window.endTug=0;window.samples=0;window.contacts=[];
     window.Worker=class extends Worker{
       constructor(...args){
         super(...args);
         this.addEventListener('message',({data})=>{
           if(data.type==='error')issues.push(data.message);
           if(data.type!=='frame')return;
           if(!data.xyz.every(Number.isFinite))issues.push('non-finite pose');
           if(data.props?.tug)tugs++;
           if(f?.props?.tug&&!data.props?.tug)endTug++;
           if(data.squad?.completed>0&&contacts.length===0)contacts.push(data.squad.recent);
           window.f=data;
         });
       }
     };
     const start=AudioBufferSourceNode.prototype.start;
     AudioBufferSourceNode.prototype.start=function(...a){samples++;return start.apply(this,a)};
   });
   const tap=id=>page.locator('#'+id).tap();
   const shot=async k=>{if(out)await page.screenshot({path:out+'/'+label+'-'+k+'.jpg',quality:90})};
   const wait=async fn=>page.waitForFunction(fn,undefined,{timeout:35000});
   const open=async q=>{
     const u=new URL(root);u.search='?v=29&'+q;
     await page.goto(u.href,{waitUntil:'domcontentloaded'});
     await wait(()=>f?.t>.12&&document.querySelector('#load').hidden);
   };
   try{
     await open('scene=park&teams=2&seed=704&targets=on');
     await tap('audio');await wait(()=>f.t>=3.1&&samples>1);await tap('play');
     await wait(()=>document.querySelector('#state').textContent==='PAUSED');
     assert.equal(await page.evaluate(()=>contacts.length),1);
     await shot('pair');
     const frozen=()=>page.evaluate(()=>[f.t,f.play,f.generation,f.score,Array.from(f.xyz)]);
     const before=await frozen();
     await page.selectOption('#redAI','sight');await page.selectOption('#blueAI','memory');
     await wait(()=>f.league?.red==='sight'&&f.league?.blue==='memory');
     assert.deepEqual(await frozen(),before);
     assert.equal(new URL(page.url()).searchParams.get('red'),'sight');
     await tap('engine');await tap('perception');await tap('targets');
     await wait(()=>f.seen?.length===2&&!f.future);await tap('engine');
     await tap('play');await wait(()=>f.seen?.[0]?.image?.length===560&&f.league.calls[1]>2);
     await tap('engine');await page.selectOption('#teamSize','3');await tap('playground');await tap('targets');await tap('kickoff');
     await wait(()=>f.generation===2&&f.xyz.length===1274&&f.future?.length===546&&f.t>.2);
     await tap('play');await shot('trio');
     for(const [index,k] of ['hurdle','chair','table','fridge','sink'].entries()){
       await page.locator('button[data-kind="'+k+'"]').tap();
       await page.touchscreen.tap(70+index*62,425+index*31);
       await page.waitForFunction(n=>f.props?.items.length===n,index+1);
     }
     assert.equal(await page.evaluate(()=>f.props.items.at(-1).kind),'sink');
     await tap('play');await wait(()=>f.t>1.9);await shot('playground');
     await tap('clearProps');await wait(()=>!f.props?.items.length);
     await tap('scenery');await wait(()=>f.lunar&&f.jets.length===6);
     await tap('play');await tap('engine');
     await page.selectOption('#teamSize','1');await tap('playground');
     await tap('perception');await tap('targets');await page.selectOption('#seed','99');await tap('kickoff');
     await wait(()=>f.generation===3&&f.xyz.length===434&&f.t>.1&&!f.props);
     await tap('speed');await tap('speed');await shot('tug-start');
     // Find the player within a small screen-space sweep left of the ball.
     // A missed grab is a normal orbit, so move only a few pixels on misses.
     const box=await page.locator('#ballTarget').boundingBox();
     for(const [dx,dy] of [[-116,37],[-100,30],[-135,42],[-80,28],[-66,16],[-45,10],[-96,0],[-136,75],[-54,40]]){
       const x=box.x+box.width/2+dx,y=box.y+box.height/2+dy;
       await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+6,y);
       await page.waitForTimeout(155);
       const hit=await page.evaluate(()=>!!tugs);
       if(hit){await page.mouse.move(x+111,y+75,{steps:7});await page.waitForTimeout(250);await shot('tug')}
       await page.mouse.up();if(hit)break;
     }
     assert.ok(await page.evaluate(()=>tugs>0),'No robot picked');
     await wait(()=>endTug>0&&!f.props?.tug);
     await tap('play');
     for(const [width,height] of [[320,568],[390,844],[568,320],[844,390],[1280,800]]){
       await page.setViewportSize({width,height});await page.waitForTimeout(110);
       const inaccessible=await page.evaluate(()=>['redAI','blueAI','orangeCam','blueCam','engine','scenery','gravity','quickBoost','matchup','github'].filter(id=>{
         const el=document.getElementById(id),b=el.getBoundingClientRect();
         return !b.width||!el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));
       }));
       await shot('w'+width);assert.deepEqual(inaccessible,[],label+' width '+width+' inactive '+inaccessible);
     }
     assert.deepEqual([...errors,...await page.evaluate(()=>issues)],[]);
     console.log(label,'lead policy edits, goal clock, pass, sound, views, 2→3→1, all props, tug/release and five viewports passed',await page.evaluate(()=>({samples,tugs,contacts})));
     await page.setViewportSize({width:390,height:844});
     await open('scene=moon&teams=3&boosters=on&seed=704');
     await wait(()=>f.t>=3&&f.squad?.completed>=1);
     assert.equal(await page.evaluate(()=>f.xyz.length),1274);await shot('lunar-pass');
     await open('scene=park&seed=99&props=on&drop=hurdle&speed=0.5');
     await wait(()=>f.props?.responses.some(r=>r.action==='step'));
     assert.equal(await page.locator('#speed').textContent(),'0.5×');
     await shot('beam');await wait(()=>f.t>2.75);
     const cleared=await page.evaluate(()=>({at:f.xyz[7],x:f.props.items[0].q[0],z:f.xyz[9],down:f.recovery[0]}));
     assert.ok(cleared.at>cleared.x+.4&&cleared.z>.56&&!cleared.down);
     assert.deepEqual([...errors,...await page.evaluate(()=>issues)],[]);
     console.log(label,'lunar 3v3 pass and Park hurdle positions verified');
     for(const venue of ['park','moon']){
       await open('scene='+venue+'&seed=99&props=on&drop=sink');
       await wait(()=>f.t>1.16&&f.props?.items[0]?.kind==='sink');
       await tap('play');
       await shot(venue+'-sink');
       assert.ok(await page.evaluate(()=>f.props.items[0].q.every(Number.isFinite)));
       if(venue==='park')for(const [width,height] of [[320,568],[375,667],[390,844],[568,320],[844,390],[1280,800]]){
         await page.setViewportSize({width,height});
         await page.waitForTimeout(100);
         const hit=await page.locator('#propTray button').evaluateAll(buttons=>buttons.filter(b=>{
           const r=b.getBoundingClientRect();
           return r.left>=0&&r.right<=innerWidth&&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
         }).length);
         assert.equal(hit,6,'throw menu at '+width);
       }
       await page.setViewportSize({width:390,height:844});
     }
     assert.deepEqual([...errors,...await page.evaluate(()=>issues)],[]);
     console.log(label,'sink kickoff in both venues and six tray layouts passed');
   }catch(e){await shot('error');console.error(errors,await page.evaluate(()=>({issues,t:f?.t,items:f?.props?.items.length,samples,tugs,contacts})));throw e}
   finally{await page.close()}
 }
}finally{await browser.close()}
