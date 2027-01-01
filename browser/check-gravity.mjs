// Drive the real user interface and independently observe the transport.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright-core';

const modes=process.argv.length>2?process.argv.slice(2):['local','host','offline'];
const out=process.env.CHECKS_DIR;
if(out)fs.mkdirSync(out,{recursive:true});
function observe(){
  const log=window.gravityAudit={frames:0,edits:[],pulses:[0,0],gravity:null,boosters:null,unassistedFrames:0,errors:[],t:0};
  for(const type of ['Worker','WebSocket'])window[type]=class extends window[type]{
    constructor(...args){
      super(...args);let last;
      this.addEventListener('message',event=>{
        const f=type==='Worker'?event.data:JSON.parse(event.data);
        if(f.type==='error'||f.type==='gravityRejected')log.errors.push(f.message||f.type);
        if(f.type!=='frame')return;
        if(typeof f.lunar!=='boolean'||typeof f.boosters!=='boolean'||f.jets?.length!==2||!f.jets.every(x=>Number.isFinite(x)&&x>=0&&x<=1))
          log.errors.push('Invalid gravity or jet telemetry');
        if(f.jets?.some(x=>x>0)&&!f.lunar)log.errors.push('Thrust in Earth gravity');
        if(f.lunar&&!f.boosters)log.unassistedFrames++;
        if(f.jets?.some(x=>x>0)&&!f.boosters)log.errors.push('Thrust while boosters are off');
        if(f.gravityChange!=null){
          if(!last||last.t!==f.t||last.generation!==f.generation||last.play!==f.play||
            f.score.join()!==last.score.join()||last.xyz.some((x,i)=>x!==f.xyz[i])||
            f.ball.some((x,i)=>x!==last.ball[i]))log.errors.push('An edit jumped the simulation');
          log.edits.push({time:f.t,id:f.gravityChange,lunar:f.lunar,boosters:f.boosters,plan:!!f.plan});
        }
        f.jets?.forEach((x,i)=>{if(x>0&&!(last?.jets?.[i]>0))log.pulses[i]++});
        Object.assign(log,{style:f.style,t:f.t,gravity:f.lunar,boosters:f.boosters,generation:f.generation});last=f;log.frames++;
      });
    }
  };
}

