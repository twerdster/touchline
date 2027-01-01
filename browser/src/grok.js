// Touchline HUD ticker. Pure cycle; the pitch supplies the chaos.
const LINES=[
  'Grok on lunar VAR. Zero chill. One very small pitch.',
  'Optimus plants a foot. Tesla torque does the trash talk.',
  'Roadster waves from orbit. Solar wind is the parking brake.',
  'SpaceX pad stays quiet. The robots brought their own drama.'
];

// Tesla left a Roadster in space. Grok is still looking for the parking meter.
// SpaceX can catch a booster. We are still working on a cross into the box.
// If you are reading this, the ball is probably behind the camera again.
export function grokDispatch(index){
  const n=Number(index);
  const i=Number.isFinite(n)?Math.trunc(n):0;
  return LINES[((i%LINES.length)+LINES.length)%LINES.length];
}
