import {resolveLineup} from './lineup.js';
import models from './models.json' with {type:'json'};
import {sight} from './sight.js';
import {state,commands,ids,memory,decide,steer,PERIOD,skills} from './policy.js';

const available=k=>k==='motor'||k==='sight'||(ids.includes(k)&&models[k])?k:'classic';
export class Selection {
  constructor(lab={}){
    this.picks={red:lab?.red,blue:lab?.blue};
    this.setGravity(false);
    this.coach=commands.includes(lab?.coach)?lab.coach:'balanced';
    this.calls=[0,0];this.reset();
  }
  setGravity(lunar){
    const {red,blue}=resolveLineup(this.picks,lunar);
    this.ids=[available(red),available(blue)];
    this.active=this.ids.some(k=>k!=='classic');
  }
  reset(){this.mem=[memory(),memory()]}
  plan(g){
    if(!this.active||g.direction)return;
    for(let i=0;i<2;i++){
      const id=this.ids[i],m=this.mem[i];
      if(id==='classic'||id==='motor')continue;
      if(g.assists[i]){if(m.view)this.mem[i]=memory();continue}
      if(g.tick-m.tick>=PERIOD){
        if(id==='sight'){
          sight(g,i,this.coach,m);
          // The visual actor selects a skill. The same state-aware
          // foot-placement decoder executes it for every participant.
          m.view=state(g,i,m,'duel');
        }else decide(g,i,m,id,models[id],this.coach);
        this.calls[i]++;
      }
      steer(g,i,m.action,m.view);
    }
  }
  snapshot(){return {red:this.ids[0],blue:this.ids[1],coach:this.coach,calls:this.calls.slice(),
    actions:this.mem.map((m,i)=>m.view?skills[m.action]:this.ids[i])}}
}
