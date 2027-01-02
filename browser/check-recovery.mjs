// Force a missing WebGL surface at startup and a mid-match loss separately.
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';

const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
try{
  const startup=await browser.newPage({viewport:{width:390,height:760},isMobile:true,hasTouch:true});
  await startup.addInitScript(()=>{
    const get=HTMLCanvasElement.prototype.getContext;
    window.firstPitch=null;
    HTMLCanvasElement.prototype.getContext=function(kind,...args){
      const gl=get.call(this,kind,...args);
      if(kind==='webgl2'&&this.id==='pitch'&&!window.firstPitch){
        window.firstPitch=this;
        gl.getExtension('WEBGL_lose_context').loseContext();
      }
      return gl;
    };
  });
  const launch=new URL(process.env.HOST_ORIGIN||'http://127.0.0.1:8765/');
  launch.search='?scene=park&teams=1&plan=on&seed=99';
  await startup.goto(launch.href);
  await startup.waitForFunction(()=>document.querySelector('#clock').textContent==='00:01',null,{timeout:18000});
  assert.deepEqual(await startup.evaluate(()=>{
    const pitch=document.querySelector('#pitch');
    return [firstPitch!==pitch,!pitch.getContext('webgl2').isContextLost(),
      document.querySelector('#posePlan').getAttribute('aria-pressed')];
  }),[true,true,'true']);
  await startup.locator('#posePlan').tap();
  assert.equal(await startup.locator('#posePlan').getAttribute('aria-pressed'),'false');
  await startup.close();
  console.log('Recovered from a lost WebGL context before kickoff with the trails control intact.');
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,220))});
  const url=new URL(process.env.HOST_ORIGIN||'http://127.0.0.1:8765/');
  url.search=new URLSearchParams({mode:'local',scene:'moon',seed:43,cams:'both'});
  await page.goto(url.href);
  await page.waitForFunction(()=>/^00:0[2-9]$/.test(document.querySelector('#clock').textContent));
  const initial=await page.evaluate(()=>{
    const canvas=document.querySelector('#pitch'),gl=canvas.getContext('webgl2');
    const ext=gl.getExtension('WEBGL_lose_context');
    if(!ext)throw Error('Browser cannot simulate a WebGL reset');
    window.recovery={lost:0,restored:0,draws:0};
    const draw=gl.drawElements.bind(gl);
    gl.drawElements=(...args)=>{if(recovery.restored)recovery.draws++;return draw(...args)};
    canvas.addEventListener('webglcontextlost',()=>{
      recovery.lost++;setTimeout(()=>ext.restoreContext(),400);
    });
    canvas.addEventListener('webglcontextrestored',()=>recovery.restored++);
    ext.loseContext();
    return document.querySelector('#clock').textContent;
  });
  await page.waitForFunction(clock=>recovery.draws>500&&document.querySelector('#clock').textContent>clock,initial);
  await page.locator('#scenery').click();
  await page.waitForFunction(()=>document.body.dataset.scenery==='park');
  const result=await page.evaluate(()=>({...recovery,clock:document.querySelector('#clock').textContent,
    feeds:document.querySelectorAll('#orangeView:not([hidden]),#blueView:not([hidden])').length,
    glError:document.querySelector('#pitch').getContext('webgl2').getError()}));
  assert.equal(result.lost,1);assert.equal(result.restored,1);assert.equal(result.feeds,2);
  assert.equal(result.glError,0);assert.deepEqual(errors,[]);
  console.log(JSON.stringify({initial,...result}));
}finally{await browser.close()}
