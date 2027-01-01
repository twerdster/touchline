// Test the public drill from initial impact through walking, including the
// offline build with networking disabled. No physics inputs are injected.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';

const out=process.env.CHECKS_DIR;
if(out)fs.mkdirSync(out,{recursive:true});
const browser=await chromium.launch({headless:true,
  executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args:['--enable-webgl','--ignore-gpu-blocklist','--enable-unsafe-swiftshader']});
try{
  const urls=[new URL(process.env.HOST_ORIGIN||'http://127.0.0.1:8765/')];
  if(process.env.OFFLINE_PATH)urls.push(pathToFileURL(process.env.OFFLINE_PATH));
  for(const url of urls)for(const scene of ['park','moon']){
    const file=url.protocol==='file:',name=(file?'offline':'web')+'-'+scene;
    const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    if(file)await page.context().setOffline(true);
    await page.addInitScript(()=>{
      const audit=window.recoveryCheck={down:[0,0],actions:[0,0],back:[0,0],t:0,maxJet:0,clock:true};
      window.Worker=class extends Worker{
        constructor(...args){
          super(...args);
          this.addEventListener('message',({data:f})=>{
            if(f.type!=='frame')return;
            if(f.t&&Math.abs(f.t-audit.t-.02)>1e-6)audit.clock=false;
            audit.t=f.t;
            for(let i=0;i<2;i++){
              if(f.recovery[i]==='down')audit.down[i]++;
              if(f.recovery[i]==='rising')audit.actions[i]++;
              if(f.recovery[i])audit.maxJet=Math.max(audit.maxJet,Math.abs(f.jets[i]));
              if(audit.actions[i]&&!f.recovery[i]&&!audit.back[i]&&f.xyz[9+210*i]>.68)audit.back[i]=f.t;
            }
          });
        }
      };
    });
    url.search='?v=24&scene='+scene+'&seed=703';
    await page.goto(url.href,{waitUntil:'domcontentloaded'});
    const wait=fn=>page.waitForFunction(fn,null,{timeout:75000});
    const shot=async tag=>{if(out)await page.screenshot({path:out+'/'+name+'-'+tag+'.jpg',quality:90})};
    await wait(()=>recoveryCheck.actions.every(n=>n>12));
    await shot('rise');
    await wait(()=>recoveryCheck.back.every(Boolean)||recoveryCheck.t>=18);
    const audit=await page.evaluate(()=>recoveryCheck);
    assert.deepEqual(errors,[]);
    assert(audit.clock&&audit.back.every(Boolean)&&audit.down.every(Boolean),JSON.stringify(audit));
    assert.equal(audit.maxJet,0);
    await wait(()=>recoveryCheck.t>Math.max(...recoveryCheck.back)+.65);
    await shot('upright');
    console.log(name,JSON.stringify(audit));
    await page.close();
  }
}finally{await browser.close()}
