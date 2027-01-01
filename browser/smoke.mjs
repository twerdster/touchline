import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
const out=process.env.CHECKS_DIR||process.env.V4+'/checks';
const origin=process.env.HOST_ORIGIN||'http://127.0.0.1:8765/';
const chrome=process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser=await chromium.launch({executablePath:chrome,headless:true,args:['--enable-webgl','--ignore-gpu-blocklist','--enable-unsafe-swiftshader']});
const results={};
try{
for(const mode of process.argv.slice(2).length?process.argv.slice(2):['local','host','offline']){
 const mobile=mode==='host', viewport=mobile?{width:393,height:852}:{width:1280,height:720};
 const p=await browser.newPage({viewport,isMobile:mobile,hasTouch:mobile});
 const errors=[],network=[],sockets=[];p.on('pageerror',e=>{console.log('error',e.message.slice(0,280));errors.push(e.message)});
 p.on('console',msg=>{if(msg.type()==='error')console.log(msg.text().slice(0,280))});
 p.on('websocket',ws=>sockets.push(ws.url()));p.on('request',r=>{if(/^https?:/.test(r.url()))network.push(r.url())});
 let url=mode==='offline'?pathToFileURL(process.env.OFFLINE_PATH||process.env.V4+'/delivery/Touchline.html').href:origin+'?mode='+mode;
 const pic=async n=>p.screenshot({path:out+'/'+mode+'-'+n+'.jpg',type:'jpeg',quality:88,timeout:15000});
 await p.goto(url,{waitUntil:'domcontentloaded'});console.log(mode,'start');
 await p.waitForFunction(()=>document.getElementById('load').hidden||!document.getElementById('retry').hidden,undefined,{timeout:25000}).catch(()=>{});
 console.log('status',await p.locator('#state').textContent(),await p.locator('#progress').textContent());
 await pic('open');assert.equal(await p.locator('#load').isHidden(),true);
 if(mode==='local')await p.context().setOffline(true);
 await p.waitForFunction(()=>Number(document.querySelector('#clock').textContent.split(':').pop())>=2,undefined,{timeout:12000});
 await p.locator('#routes').click();await p.locator('#play').click();
 await p.waitForTimeout(180);const paused=await p.locator('#clock').textContent();
 await pic('pause');await p.waitForTimeout(1080);assert.equal(paused,await p.locator('#clock').textContent());
 await p.locator('#camera').click();await pic('wide');await p.locator('#camera').click();await pic('top');
 await p.locator('#speed').click();assert.equal(await p.locator('#speed').textContent(),'0.5×');
 await p.locator('#engine').click();await pic('settings');await p.locator('#seed').selectOption('318');
 await p.locator('#kickoff').click();
 await p.waitForFunction(()=>document.querySelector('#clock').textContent==='00:01');
 await p.locator('#camera').click();await p.locator('#reset').click();await p.waitForFunction(()=>document.querySelector('#clock').textContent==='00:00');
 await p.locator('#audio').click();assert.equal(await p.locator('#audio').getAttribute('aria-pressed'),'true');
 await p.locator('#engine').click();await p.locator('#about').click();await p.locator('#dismiss').click();
 await p.setViewportSize({width:844,height:390});await p.waitForTimeout(350);await pic('landscape');
 assert.equal(sockets.length,mode==='host'?1:0);if(mode==='offline')assert.equal(network.length,0);
 assert.equal(errors.length,0);
 results[mode]={paused,errors,network:network.length,sockets:sockets.length,controls:'pass'};
 console.log('PASS',mode,JSON.stringify(results[mode]));await p.close();
}
fs.writeFileSync(out+'/ui-'+Object.keys(results).join('-')+'.json',JSON.stringify(results,null,2));
}finally{await browser.close()}
