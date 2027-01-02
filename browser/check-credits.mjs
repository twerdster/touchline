// Exercise both entry points with touch input, including the unpacked offline game.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright-core';

const repo='https://github.com/twerdster/touchline';
const out=process.env.CHECKS_DIR;
if(out)fs.mkdirSync(out,{recursive:true});
const browser=await chromium.launch({
  executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args:['--enable-webgl','--ignore-gpu-blocklist','--enable-unsafe-swiftshader']
});
try{
  const urls=[new URL(process.env.HOST_ORIGIN||'http://127.0.0.1:8765/')];
  if(process.env.OFFLINE_PATH)urls.push(pathToFileURL(process.env.OFFLINE_PATH));
  for(const url of urls){
    const local=url.protocol==='file:', name=local?'offline':'web';
    const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
    // Verify the destination without depending on GitHub uptime or an authenticated session.
    await context.route(repo,r=>r.fulfill({contentType:'text/plain',body:'source'}));
    if(local)await context.setOffline(true);
    const page=await context.newPage();
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    url.search='?v=26&scene='+ (local?'moon':'park');
    await page.goto(url.href,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>document.getElementById('load').hidden);
    assert.equal(await page.locator('#seed').inputValue(),local?'2620':'99');
    const shot=async suffix=>{if(out)await page.screenshot({path:out+'/'+name+'-'+suffix+'.jpg',quality:88})};
    const popup=async selector=>{
      const [tab]=await Promise.all([context.waitForEvent('page'),page.locator(selector).tap()]);
      await tab.waitForURL(u=>['https:','http:','file:'].includes(u.protocol),{waitUntil:'domcontentloaded',timeout:8000});
      return tab;
    };
    for(const [width,height] of [[320,568],[390,844],[1280,720]]){
      await page.setViewportSize({width,height});
      const link=page.locator('#github');
      await link.tap({trial:true});
      assert.equal(await link.getAttribute('href'),repo);
      const box=await page.locator('.ribbon').boundingBox();
      assert(box.x>=0&&box.x+box.width<=width,'ribbon clipped at '+width);
      if(width===390)await shot('scoreboard');
    }
    if(!local){
      const [request]=await Promise.all([context.waitForEvent('request',r=>r.url()===repo),page.locator('#github').tap()]);
      assert(request.isNavigationRequest());
    }
    await page.setViewportSize({width:844,height:390});
    await page.locator('#engine').tap();
    await page.locator('.projectLinks a').first().tap({trial:true});
    assert.equal(await page.locator('.projectLinks a').first().getAttribute('href'),repo);
    await page.locator('#projectCredits').tap({trial:true});
    await page.setViewportSize({width:390,height:844});
    await shot('project');
    const credits=await popup('#projectCredits');
    assert.equal(new URL(credits.url()).pathname,new URL('licenses/index.html',url).pathname);
    assert.equal(await credits.locator('.primary').getAttribute('href'),repo);
    for(const id of ['training','experiments','assets','runtime'])await credits.locator('#'+id).waitFor();
    assert(await credits.evaluate(()=>document.body.scrollWidth<=innerWidth));
    if(out)await credits.screenshot({path:out+'/'+name+'-credits.jpg',quality:88});
    for(const [file,expected] of [['Apache-2.0.txt','Version 2.0, January 2004'],['NOTICE.txt','Copyright 2027 Aaron Wetzler']]){
      await credits.locator('a[href="'+file+'"]').tap();
      await credits.getByText(expected,{exact:false}).first().waitFor();
      await credits.goBack();
    }
    await credits.close();
    assert.deepEqual(errors,[]);
    console.log(name,'passed · source, settings, training, license, notice');
    await context.close();
  }
}finally{await browser.close()}
