// Repeatable, GPU-timed rendering test. No profiling hooks in the shipping game.
// node browser/profile-render.mjs checks/base [browser/src] [browser/dist]
// Saves an identical, unmodified worker trace for reuse across all render passes.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {gunzipSync} from 'node:zlib';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';

const here=path.dirname(fileURLToPath(import.meta.url));
const output=path.resolve(process.argv[2]||'checks/render');
const src=process.argv[3]?path.resolve(process.argv[3]):path.join(here,'src');
const dist=process.argv[4]?path.resolve(process.argv[4]):path.join(here,'dist');
const count=Number(process.env.FRAMES||120),warm=30;
assert(Number.isInteger(count)&&count>=2&&count<=319,'FRAMES must be an integer from 2 to 319 for the saved trace');
const desktop=process.env.DESKTOP==='1',shots=process.env.SHOTS!=='0';
const trace=path.resolve(process.env.RENDER_TRACE||path.join(path.dirname(output),'render-poses.bin'));
fs.mkdirSync(output,{recursive:true});
const opts={bundle:true,write:false,minify:true,loader:{'.jpg':'dataurl'},platform:'browser',
  format:'iife',nodePaths:[path.join(here,'node_modules')]};
const js=(await build({...opts,stdin:{contents:"import {Ground} from './scene.js';window.Ground=Ground",resolveDir:src}})).outputFiles[0].text;
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
try{
 const p=await browser.newPage({viewport:desktop?{width:1440,height:900}:{width:390,height:844},
   deviceScaleFactor:desktop?1:3,isMobile:!desktop,hasTouch:!desktop});
 const errors=[];
 p.on('pageerror',e=>{errors.push(e.message);console.error(e.message.slice(0,170))});
 p.on('console',e=>{if(e.type()==='error'){errors.push(e.text());console.error(e.text().slice(0,400))}});
 await p.route('**/*',route=>{
   const name=new URL(route.request().url()).pathname.slice(1);
   if(name==='poses')return route.fulfill({path:trace});
   if(/^(arena|gait|pitch|mujoco|ort|worker|ball|match|tracker|getup)$/.test(name))
     return route.fulfill({body:gunzipSync(fs.readFileSync(path.join(dist,name+'.bin')))});
   return route.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0;overflow:hidden"><canvas style="position:fixed;width:100vw;height:100vh"></canvas><div class="feed" style="position:fixed;left:10px;bottom:120px;width:160px;height:95px" id="orangeView" hidden></div><div class="feed" style="position:fixed;right:10px;bottom:120px;width:160px;height:95px" id="blueView" hidden></div><div style="position:fixed;width:1px;height:1px" id="ballTarget" hidden></div></body>'});
 });
 await p.goto('http://localhost/');
 if(!fs.existsSync(trace)){
   const samples=await p.evaluate(async()=>{
     const data={};
     await Promise.all(['gait','pitch','mujoco','ort','ball','match','tracker','getup'].map(async k=>data[k]=await(await fetch(k)).arrayBuffer()));
     const worker=new Worker(URL.createObjectURL(new Blob([await(await fetch('worker')).arrayBuffer()],{type:'text/javascript'})));
     return new Promise((accept,reject)=>{
       const buf=new Float32Array(460*434);
       worker.onerror=e=>reject(new Error(e.message));
       worker.onmessage=({data:f})=>{
         if(f.type==='error')return reject(new Error(f.message));
         if(f.type==='ready'){
           worker.postMessage({type:'speed',speed:100});worker.postMessage({type:'start',seed:43,lunar:true,boosters:true});
         }else if(f.type==='frame'){
           const i=Math.round(f.t*50);buf.set(f.xyz,i*434);
           if(i===459){worker.terminate();accept(Array.from(buf))}
         }
       };
       worker.postMessage({type:'boot',data:{...data,mobile:true}},Object.values(data));
     });
   });
   fs.writeFileSync(trace,Buffer.from(Float32Array.from(samples).buffer));
 }
 await p.addScriptTag({content:js});
 const state=await p.evaluate(async()=>{
   const g=window.g=new window.Ground(document.querySelector('canvas'));
   const raw=await(await fetch('arena')).arrayBuffer();
   window.poses=new Float32Array(await(await fetch('poses')).arrayBuffer());
   await g.load(raw);g.setScenery('moon');
   const r=g.renderer,gl=r.getContext(),debug=gl.getExtension('WEBGL_debug_renderer_info');
   r.info.autoReset=false;
   const ext=gl.getExtension('EXT_disjoint_timer_query_webgl2');
   window.test=async({name,scene,heads,frames,warm,view,zoom,zeroShadow=false})=>{
     document.querySelectorAll('.feed').forEach(e=>e.hidden=!heads);
     g.setScenery(scene);g.setView(view);g.zoom=zoom;
     r.shadowMap.enabled=!zeroShadow;
     g.shadowTime=0;g.headsets.previous=-1;
     const raw=[],queue=[],camera=[],sizes=[],startAt=193;
     const raf=()=>new Promise(res=>requestAnimationFrame(res));
     let discarded=0;
     function collect(){
       if(!ext||!queue.length)return;
       if(gl.getParameter(ext.GPU_DISJOINT_EXT)){
         discarded+=queue.length;for(const [q] of queue)gl.deleteQuery(q);
         queue.length=0;return;
       }
       while(queue.length&&gl.getQueryParameter(queue[0][0],gl.QUERY_RESULT_AVAILABLE)){
         const [q,row]=queue.shift();
         row.gpu=gl.getQueryParameter(q,gl.QUERY_RESULT)/1e6;gl.deleteQuery(q);
       }
     }
     for(let i=-warm;i<frames;i++){
       const now=await raf();collect();
       const at=startAt+i*50/60,k=Math.floor(at);
       const a=poses.subarray(k*434,(k+1)*434),b=poses.subarray((k+1)*434,(k+2)*434);
       const packet={t:at/50,score:[0,0],lunar:scene==='moon',boosters:true,jets:[0,0]};
       const q=ext&&i>=0?gl.createQuery():null;
       r.info.reset();
       if(q)gl.beginQuery(ext.TIME_ELAPSED_EXT,q);
       const begin=performance.now();
       g.pose(a,b,at-k);g.render(1/60,0,packet);
       const cpu=performance.now()-begin;
       if(q)gl.endQuery(ext.TIME_ELAPSED_EXT);
       if(i>=0){
         const row={now,cpu,calls:r.info.render.calls,triangles:r.info.render.triangles};
         raw.push(row);if(q)queue.push([q,row]);
         if(i%15===0)camera.push([...g.camera.matrixWorld.elements,g.camera.fov,...g.headsets.views.flatMap(v=>v.camera.matrixWorld.elements)]);
       }
     }
     for(let n=0;queue.length&&n<90;n++){await raf();collect()}
     const elapsed=raw.at(-1).now-raw[0].now;
     const round=v=>Math.round(v*1000)/1000;
     function stats(values){
       const a=values.filter(Number.isFinite).sort((a,b)=>a-b);
       if(!a.length)return null;
       const percent=p=>round(a[Math.floor((a.length-1)*p)]);
       return {n:a.length,mean:round(a.reduce((x,y)=>x+y,0)/a.length),p50:percent(.5),p95:percent(.95)};
     }
     return {name,discarded,waiting:queue.length,glError:gl.getError(),fps:round((frames-1)*1000/elapsed),
       gpu:stats(raw.map(f=>f.gpu)),cpu:stats(raw.map(f=>f.cpu)),calls:stats(raw.map(f=>f.calls)),
       triangles:stats(raw.map(f=>f.triangles)),frame:stats(raw.slice(1).map((f,i)=>f.now-raw[i].now)),
       textureCount:r.info.memory.textures,size:[gl.drawingBufferWidth,gl.drawingBufferHeight],camera,raw};
   };
   return {gpu:debug&&gl.getParameter(debug.UNMASKED_RENDERER_WEBGL),timers:!!ext,msaa:gl.getParameter(gl.SAMPLES),
    viewport:[innerWidth,innerHeight,devicePixelRatio],buffer:[gl.drawingBufferWidth,gl.drawingBufferHeight]};
 });
 await p.waitForFunction(()=>g.prepared);
 console.log(state);
 const list=[['moon','moon',false,'follow',1],['park','park',false,'follow',1],['both','moon',true,'follow',1]];
 if(process.env.PROBE)list.push(['unshadowed','moon',false,'follow',1,true]);
 if(process.env.VIEWS)list.push(['close','park',false,'follow',.54],['lunar-close','moon',false,'follow',.57],['wide','moon',false,'wide',1],['high','park',false,'overhead',1]);
 const results={state,frames:count,scenes:{}};
 for(const [name,scene,heads,view,zoom,zeroShadow] of list){
   const row=await p.evaluate(args=>window.test(args),{name,scene,heads,frames:count,warm,view,zoom,zeroShadow});
   if(shots)await p.screenshot({path:path.join(output,name+'.png')});
   const {camera,raw,...data}=row;
   fs.writeFileSync(path.join(output,name+'.json'),JSON.stringify({camera,raw}));
   console.log(name,data.cpu.mean,data.gpu?.mean,data.gpu?.p95,data.fps,'draws',data.calls.mean,'tris',data.triangles.mean,'samples',data.gpu?.n);
   results.scenes[name]=data;
   assert.equal(data.glError,0);assert.deepEqual(errors,[]);
 }
 fs.writeFileSync(path.join(output,'profile.json'),JSON.stringify(results,null,2)+'\n');
}finally{await browser.close()}
