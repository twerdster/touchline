import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {gzipSync} from 'node:zlib';
import {build} from 'esbuild';
import {createHash} from 'node:crypto';
process.chdir(path.dirname(fileURLToPath(import.meta.url)));
fs.mkdirSync('dist',{recursive:true});
const assets={mujoco:'node_modules/@mujoco/mujoco/mujoco.wasm',ort:'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm',tracker:'public/tracker.onnx',getup:'../assets/getup/policy.onnx',gait:'public/gait.json',pitch:'public/pitch.json',match:'public/match.xml',ball:'public/ball.xml',arena:'public/arena.glb'};
const opts={absWorkingDir:process.cwd(),loader:{'.jpg':'dataurl','.mp3':'dataurl'},bundle:true,minify:true,legalComments:'inline',format:'iife',define:{'import.meta.url':'self.location.href'},target:'es2022',platform:'browser',write:false,external:['module','node:*','fs','path','url','worker_threads']};
const worker=(await build({...opts,entryPoints:['src/worker.js']})).outputFiles[0].contents;
const compressed={};
for(const [name,src] of Object.entries({...assets,worker:null})){
  const file='dist/'+name+'.bin';
  if(src&&fs.existsSync(file)&&fs.statSync(src).mtimeMs<fs.statSync(file).mtimeMs)compressed[name]=fs.readFileSync(file);
  else{compressed[name]=gzipSync(src?fs.readFileSync(src):worker,{level:6});fs.writeFileSync(file,compressed[name]);}
}
fs.mkdirSync('dist/guide',{recursive:true});
fs.copyFileSync('public/guide/index.html','dist/guide/index.html');
fs.cpSync('public/league','dist/league',{recursive:true,filter:f=>!path.basename(f).startsWith('.')});
fs.cpSync('public/licenses','dist/licenses',{recursive:true,filter:f=>!path.basename(f).startsWith('.')});
// Keep the canonical Apache text and attribution with both browser distributions.
const creditsPath='dist/licenses/index.html';
let credits=fs.readFileSync(creditsPath,'utf8');
for (const [source,local] of [['LICENSE','Apache-2.0.txt'],['NOTICE','NOTICE.txt']]) {
  fs.copyFileSync('../'+source,'dist/licenses/'+local);
  credits=credits.replaceAll('href="../../../'+source+'"','href="'+local+'"');
}
fs.writeFileSync(creditsPath,credits);
if(!process.argv.includes('--worker')){
 const app=(await build({...opts,entryPoints:['src/main.js'],format:'iife'})).outputFiles[0].text;
 const html=fs.readFileSync('index.html','utf8').replace('/*CSS*/',()=>fs.readFileSync('style.css','utf8')).replace('/*APP*/',()=>app.replace(/<\/script/gi,'<\\/script'));
 // Content keys let the browser reuse unchanged binary files across visits
 // without ever mixing the worker or physics scene from two releases.
 const versions=Object.fromEntries(Object.entries(compressed).map(([k,b])=>[k,createHash('sha256').update(b).digest('hex').slice(0,16)]));
 const preload=`<script>(()=>{const v=${JSON.stringify(versions)},a=window.touchlineAssets={};
 const h=location.hostname,local=/^(localhost|127[.]0[.]0[.]1|10[.]|192[.]168[.]|172[.](1[6-9]|2[0-9]|3[01])[.])/.test(h);
 const host=local&&new URLSearchParams(location.search).get('mode')==='host';
 for(const k of (host?['arena']:['tracker','getup','arena','worker','mujoco','ort','match','ball','gait','pitch'])){
   a[k]=fetch('./'+k+'.bin?v='+v[k],{cache:'force-cache'});a[k].catch(()=>{});
 }
 })()</script>`;
 fs.writeFileSync('dist/index.html',html.replace('<!--PRELOAD-->',()=>preload));
 fs.writeFileSync('dist/.nojekyll','');
 if(process.argv.includes('--offline')){
    let name=process.argv[process.argv.indexOf('--offline')+1]||'Touchline.html';
    const blocks=Object.entries(compressed).map(([k,v])=>'<script id="file-'+k+'" type="application/octet-stream">'+v.toString('base64')+'</script>').join('\n');
    fs.writeFileSync(name,html.replace('<!--EMBED-->',()=>blocks));
 }
}
