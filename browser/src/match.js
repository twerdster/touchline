// Only goals reset the match. Falls stay inside the live physics solver.
import {lost,place} from './continuity.js';
import {recover,getUp,driveRecovery} from './getup.js';
import {Cadence} from './cadence.js';
import {pace} from './pace.js';
import {Gait,PairedTracker} from './gait.js';
import {Tactics} from './tactics.js';
import {Forecast} from './forecast.js';
import {Strikes} from './strike.js';
import {gravity,Thrusters} from './gravity.js';

export class Match {
  constructor(mj, ort, session, cfg, pitch, scene, ball, {mobile=false,getup=null}={}) {
    Object.assign(this,{mj,ort,session,cfg,pitch,getup});
    this.model=mj.MjModel.from_xml_string(scene);
    if(this.model.nq!==79 || this.model.nv!==76 || this.model.nu!==58 || this.model.nbody!==62)
      throw Error('Unexpected match model');
    this.live=new mj.MjData(this.model);
    this.forecast=new Forecast(mj,ball);
    this.mobile=mobile;
    this.cadence=new Cadence(this.model);
    this.tracker=new PairedTracker(cfg,ort,session);
    this.fk=new mj.MjData(this.model);
    const floor=this.model.geom('floor');
    this.floor=floor.id;floor.delete();
  }

