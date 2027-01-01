// Observe actual worker packets through the mobile UI without overriding the match.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import fs from 'node:fs';
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args:['--enable-webgl','--ignore-gpu-blocklist','--enable-unsafe-swiftshader']});
const out=process.env.CHECKS_DIR;
if(out)fs.mkdirSync(out,{recursive:true});
try{
 for(const [scene,seed,off] of [['park',701,false],['moon',702,false],['park',702,true]]){
  if(off&&!process.env.OFFLINE_PATH)continue;
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  if(off)page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url())});
  await page.addInitScript(()=>{
   window.rolls=[];
   window.Worker=class extends Worker{
    constructor(...a){
     super(...a);
     this.addEventListener('message',({data:f})=>{
      if(f.type==='frame')rolls.push({g:f.generation,t:f.t,i:f.intent.indexOf('drag-back'),x:f.xyz[61*7],moon:f.lunar});
     });
    }
   };
  });
  const origin=off?pathToFileURL(process.env.OFFLINE_PATH).href:process.env.HOST_ORIGIN||'http://127.0.0.1:8842/';
  await page.goto(origin+'?v=22&scene='+scene+'&seed='+seed+'&speed=0.5',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>rolls.at(-1)?.t>=.58);
  const name=off?'offline':scene;
  if(out)await page.screenshot({path:out+'/'+name+'-drag.jpg',quality:95});
  await page.waitForFunction(()=>rolls.at(-1)?.t>=1.3);
  const sample=await page.evaluate(()=>rolls);
  assert.equal(sample.find(r=>r.t===.5).i,seed-701);
  assert.equal(sample[0].moon,scene==='moon');
  assert.ok(sample.find(r=>r.t===1).x*(seed===701?-1:1)>.15);
  assert.equal(sample.at(-1).i,-1);
  assert.equal(await page.locator('#speed').textContent(),'0.5×');
  await page.locator('#engine').tap();
  assert.equal(await page.locator('#seed').inputValue(),String(seed));
  await page.selectOption('#seed',String(1403-seed));
  await page.locator('#kickoff').tap();
  await page.waitForFunction(()=>rolls.some(r=>r.g===2&&r.t>=1));
  const next=await page.evaluate(()=>rolls.find(r=>r.g===2&&r.t===1));
  assert.ok(next.x*(seed===701?1:-1)>.15);
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({name,seed,first:sample.find(r=>r.t===1),next,errors}));
  await page.close();
 }
}finally{await browser.close()}
