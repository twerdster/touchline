// A pick can follow gravity or stay pinned. Both the UI and the live solver
// resolve the same picks, including a Moon scene with Earth gravity.
export const automatic={red:'auto',blue:'auto',coach:'balanced'};
export const classic={red:'classic',blue:'classic',coach:'balanced'};
export function resolveLineup(picks,lunar){
  const defaults=lunar?{red:'lunar',blue:'lunar'}:{red:'coach',blue:'vision'};
  const pick=side=>picks[side]==='auto'?defaults[side]:picks[side];
  return {red:pick('red'),blue:pick('blue'),coach:picks.coach};
}

// Older shared matches omitted the keys for Original 1.4 players. A URL
// with no team keys is a fresh match. A custom lineup spells out both.
export function readLineup(params){
  if(['red','blue'].every(side=>!params.has(side)||params.get(side)==='auto'))return {...automatic,coach:params.get('coach')};
  return {red:params.get('red')??'classic',blue:params.get('blue')??'classic',coach:params.get('coach')};
}
export function writeLineup(params,picks){
  const auto=picks.red==='auto'&&picks.blue==='auto';
  for(const k of ['red','blue','coach']){
    if(k==='coach'?picks.coach==='balanced':auto)params.delete(k);
    else params.set(k,picks[k]);
  }
}
