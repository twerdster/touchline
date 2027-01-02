import {Squad,extend,prefix,rootBody} from '../control/squad.js';
import {withObstacles,Obstacles,PROP_COUNT} from '../control/obstacles.js';
// Only goals reset the match. Falls stay inside the live physics solver.
import {lost,place} from './continuity.js';
import {recover,getUp,driveRecovery} from './getup.js';
import {Cadence} from './cadence.js';
import {posePlan,motionPaths} from './posePlan.js';
import {pace} from './pace.js';
import {Gait,PairedTracker} from './gait.js';
import {Tactics} from './tactics.js';
import {Forecast} from './forecast.js';
import {Strikes} from './strike.js';
import {gravity,Thrusters} from './gravity.js';

export class Match {
  constructor(mj, ort, session, cfg, pitch, scene, ball, {mobile=false,getup=null,size=1,props=false}={}) {
    this.size=[2,3].includes(size)?size:1;
    this.count=2*this.size;
    this.props=props===true;
    ({scene,cfg}=extend(scene,cfg,this.count));
    const extra=this.count-2,objects=this.props?PROP_COUNT:0;
    this.bareScene=scene;
    if(objects)scene=withObstacles(scene);
    pitch={...pitch,toes:pitch.toes.slice()};
    Object.assign(this,{mj,ort,session,cfg,pitch,getup});
    this.model=mj.MjModel.from_xml_string(scene);
    if(this.model.nq!==79+36*extra+7*objects || this.model.nv!==76+35*extra+6*objects || this.model.nu!==29*this.count || this.model.nbody!==62+30*extra+objects)
      throw Error('Unexpected match model');
    this.live=new mj.MjData(this.model);
    this.forecast=new Forecast(mj,ball);
    this.mobile=mobile;
    this.cadence=new Cadence(this.model);
    this.trackers=Array.from({length:this.size},()=>new PairedTracker(cfg,ort,session));
    this.tracker=this.trackers[0];
    this.nominal=this.trackers.flatMap(t=>t.targets);
    this.squad=extra?new Squad(this):null;
    this.obstacles=new Obstacles(this);
    for(let i=2;i<this.count;i++)for(const foot of ['left','right']){
      const toe=this.model.geom(prefix(i)+'_'+foot+'_toe');
      pitch.toes.push(toe.id);toe.delete();
    }
    this.fk=new mj.MjData(this.model);
    const floor=this.model.geom('floor');
    this.floor=floor.id;floor.delete();
  }

