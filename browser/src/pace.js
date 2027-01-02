import {longShot} from '../control/shot.js';
import {plant} from '../control/turn.js';
// Bound the requested stride after pursuit, pressing and wall overrides.
// These are reference velocities only. The solver owns the robot's momentum.
export function pace(game,i){
  const a=game.decision[i],q=game.live.qpos,n=game.gait[i].player?.q0??i*36;
  const v=game.brain.filtered[i]??a.filtered,lunar=game.lunar;
  const cap=lunar?(game.boosters?1.60:.77):1.92;
  longShot(game,i,a);
  const cmd=a.vel.slice();
  for(let k=0;k<2;k++){
    const sign=q[n+k]<0?-1:1;
    const toward=Math.max(0,v[k]*sign);
    const clearance=(k?4.92:7.3)-Math.abs(q[n+k]);
    // Allow time to transfer weight, then brake before the leading shoe
    // reaches a board. Release the limit immediately for an inward step.
    const lead=(lunar?.34:.22)*toward+toward*toward/(lunar?4.4:8);
    const approach=Math.max(-.85,1.86*(clearance-lead));
    cmd[k]=sign*Math.min(sign*cmd[k],approach);
  }
  // With a loaded foot, slow for cuts and reversals before demanding the
  // next stride. Keep the forward run-up available when already aligned.
  const incoming=Math.hypot(...v),wanted=Math.hypot(...cmd);
  if(!lunar&&incoming>.75&&wanted>.6&&!a.dive){
    const alignment=(cmd[0]*v[0]+cmd[1]*v[1])/(wanted*incoming);
    const corner=1.15+1.07*Math.max(0,alignment);
    if(wanted>corner){cmd[0]*=corner/wanted;cmd[1]*=corner/wanted}
  }
  const speed=Math.hypot(...cmd);
  a.vel=speed>cap?cmd.map(x=>x*cap/speed):cmd;
  plant(game,i,v,a);
}
