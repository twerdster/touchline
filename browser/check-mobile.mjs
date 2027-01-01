// CHECKS_DIR=/tmp/touchline node browser/check-mobile.mjs [old/dist] [new/dist]
// Each URL gets a new browser process and profile. This is a throttled desktop
// browser regression check, not a phone GPU, cellular network or battery test.
import assert from 'node:assert/strict';
import {createReadStream, existsSync, mkdirSync, realpathSync, statSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';

const dirs=process.argv.slice(2);
if(!dirs.length)dirs.push(fileURLToPath(new URL('./dist',import.meta.url)));
const output=process.env.CHECKS_DIR;
if(output)mkdirSync(output,{recursive:true});
const mac='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const executablePath=process.env.CHROME_BIN||(existsSync(mac)?mac:chromium.executablePath());
const profile={viewport:{width:390,height:844},deviceScaleFactor:3,isMobile:true,hasTouch:true};
const cpuRate=3;
const elapsed=Number(process.env.MOBILE_SAMPLE_MS||1800);
assert(elapsed>=750&&elapsed<=15000,'MOBILE_SAMPLE_MS must be between 750 and 15000');
const round=n=>Math.round(100*n)/100;

async function serve(root){
  const requests=[];
  const server=createServer((req,res)=>{
    const path=new URL(req.url,'http://localhost').pathname;
    const name=path==='/'?'index.html':path.slice(1);
    requests.push(name);
    const file=join(root,name);
    if(!/^(index\.html|[a-z0-9_-]+\.bin)$/.test(name)||!existsSync(file)||realpathSync(file)!==file){
      res.writeHead(404);res.end();return;
    }
    res.writeHead(200,{'Content-Type':name==='index.html'?'text/html; charset=utf-8':'application/octet-stream',
      'Content-Length':statSync(file).size,'Cache-Control':'no-store'});
    createReadStream(file).pipe(res);
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return {server,requests,origin:'http://127.0.0.1:'+server.address().port};
}

// Observe actual WebGL animation callbacks. A separate rAF loop still ticks
// when no match is rendered and would overstate the game's frame rate.
function instrument(){
  const $=id=>document.getElementById(id),now=()=>performance.now();
  const a=window.mobileAudit={frames:[],boot:{},simulation:0,packets:0};
  const raf=window.requestAnimationFrame.bind(window);
  const clear=WebGL2RenderingContext.prototype.clear;
  let draws=0,down;
  WebGL2RenderingContext.prototype.clear=function(bits){
    if(bits&this.COLOR_BUFFER_BIT)draws++;
    return clear.call(this,bits);
  };
  window.Worker=class extends Worker{
    constructor(...args){
      super(...args);
      this.addEventListener('message',({data:f})=>{
        if(f.type!=='frame')return;
        a.boot.firstPacketMs??=now();
        a.simulation=f.t;a.packets++;
      });
    }
  };
  const ui=()=>({
    scene:document.body.dataset.scenery,
    view:$('camera').querySelector('.caption').textContent,
    feeds:Number(!$('orangeView').hidden)+Number(!$('blueView').hidden),
    paths:$('routes').getAttribute('aria-pressed')==='true'
  });
  document.addEventListener('pointerdown',e=>{down=e.timeStamp},true);
  document.addEventListener('click',e=>{
    const button=e.target.closest('button');
    if(a.next&&a.next.id===button?.id){
      a.next.down=down;
      a.next.click=now();
    }
  },true);
  window.requestAnimationFrame=fn=>raf(timestamp=>{
    const prev=draws;
    fn(timestamp);
    if(prev===draws)return;
    const end=now();
    a.boot.firstDrawMs??=end;
    const loaded=$('load')?.hidden&&!$('scenery').disabled&&a.packets;
    if(!loaded)return;
    a.frames.push(end);
    if(a.boot.playableMs==null){
      a.boot.playableMs=end;
      raf(()=>a.boot.nextFrameMs=now());
    }
    const press=a.next;
    if(!press?.click||press.draw)return;
    const state=ui();
    if(!Object.entries(press.expected).every(([key,value])=>state[key]===value))return;
    press.draw=end;press.state=state;
    // This following rAF is a presentation opportunity, not a hardware
    // scanout timestamp. It includes browser work after the draw submission.
    raf(()=>press.nextFrame=now());
  });
}

function summary(samples,start,total){
  const deltas=samples.map((n,i)=>n-(i?samples[i-1]:start)).sort((a,b)=>a-b);
  const ms=total;
  assert(deltas.length>=2&&ms>0,'No sustained WebGL rendering');
  return {frames:samples.length,spanMs:round(ms),fps:round(1000*samples.length/ms),
    p95Ms:round(deltas[Math.ceil(.95*deltas.length)-1]),worstMs:round(deltas.at(-1)),
    over50Ms:deltas.filter(v=>v>50).length};
}

async function run(dir,index){
  const root=realpathSync(dir),label='mobile-'+(index+1);
  assert(existsSync(join(root,'index.html')),'Build the distribution before testing '+dir);
  const {server,requests,origin}=await serve(root);
  let browser;
  try{
    browser=await chromium.launch({executablePath,headless:true,args:[
      '--disable-background-networking','--enable-webgl','--ignore-gpu-blocklist','--enable-unsafe-swiftshader'
    ]});
    const context=await browser.newContext({...profile,serviceWorkers:'block'});
    const page=await context.newPage(),errors=[],network=[];
    page.on('pageerror',e=>errors.push(e.message.slice(0,400)));
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,400))});
    context.on('request',r=>{if(/^https?:/.test(r.url()))network.push(r.url())});
    await context.route(/^https?:/,route=>new URL(route.request().url()).origin===origin?
      route.continue():route.abort('blockedbyclient'));
    await page.addInitScript(instrument);
    const cdp=await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate',{rate:cpuRate});
    await page.goto(origin+'/?scene=moon&seed=43',{waitUntil:'domcontentloaded',timeout:90000});
    await page.waitForFunction(()=>mobileAudit.boot.nextFrameMs>0||!document.querySelector('#retry')?.hidden,
      null,{timeout:90000});
    const report=await page.evaluate(()=>{
      if(!mobileAudit.boot.nextFrameMs)throw Error(document.querySelector('#progress')?.textContent);
      const gl=document.querySelector('#pitch').getContext('webgl2');
      return {boot:mobileAudit.boot,viewport:[innerWidth,innerHeight,devicePixelRatio],
        renderer:gl.getParameter(gl.RENDERER),startScene:document.body.dataset.scenery};
    });
    assert.deepEqual(report.viewport,[390,844,3]);
    assert.equal(report.startScene,'moon');
    report.chrome=browser.version();report.cpuRate=cpuRate;
    report.boot=Object.fromEntries(Object.entries(report.boot).map(([k,v])=>[k,round(v)]));
    report.files=requests.slice();
    report.bytes=requests.reduce((n,file)=>n+statSync(join(root,file)).size,0);
    report.samples={};report.touches=[];
    const initial=network.length;
    async function sample(key){
      const start=await page.evaluate(()=>({frame:mobileAudit.frames.length,sim:mobileAudit.simulation,time:performance.now()}));
      await page.waitForTimeout(elapsed);
      const data=await page.evaluate(start=>{
        const canvas=document.getElementById('pitch');
        return {frames:mobileAudit.frames.slice(start.frame),size:[canvas.width,canvas.height],
          sim:mobileAudit.simulation-start.sim,span:performance.now()-start.time};
      },start);
      assert(data.sim>0,key+' stopped advancing');
      report.samples[key]={...summary(data.frames,start.time,data.span),buffer:data.size,
        simulationSeconds:round(data.sim),simSecondsPerSecond:round(data.sim*1000/data.span)};
    }
    async function press(id,expected){
      const before=network.length;
      await page.evaluate(state=>{mobileAudit.next=state},{id,expected});
      await page.locator('#'+id).tap({timeout:10000});
      await page.waitForFunction(()=>!!mobileAudit.next.nextFrame,null,{timeout:12000});
      const p=await page.evaluate(()=>mobileAudit.next);
      assert(Number.isFinite(p.down)&&p.draw>=p.click,'No completed touch '+id);
      await page.waitForTimeout(130);
      const requests=network.slice(before);
      report.touches.push({id,...p.state,requests:requests.length,
        pointerToDrawMs:round(p.draw-p.down),clickToDrawMs:round(p.draw-p.click),
        clickToNextFrameMs:round(p.nextFrame-p.click)});
      assert.deepEqual(requests,[],'Network traffic after '+id);
    }
    await sample('moon');
    await press('scenery',{scene:'park'});await sample('park');
    await press('camera',{view:'Wide'});
    await press('headcams',{feeds:2});await sample('parkBoth');
    await press('scenery',{scene:'moon'});await sample('moonBoth');
    await press('blueCam',{feeds:1});
    await press('orangeCam',{feeds:0});
    await press('camera',{view:'Overhead'});
    await press('camera',{view:'Follow'});
    await press('routes',{paths:true});
    await press('routes',{paths:false});
    report.networkAfterBoot=network.length-initial;
    assert.equal(report.networkAfterBoot,0,'Unexpected request after cold start');
    assert.deepEqual(requests,report.files,'Unexpected local traffic after boot');
    report.glError=await page.evaluate(()=>document.querySelector('#pitch').getContext('webgl2').getError());
    assert.equal(report.glError,0);
    assert.deepEqual(errors,[]);
    if(output)writeFileSync(join(output,label+'.json'),JSON.stringify(report,null,2)+'\n');
    console.log(label,JSON.stringify(report));
  }finally{
    await browser?.close();
    server.close();server.closeAllConnections();
  }
}
for(const [i,dir] of dirs.entries())await run(dir,i);
