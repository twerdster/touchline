// Smoke test for a served game and, optionally, an extracted offline player.
// HOST_ORIGIN, OFFLINE_PATH, CHROME_BIN and CHECKS_DIR match check-teams.mjs.
// Observe only the public DOM and actual Worker traffic. No game test hooks.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {mkdirSync} from 'node:fs';

const roots=[new URL(process.env.HOST_ORIGIN||'http://127.0.0.1:8867/')];
if(process.env.OFFLINE_PATH)roots.push(pathToFileURL(process.env.OFFLINE_PATH));
const out=process.env.CHECKS_DIR;
if(out)mkdirSync(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
try{
  for(const root of roots)for(const scene of ['park','moon']){
    const offline=root.protocol==='file:',label=(offline?'offline':'site')+'-'+scene;
    const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
    if(offline)await page.context().setOffline(true);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>{
      window.cmds=[];window.issues=[];window.holds=[];window.latest=null;
      window.Worker=class extends Worker{
        constructor(...args){
          super(...args);
          this.addEventListener('message',({data:f})=>{
            if(f.type==='error')issues.push(f.message);
            if(f.type!=='frame')return;
            if(!f.xyz.every(Number.isFinite))issues.push('Nonfinite pose');
            if(f.props?.pull)holds.push({kind:f.props.pull.kind,t:f.t,
              p:f.props.pull.from,calls:f.league.calls});
            window.latest=f;
          });
        }
        postMessage(cmd,...rest){
          if(cmd.type!=='boot')cmds.push(cmd.type);
          return super.postMessage(cmd,...rest);
        }
      };
    });
    const cd=await page.context().newCDPSession(page);
    const finger=(kind,p)=>cd.send('Input.dispatchTouchEvent',{
      type:'touch'+kind,touchPoints:p?[{x:p.x,y:p.y,id:1}]:[]});
    const tap=id=>page.locator('#'+id).tap();
    const wait=(fn,arg)=>page.waitForFunction(fn,arg,{timeout:35000});
    const shot=async name=>{if(out)await page.screenshot({path:out+'/'+label+'-live-'+name+'.jpg',quality:88})};
    const drag=async(p,dx,dy)=>{
      await finger('Start',p);
      for(let n=1;n<=7;n++){
        await finger('Move',{x:p.x+dx*n/7,y:p.y+dy*n/7});
        await page.waitForTimeout(22);
      }
    };
    const ball=()=>page.locator('#ballTarget').evaluate(el=>{
      const {x,y}=el.getBoundingClientRect();return {x,y};
    });
    const checkMotion=async kind=>{
      await wait(k=>{
        const samples=holds.filter(h=>h.kind===k);
        return samples.length>=14&&samples.at(-1).t-samples[0].t>.32;
      },kind);
      const samples=await page.evaluate(k=>holds.filter(h=>h.kind===k),kind);
      const first=samples[0],last=samples.at(-1);
      const distance=Math.hypot(last.p[0]-first.p[0],last.p[1]-first.p[1]);
      assert.ok(distance>.12,kind+' did not move');
      assert.ok(samples.every((s,i)=>!i||Math.abs(s.t-samples[i-1].t-.02)<1e-6),'missing live tick');
      assert.ok(last.calls.every((n,i)=>n>first.calls[i]),'policies stopped');
      return {frames:samples.length,from:first.t,to:last.t,metres:+distance.toFixed(3)};
    };
    try{
      const url=new URL(root);
      url.search='?v=29&teams=1&seed=99&scene='+scene;
      await page.goto(url.href,{waitUntil:'domcontentloaded'});
      await wait(()=>latest?.t>.12&&document.getElementById('load').hidden);
      const guide=new URL(await page.locator('#guideLink').getAttribute('href'));
      assert.equal(guide.href.split('?')[0],new URL('guide/index.html',root).href);
      for(const [key,value] of Object.entries({scene,teams:'1',seed:'99',red:'auto',blue:'auto',gravity:scene==='moon'?'moon':'earth'}))
        assert.equal(guide.searchParams.get(key),value,key+' missing from guide');
      await drag(await ball(),91,-32);
      const ballPull=await checkMotion('ball');
      await shot('ball');
      await finger('End');
      await wait(()=>!latest.props?.pull);
      await tap('camera');await page.waitForTimeout(180);
      await tap('throw');
      await page.locator('[data-kind=chair]').tap();
      await tap('throw');
      assert.ok(await page.evaluate(()=>document.getElementById('propTray').hidden&&!document.getElementById('pitch').classList.contains('throwing')));
      await tap('throw');await shot('tray');
      assert.ok(await page.locator('#propTray button').evaluateAll(buttons=>buttons.every(b=>{
        const r=b.getBoundingClientRect();
        return r.width>0&&r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight;
      })),'throw tray clipped');
      await page.locator('[data-kind=fridge]').tap();
      await page.touchscreen.tap(123,472);
      await wait(()=>latest.props?.items.length===1);
      await wait(t=>latest.t>t+1.55,await page.evaluate(()=>latest.t));
      // The same landing point projects differently in the two wide cameras.
      await drag(scene==='moon'?{x:140,y:447}:{x:121,y:463},56,-30);
      const fridgePull=await checkMotion('fridge');
      await shot('fridge');
      await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
      await wait(()=>!latest.props?.pull);
      await finger('End');await tap('clearProps');
      await wait(()=>!latest.props?.items.length);
      // Throw again after returning to the empty pitch. Aim inside the near
      // touchline, clear of the goal and the players converging at midfield.
      const sink=page.locator('[data-kind=sink]');
      const point=scene==='moon'?{x:218,y:452}:{x:123,y:472};
      await sink.tap();
      await page.touchscreen.tap(point.x,point.y);
      await wait(()=>latest.props?.items.length===1&&latest.props.items[0].kind==='sink');
      assert.equal(await sink.getAttribute('aria-pressed'),'false');
      await wait(t=>latest.t>t+1.55,await page.evaluate(()=>latest.t));
      await shot('sink');
      await drag({x:point.x,y:point.y-4},scene==='moon'?-40:56,-24);
      const sinkPull=await checkMotion('sink');
      await finger('End');
      await wait(()=>!latest.props?.pull);
      await tap('clearProps');
      await wait(()=>!latest.props?.items.length);
      assert.equal(await page.evaluate(()=>latest.generation),1);
      assert.deepEqual(await page.evaluate(()=>cmds.filter(c=>['pause','placeBall','reset'].includes(c))),[]);
      assert.deepEqual(await page.evaluate(()=>issues),[]);
      assert.deepEqual(errors,[]);
      console.log(JSON.stringify({label,ballPull,fridgePull,sinkPull,disarmed:true,guide:true,generation:1}));
    }catch(e){
      await shot('error');
      console.error(label,errors,await page.evaluate(()=>({issues,cmds,t:latest?.t,props:latest?.props})));
      throw e;
    }finally{await page.close()}
  }
}finally{await browser.close()}
