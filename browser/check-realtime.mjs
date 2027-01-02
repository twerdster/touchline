// Time the shipped, rendered game at its normal 1× speed in fresh Chrome contexts.
// node browser/check-realtime.mjs checks/live-speed.json
// PAIRS=park:coach:vision,moon SECONDS_PER_GAME=15 node browser/check-realtime.mjs
// A venue alone exercises the page defaults. Each explicit pair is venue:red:blue.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createServer} from 'node:http';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';

const ids=['classic','duel','sparse','league','memory','lunar','vision','coach','motor','sight'];
const defaults=ids.map(id=>[id==='lunar'?'moon':'park',id,id].join(':')).concat('park','moon');
const games=(process.env.PAIRS||defaults.join(',')).split(',').map(raw=>{
  const [venue,red,blue,...rest]=raw.split(':');
  assert(['park','moon'].includes(venue)&&!rest.length&&
    (red===undefined||ids.includes(red)&&ids.includes(blue)),'Bad fixture '+raw);
  return {venue,red,blue};
});
const seconds=Number(process.env.SECONDS_PER_GAME||10),warm=Number(process.env.WARMUP||3);
assert(seconds>=1&&warm>=1&&seconds+warm<175);
const output=resolve(process.argv[2]||'checks/live-speed.json');
mkdirSync(dirname(output),{recursive:true});
const dist=fileURLToPath(new URL('./dist/',import.meta.url));
const files=['index.html',...['worker','arena','mujoco','ort','match','ball','getup','gait','pitch','tracker'].map(k=>k+'.bin')];
const assets=new Map(files.map(name=>[name,readFileSync(resolve(dist,name))]));
const hashes=Object.fromEntries([...assets].map(([name,b])=>[name,createHash('sha256').update(b).digest('hex')]));
const server=createServer((req,res)=>{
  const name=new URL(req.url,'http://localhost').pathname.slice(1)||'index.html';
  if(!assets.has(name)){res.writeHead(404).end();return}
  res.writeHead(200,{'content-type':name==='index.html'?'text/html':'application/octet-stream'});
  res.end(assets.get(name));
});
const browser=await chromium.launch({headless:true,
  executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
const device={viewport:{width:390,height:844},deviceScaleFactor:3,isMobile:true,hasTouch:true};
const report={chrome:browser.version(),headless:true,device,seconds,warm,hashes,games:[]};
try{
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  for(const {venue,red,blue} of games){
    const page=await browser.newPage(device),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>{
      let frame,draws=0,submittedAt,offscreen=false;
      const drawTimes=[],packets=[];
      // Count animation ticks with a draw on the visible pitch framebuffer.
      // Shadow maps and multiple draws in a tick do not add frames. These
      // measure WebGL submissions, not compositor or physical display scans.
      const proto=WebGL2RenderingContext.prototype,bind=proto.bindFramebuffer;
      proto.bindFramebuffer=function(target,buffer){
        if(target!==this.READ_FRAMEBUFFER&&this.canvas.id==='pitch')offscreen=!!buffer;
        return bind.call(this,target,buffer);
      };
      for(const name of ['drawArrays','drawArraysInstanced','drawElements','drawElementsInstanced']){
        const draw=proto[name];
        proto[name]=function(...args){
          if(!offscreen&&this.canvas.id==='pitch'&&document.timeline.currentTime!==submittedAt){
            submittedAt=document.timeline.currentTime;draws++;drawTimes.push(performance.now());
          }
          return draw.apply(this,args);
        };
      }
      window.Worker=class extends Worker{
        constructor(...args){
          super(...args);
          this.addEventListener('message',({data:f})=>{
            if(f.type==='frame'){
              frame={t:f.t,league:f.league,lunar:f.lunar,boosters:f.boosters,generation:f.generation};
              packets.push(performance.now());
            }
          });
        }
      };
      window.isLive=()=>frame?.t>0&&draws>0&&document.querySelector('#load').hidden;
      window.measure=async({seconds,warm})=>{
        const el=id=>document.getElementById(id);
        const gl=el('pitch').getContext('webgl2'),debug=gl.getExtension('WEBGL_debug_renderer_info');
        const renderer=debug&&gl.getParameter(debug.UNMASKED_RENDERER_WEBGL);
        const delay=s=>new Promise(ok=>setTimeout(ok,s*1000));
        const sample=()=>({time:performance.now(),frame,draws,packets:packets.length,
          shown:180*Number(el('elapsed').style.transform.match(/scaleX\(([^)]+)\)/)?.[1]),
          live:!document.hidden&&!gl.isContextLost()&&el('state').textContent==='LIVE'&&el('speed').textContent==='1×'});
        await delay(warm);
        const a=sample();await delay(seconds);const b=sample();
        const wall=(b.time-a.time)/1000,sim=b.frame.t-a.frame.t,shown=b.shown-a.shown;
        const round=n=>Math.round(n*1000)/1000;
        const gaps=times=>{
          const ms=times.slice(1).map((t,i)=>t-times[i]).sort((a,b)=>a-b);
          return {p95:round(ms[Math.floor(.95*(ms.length-1))]),max:round(ms.at(-1))};
        };
        const pair=s=>[s.frame.league?.red||'classic',s.frame.league?.blue||'classic'];
        const calls=s=>s.frame.league?.calls||[0,0];
        return {renderer,buffer:[gl.drawingBufferWidth,gl.drawingBufferHeight],
          live:a.live&&b.live&&a.frame.generation===b.frame.generation&&pair(a).join()===pair(b).join(),
          lunar:b.frame.lunar,boosters:b.frame.boosters,policies:pair(b),
          calls:calls(b).map((n,i)=>n-calls(a)[i]),wall_s:round(wall),worker_s:round(sim),displayed_s:round(shown),
          worker_rate:round(sim/wall),displayed_rate:round(shown/wall),webgl_fps:round((b.draws-a.draws)/wall),
          render_gap_ms:gaps(drawTimes.slice(a.draws,b.draws)),packet_gap_ms:gaps(packets.slice(a.packets,b.packets))};
      };
    });
    const query=new URLSearchParams({scene:venue});
    if(red){query.set('red',red);query.set('blue',blue)}
    await page.goto('http://127.0.0.1:'+server.address().port+'/?'+query);
    await page.waitForFunction(()=>window.isLive());
    const r=await page.evaluate(opts=>window.measure(opts),{seconds,warm});
    await page.close();
    assert.deepEqual(errors,[]);assert.ok(r.live&&r.webgl_fps>0&&r.worker_rate>0&&r.displayed_rate>0);
    assert.equal(r.lunar,venue==='moon');
    if(red)assert.deepEqual(r.policies,[red,blue]);
    for(const [i,id] of r.policies.entries())assert.ok(id==='classic'?r.calls[i]===0:r.calls[i]>0,id+' calls');
    report.games.push({venue,requested:red?[red,blue]:'default',...r});
    writeFileSync(output,JSON.stringify(report,null,2)+'\n');
    console.log(venue,red?'manual':'default',r.policies.join('/'),r.worker_rate,r.displayed_rate,r.webgl_fps,r.calls);
  }
}finally{server.close();await browser.close()}
