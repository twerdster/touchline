// Exercise genuine pointer and touchscreen inputs against either live transport.
import {chromium} from 'playwright-core';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const dir=process.env.CHECKS_DIR||'.';
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--enable-webgl','--ignore-gpu-blocklist','--enable-unsafe-swiftshader']});
const modes=process.argv.slice(2);
try{
 for(const mode of modes.length?modes:['local','host']){
 const page=await browser.newPage({viewport:{width:1280,height:720},hasTouch:true});
 const errors=[];
 page.on('pageerror',e=>{errors.push(e.message);console.error(e.message.slice(0,250))});
 page.on('console',s=>{if(s.type()==='error'){errors.push(s.text().slice(0,500));console.log(errors.at(-1))}});
 await page.addInitScript(()=>{
   window.audit={places:[],events:[],time:0};
   for(const type of ['Worker','WebSocket'])window[type]=class extends window[type]{
     constructor(...args){
       super(...args);
       this.addEventListener('message',msg=>{
         const f=type==='Worker'?msg.data:JSON.parse(msg.data),a=window.audit;
         if(f.type!=='frame')return;
         if(f.placement!=null)a.places.push({prior:a.time,t:f.t,priorPlay:a.play,play:f.play,score:f.score,
           priorBall:a.ball,ball:[f.xyz[427],f.xyz[428]],velocity:f.ball,start:f.plan?.ball_paths[0][0],roles:f.roles,defender:f.plan?.defender});
         a.ball=[f.xyz[427],f.xyz[428]];a.time=f.t;a.play=f.play;
         if(f.reason||f.event)a.events.push([a.time,f.reason||f.event]);
       });
     }
   };
 });
 const url=mode==='offline'?pathToFileURL(process.env.OFFLINE_PATH).href:process.env.HOST_ORIGIN||'http://127.0.0.1:8765/';
 await page.goto(url+'?mode='+mode+'&scene=moon&cams=both&seed=43',{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>document.getElementById('load').hidden&&audit.time>.4);
 await page.locator('#play').click();
 const shot=async name=>{await page.waitForTimeout(300);await page.screenshot({path:dir+'/'+mode+'-'+name+'.jpg',quality:92})};
 const homeTeam=await page.evaluate(()=>({
   label:document.querySelector('.team.red')?.innerText.split('\n')[0],
   camera:document.querySelector('#orangeView span').textContent,
   score:getComputedStyle(document.getElementById('orange')).backgroundColor
 }));
 assert.deepEqual(homeTeam,{label:'Red',camera:'Red · Head cam',score:'rgb(215, 25, 53)'});
 assert.equal(await page.locator('#dragHint').isVisible(),true);
 await shot('moon');
 const both=()=>page.locator('.feed:visible').count();
 assert.equal(await both(),2);
 await page.locator('#orangeView button').click();assert.equal(await both(),1);
 await page.keyboard.press('2');assert.equal(await both(),0);
 await page.locator('#headcams').click();assert.equal(await both(),2);
 await page.locator('#blueCam').click();assert.equal(await both(),1);
 if(mode!=='offline')assert.equal(new URL(page.url()).searchParams.get('cams'),'red');
 await page.locator('#blueCam').click();assert.equal(await both(),2);
 const drag=async(dx,dy,count,touch=false)=>{
   const [x,y]=await page.locator('#ballTarget').evaluate(el=>{const r=el.getBoundingClientRect();return [r.x,r.y]});
   if(touch){
     const cdp=await page.context().newCDPSession(page);
     for(const type of ['touchStart','touchMove','touchEnd'])await cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x:type==='touchStart'?x:x+dx,y:type==='touchStart'?y:y+dy}]});
     await cdp.detach();
   }else{
     await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+dx,y+dy,{steps:10});await page.mouse.up();
   }
   await page.waitForFunction(n=>audit.places.length===n,count,{timeout:5000});
 };
 await drag(146,36,1);
 assert.equal(await page.locator('#dragHint').isVisible(),false);
 assert.equal(await page.locator('#state').textContent(),'PAUSED');
 await page.locator('#routes').click();await shot('placed');
 await page.locator('#scenery').click();await page.setViewportSize({width:390,height:844});await shot('phone');
 await drag(-44,-65,2,true);
 await page.locator('#play').click();
 await page.waitForFunction(()=>audit.time>audit.places[1].t+.55);
 await drag(40,-10,3,true);
 await page.waitForFunction(()=>audit.time>audit.places[2].t+.35);
 await page.locator('#scenery').click();await shot('moonphone');
 await page.setViewportSize({width:844,height:390});await shot('landscape');
 await page.setViewportSize({width:320,height:640});await shot('small');
 assert.equal(await page.locator('#state').textContent(),'LIVE');
 const log=await page.evaluate(()=>audit);
 for(const p of log.places){
   assert.equal(p.prior,p.t);assert.equal(p.priorPlay,p.play);
   assert.equal(p.roles[p.defender],'Defend');
   assert.ok(Math.hypot(...p.velocity)<1e-6);
   assert.ok(Math.hypot(p.ball[0]-p.priorBall[0],p.ball[1]-p.priorBall[1])>.20);
   assert.ok(Math.hypot(p.ball[0]-p.start[0],p.ball[1]-p.start[1])<.001);
 }
 assert.deepEqual(errors,[]);console.log(mode,JSON.stringify(log));
 fs.writeFileSync(dir+'/'+mode+'-controls.json',JSON.stringify(log,null,2));
 await page.close();
 }
}finally{await browser.close()}
