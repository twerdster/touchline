// Shared controller for the on-device viewer and the browser physics tests.
// The base tracker stays frozen. Every move passes through MuJoCo torques.
import {Match} from '../src/match.js';
import {Flight,SPORT} from '../flight/boost.js';
import {Defense} from '../flight/defense.js';
import {installKicks} from '../flight/kicks.js';
import {Play} from './play.js';
import {surface} from './sole.js';

export class Football extends Match {
  start(seed=43,lunar=true,boosters=true,style='auto'){
    this.style=['first','possession'].includes(style)?style:'auto';
    this.opt={};
    this.possession=new Play(this);
    this.defense=new Defense(this);
    surface(this.model,'stable');
    super.start(seed,lunar,boosters);
  }
  setField(lunar,boosters){
    super.setField(lunar,boosters);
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
    super.setup(reason);
    this.bindJets();
    installKicks(this);
    this.possession.setup();
    this.lastWall=[null,null];
    const apply=this.strikes.apply.bind(this.strikes);
    this.strikes.apply=(i,angles)=>{
      const intent=apply(i,angles);
      return this.defense.pose(i,angles)||intent;
    };
  }
  async step(){
    for(let i=0;i<2;i++){
      const wall=this.decision[i].wall||null;
      if(wall!==this.lastWall[i]){
        this.cancelStrike(i);
        this.lastWall[i]=wall;
      }
    }
    this.possession.plan();
    this.defense.plan();
    await super.step();
  }
  packet(){
    const msg=super.packet();
    msg.style=this.effective;
    msg.wall=this.decision.map(d=>d.wall||null);
    return msg;
  }
  stats(){
    return {...super.stats(),style:this.effective,boosterPolicy:this.lunar&&this.boosters?'sport':'off',
      strategies:this.possession.decisions,dives:this.defense.dives,
      strikeCounts:this.kickEvents.reduce((counts,event)=>{
        counts[event.kind]=(counts[event.kind]||0)+1;
        return counts;
      },{})};
  }
}
