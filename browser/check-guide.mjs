// Smoke test the handoff from a running match to the guide and back.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {mkdirSync} from 'node:fs';
const here=new URL(process.env.HOST_ORIGIN||'http://127.0.0.1:8868/');
const out=process.env.CHECKS_DIR;
if(out)mkdirSync(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
try{
 const roots=[here];
 if(process.env.OFFLINE_PATH)roots.push(pathToFileURL(process.env.OFFLINE_PATH));
 for(const url of roots){
   const file=url.protocol==='file:',label=file?'offline':'web';
   const page=await browser.newPage({viewport:{width:390,height:760},hasTouch:true,isMobile:true,offline:file});
   const errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   await page.goto(url.href,{waitUntil:'domcontentloaded'});
   const wait=fn=>page.waitForFunction(fn,undefined,{timeout:40000});
   await wait(()=>document.querySelector('#load').hidden&&document.getElementById('state').textContent==='LIVE');
   assert.equal(await page.inputValue('#quickSize'),'2');
   await wait(()=>+document.querySelector('#redPasses').textContent>=1);
   await page.locator('#passCount').tap();
   assert.match(await page.textContent('#notice'),/Passes completed/);
   await page.selectOption('#quickSize','3');
   await wait(()=>document.querySelector('#period').textContent==='3 v 3'&&+document.querySelector('#redPasses').textContent>=2);
   if(out)await page.screenshot({path:out+'/'+label+'-return.jpg',quality:89});
   await page.selectOption('#redAI','sight');
   await page.selectOption('#blueAI','vision');
   const next=page.waitForEvent('popup');
   await page.locator('#guideLink').tap();
   const guide=await next;guide.on('pageerror',e=>errors.push(e.message));
   await guide.waitForSelector('#modelInputs');
   assert.equal(await guide.locator('#heading').textContent(),'Visual coach');
   assert.equal(await guide.locator('.sensor svg').count(),4);
   assert.equal(await guide.locator('#followup details').count(),9);
   assert.equal(await guide.locator('#all .compare').count(),11);
   assert.equal(await guide.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   if(out)await guide.screenshot({path:out+'/'+label+'-guide.jpg',quality:91});
   await guide.locator('#blueFocus').tap();
   assert.equal(await guide.textContent('#heading'),'Limited sight');
   await guide.selectOption('#blue','league');
   const href=new URL(await guide.locator('.game').first().evaluate(a=>a.href));
   assert.equal(href.searchParams.get('teams'),'3');assert.equal(href.searchParams.get('red'),'sight');
   assert.equal(href.searchParams.get('blue'),'league');
   await guide.locator('.game').first().tap();
   await guide.waitForSelector('#playTools');
   await guide.waitForFunction(()=>document.querySelector('#load').hidden);
   assert.equal(await guide.inputValue('#quickSize'),'3');
   assert.equal(await guide.inputValue('#blueAI'),'league');
   assert.deepEqual(errors,[]);
   console.log(label,'fresh pairs, pass counter, trios one-two, guide and return passed');
   await guide.close();await page.close();
 }
}finally{await browser.close()}
