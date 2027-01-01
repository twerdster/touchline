// Real entry, exit, frozen match time, return to paused/live and repeat entry.
import {chromium} from 'playwright-core';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';

const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
const folder=process.env.CHECKS_DIR;
if(folder)fs.mkdirSync(folder,{recursive:true});
try{
  for(const mode of process.argv.length>2?process.argv.slice(2):['local']){
    const p=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true});
    const errors=[],requests=[];
    p.on('pageerror',e=>errors.push(e.message));
    p.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,200))});
    const url=mode==='offline'?pathToFileURL(process.env.OFFLINE_PATH):new URL(process.env.HOST_ORIGIN||'http://127.0.0.1:8765/');
    url.searchParams.set('mode',mode==='host'?'host':'local');
    await p.goto(url.href);
    await p.waitForFunction(()=>document.querySelector('#clock').textContent!=='00:00',null,{timeout:60000});
    p.on('request',req=>{if(req.url().startsWith('http'))requests.push(req.url())});
    const stamp=()=>p.locator('#clock').textContent();
    const snap=async name=>{if(folder)await p.screenshot({path:folder+'/'+mode+'-cage-'+name+'.jpg',quality:91})};
    await p.tap('#engine');await snap('menu');await p.tap('#cage');
    await p.waitForSelector('#leaveCage',{timeout:3500});
    await p.waitForTimeout(460);const stopped=await stamp();await snap('charge');
    await p.waitForTimeout(1080);await snap('punch');
    await p.waitForTimeout(650);await snap('rebound');
    assert.equal(await stamp(),stopped);
    await p.tap('#leaveCage');await p.waitForFunction(t=>document.getElementById('clock').textContent!==t,stopped);
    await p.tap('#play');await p.waitForTimeout(120);
    const before=await stamp();
    await p.keyboard.press('x');await p.waitForSelector('#leaveCage',{timeout:2500});
    await p.setViewportSize({width:844,height:390});await p.waitForTimeout(740);await snap('wide');
    await p.keyboard.press('Escape');await p.waitForSelector('#fightHud',{state:'hidden'});
    await p.waitForTimeout(1120);assert.equal(await stamp(),before);
    await snap('back');assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
    console.log(mode,'arena exits to both live and paused match, no errors or extra requests');
    await p.close();
  }
}finally{await browser.close()}
