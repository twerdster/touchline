// Run against the built pages with the Mac server up. See README.md.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const origin=process.env.HOST_ORIGIN||'http://127.0.0.1:8765/';
const offline=process.env.OFFLINE_PATH||path.join(process.env.V5||'.','delivery','Touchline.html');
const out=process.env.CHECKS_DIR;
const modes=process.argv.length>2?process.argv.slice(2):['local','host','offline'];
if(out)fs.mkdirSync(out,{recursive:true});
const browser=await chromium.launch({
  executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless:true,args:['--enable-webgl','--ignore-gpu-blocklist','--enable-unsafe-swiftshader']
});

async function check(mode){
  assert(['local','host','offline'].includes(mode),'Unknown mode '+mode);
  const mobile=mode!=='local';
  const viewport=mobile?{width:393,height:852}:{width:1280,height:720};
  const page=await browser.newPage({viewport,isMobile:mobile,hasTouch:mobile});
  const url=mode==='offline'?pathToFileURL(offline):new URL(origin);
  if(mode!=='offline')url.searchParams.set('mode',mode);
  url.searchParams.delete('scene');
  const errors=[],requests=[];
  const engines={workers:0,sockets:0};
  page.on('worker',()=>engines.workers++);
  page.on('websocket',()=>engines.sockets++);
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',r=>{if(/^https?:/.test(r.url()))requests.push(r.url())});
  page.on('console',m=>{if(m.type()==='error')console.error(mode,m.text().slice(0,300))});
  const press=id=>mobile?page.locator('#'+id).tap():page.locator('#'+id).click();
  const ready=async scene=>{
    await page.waitForFunction(scene=>{
      const button=document.getElementById('scenery');
      return document.getElementById('load')?.hidden && button && !button.disabled &&
        document.body.dataset.scenery===scene &&
        button.getAttribute('aria-pressed')===String(scene==='moon');
    },scene,{timeout:45000});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    assert(await page.locator('#scenery').isVisible());
    const overlaps=await page.locator('#scenery').evaluate(button=>{
      const a=button.getBoundingClientRect();
      return ['.ribbon','.score','#engine'].filter(selector=>{
        const b=document.querySelector(selector).getBoundingClientRect();
        return Math.min(a.right,b.right)>Math.max(a.left,b.left)&&
          Math.min(a.bottom,b.bottom)>Math.max(a.top,b.top);
      });
    });
    assert.deepEqual(overlaps,[],'Scenery must stay clear of the score and settings');
  };
  const read=()=>page.evaluate(()=>{
    const el=id=>document.getElementById(id);
    const [m,s]=el('clock').textContent.split(':').map(Number);
    return {
      document:performance.timeOrigin,seconds:m*60+s,progress:el('elapsed').style.transform,
      score:[el('orange').textContent,el('blue').textContent],state:el('state').textContent,
      paths:el('routes').getAttribute('aria-pressed')==='true'&&!el('legend').hidden,
      engine:el('source').textContent
    };
  });
  const advance=seconds=>page.waitForFunction(t=>{
    const [m,s]=document.getElementById('clock').textContent.split(':').map(Number);
    return m*60+s>t;
  },seconds,{timeout:25000});
  const capture=async scene=>{
    const png=await page.screenshot({path:out?path.join(out,mode+'-paused-'+scene+'.png'):undefined});
    // Compare pixels in the play area, away from the HUD and toggle.
    return page.evaluate(async base64=>{
      const image=new Image();
      image.src='data:image/png;base64,'+base64;
      await image.decode();
      const canvas=document.createElement('canvas');
      canvas.width=48;canvas.height=24;
      const ctx=canvas.getContext('2d');
      ctx.drawImage(image,0,image.height*.25,image.width,image.height*.5,0,0,48,24);
      return Array.from(ctx.getImageData(0,0,48,24).data);
    },png.toString('base64'));
  };

  try{
    await page.goto(url.href,{waitUntil:'domcontentloaded'});
    await ready('moon');
    assert.equal(await page.locator('body').getAttribute('data-gravity'),'moon');
    await press('scenery');await ready('park');
    assert.equal(await page.locator('body').getAttribute('data-gravity'),'earth');
    await advance(1);
    await press('routes');
    const start=await read();
    assert.equal(start.state,'LIVE');
    assert.equal(start.paths,true);
    assert.equal(start.engine,mode==='host'?'Mac stream':'Browser');
    const initial={...engines};
    assert.equal(initial.sockets,mode==='host'?1:0);
    assert.equal(initial.workers>0,mode!=='host');
    // Watch the sub-second progress bar too. A quick reset can escape a clock snapshot.
    await page.evaluate(()=>{
      const bar=document.getElementById('elapsed');
      const value=()=>parseFloat(bar.style.transform.slice('scaleX('.length));
      let previous=value();
      window.sceneryRegressions=[];
      new MutationObserver(()=>{
        const next=value();
        if(next<previous)window.sceneryRegressions.push([previous,next]);
        previous=next;
      }).observe(bar,{attributes:true,attributeFilter:['style']});
    });
    await press('scenery');
    await ready('moon');
    const live=await read();
    assert.equal(live.document,start.document);
    assert.equal(live.state,'LIVE');
    assert.equal(live.paths,true);
    assert(live.seconds>=start.seconds);
    await advance(live.seconds);
    await press('play');
    // Let any control tick already in flight arrive before sampling the stop.
    await page.waitForTimeout(140);
    const paused=await read();
    assert.equal(paused.state,'PAUSED');
    const moon=await capture('moon');
    await press('scenery');
    await ready('park');
    assert.deepEqual(await read(),paused);
    const park=await capture('park');
    const difference=moon.reduce((sum,v,i)=>sum+Math.abs(v-park[i]),0)/(moon.length*.75);
    assert(difference>5,'The rendered playing area did not visibly change');
    if(mobile)await page.setViewportSize({width:844,height:390});
    await press('scenery');
    await ready('moon');
    await page.waitForTimeout(1100);
    assert.deepEqual(await read(),paused);
    await press('play');
    await advance(paused.seconds);
    const resumed=await read();
    assert.equal(resumed.document,start.document);
    assert.equal(resumed.state,'LIVE');
    assert.equal(resumed.paths,true);
    assert.deepEqual(await page.evaluate(()=>window.sceneryRegressions),[]);
    assert.deepEqual(engines,initial,'Switching scenery created another worker or socket');

    // Reload with no scene parameter so rewriting the URL cannot fake persistence.
    if(new URL(page.url()).searchParams.has('scene')){
      await page.goto(url.href,{waitUntil:'domcontentloaded'});
    }else await page.reload({waitUntil:'domcontentloaded'});
    await ready('moon');
    for(const scene of ['park','moon']){
      url.searchParams.set('scene',scene);
      await page.goto(url.href,{waitUntil:'domcontentloaded'});
      await ready(scene);
      assert.equal(await page.locator('body').getAttribute('data-gravity'),scene==='moon'?'moon':'earth');
    }
    if(mode==='offline')assert.deepEqual(requests,[],'Offline HTML made external requests');
    if(mode!=='host')assert.equal(engines.sockets,0);
    assert.deepEqual(errors,[]);
    return {start:start.seconds,paused:paused.seconds,resumed:resumed.seconds,score:paused.score,
      initial,requests:requests.length,meanPixelChange:+difference.toFixed(2),
      touch:mobile,paths:true,preference:true,deepLinks:true};
  }catch(error){
    console.error(mode,await read().catch(()=>null),errors,await page.locator('#progress').textContent({timeout:1000}).catch(()=>null));
    throw error;
  }finally{await page.context().close()}
}
try{
  const results={};
  for(const mode of modes){
    results[mode]=await check(mode);
    console.log('PASS',mode,JSON.stringify(results[mode]));
  }
  if(out)fs.writeFileSync(path.join(out,'scenery-'+modes.join('-')+'.json'),JSON.stringify(results,null,2)+'\n');
}finally{await browser.close()}
