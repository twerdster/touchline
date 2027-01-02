// Observe packets and actual WebGL submissions without exposing game internals.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {mkdirSync} from 'node:fs';

const out=process.env.CHECKS_DIR;
if(out)mkdirSync(out,{recursive:true});
const roots=[new URL(process.env.HOST_ORIGIN||'http://127.0.0.1:8871/')];
if(process.env.OFFLINE_PATH)roots.push(pathToFileURL(process.env.OFFLINE_PATH));
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
try{
  for(const root of roots){
    const offline=root.protocol==='file:',label=offline?'file':'site';
    const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
    if(offline)await page.context().setOffline(true);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error'&&m.text().includes('Shader Error'))errors.push(m.text())});
    await page.addInitScript(()=>{
      window.f=null;window.draws={};window.issues=[];
      window.Worker=class extends Worker{
        constructor(...args){
          super(...args);
          this.addEventListener('message',({data})=>{
            if(data.type==='error')issues.push(data.message);
            if(data.type==='frame'){
              if(data.motionPaths&&data.posePlan)issues.push('both previews in one packet');
              window.f=data;window.lastPacket=performance.now();
            }
          });
        }
      };
      // Distinguish the two preview shaders from stadium meshes that might
      // coincidentally have the same triangle count. No game hooks needed.
      const gl=WebGL2RenderingContext.prototype,programs=new WeakMap(),current=new WeakMap();
      const attrib=gl.getAttribLocation,use=gl.useProgram;
      gl.getAttribLocation=function(program,name){
        const id=attrib.call(this,program,name);
        if(id>=0&&name==='trailStyle')programs.set(program,'on');
        if(id>=0&&name==='startBone')programs.set(program,'full');
        return id;
      };
      gl.useProgram=function(program){current.set(this,program);return use.call(this,program)};
      for(const name of ['drawElements','drawElementsInstanced']){
        const draw=gl[name];
        gl[name]=function(...args){
          const mode=programs.get(current.get(this));
          if(mode&&this.canvas.id==='pitch'){
            // Five ribbons of 19 segments and one tip each, or 14 links
            // per skeleton at each of 19 times. Six indices per quad.
            const players=mode==='on'?args[1]/(5*20*6):args[4]/(19*14);
            if((mode==='on')!==(name==='drawElements')||!Number.isInteger(players))issues.push('invalid preview draw');
            draws[mode]=players;
          }
          return draw.apply(this,args);
        };
      }
    });
    const tap=id=>page.locator('#'+id).tap();
    const wait=(fn,arg)=>page.waitForFunction(fn,arg,{timeout:35000});
    const shot=async key=>{if(out)await page.screenshot({path:out+'/'+label+'-plan-'+key+'.jpg',quality:90})};
    const open=async query=>{
      const u=new URL(root);u.search='?v=31&'+query;
      await page.goto(u.href,{waitUntil:'domcontentloaded'});
      await wait(()=>f?.t>=.55&&document.querySelector('#load').hidden);
    };
    const paused=()=>page.evaluate(()=>[f.t,f.generation,f.play,f.score,...f.xyz]);
    async function verifyMode(mode,active){
      const off=mode==='off';
      await wait(({mode,active})=>{
        if(mode==='off')return !f.motionPaths&&!f.posePlan;
        return !!(mode==='on'?f.motionPaths:f.posePlan)&&draws[mode]===active;
      },{mode,active});
      assert.equal(await page.locator('#posePlan').getAttribute('aria-pressed'),String(!off));
      assert.equal(await page.inputValue('#planMode'),mode);
      const guide=new URL(await page.locator('#guideLink').getAttribute('href'));
      assert.equal(guide.searchParams.get('plan'),off?null:mode);
      if(!offline)assert.equal(new URL(page.url()).searchParams.get('plan'),off?null:mode);
      // Flush any queued draw before observing whether a disabled mode leaks.
      assert.equal(await page.evaluate(async mode=>{
        await new Promise(requestAnimationFrame);
        window.draws={};
        await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
        return Object.keys(draws).every(key=>key===mode);
      },mode),true);
    }
    const selectMode=async mode=>{
      await tap('engine');await page.selectOption('#planMode',mode);await tap('engine');
    };
    async function verifyPaths(players,active=players){
      await verifyMode('on',active);
      const info=await page.evaluate(n=>{
        const q=f.motionPaths;
        let samples=0,hidden=0,origins=0;
        for(let k=0;k<20;k++)for(let i=0;i<n;i++){
          const j=(k*n+i)*15;
          if(f.recovery[i]){
            if(q.subarray(j,j+15).every(x=>x===0))hidden++;
            continue;
          }
          if(q[j+2]>0&&q[j+2]>q[j+11]&&q[j+2]>q[j+14])samples++;
          if(k)continue;
          // Sample zero must be on the live head, palms and forefeet.
          // A free ball occupies slot 61 between the first pair and extras.
          const base=30*i+Number(i>=2);
          for(const [point,id,r] of [[0,16,.4261],[1,23,.047],[2,30,.047],[3,7,.104],[4,13,.104]]){
            const p=j+3*point,b=7*(base+id);
            const distance=Math.hypot(q[p]-f.xyz[b],q[p+1]-f.xyz[b+1],q[p+2]-f.xyz[b+2]);
            if(Math.abs(distance-r)<.001)origins++;
          }
        }
        return [q instanceof Float32Array,q.length,q.every(Number.isFinite),samples,hidden,origins,f.recovery.length];
      },players);
      assert.deepEqual(info,[true,20*15*players,true,20*active,20*(players-active),5*active,players]);
      await shot(active===players?players+'-players':'recovery');
    }
    async function verifySkeleton(players){
      await verifyMode('full',players);
      const info=await page.evaluate(n=>{
        const q=f.posePlan;
        let poses=0;
        for(let k=0;k<19;k++)for(let i=0;i<n;i++){
          const j=(k*n+i)*42;
          if(q[j+2]>.3&&q[j+23]>q[j+2])poses++;
        }
        return [q instanceof Float32Array,q.length,q.every(Number.isFinite),poses,f.recovery.length];
      },players);
      assert.deepEqual(info,[true,19*42*players,true,19*players,players]);
      await shot('skeleton-'+players);
    }
    try{
      await open('scene=park&teams=1&seed=99&targets=on');
      await tap('play');await wait(()=>document.querySelector('#state').textContent==='PAUSED'&&f.future&&!f.posePlan&&!f.motionPaths);
      // A physics step can still be in flight when the button changes.
      await wait(()=>performance.now()-lastPacket>130);
      const before=await paused();
      await tap('posePlan');await verifyPaths(2);
      const both=await page.evaluate(()=>[...f.motionPaths]);
      assert.deepEqual(await paused(),before);
      await page.keyboard.press('p');await verifyMode('off');
      assert.equal(await page.evaluate(()=>!!f.future),true);
      await page.keyboard.press('p');await wait(()=>f.future&&f.motionPaths);
      await tap('engine');await tap('targets');await wait(()=>!f.future&&f.motionPaths);await tap('engine');
      assert.deepEqual(await page.evaluate(()=>[...f.motionPaths]),both);
      await selectMode('full');await verifySkeleton(2);
      await selectMode('off');await verifyMode('off');
      await selectMode('on');await verifyPaths(2);
      assert.deepEqual(await page.evaluate(()=>[...f.motionPaths]),both);
      assert.deepEqual(await paused(),before);
      await page.selectOption('#quickSize','2');
      await wait(()=>f.generation===2&&f.t>.5);await verifyPaths(4);
      await tap('posePlan');await wait(()=>!f.motionPaths&&!f.posePlan);
      const t=await page.evaluate(()=>f.t);
      await tap('posePlan');await wait(t=>f.t>t&&f.motionPaths,t);
      await selectMode('full');await verifySkeleton(4);
      assert.deepEqual(await page.evaluate(()=>issues),[]);
      await open('scene=moon&teams=3&seed=704&plan=on&view=side&speed=0.5');
      assert.equal(await page.locator('#speed').textContent(),'0.5×');
      const guide=new URL(await page.locator('#guideLink').getAttribute('href'));
      assert.equal(guide.searchParams.get('view'),'side');
      assert.equal(guide.searchParams.get('speed'),'0.5');
      await tap('play');await verifyPaths(6);
      for(const [width,height] of [[320,568],[375,667],[390,844],[412,820],[568,320],[844,390],[1280,800]]){
        await page.setViewportSize({width,height});
        await page.waitForTimeout(100);
        const blocked=await page.evaluate(()=>['throw','quickSize','passCount','posePlan','guideLink'].filter(id=>{
          const el=document.getElementById(id),b=el.getBoundingClientRect();
          return !b.width||b.left<0||b.right>innerWidth||b.top<0||b.bottom>innerHeight||
            !el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));
        }));
        assert.deepEqual(blocked,[],label+' match tools at '+width+' px: '+blocked);
      }
      await shot('desktop');
      assert.deepEqual(await page.evaluate(()=>issues),[]);
      await open('scene=park&teams=3&seed=704&plan=full');
      await verifySkeleton(6);
      assert.deepEqual(await page.evaluate(()=>issues),[]);
      await open('scene=park&teams=2&seed=703&plan=on&speed=0.5');
      await tap('play');await verifyPaths(4,2);
      assert.deepEqual([...errors,...await page.evaluate(()=>issues)],[]);
      console.log(label,'five paths and 19-pose skeletons in every size, P, targets, pause, live switches, recovery, guide, deep links and seven layouts passed');
    }catch(e){
      await shot('error');
      console.error(errors,await page.evaluate(()=>({issues,draws,t:f?.t,pose:f?.posePlan?.length,paths:f?.motionPaths?.length})));
      throw e;
    }finally{await page.close()}
  }
}finally{await browser.close()}