const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--enable-webgl','--ignore-gpu-blocklist','--enable-unsafe-swiftshader']});
try{
  for(const mode of modes){
    const page=await browser.newPage({viewport:{width:1280,height:720},hasTouch:true});
    try{
      const errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      if(mode==='offline')page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push('Unexpected network request')});
      await page.addInitScript(observe);
      const url=mode==='offline'?pathToFileURL(process.env.OFFLINE_PATH||'Touchline.html'):new URL(process.env.HOST_ORIGIN||'http://127.0.0.1:8765/');
      url.search=new URLSearchParams({mode,scene:'moon',seed:43});
      const click=id=>page.locator('#'+id).tap();
      const snap=async name=>{if(out)await page.screenshot({path:path.join(out,mode+'-gravity-'+name+'.jpg'),quality:94})};
      const confirm=async (lunar,count,boosters=true)=>{
        await page.waitForFunction(([wanted,n,enabled])=>gravityAudit.edits.length===n&&gravityAudit.gravity===wanted&&
          gravityAudit.boosters===enabled&&document.body.dataset.boosters===(wanted&&enabled?'on':'off')&&
          document.querySelector('#quickBoost').hidden===!wanted&&document.querySelector('#quickBoost').getAttribute('aria-checked')===String(enabled)&&document.querySelector('#boosters').hidden===!wanted&&document.querySelector('#boosters').disabled===!wanted&&
          document.querySelector('#boosters').getAttribute('aria-checked')===String(enabled)&&
          document.body.dataset.gravity===(wanted?'moon':'earth')&&document.querySelector('#gravity').ariaPressed===String(wanted)&&
          document.querySelector('#gravity').disabled===(document.body.dataset.scenery==='park')&&
          document.querySelector('#gravity').hidden===(document.body.dataset.scenery==='park'),[lunar,count,boosters],{timeout:20000});
      };
      await page.goto(url.href,{waitUntil:'domcontentloaded'});
      await page.waitForFunction(()=>gravityAudit.t>.2&&document.querySelector('#load').hidden);
      await confirm(true,0);await click('play');await page.waitForTimeout(140);
      await snap('kickoff');
      // The three-tap Easter egg only displays a local message.
      for(let i=0;i<3;i++)await click('radio');
      assert.match(await page.locator('#notice').innerText(),/Grok/);
      assert.equal(await page.locator('#state').innerText(),'PAUSED');
      await snap('grok');
      // Touch the actual control while paused. Changing flight assistance is
      // independent of the selected gravity, including when returning from Park.
      const at=await page.evaluate(()=>gravityAudit.t);
      await click('engine');await click('boosters');await confirm(true,1,false);
      await snap('boosters-off');
      assert.equal(await page.evaluate(()=>localStorage.getItem('touchline.boosters')),'off');
      if(mode!=='offline')assert.equal(new URL(page.url()).searchParams.get('boosters'),'off');
      await page.keyboard.press('Escape');
      await click('gravity');await confirm(false,2,false);
      await page.keyboard.press('b');await page.keyboard.press('g');await confirm(true,3,false);
      assert.equal(await page.evaluate(()=>gravityAudit.t),at);
      assert.equal(await page.locator('#state').innerText(),'PAUSED');
      await click('scenery');await confirm(false,4,false);
      assert.equal(await page.locator('#gravity').isVisible(),false);
      await page.keyboard.press('b');await page.keyboard.press('g');await confirm(false,4,false);
      await snap('park');
      await click('scenery');await confirm(true,5,false);
      await click('quickBoost');await confirm(true,6);
      assert.equal(await page.evaluate(()=>localStorage.getItem('touchline.boosters')),'on');
      assert.equal(await page.evaluate(()=>gravityAudit.t),at);
      await click('headcams');
      for(const [width,height] of [[1651,945],[1501,930],[1461,920],[1440,900],[1371,850],[1330,900],[1280,720],[1266,860],[1250,800],[1200,780],[1161,800],[1031,795],[966,720],[965,720],[880,720],[826,720],[780,700],[768,1024],[696,730],[800,390],[780,390],[1170,795],[1024,768],[900,670],[844,390],[708,450],[667,375],[611,460],[568,320],[508,360],[507,830],[390,844],[320,620]]){
        await page.setViewportSize({width,height});
        await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
        const collisions=await page.evaluate(()=>{
          const selectors=['#quickBoost','#gravity','#scenery','#engine','.score','.ribbon','.feed:not([hidden])'];
          const box=selectors.flatMap(selector=>Array.from(document.querySelectorAll(selector)).map(e=>[selector,e.getBoundingClientRect()])).filter(([,r])=>r.width&&r.height);
          const problems=[];
          box.forEach(([key,a],i)=>{
            if(a.x<-.5||a.right>innerWidth+.5)problems.push(key+' outside');
            for(const [name,b] of box.slice(i+1))if(Math.min(a.right,b.right)-Math.max(a.x,b.x)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.y,b.y)>1)
              problems.push(key+' overlaps '+name);
          });
          return problems;
        });
        if(collisions.length)errors.push([width,collisions]);
        if([1280,844,568,390].includes(width))await snap(width);
      }
      await page.setViewportSize({width:390,height:844});
      await click('headcams');await click('play');
      await page.waitForFunction(t=>gravityAudit.t>t+2,at);await click('gravity');await confirm(false,7);
      await click('gravity');await confirm(true,8);
      await page.waitForFunction(()=>gravityAudit.t>4);
      await click('quickBoost');await confirm(true,9,false);
      const disabledAt=await page.evaluate(()=>gravityAudit.edits.at(-1).time);
      await page.waitForFunction(t=>gravityAudit.t>t+.5,disabledAt);
      assert.ok(await page.evaluate(()=>gravityAudit.unassistedFrames>=25));
      await snap('phone-boosters-off');await page.keyboard.press('Escape');
      await snap('phone');await click('reset');
      await page.waitForFunction(()=>gravityAudit.generation===2&&gravityAudit.t>.16);await confirm(true,9,false);
      const audit=await page.evaluate(()=>gravityAudit);
      // Navigate without a booster parameter to distinguish restoring the
      // preference from merely reading the URL written by the previous edit.
      assert.equal(url.searchParams.has('boosters'),false);
      url.searchParams.set('scene','park');url.searchParams.set('gravity','moon');
      await page.goto(url.href,{waitUntil:'domcontentloaded'});
      await page.waitForFunction(()=>gravityAudit.t>.2&&document.querySelector('#load').hidden);
      await confirm(false,0,false);assert.equal(await page.locator('#gravity').isVisible(),false);
      await click('scenery');await confirm(true,1,false);
      await page.waitForFunction(()=>gravityAudit.unassistedFrames>20);
      await page.keyboard.press('b');await confirm(true,2);
      assert.equal(await page.evaluate(()=>localStorage.getItem('touchline.boosters')),'on');
      await click('gravity');await confirm(false,3);
      await click('scenery');await confirm(false,3);await click('scenery');await confirm(false,3);
      assert.equal(await page.locator('#gravity').isVisible(),true);
      if(mode!=='host'){
        assert.equal(await page.evaluate(()=>gravityAudit.style),'possession');
        for (const choice of ['first','possession','auto']){
          const generation=await page.evaluate(()=>gravityAudit.generation);
          await click('engine');
          await page.selectOption('#style',choice);
          await click('kickoff');
          await page.waitForFunction(g=>gravityAudit.generation>g&&gravityAudit.t>.1,generation);
          assert.equal(await page.evaluate(()=>gravityAudit.style),choice==='auto'?'possession':choice);
        }
      }
      const restored=await page.evaluate(()=>gravityAudit);
      errors.push(...restored.errors);
      errors.push(...audit.errors);
      if(out)fs.writeFileSync(path.join(out,mode+'-gravity.json'),JSON.stringify({audit,restored,errors},null,2)+'\n');
      console.log(mode,JSON.stringify({audit,errors}));
      assert.deepEqual(errors,[]);
    }finally{await page.close()}
  }
}finally{await browser.close()}
