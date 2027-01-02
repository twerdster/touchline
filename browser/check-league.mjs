// Verify policy selection with the shipped worker. This test only observes
// worker replies. Every change goes through a visible control or a shared URL.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright-core';

const output=process.env.CHECKS_DIR;
if(output)fs.mkdirSync(output,{recursive:true});
const browser=await chromium.launch({
  executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args:['--enable-webgl','--ignore-gpu-blocklist','--enable-unsafe-swiftshader']
});
const ids=['auto','classic','duel','sparse','league','memory','lunar','vision','coach','motor','sight'];
try{
  const urls=[new URL(process.env.HOST_ORIGIN||'http://127.0.0.1:8765/')];
  if(process.env.OFFLINE_PATH)urls.push(pathToFileURL(process.env.OFFLINE_PATH));
  for(const url of urls){
    const offline=url.protocol==='file:',name=offline?'offline':'web';
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    if(offline)await page.context().setOffline(true);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>{
      window.Worker=class extends Worker {
        constructor(...args){
          super(...args);
          this.addEventListener('message',({data:f})=>{
            if(f.type==='frame'){
              window.latest={generation:f.generation,t:f.t,league:f.league,style:f.style};
            }
          });
        }
      };
    });
    const tap=id=>page.locator('#'+id).tap();
    const choose=(id,value)=>page.selectOption('#'+id,value);
    const save=async label=>{
      if(output)await page.screenshot({path:output+'/'+name+'-lab-'+label+'.jpg',quality:90});
    };
    const check=async (generation,red,blue,coach='balanced')=>{
      await page.waitForFunction(g=>window.latest?.generation===g&&latest.t>=.5&&document.querySelector('#load').hidden,generation);
      const f=await page.evaluate(()=>window.latest);
      const active=red!=='classic'||blue!=='classic';
      assert.equal(await page.locator('#matchup').isVisible(),active);
      if(active){
        assert.ok(f.league,'Missing worker policy diagnostics');
        assert.deepEqual([f.league.red,f.league.blue,f.league.coach],[red,blue,coach]);
        for(const [i,id] of [red,blue].entries()){
          if(id!=='classic')assert.ok(f.league.calls[i]>0,id+' did not run');
        }
      }else if(f.league){
        assert.deepEqual([f.league.red,f.league.blue],['classic','classic']);
        assert.deepEqual(f.league.calls,[0,0]);
      }
      assert.deepEqual(errors,[]);
    };
    url.search='?v=26&scene=park&seed=99&red=coach&blue=vision&coach=shoot';
    await page.goto(url.href,{waitUntil:'domcontentloaded'});
    await check(1,'coach','vision','shoot');
    await save('game');
    await tap('matchup');
    for(const side of ['red','blue']){
      assert.deepEqual(await page.locator('#'+side+'Policy option').evaluateAll(els=>els.map(el=>el.value)),ids);
    }
    assert.ok(await page.locator('#visionNote').isVisible());
    assert.equal(await page.locator('#coachCommand').inputValue(),'shoot');
    await save('coach');
    await tap('swapPolicies');
    await choose('coachCommand','defend');
    await tap('matchTab');
    await choose('seed','43');
    await choose('style','first');
    await tap('kickoff');
    await check(2,'vision','coach','defend');
    assert.equal(await page.evaluate(()=>window.latest.style),'first');
    const q=new URL(page.url()).searchParams;
    if(!offline){
      assert.deepEqual(['red','blue','coach','style','seed'].map(k=>q.get(k)),['vision','coach','defend','first','43']);
    }
    await tap('reset');
    await check(3,'vision','coach','defend');
    await tap('matchup');
    await choose('redPolicy','sight');await choose('bluePolicy','classic');
    assert.ok(await page.locator('#sightNote').isVisible());
    assert.ok(await page.locator('#coachNote').isHidden());
    await choose('coachCommand','press');
    await save('visual');
    await tap('kickoff');
    await check(4,'sight','classic','press');
    if(!offline)assert.equal(new URL(page.url()).searchParams.get('coach'),'press');
    let gen=4;
    for(const [red,blue] of [['memory','duel'],['lunar','sparse'],['league','motor'],['classic','duel']]){
      await tap('engine');await tap('labTab');
      await choose('redPolicy',red);await choose('bluePolicy',blue);
      assert.ok(await page.locator('#coachField').isHidden());
      if(red==='memory')await save('pair');
      await tap('kickoff');
      await check(++gen,red,blue);
      assert.equal(await page.evaluate(()=>window.latest.style),'first');
      if(red==='memory'){
        for(const [width,height] of [[320,568],[844,390],[1280,720],[390,844]]){
          await page.setViewportSize({width,height});
          const ribbon=await page.locator('.ribbon').boundingBox();
          assert.ok(ribbon&&ribbon.x>=0&&ribbon.x+ribbon.width<=width,'Matchup clipped at '+width);
          await tap('matchup');
          assert.ok(await page.locator('#settings').evaluate(el=>el.scrollWidth<=el.clientWidth));
          await page.locator('#kickoff').tap({trial:true});
          await page.keyboard.press('Escape');
        }
      }
    }
    await tap('matchup');await tap('classicPolicies');await tap('kickoff');
    await check(++gen,'classic','classic');
    if(!offline){
      const q=new URL(page.url()).searchParams;
      assert.deepEqual(['red','blue','coach'].map(k=>q.get(k)),['classic','classic',null]);
      await page.reload();await check(1,'classic','classic');
    }
    url.search='?v=26&scene=moon&red=constructor&blue=missing&coach=invalid';
    await page.goto(url.href,{waitUntil:'domcontentloaded'});
    await check(1,'classic','classic');
    console.log(name,'passed · nine controllers, both coaches, swap, restart, restored baseline, URL fallback');
    await page.close();
  }
}finally{await browser.close()}
