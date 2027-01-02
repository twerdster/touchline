// Shared controller for the on-device viewer and the browser physics tests.
// The base tracker stays frozen. Every move passes through MuJoCo torques.
import {Selection} from '../league/selection.js';
import {applyMotor} from '../league/motor.js';
import {Drag} from './drag.js';
import {Match} from '../src/match.js';
import {Flight,SPORT} from '../flight/boost.js';
import {Defense} from '../flight/defense.js';
import {installKicks} from '../flight/kicks.js';
import {Play} from './play.js';
import {surface} from './sole.js';

export class Football extends Match {
  start(seed=43,lunar=true,boosters=true,style='auto',lab={}){
    this.selection=new Selection(lab);
    this.style=['first','possession'].includes(style)?style:'auto';
    this.opt={};
    this.possession=new Play(this);
    this.defense=new Defense(this);
    this.drag=new Drag(this);
    surface(this.model,'stable');
    super.start(seed,lunar,boosters);
  }
  setField(lunar,boosters){
    super.setField(lunar,boosters);
    this.selection.setGravity(lunar);
    this.effective=this.style==='auto'?(lunar?'first':'possession'):this.style;
    this.opt.follow=this.effective==='possession';
    if(lunar&&this.boosters)this.thrusters=new Flight(this.thrusters.masses,SPORT);
    if(this.strikes)this.bindJets();
  }
  bindJets(){
    // Rollouts need an independent copy of the controller, including its
    // cutoff state. Switching off cancels any pulse already in flight.
    const enabled=this.lunar&&this.boosters;
    this.strikes.thrusters=enabled?this.thrusters:null;
    this.strikes.trialJets=enabled?new Flight(this.thrusters.masses,SPORT):null;
  }
  setup(reason){
    this.selection.reset();
    super.setup(reason);
    this.bindJets();
    installKicks(this);
    this.possession.setup();
    this.drag.reset();
    const choose=this.strikes.choose.bind(this.strikes);
    this.strikes.choose=(i,gait,window,a,nominal)=>a.drag||a.hold||a.obstacle?undefined:choose(i,gait,window,a,nominal);
    this.lastWall=[null,null];
    const apply=this.strikes.apply.bind(this.strikes);
    this.strikes.apply=(i,angles)=>{
      if(this.drag.m?.i===i)return this.drag.pose(i,angles);
      const intent=apply(i,angles);
      return (i<2&&this.defense.pose(i,angles))||intent;
    };
  }
  cancelStrike(i){
    super.cancelStrike(i);
    this.drag?.cancel(i);
  }
  prepare(edit=false){
    if(edit){
      this.selection.reset();this.squad?.interrupt();
      this.aim=this.lastIntent=null;this.invalidatePose=true;
    }
    super.prepare(edit);
  }
  changeLineup(lab){
    const next=new Selection(lab);
    next.setGravity(this.lunar);
    for(let i=0;i<2;i++){
      if(next.ids[i]===this.selection.ids[i]&&next.coach===this.selection.coach){
        next.mem[i]=this.selection.mem[i];next.calls[i]=this.selection.calls[i];
      }else this.gait[i].motorMemory=null;
    }
    this.selection=next;
    this.aim=this.lastIntent=null;this.invalidatePose=true;
  }
  motorStep(i,angles){
    const lab=this.selection;
    if(lab.ids[i]!=='motor')return;
    const m=this.gait[i].motorMemory;
    const infer=!m||!m.left||m.tick+1!==this.tick||m.placements!==this.placements||m.lunar!==this.lunar;
    applyMotor(this,i,angles);
    if(infer)lab.calls[i]++;
  }
  async step(){
    if(this.squad||this.props){
      // A supporting player can skip kick searches for many seconds.
      // Retire their finished swing independently of the next search.
      for(let i=0;i<this.count;i++){
        const swing=this.strikes.swings[i];
        if(swing&&this.live.time>=swing.hit+.21)this.strikes.swings[i]=null;
      }
    }
    for(let i=0;i<2;i++){
      const wall=this.decision[i].wall||null;
      if(wall!==this.lastWall[i]){
        this.cancelStrike(i);
        this.lastWall[i]=wall;
      }
    }
    this.possession.plan();
    this.defense.plan();
    this.drag.plan();
    this.selection.plan(this);
    this.squad?.plan();
    this.obstacles.plan();
    await super.step();
  }
  packet(){
    const msg=super.packet();
    const active=this.drag.m;
    if(active){
      msg.intent=msg.intent.slice();
      msg.intent[active.i]='drag-back';
      msg.shotTarget=null;
    }
    if(this.selection.active)msg.league=this.selection.snapshot();
    if(this.perception)msg.seen=this.selection.mem.map((m,i)=>{
      if(!m.view)return null;
      if(this.selection.ids[i]==='sight')return {image:m.image};
      if(this.selection.ids[i]!=='vision')return null;
      const s=1-2*i,{bx,by,ox,oy,input}=m.view;
      return {ball:m.seen[0]?[s*bx,s*by,m.seen[0][5]]:null,other:m.seen[1]?[s*ox,s*oy,m.seen[1][5]]:null,
        ballVisible:!!input[33],otherVisible:!!input[34]};
    });
    msg.style=this.effective;
    msg.wall=this.decision.map(d=>d.wall||null);
    return msg;
  }
  stats(){
    return {...super.stats(),...(this.selection.active?{league:this.selection.snapshot()}:{}),style:this.effective,boosterPolicy:this.lunar&&this.boosters?'sport':'off',
      strategies:this.possession.decisions,dives:this.defense.dives,
      dragTrials:this.drag.trials,dragBacks:this.drag.events,
      strikeCounts:this.kickEvents.reduce((counts,event)=>{
        counts[event.kind]=(counts[event.kind]||0)+1;
        return counts;
      },{})};
  }
}
