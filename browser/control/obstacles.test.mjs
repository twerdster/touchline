// Run from the checkout with node --test browser/control/obstacles.test.mjs.
// Uses the same WASM model, 5 ms contact solver and tracker as the player.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {simulation} from '../league/sim.mjs';
import {furniture} from './obstacles.js';
import {Props} from '../src/props.js';

test('Playground contacts, motor commands and free-base forces',async t=>{
  const g=await simulation({props:true}),o=g.obstacles,d=g.live;
  const init=()=>g.start(99,false,false,'auto',{red:'coach',blue:'vision'});
  try{
    await t.test('drag uses a capped spring, preserves jet force and releases cleanly',async()=>{
      init();
      const q=d.qpos,f=d.qfrc_applied,x=q[36],y=q[37];
      assert.equal(o.command({type:'tug',player:2,x,y}),false);
      assert.equal(o.command({type:'tug',player:1,x,y:NaN}),false);
      f[35]=2;f[37]=-57;
      assert.ok(o.command({type:'tug',player:1,x,y:y+2}));
      for(let n=0;n<20;n++)o.forces();
      assert.equal(q[37],y);
      assert.equal(f[35],2);assert.equal(f[36],185);assert.equal(f[37],-57);
      f[35]=0;f[37]=0;
      for(let n=0;n<16;n++)await g.step();
      assert.ok(q[37]>y+.15);
      assert.ok(o.snapshot().tug.force<=185.0001);
      assert.ok(o.command({type:'tug',release:true}));
      assert.ok(Math.hypot(f[35],f[36])<1e-7);assert.equal(o.snapshot(),null);
    });
    await t.test('five independent rigid bodies settle on the field and render at solver poses',async()=>{
      init();
      const initial=Array.from(d.qpos.subarray(0,79));
      assert.equal(o.command({type:'throw',kind:'unknown',x:0,y:0}),false);
      for(const item of o.items){
        assert.ok(o.command({type:'throw',kind:item.kind,x:-5+item.i*2.5,y:3.5}));
        assert.equal(g.model.body_gravcomp[item.b],0);
        assert.ok(Math.abs(g.model.body_mass[item.b]-furniture[item.kind].mass)<1e-4);
      }
      assert.deepEqual(Array.from(d.qpos.subarray(0,79)),initial);
      assert.equal(o.snapshot().items.length,5);
      for(let n=0;n<94;n++)await g.step();
      const view=new Props({add(){}});
      const packet=o.snapshot();view.frame(packet);
      for(const {kind,q} of packet.items){
        assert.ok(Math.abs(q[2]-furniture[kind].h/2)<.005,kind+' did not settle');
        const {mesh}=view.entries.get(kind);
        assert.equal(mesh.visible,true);assert.equal(mesh.position.z,q[2]);
      }
      assert.ok(o.command({type:'clearProps'}));
      assert.equal(o.snapshot(),null);view.frame(null);
      assert.equal(view.group.visible,false);
      for(const item of o.items)assert.equal(g.model.body_gravcomp[item.b],1);
    });
    await t.test('the leading player raises its feet over a low beam and steers around a fridge',async()=>{
      for(const [kind,action,x] of [['hurdle','step',-1.44],['fridge','avoid',-1.8]]){
        init();
        assert.ok(o.command({type:'throw',kind,x,y:.1}));
        let seen=0,lift=0,offset=0,air=0,across=0,touches=0,origin=0;
        // Sample all four solver steps per control tick. A raised ankle can
        // still have its toe on the ground, so test actual contacts as well.
        const original=o.forces;
        o.forces=function(){
          original.call(this);
          if(Math.abs(d.qpos[0]-x)>.65)return;
          const ids=g.model.geom_bodyid,c=d.contact;
          const body=o.items.find(item=>item.kind===kind).b;
          let supported=false;
          try{
            for(let k=0;k<c.size();k++){
              const pair=c.get(k),a=ids[pair.geom1],b=ids[pair.geom2];pair.delete();
              const redA=a>0&&a<31,redB=b>0&&b<31;
              if(redA!==redB)supported=true;
              if(redA&&b===body||redB&&a===body)touches++;
            }
          }finally{c.delete()}
          if(supported){air=0;return}
          if(!air)origin=d.qpos[0];
          air++;
          if(origin<x&&d.qpos[0]>=x)across=Math.max(across,air);
        };
        for(let n=0;n<175;n++){
          await g.step();
          const a=o.responses.find(r=>r.player===0);
          if(a?.action===action)seen++;
          if(Math.abs(d.qpos[0]-x)<.32){
            lift=Math.max(lift,Math.min(d.xpos[23],d.xpos[41]));
            offset=Math.max(offset,Math.abs(d.qpos[1]-.1));
          }
        }
        o.forces=original;
        assert.equal(touches,0,kind+' was struck');
        assert.ok(seen>3,kind+' did not influence the plan');
        assert.ok(d.qpos[0]>x+.35,kind+' was not passed');
        assert.equal(g.falls,0);
        if(kind==='hurdle'){
          assert.ok(lift>.09,'ankles stayed low');
          assert.ok(across>=17,'no 80 ms contact-free hop across the beam');
        }
        else assert.ok(offset>.5,'no room for the body to pass the fridge');
      }
    });
  }finally{await g.close()}
});

test('the kitchen sink catches a falling ball inside its open bowl',async t=>{
  const g=await simulation({props:true});
  try{
    for(const lunar of [false,true])await t.test(lunar?'Moon':'Park',async()=>{
      g.start(99,lunar,lunar);
      const o=g.obstacles,d=g.live,m=g.model;
      assert.ok(o.command({type:'throw',kind:'sink',x:-4,y:3}));
      const {q,b}=o.items.find(item=>item.kind==='sink');
      // Drop it clear of both players. Let the model settle first, then
      // release a stationary ball over the open half away from the tap.
      for(let j=0;j<400;j++)g.mj.mj_step(m,d);
      const x=d.qpos[q]-.04,y=d.qpos[q+1]+.20;
      d.qpos.set([x,y,.43,1,0,0,0],72);d.qvel.fill(0,70,76);
      g.mj.mj_forward(m,d);
      for(let j=0;j<400;j++)g.mj.mj_step(m,d);
      assert.ok(Math.hypot(d.qpos[72]-x,d.qpos[73]-y)<.09,'ball left the bowl');
      // The floor is 4 cm thick and the radius is 11 cm.
      assert.ok(Math.abs(d.qpos[74]-.15)<.004,'ball must settle below the rim, above the turf');
      const cs=d.contact,ids=m.geom_bodyid;
      try{
        let resting=false;
        for(let k=0;k<cs.size();k++){
          const c=cs.get(k),a=ids[c.geom1],z=ids[c.geom2];c.delete();
          if((a===61&&z===b)||(z===61&&a===b))resting=true;
        }
        assert.ok(resting,'ball has no physical sink contact');
      }finally{cs.delete()}
    });
  }finally{await g.close()}
});
