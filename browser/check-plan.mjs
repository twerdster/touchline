// Observe packets and actual WebGL submissions without exposing game internals.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {mkdirSync} from 'node:fs';

const out=process.env.CHECKS_DIR;
if(out)mkdirSync(out,{recursive:true});
const roots=[new URL(process.env.HOST_ORIGIN||'http://127.0.0.1:8870/')];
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
            if(data.type==='frame'){window.f=data;window.lastPacket=performance.now()}
          });
        }
      };
      // Each skeleton consists of 14 round links. All players share a
      // single indexed quad with one instance per link at each future time.
      const gl=WebGL2RenderingContext.prototype,draw=gl.drawElementsInstanced;
      gl.drawElementsInstanced=function(mode,count,type,offset,n){
        if(this.canvas.id==='pitch'&&count===6&&n>=19*14)draws[n]=(draws[n]||0)+1;
        return draw.call(this,mode,count,type,offset,n);
      };
    });
    const tap=id=>page.locator('#'+id).tap();
    const wait=(fn,arg)=>page.waitForFunction(fn,arg,{timeout:35000});
    const shot=async key=>{if(out)await page.screenshot({path:out+'/'+label+'-plan-'+key+'.jpg',quality:90})};
    const open=async query=>{
      const u=new URL(root);u.search='?v=30&'+query;
      await page.goto(u.href,{waitUntil:'domcontentloaded'});
      await wait(()=>f?.t>=.55&&document.querySelector('#load').hidden);
    };
    const paused=()=>page.evaluate(()=>[f.t,f.generation,f.play,f.score,...f.xyz]);
    async function verify(players){
      await wait(n=>f.posePlan?.length===19*42*n&&draws[19*14*n]>0,players);
      const info=await page.evaluate(n=>{
        const q=f.posePlan;
        let poses=0;
        for(let k=0;k<19;k++)for(let i=0;i<n;i++){
          const j=(k*n+i)*42;
          if(q[j+2]>.3&&q[j+23]>q[j+2])poses++;
        }
        return [q instanceof Float32Array,q.every(Number.isFinite),poses,f.recovery.length];
      },players);
      assert.deepEqual(info,[true,true,19*players,players]);
      assert.equal(await page.locator('#posePlan').getAttribute('aria-pressed'),'true');
      assert.equal(new URL(await page.locator('#guideLink').getAttribute('href')).searchParams.get('plan'),'on');
      if(!offline)assert.equal(new URL(page.url()).searchParams.get('plan'),'on');
      await shot(players+'-players');
    }
    try{
      await open('scene=park&teams=1&seed=99&targets=on');
      await tap('play');await wait(()=>document.querySelector('#state').textContent==='PAUSED'&&f.future&&!f.posePlan);
      // The pause button updates promptly, even when a physics step is in flight.
      await wait(()=>performance.now()-lastPacket>130);
      const before=await paused();
      await tap('posePlan');await verify(2);
      const both=await page.evaluate(()=>[...f.posePlan]);
      assert.deepEqual(await paused(),before);
      await page.keyboard.press('p');await wait(()=>f.future&&!f.posePlan);
      assert.equal(await page.locator('#posePlan').getAttribute('aria-pressed'),'false');
      assert.equal(await page.evaluate(async()=>{
        window.draws={};
        await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
        return draws[19*14*2]||0;
      }),0);
      await page.keyboard.press('p');await wait(()=>f.future&&f.posePlan);
      await tap('engine');await tap('targets');await wait(()=>!f.future&&f.posePlan);await tap('engine');
      assert.deepEqual(await page.evaluate(()=>[...f.posePlan]),both);
      assert.deepEqual(await paused(),before);
      await page.selectOption('#quickSize','2');
      await wait(()=>f.generation===2&&f.t>.5);await verify(4);
      await tap('posePlan');await wait(()=>!f.posePlan);
      const t=await page.evaluate(()=>f.t);
      await tap('posePlan');await wait(t=>f.t>t&&f.posePlan,t);
      assert.deepEqual(await page.evaluate(()=>issues),[]);
      await open('scene=moon&teams=3&seed=704&plan=on&view=side&speed=0.5');
      assert.equal(await page.locator('#speed').textContent(),'0.5×');
      const guide=new URL(await page.locator('#guideLink').getAttribute('href'));
      assert.equal(guide.searchParams.get('view'),'side');
      assert.equal(guide.searchParams.get('speed'),'0.5');
      await tap('play');await verify(6);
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
      assert.deepEqual([...errors,...await page.evaluate(()=>issues)],[]);
      console.log(label,'19 poses drawn per player in all sizes, paused and live toggles, P, targets, reset, guide, Moon link and seven layouts passed');
    }catch(e){
      await shot('error');
      console.error(errors,await page.evaluate(()=>({issues,draws,t:f?.t,length:f?.posePlan?.length})));
      throw e;
    }finally{await page.close()}
  }
}finally{await browser.close()}