  setField(lunar,boosters=this.boosters??true){
    this.boosters=boosters;
    this.lunar=lunar;
    gravity(this.model,lunar);
    gravity(this.forecast.model,lunar);
    this.thrusters=new Thrusters(Array.from({length:this.model.nu/29},(_,i)=>this.model.body_subtreemass[rootBody(i)]));
    for(let i=0;i<this.thrusters.masses.length;i++)this.live.qfrc_applied[35*i+(i>=2?6:0)+2]=0;
  }
  changeGravity(lunar,boosters=this.boosters??true){
    if(typeof lunar!=='boolean'||typeof boosters!=='boolean'||this.tick>=9000)return false;
    this.setField(lunar,boosters);
    this.brain.next=this.brain.tick;
    this.brain.plan=null;
    for(let i=0;i<this.strikes.swings.length;i++)this.cancelStrike(i);
    this.prepare(true);
    return true;
  }
  start(seed=2027,lunar=false,boosters=true){
    this.setField(lunar,boosters);
    this.jetTicks=Array(this.count).fill(0);
    this.seed=seed; this.direction=0;this.changed=null; this.tick=0; this.play=-1; this.score=[0,0];
    this.decisions=0; this.rollouts=0; this.falls=0; this.peak=0;
    this.standTimes=[];this.retries=this.getupCalls=0;
    this.stands=this.returns=this.placements=0;this.event=null;this.restarts={}; this.goalTimes=[];
    this.attackTicks=[0,0];this.defenseByPlayer=[0,0];this.turnovers=0;
    this.swingsByPlayer=Array(this.count).fill(0);this.trialsByPlayer=Array(this.count).fill(0);
    this.attackSwings=Array(this.count).fill(0);this.defensiveSwings=Array(this.count).fill(0);this.ballImpacts=[];
    this.setup(null);
  }
  setup(reason){
    const {mj,model:m,live:d,cfg,pitch}=this;
    this.cadence.release.fill(0);
    for(let i=0;i<this.count;i++)this.cadence.set(this,i,1);
    this.play++;this.planReady=0;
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
    mj.mj_resetData(m,d);this.obstacles.reset();
    d.qpos.set(cfg.qpos); d.ctrl.set(cfg.ctrl);
    const q=d.qpos;this.aim=this.lastIntent=null;
    q[0]=-form.start; q[1]=form.width; q[36]=form.defense; q[37]=form.cover;
    this.squad?.reset();
    // Two different initial tilts exercise the same recovery as open play.
    // No target trajectory is supplied. Gravity takes over on the first step.
    const drill=!this.play&&this.seed===703;
    if(drill){
      const h=Math.SQRT1_2;
      q.set([-1.9,.26,.39,h,0,h,0],0);
      q.set([ 1.9,-.26,.39,0,h,0,h],36);
    }
    mj.mj_forward(m,d);
    this.brain=new Tactics(form,kicks=>this.forecast.project(this.live,kicks));
    this.gait=cfg.players.map((_,i)=>new Gait(i,q,cfg,this.ort,this.session));
    if(this.strikes) this.strikes.dispose();
    this.strikes=new Strikes(mj,m,d,pitch.toes,this.mobile);
    for(const r of this.assists||[])r?.input.dispose?.();
    this.begin=this.tick;this.assists=Array(this.count).fill(null);this.out=null;this.low=Array(this.count).fill(0);
    this.pending=0; this.direction=0; this.scored=-1;
    this.reason=reason; this.latest=null;
    if(drill)for(let i=0;i<2;i++)recover(this,i);
    this.prepare();
  }
  cancelStrike(i){
    this.strikes.swings[i]=this.strikes.forks[i]=null;this.strikes.recheck[i]=0;
  }
  resetGait(i){
    this.planReady&=~(1<<i);
    this.gait[i]=new Gait(i,this.live.qpos,this.cfg,this.ort,this.session);
    if(i<2)this.brain.filtered[i]=[0,0];
    else this.squad.motion[i]=[0,0];
    this.brain.next=this.brain.tick;this.cancelStrike(i);
  }
  placeBall(x,y){
    if(!place(this,x,y,'placement'))return false;
    this.placements++;this.prepare(true);return true;
  }
  prepare(edit=false){
    const {brain,gait,live:d}=this;
    brain.lunar=this.lunar;
    const before=brain.attacker;
    this.decision=brain.step(d.qpos,d.qvel,[gait[0].heading,gait[1].heading],this.direction!==0,edit,this.assists);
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
    let mask=0,boot=false;
    try{
      for(let k=0;k<contacts.size();k++){
        const c=contacts.get(k);
        try{
          if(c.efc_address<0)continue;
          const a=ids[c.geom1],b=ids[c.geom2];
          const link=a===61?b:b===61?a:0;
          if(this.squad&&link>0&&this.strikes.toes.some(j=>ids[j/3]===link))boot=true;
          if(link>0&&link<61)mask|=link>30?2:1;
          if(link>=62&&link<62+30*(this.count-2))mask|=1<<(2+Math.floor((link-62)/30));
        }finally{c.delete()}
      }
    }finally{contacts.delete()}
    if(!mask)return;
    const t=(4*this.tick+sub)/200;
    this.ballImpacts.push({t,play:this.play,attacker:this.squad?.attacker??this.brain.attacker,...(this.squad?{boot}:{}),
      player:mask&(mask-1)?'both':Math.log2(mask),xy:Array.from(d.qpos.slice(72,74)),
      before:[vx,vy],after:Array.from(d.qvel.slice(70,72))});
    this.squad?.contact(this.ballImpacts.at(-1));
  }
  async step(){
    const {mj,model:m,live:d,brain,gait,strikes}=this;
    const q=d.qpos,v=d.qvel;
    const decision=this.decision;
    for(let i=0;i<this.count;i++)if(!this.assists[i])pace(this,i);
    if(this.perception||this.targets)this.aim=decision.map(a=>a.aim);
    strikes.thrusters=this.lunar&&this.boosters?this.thrusters:null;
    strikes.assists=this.assists;
    this.attackTicks[brain.attacker]++;
    // Track fresh references even with the overlay off so it can be turned
    // on during pause. A slow lunar stride may hold a plan for several ticks.
    if(this.invalidatePose)this.planReady=0;
    const windows=gait.map((g,i)=>this.cadence.advance(this,i,decision[i]));
    // Do not apply motor commands until both sides have searched from the
    // same physical state. The first nominal forecast action is also the
    // live action, so compute it only once, before forking policy histories.
    const nominal=this.nominal;
    for(let j=0;j<this.count;j+=2){
      if(windows[j]&&windows[j+1]){
        for(let i=j;i<j+2;i++)gait[i].observe(q,v,windows[i]);
        await this.trackers[j/2].act(gait[j],gait[j+1]);
      }else{
        for(let i=j;i<j+2;i++)if(windows[i])await gait[i].act(q,v,windows[i],0,nominal[i]);
      }
    }
    const count=strikes.rollouts, first=strikes.priority;
    for(let turn=0;turn<this.count;turn++){
      const i=(first+turn)%this.count;
      if(!windows[i])continue;
      this.planReady|=1<<i;
      const trials=strikes.rollouts, swings=strikes.kicks;
      await strikes.choose(i,gait[i],windows[i],decision[i],nominal[i]);
      this.trialsByPlayer[i]+=strikes.rollouts-trials;
      this.swingsByPlayer[i]+=strikes.kicks-swings;
      if(strikes.kicks>swings)((this.squad?.attacker??brain.attacker)===i?this.attackSwings:this.defensiveSwings)[i]++;
    }
    this.rollouts+=strikes.rollouts-count;
    for(let i=0;i<this.count;i++){
      if(this.assists[i]){
        this.intent[i]=this.assists[i].stage;
        await getUp(this,i);continue;
      }
      const angles=nominal[i];
      if(!windows[i])angles.set(gait[i].last);
      this.intent[i]=strikes.apply(i,angles)||decision[i].intent;
      this.motorStep?.(i,angles);
      if(this.obstacles.pose(i,angles))this.intent[i]='step over';
      gait[i].apply(d.ctrl,angles);
    }
    if(this.lunar&&this.boosters){
      this.thrusters.apply(d,this.assists);
      for(let i=0;i<this.count;i++)if(this.thrusters.level[i])this.jetTicks[i]++;
    }
    for(let sub=1;sub<=4;sub++){
      const x=q[72], y=q[73], z=q[74];
      const vx=v[70],vy=v[71];
      for(let i=0;i<this.count;i++)if(this.assists[i])driveRecovery(this,i);
      this.obstacles.forces();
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
    this.invalidatePose=false;
    if(this.squad)this.lastIntent=this.intent.slice();
    this.tick++;
    if(!Number.isFinite(q[2]+q[38]+q[72]+q[73]+v[70])||Math.abs(d.time-(this.tick-this.begin)/50)>1e-6)
      throw Error('The physics state became invalid. Restart to try another kickoff.');
    this.peak=Math.max(this.peak,Math.hypot(v[70],v[71],v[72]));
    const x=q[72],y=q[73];
    if(!this.direction&&lost(x,y,q[74])){
      if(place(this,x,y)){this.returns++;this.event='return';this.planReady=0}
    }else if(this.direction||(Math.abs(x)<=7.5&&Math.abs(y)<=5.1)||Math.hypot(v[70],v[71])>.37){
      this.out=null;
    }else if(!this.out||Math.hypot(x-this.out.x,y-this.out.y)>.18){
      this.out={x,y,t:this.tick};
    }else if(this.tick-this.out.t>=100){
      const bound=(v,b)=>Math.max(-b,Math.min(b,v));
      if(place(this,bound(x,6.95),bound(y,4.55))){this.returns++;this.event='return';this.planReady=0}
    }
    for(let i=0;i<this.count;i++)recover(this,i);
    if(this.tick<9000){
      if(this.direction&&this.tick*4-this.scored>=160){this.changed=null;this.setup('goal')}
      else this.prepare();
    }
  }
  packet(){
    const {live:d,fk,model:m,mj}=this;
    fk.qpos.set(d.qpos); mj.mj_kinematics(m,fk);
    const a=fk.xpos,r=fk.xquat;
    const bodies=62+30*(this.count-2),xyz=new Float32Array(7*bodies);
    for(let i=0;i<bodies;i++){
      for(let k=0;k<3;k++) xyz[7*i+k]=a[3*i+k];
      for(let k=0;k<4;k++) xyz[7*i+k+3]=r[4*i+k];
    }
    const msg={type:'frame',xyz,t:this.tick/50,play:this.play,score:this.score,ball:Array.from(d.qvel.slice(70,73)),roles:this.roles,intent:this.lastIntent||this.intent,done:this.tick===9000,reason:this.reason,plan:this.changed};
    if(this.props||this.obstacles.tug||this.obstacles.pull)msg.props=this.obstacles.snapshot();
    if(this.squad)msg.squad=this.squad.snapshot();
    if(this.targets&&!this.invalidatePose){
      for(let i=0;i<this.count;i++){
        const frame=this.gait[i].frames[8];
        if(!this.assists[i]&&frame[2]>.3)fk.qpos.set(frame,this.cfg.players[i].q0);
      }
      mj.mj_kinematics(m,fk);
      msg.future=new Float32Array(fk.xpos.subarray(0,bodies*3));
    }
    if(this.showTrails)msg.motionPaths=motionPaths(this,!msg.future);
    else if(this.fullPlan)msg.posePlan=posePlan(this,msg.future);
    if(this.perception||this.targets)msg.aim=this.aim||this.decision.map(a=>a.aim);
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
    return {...(this.squad?{passes:this.squad.attempts,completed:this.squad.completed}:{}),lunar:this.lunar,boosters:this.boosters,jetTicks:this.jetTicks,turnovers:this.turnovers,attackSeconds:this.attackTicks.map(k=>k/50),defenseByPlayer:this.defenseByPlayer,
      trialsByPlayer:this.trialsByPlayer,swingsByPlayer:this.swingsByPlayer,
      attackSwings:this.attackSwings,defensiveSwings:this.defensiveSwings,ballImpacts:this.ballImpacts,
      seconds:this.tick/50,score:this.score,plays:this.play+1,goalTimes:this.goalTimes,falls:this.falls,stands:this.stands,standTimes:this.standTimes,getupCalls:this.getupCalls,retries:this.retries,returns:this.returns,placements:this.placements,peak:this.peak,defense:this.decisions,routes:this.decisions*7,kickTrials:this.rollouts,restarts:this.restarts};
  }
}