  setField(lunar,boosters=this.boosters??true){
    this.boosters=boosters;
    this.lunar=lunar;
    gravity(this.model,lunar);
    gravity(this.forecast.model,lunar);
    this.thrusters=new Thrusters([this.model.body_subtreemass[1],this.model.body_subtreemass[31]]);
    this.live.qfrc_applied[2]=this.live.qfrc_applied[37]=0;
  }
  changeGravity(lunar,boosters=this.boosters??true){
    if(typeof lunar!=='boolean'||typeof boosters!=='boolean'||this.tick>=9000)return false;
    this.setField(lunar,boosters);
    this.brain.next=this.brain.tick;
    this.brain.plan=null;
    for(let i=0;i<2;i++)this.cancelStrike(i);
    this.prepare(true);
    return true;
  }
  start(seed=2027,lunar=false,boosters=true){
    this.setField(lunar,boosters);
    this.jetTicks=[0,0];
    this.seed=seed; this.direction=0;this.changed=null; this.tick=0; this.play=-1; this.score=[0,0];
    this.decisions=0; this.rollouts=0; this.falls=0; this.peak=0;
    this.standTimes=[];this.retries=this.getupCalls=0;
    this.stands=this.returns=this.placements=0;this.event=null;this.restarts={}; this.goalTimes=[];
    this.attackTicks=[0,0];this.defenseByPlayer=[0,0];this.turnovers=0;
    this.swingsByPlayer=[0,0];this.trialsByPlayer=[0,0];
    this.attackSwings=[0,0];this.defensiveSwings=[0,0];this.ballImpacts=[];
    this.setup(null);
  }
  setup(reason){
    const {mj,model:m,live:d,cfg,pitch}=this;
    this.cadence.release.fill(0);
    for(let i=0;i<2;i++)this.cadence.set(this,i,1);
    this.play++;
    if(this.play)this.setField(this.lunar);
    if(reason) this.restarts[reason]=(this.restarts[reason]||0)+1;
    const list=pitch.formations[this.seed]||pitch.formations[2027];
    const form={...list[this.play%list.length]};
    // Practice starts change only the opening formation. The same selector,
    // opponent, contact model and three-minute clock run in every formation.
    if(!this.play&&(this.seed===701||this.seed===702)){
      const blue=this.seed===702;
      Object.assign(form,{start:.34,width:blue?.10:-.10,defense:.82,cover:blue?-.02:.02});
    }
    // Rotate the entire restart by half a turn when Blue has first attack.
    // A goal awards the next kickoff to the side that conceded.
    form.attacker=this.direction ? +(this.direction>0) : this.play===0?+(this.seed===702):this.play%2;
    if(form.attacker===1){
      [form.start,form.defense]=[form.defense,form.start];
      [form.width,form.cover]=[-form.cover,-form.width];
    }
    mj.mj_resetData(m,d);
    d.qpos.set(cfg.qpos); d.ctrl.set(cfg.ctrl);
    const q=d.qpos;
    q[0]=-form.start; q[1]=form.width; q[36]=form.defense; q[37]=form.cover;
    // Two different initial tilts exercise the same recovery as open play.
    // No target trajectory is supplied. Gravity takes over on the first step.
    const drill=!this.play&&this.seed===703;
    if(drill){
      const h=Math.SQRT1_2;
      q.set([-1.9,.26,.39,h,0,h,0],0);
      q.set([ 1.9,-.26,.39,0,h,0,h],36);
    }
    mj.mj_forward(m,d);
    this.brain=new Tactics(form,kicks=>this.forecast.project(d,kicks));
    this.gait=[0,1].map(i=>new Gait(i,q,cfg,this.ort,this.session));
    if(this.strikes) this.strikes.dispose();
    this.strikes=new Strikes(mj,m,d,pitch.toes,this.mobile);
    for(const r of this.assists||[])r?.input.dispose?.();
    this.begin=this.tick;this.assists=[null,null];this.out=null;this.low=[0,0];
    this.pending=0; this.direction=0; this.scored=-1;
    this.reason=reason; this.latest=null;
    if(drill)for(let i=0;i<2;i++)recover(this,i);
    this.prepare();
  }
  cancelStrike(i){
    this.strikes.swings[i]=this.strikes.forks[i]=null;this.strikes.recheck[i]=0;
  }
  resetGait(i){
    this.gait[i]=new Gait(i,this.live.qpos,this.cfg,this.ort,this.session);
    this.brain.filtered[i]=[0,0];this.brain.next=this.brain.tick;this.cancelStrike(i);
  }
  placeBall(x,y){
    if(!place(this,x,y,'placement'))return false;
    this.placements++;this.prepare(true);return true;
  }
  prepare(edit=false){
    const {brain,gait,live:d}=this;
    brain.lunar=this.lunar;
    const before=brain.attacker;
    this.decision=brain.step(d.qpos,d.qvel,gait.map(g=>g.heading),this.direction!==0,edit,this.assists);
    if(before!==brain.attacker)this.turnovers++;
    this.roles=brain.attacker===0?['Attack','Defend']:['Defend','Attack'];
    this.intent=this.decision.map((a,i)=>{
      const swing=this.strikes.swings[i];
      return this.assists[i]?.stage??(swing?(d.time<swing.hit+.03?'strike':'recover'):a.intent);
    });
    if(this.latest!==brain.plan){
      this.latest=brain.plan;this.decisions++;this.defenseByPlayer[brain.plan.defender]++;
      this.changed={...brain.plan,t:this.tick/50};
    }
  }
  // This read-only audit samples substantial horizontal impacts. Attribute
  // them using actual solver contacts, never the nearest runner or the UI.
  logImpact(sub, vx, vy){
    const d=this.live, contacts=d.contact, ids=this.model.geom_bodyid;
    let mask=0;
    try{
      for(let k=0;k<contacts.size();k++){
        const c=contacts.get(k);
        try{
          if(c.efc_address<0)continue;
          const a=ids[c.geom1],b=ids[c.geom2];
          const link=a===61?b:b===61?a:0;
          if(link>0&&link<61)mask|=link>30?2:1;
        }finally{c.delete()}
      }
    }finally{contacts.delete()}
    if(!mask)return;
    const t=(4*this.tick+sub)/200;
    this.ballImpacts.push({t,play:this.play,attacker:this.brain.attacker,
      player:mask===3?'both':mask-1,xy:Array.from(d.qpos.slice(72,74)),
      before:[vx,vy],after:Array.from(d.qvel.slice(70,72))});
  }
  async step(){
    const {mj,model:m,live:d,brain,gait,strikes}=this;
    const q=d.qpos,v=d.qvel;
    const decision=this.decision;
    for(let i=0;i<2;i++)if(!this.assists[i])pace(this,i);
    strikes.thrusters=this.lunar&&this.boosters?this.thrusters:null;
    strikes.assists=this.assists;
    this.attackTicks[brain.attacker]++;
    const windows=gait.map((g,i)=>this.cadence.advance(this,i,decision[i]));
    // Do not apply motor commands until both sides have searched from the
    // same physical state. The first nominal forecast action is also the
    // live action, so compute it only once, before forking policy histories.
    const nominal=this.tracker.targets;
    if(windows[0]&&windows[1]){
      for(let i=0;i<2;i++)gait[i].observe(q,v,windows[i]);
      await this.tracker.act(gait[0],gait[1]);
    }else{
      for(let i=0;i<2;i++)if(windows[i])await gait[i].act(q,v,windows[i],0,nominal[i]);
    }
    const count=strikes.rollouts, first=strikes.priority;
    for(let turn=0;turn<2;turn++){
      const i=turn===0?first:1-first;
      if(!windows[i])continue;
      const trials=strikes.rollouts, swings=strikes.kicks;
      await strikes.choose(i,gait[i],windows[i],decision[i],nominal[i]);
      this.trialsByPlayer[i]+=strikes.rollouts-trials;
      this.swingsByPlayer[i]+=strikes.kicks-swings;
      if(strikes.kicks>swings)(brain.attacker===i?this.attackSwings:this.defensiveSwings)[i]++;
    }
    this.rollouts+=strikes.rollouts-count;
    for(let i=0;i<2;i++){
      if(this.assists[i]){
        this.intent[i]=this.assists[i].stage;
        await getUp(this,i);continue;
      }
      const angles=nominal[i];
      if(!windows[i])angles.set(gait[i].last);
      this.intent[i]=strikes.apply(i,angles)||decision[i].intent;
      this.motorStep?.(i,angles);
      gait[i].apply(d.ctrl,angles);
    }
    if(this.lunar&&this.boosters){
      this.thrusters.apply(d,this.assists);
      for(let i=0;i<2;i++)if(this.thrusters.level[i])this.jetTicks[i]++;
    }
    for(let sub=1;sub<=4;sub++){
      const x=q[72], y=q[73], z=q[74];
      const vx=v[70],vy=v[71];
      if(this.assists[0])driveRecovery(this,0);
      if(this.assists[1])driveRecovery(this,1);
      mj.mj_step(m,d);
      if(!this.direction&&Math.hypot(v[70]-vx,v[71]-vy)>.24)this.logImpact(sub,vx,vy);
      if(!this.direction){
        if(Math.abs(q[72])<7.5) this.pending=0;
        else if(Math.abs(x)<7.5){
          const sign=Math.sign(q[72]), f=(7.5*sign-x)/(q[72]-x), height=z+f*(q[74]-z);
          if(Math.abs(y+f*(q[73]-y))<=1.35 && height>0 && height<=1.7) this.pending=sign;
        }
        if(this.pending*q[72]>=7.61){
          this.direction=this.pending;
          this.score[this.pending>0?0:1]++;
          this.scored=4*this.tick+sub;
          this.goalTimes.push(this.scored/200);
        }
      }
    }
    this.tick++;
    if(!Number.isFinite(q[2]+q[38]+q[72]+q[73]+v[70])||Math.abs(d.time-(this.tick-this.begin)/50)>1e-6)
      throw Error('The physics state became invalid. Restart to try another kickoff.');
    this.peak=Math.max(this.peak,Math.hypot(v[70],v[71],v[72]));
    const x=q[72],y=q[73];
    if(!this.direction&&lost(x,y,q[74])){
      if(place(this,x,y)){this.returns++;this.event='return'}
    }else if(this.direction||(Math.abs(x)<=7.5&&Math.abs(y)<=5.1)||Math.hypot(v[70],v[71])>.37){
      this.out=null;
    }else if(!this.out||Math.hypot(x-this.out.x,y-this.out.y)>.18){
      this.out={x,y,t:this.tick};
    }else if(this.tick-this.out.t>=100){
      const bound=(v,b)=>Math.max(-b,Math.min(b,v));
      if(place(this,bound(x,6.95),bound(y,4.55))){this.returns++;this.event='return'}
    }
    for(let i=0;i<2;i++)recover(this,i);
    if(this.tick<9000){
      if(this.direction&&this.tick*4-this.scored>=160){this.changed=null;this.setup('goal')}
      else this.prepare();
    }
  }
  packet(){
    const {live:d,fk,model:m,mj}=this;
    fk.qpos.set(d.qpos); mj.mj_kinematics(m,fk);
    const a=fk.xpos,r=fk.xquat;
    const xyz=new Float32Array(7*m.nbody);
    for(let i=0;i<m.nbody;i++){
      for(let k=0;k<3;k++) xyz[7*i+k]=a[3*i+k];
      for(let k=0;k<4;k++) xyz[7*i+k+3]=r[4*i+k];
    }
    const msg={type:'frame',xyz,t:this.tick/50,play:this.play,score:this.score,ball:Array.from(d.qvel.slice(70,73)),roles:this.roles,intent:this.intent,done:this.tick===9000,reason:this.reason,plan:this.changed};
    msg.lunar=this.lunar;msg.boosters=this.boosters;
    msg.jets=this.thrusters.level.slice();
    msg.shotTarget=msg.done||this.direction||this.assists[this.brain.attacker]
      ?null:this.brain.shotTarget;
    msg.recovery=this.assists.map(a=>a?.stage??null);
    msg.event=this.event;this.event=null;
    this.changed=null;this.reason=null;
    if(msg.done) msg.stats=this.stats();
    return msg;
  }
  stats(){
    return {lunar:this.lunar,boosters:this.boosters,jetTicks:this.jetTicks,turnovers:this.turnovers,attackSeconds:this.attackTicks.map(k=>k/50),defenseByPlayer:this.defenseByPlayer,
      trialsByPlayer:this.trialsByPlayer,swingsByPlayer:this.swingsByPlayer,
      attackSwings:this.attackSwings,defensiveSwings:this.defensiveSwings,ballImpacts:this.ballImpacts,
      seconds:this.tick/50,score:this.score,plays:this.play+1,goalTimes:this.goalTimes,falls:this.falls,stands:this.stands,standTimes:this.standTimes,getupCalls:this.getupCalls,retries:this.retries,returns:this.returns,placements:this.placements,peak:this.peak,defense:this.decisions,routes:this.decisions*7,kickTrials:this.rollouts,restarts:this.restarts};
  }
}
