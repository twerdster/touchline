import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
try{
 const roots=[new URL(process.env.HOST_ORIGIN||'http://127.0.0.1:8765/')];
 if(process.env.OFFLINE_PATH)roots.push(pathToFileURL(process.env.OFFLINE_PATH));
 for(const root of roots){
   const file=root.protocol==='file:',page=await browser.newPage({hasTouch:true,isMobile:true,viewport:{width:390,height:844}});
   const errors=[];page.on('pageerror',e=>errors.push(e.message));
   if(file)await page.context().setOffline(true);
   await page.goto(new URL('league/index.html?v=26',root).href);
   for(const [venue,width] of [['all',390],['moon',320],['park',920]]){
     await page.setViewportSize({width,height:844});
     await page.locator('[data-venue="'+venue+'"]').tap();
     assert.equal(await page.locator('article').count(),9);
     assert.equal(await page.locator('#count').innerText(),(venue==='all'?'36 full matches · 4':'18 full matches · 2')+' per controller');
     assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth));
     const links=await page.locator('article a').evaluateAll(items=>items.map(el=>el.href));
     assert.equal(new Set(links.map(url=>new URL(url).searchParams.get('red'))).size,9);
     for(const url of links){
       const link=new URL(url);
       assert.equal(link.pathname,root.pathname);
       assert.equal(link.searchParams.get('scene'),venue==='moon'?'moon':'park');
     }
     if(process.env.CHECKS_DIR&&width===390)await page.screenshot({path:process.env.CHECKS_DIR+'/'+(file?'offline':'web')+'-scorecard.jpg',quality:90});
   }
   await page.setViewportSize({width:320,height:655});
   for(const id of ['openings','networks','vision','speed']){
     await page.locator('#'+id+' summary').tap();
     assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth));
   }
   assert.equal(await page.locator('tbody tr').count(),9);
   for(const id of ['watchMoon','watchPark']){
     const u=new URL(await page.locator('#'+id).evaluate(el=>el.href));
     assert.equal(u.pathname,root.pathname);
     assert.equal(u.searchParams.get('scene'),id==='watchMoon'?'moon':'park');
     assert.ok(!u.searchParams.has('red')&&!u.searchParams.has('blue'));
   }
   assert.deepEqual(errors,[]);console.log(root.protocol,'nine distinct players, 36 games and both venues passed');
   await page.close();
 }
}finally{await browser.close()}
