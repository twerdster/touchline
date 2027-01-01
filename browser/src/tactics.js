// Browser implementation of defense.py and Athletic.steer. Positions and
// velocities are always read from the live world. Only the caller's separate
// forecast world receives the hypothetical shots.
const {abs, min, max, hypot, exp} = Math;
const clamp = (x, lo, hi) => min(hi, max(lo, x));
const pair = (x, i) => [x[i], x[i + 1]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const scale = (a, k) => [a[0] * k, a[1] * k];
const add = (a, k, b) => [a[0] + k * b[0], a[1] + k * b[1]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const size = a => hypot(a[0], a[1]);
const length = (a, b) => hypot(a[0] - b[0], a[1] - b[1]);
const unit = a => scale(a, 1 / max(1e-8, size(a)));
const normal = a => [-a[1], a[0]];
const blend = (a, wa, b, wb) => unit(add(scale(a, wa), wb, b));
const inBounds = a => [clamp(a[0], -7.25, 7.25), clamp(a[1], -4.98, 4.98)];
const goal = [7.5, 0];
const labels = ['Press', 'Cut off', 'Intercept', 'Screen', 'Cover left', 'Cover right', 'Recover'];
const samples = 25;
const dt = 0.05;

// Same ties-to-even rounding as NumPy for recorded planner telemetry.
function round(x, precision = 1) {
  const y = x * precision;
  const floor = Math.floor(y);
  return (y - floor === 0.5 && floor % 2 === 0 ? floor : Math.round(y)) / precision;
}
const to4 = x => round(x, 10000);
const roundedPoint = p => Array.from(p, to4);

export function predict(b, v, seconds) {
  const speed = size(v);
  const t = min(seconds, speed / 0.43);
  const dest = add(b, t * (1 - 0.215 * t / max(speed, 1e-5)), v);
  if (abs(dest[1]) > 5.25) dest[1] = Math.sign(dest[1]) * (5.25 - 0.55 * (abs(dest[1]) - 5.25));
  if (abs(dest[0]) > 7.65 && abs(dest[1]) > 1.5)
    dest[0] = Math.sign(dest[0]) * (7.65 - 0.55 * (abs(dest[0]) - 7.65));
  return dest;
}

// Integrate constrained acceleration, pivot time, braking, and initial lag
// separately for each candidate. These paths are estimates for scoring only.
function route(pos, vel, target, speed, heading) {
  const start = sub(target, pos);
  const angle = dot(start, heading) / max(0.03, size(start));
  const pivot = clamp((1 - angle) * 0.18, 0, 0.35);
  const track = [pos];
  let [x, y] = pos;
  let [vx, vy] = vel;
  for (let k = 0; k < samples - 1; k++) {
    const ex = target[0] - x, ey = target[1] - y;
    const cap = speed * (1 - 0.45 * max(pivot - k * dt, 0) / 0.35);
    const gain = min(2.65, cap / max(hypot(ex, ey), 0.001));
    let ax = (ex * gain - vx) * 0.20, ay = (ey * gain - vy) * 0.20;
    const limit = min(1, 0.255 / max(hypot(ax, ay), 0.0001)) * (k < 2 ? 0.18 : 1);
    ax *= limit;
    ay *= limit;
    x += dt * (vx + 0.5 * ax);
    y += dt * (vy + 0.5 * ay);
    vx += ax;
    vy += ay;
    track.push([x, y]);
  }
  return track;
}

function forecast(project, a, av, b, v) {
  const gap = length(a, b);
  const closing = dot(sub(av, v), unit(sub(b, a)));
  const delay = clamp((gap - 0.33) / max(0.85, closing), 0, 1.15);
  const point = add(b, delay, v);
  const speed = clamp(3.7 + 0.89 * size(av), 3.8, 6.8);
  const line = blend(unit(sub(b, a)), 0.62, unit(av), 0.38);
  const kicks = [null], likelihood = [];
  for (const y of [-1.13, 0, 1.13]) {
    const aim = sub([7.5, y], point);
    const launch = scale(aim, speed / max(0.05, size(aim)));
    kicks.push([delay, launch[0], launch[1], 0.5]);
    likelihood.push(exp((dot(launch, line) / speed - 1) * 5) * (y === 0 ? 1.16 : 1));
  }
  const chance = delay > 0.98 ? 0 : 0.83 * clamp((2.45 - gap) / 1.6, 0, 1)
    * clamp((3 - size(v)) / 2.35, 0, 1) * clamp((b[0] - a[0] + 0.39) * 2, 0.08, 1);
  const sum = likelihood[0] + likelihood[1] + likelihood[2];
  const weights = [1 - chance, ...likelihood.map(x => chance * x / sum)];
  const paths = project(kicks);
  const stops = paths.map(path => {
    const end = path.findIndex(p => (abs(p[0]) >= 7.61 && abs(p[1]) <= 1.35 && p[2] <= 1.7) || abs(p[1]) > 5.6 || abs(p[0]) > 8.05);
    return end < 0 ? samples : end;
  });
  // Keep live rail rebounds. A rebound off the back of a goal cannot be
  // intercepted once the referee has stopped play.
  const clipped = paths.map((path, i) => path.map((p, k) => k < stops[i] ? p : path[stops[i]]));
  return {paths: clipped, stops, weights, delay};
}

function evaluate(track, paths, stops, weights, attacker, av) {
  let protection = 0;
  for (let j = 0; j < paths.length; j++) {
    if (weights[j] === 0) continue;
    let gap = 2, block = 0;
    for (let k = 3; k < stops[j]; k++) {
      const t = k * dt, ball = paths[j][k];
      const dx = track[k][0] - ball[0], dy = track[k][1] - ball[1];
      const miss = hypot(dx, dy, max(ball[2] - 0.72, 0));
      gap = min(gap, miss + 0.23 * t);
      block = max(block, exp(-0.5 * (miss / 0.285) ** 2) * (1 - 0.22 * t));
    }
    protection += (1.3 * block - 0.68 * gap) * weights[j];
  }
  const raw = paths[0];
  let laneCost = 0, risky = 0;
  for (let k = 4; k < samples; k++) {
    const enemy = add(attacker, min(k * dt, 0.52), av);
    risky = max(risky, 0.63 - length(track[k], enemy));
    if (k < 7) continue;
    const axis = sub(goal, raw[k]);
    const rel = sub(track[k], raw[k]);
    const divisor = max(size(axis), 0.03);
    const along = dot(rel, axis) / divisor;
    const lateral = abs(rel[0] * axis[1] - rel[1] * axis[0]) / divisor;
    laneCost += 0.57 * lateral + 1.20 * max(0.07 - along, 0);
  }
  return protection - 0.70 * laneCost / (samples - 7) - 1.13 * risky
    - 0.27 * length(track[samples - 1], raw[samples - 1]);
}

// Evaluate finite, reachable rays. A player behind an endpoint cannot
// block a shot just by being on the infinite line through the two points.
export function shootingLane(i,point,pos,opponent,velocity,lane,previous){
  const sign=1-2*i,approach=unit(sub(point,pos)),rel=sub(opponent,point);
  let best;
  for(const offset of [0,.56,-.56,1.08,-1.08]){
    const y=sign*lane*offset,delta=sub([sign*7.5,y],point),ray=unit(delta);
    const future=add(rel,clamp(dot(rel,ray)/4.3,0,.32),velocity);
    const clearance=size(add(future,-clamp(dot(future,ray),0,size(delta)),ray));
    const alignment=dot(approach,ray);
    const score=1.48*min(clearance,.72)+.76*alignment-.13*abs(y)-.06*size(delta)
      +(previous===y?.095:0);
    if(!best||score>best.score)best={score,y,ray,clearance,alignment};
  }
  return best;
}

// A shared decision for both players. Stay with one runner through the touch
// and the rebound. Re-elect only on a fall, a placement or a clear lost race.
// These distances use the ball-centre limit, 11 cm inside the physical board.
export function wallPlan(brain,edit){
  const {ball:b,velocity:v,pos,assists,tick}=brain;
  const dx=abs(b[1])>1.54?7.65-abs(b[0]):Infinity,dy=5.25-abs(b[1]);
  const gap=min(dx,dy),wall=edit?null:brain.wall;
  if(brain.scored||brain.height>.34||gap>(wall ? .69 : .51)||size(v)>(wall?1.65:1.22))return null;
  const axis=dx<dy?0:1,n=axis?[0,-Math.sign(b[1])]:[-Math.sign(b[0]),0];
  if(dot(v,n)>.55)return null; // already rolling free
  const distance=pos.map((p,i)=>assists[i]?Infinity:length(p,b));
  let owner=wall?.owner??brain.attacker;
  if(distance[owner]>distance[1-owner]+(wall?1.05:.12))owner=1-owner;
  if(!Number.isFinite(distance[owner]))return null;
  if(wall&&wall.owner===owner&&wall.axis===axis&&dot(n,wall.n)>0&&length(wall.at,b)<.65){
    if(wall.arrived==null&&distance[owner]<.82)wall.arrived=tick;
    return wall;
  }
  const across=1-axis;
  // Near a corner lead *out* along the longer free flank. Else prefer a
  // forward cut from the side the runner can get behind without crossing.
  const corner=(axis?dx:dy)<.82;
  const desired=axis?1-2*owner:-Math.sign(b[1]);
  const side=corner?-Math.sign(b[across]):Math.sign(b[across]-pos[owner][across]+.44*desired)||desired;
  return {owner,axis,corner,n,t:axis?[side,0]:[0,side],at:b,arrived:distance[owner]<.82?tick:null};
}

function boardMove(brain,i){
  const {ball:b,pos,wall:w,velocity:v}=brain;
  const p=pos[i],toward=unit(sub(b,p)),{n,t,owner}=w;
  const waiting=w.arrived==null?0:(brain.tick-w.arrived)/50;
  const period=brain.lunar?2.1:1.55;
  const phase=waiting%period,attempt=Math.floor(waiting/period);
  if(i!==owner){
    // Stand inside the pitch, between the ball and our goal. Holding an
    // interception lane gives the taker space without leaving the net open.
    const goalSide=unit(sub([(2*i-1)*7.5,0],b));
    const dest=add(add(b,1.42,n),.94,goalSide);
    return {dest,face:toward,intent:'wall screen',wall:'screen',limit:2.55};
  }
  const lane=attempt%2&&!w.corner?scale(t,-1):t;
  const ray=unit(add(scale(n,w.corner ? .84 : .66),.78,lane));
  const ahead=add(b,clamp((length(p,b)-.28)/2.2,.03,.31),v);
  const aim=add(b,2.7,ray);
  const reset=attempt>0&&phase<.48;
  const align=waiting<.45&&length(p,b)>.87&&dot(sub(p,b),n)>.55&&!w.corner;
  if(reset||align){
    const dest=add(add(ahead,reset ? .62 : .26,n),reset?-.50:-.40,lane);
    return {dest,face:toward,intent:'wall setup',wall:'approach',limit:reset?1.92:2.72,aim};
  }
  // Drive through the outside edge of the ball. An oblique strike may
  // also use the board's natural rebound when the far side is inaccessible.
  const dest=add(add(add(ahead,.24,toward),.135,lane),-.13,n);
  return {dest,face:blend(toward,0.45,ray,.55),intent:'wall escape',wall:'escape',limit:2.42,aim};
}

export class Tactics {
  constructor(config, project) {
    this.lane = config.lane ?? 1;
    this.pace = config.pace ?? 3.15;
    this.press = config.press ?? 0.58;
    this.attacker = config.attacker ?? 0;
    this.advantageTicks = 0;
    this.lastChange = 0;
    this.project = project;
    this.filtered = [[0, 0], [0, 0]];
    this.faces = [[1, 0], [-1, 0]];
    this.sides = [this.lane, this.lane];
    this.tick = 0;
    this.mark = [0, 0];
    this.lastMove = 0;
    this.reached = false;
    this.plan = null;
    this.decisions = 0;
    this.next = 0;
    this.oldV = [0, 0];
    this.clearShot();
  }

  clearShot(){
    this.finishTo=-1;
    this.goalY=null;
    this.ballAtCommit=null;
    this.shotTarget=null;
  }

  finish(i,aim){
    const b=this.ball,pos=this.pos[i],distance=length(pos,b),sign=1-2*i;
    if(distance>2.1||this.height>.42||sign*b[0]>7.49){
      this.clearShot();return;
    }
    const point=predict(b,this.velocity,clamp((distance-.23)/2.35,.04,.38));
    const locked=this.tick<this.finishTo&&length(b,this.ballAtCommit)<.40;
    let ray;
    if(locked)ray=unit(sub([sign*7.5,this.goalY],point));
    else{
      const option=shootingLane(i,point,pos,this.pos[1-i],this.filtered[1-i],this.lane,this.goalY);
      this.goalY=aim[1]=option.y;ray=option.ray;
      if(option.clearance<.31||option.alignment<.40)return;
      const cross=dot(sub(point,pos),normal(ray));
      if(abs(cross)>.39&&distance<1.1)return;
      this.strikeSide=abs(cross)>.045?Math.sign(cross):this.sides[i];
      if(distance<.73){
        this.finishTo=this.tick+11;
        this.ballAtCommit=b.slice();
      }
    }
    aim[1]=this.goalY;
    // Approach behind the ball at range. Step through it only within reach.
    const lead=this.lunar?clamp(.34-.36*distance,-.35,.22):clamp(.42-.42*distance,-.28,.24);
    const dest=add(add(point,lead,ray),-.075*this.strikeSide,normal(ray));
    const face=blend(ray,.6,unit(sub(point,pos)),.4);
    return {dest,face,intent:'shoot',limit:min(this.pace,2.5)};
  }

  // Compare a short projected race to the ball in the same world state. A
  // goal-side approach, closing movement and a ball breaking upfield help.
  // A runner chasing an incoming shot must still defend its own net.
  chooseRoles(measured,edit=false) {
    const {ball:b, velocity:v, pos} = this;
    const next = add(b, .18, v);
    const merit = pos.map((p,i) => {
      const sign = 1-2*i, delta = sub(b,p);
      const alignment = clamp(sign*delta[0]/max(size(delta),.1),-1,1);
      const closing = clamp(dot(measured[i],unit(delta)),-2,2);
      return -length(p,next) + .26*alignment + .14*closing + .48*clamp(sign*v[0],-2,2);
    });
    const candidate = 1-this.attacker;
    const lead = merit[candidate] - merit[this.attacker];
    const canTake = this.tick-this.lastChange >= 22 && (1-2*candidate)*v[0] >= -.95;
    this.advantageTicks = canTake && lead > .38 ? this.advantageTicks+1 : 0;
    if (this.advantageTicks < 5 && !(edit&&lead>.38)) return;
    this.attacker = candidate;
    this.advantageTicks = 0;
    this.lastChange = this.tick;
    // Never steer a new defender with the previous defender's target.
    this.next = this.tick;
    this.plan = null;
  }

  // Try an off-axis step when a pinned ball has stopped moving.
  release(i) {
    if (this.tick <= 145 || this.tick - this.lastMove <= 43) return null;
    const p = this.pos[i], opp = this.pos[1 - i], b = this.ball;
    if (length(p, b) >= 1.25) return null;
    const touch = unit(sub(b, p));
    const dest = length(opp, b) < 0.50 && length(p, b) > 0.48
      ? add(b, 0.43 * this.lane, normal(touch))
      : add(add(b, 0.19, touch), -0.04, unit(sub(b, opp)));
    return {dest, face: touch};
  }

  search(i, heading, speed) {
    // In the planner's local frame the defended goal is always at (+7.5, 0).
    // A half-turn is its own inverse. Keep height, time and spin intact in
    // the world-space MuJoCo forecast, and return the plan in world space.
    const sign = i===1 ? 1 : -1;
    const xy = p => scale(p, sign);
    const point = p => [sign*p[0],sign*p[1],p[2]];
    const a=xy(this.pos[1-i]), p=xy(this.pos[i]), av=xy(this.filtered[1-i]), vel=xy(this.filtered[i]);
    const b=xy(this.ball), v=xy(this.velocity);
    const project = kicks => {
      const world = kicks.map(k => k && [k[0],sign*k[1],sign*k[2],k[3]]);
      return this.project(world).map(path=>path.map(point));
    };
    const {paths, stops, weights, delay} = forecast(project, a, av, b, v);
    const raw = paths[0];
    const eta = clamp((length(p, b) - 0.20) / max(1, speed) + 0.22, 0.18, 1.10);
    const spot = raw[round(eta * 20)];
    const safe = unit(sub(goal, spot)), side = normal(safe);
    const relative = sub(p, spot);
    const wing = dot(relative, side) > 0 ? 1 : -1;
    const depth = clamp(dot(relative, safe), 0.48, 1.48);
    const press = add(add(spot, 0.085, safe), wing * 0.060, side);
    if (abs(spot[1]) > 4.7) press[1] = spot[1] * 0.971;
    const beaten = dot(relative, safe) < -0.07;
    const near = beaten ? add(add(spot, 0.39, safe), wing * 0.47, side)
      : add(raw[7], 0.46, unit(sub(goal, raw[7])));
    const far = beaten ? add(add(spot, 0.50, safe), -wing * 0.47, side)
      : add(raw[20], 0.86, unit(sub(goal, raw[20])));
    const middle = add(spot, clamp(length(goal, spot) * 0.32, 0.37, 1.6), safe);
    const left = add(add(spot, depth, unit(sub([7.5, 1.26], spot))), 0.25, side);
    const right = add(add(spot, depth, unit(sub([7.5, -1.26], spot))), -0.25, side);
    const release = this.release(i);
    const recover = release ? xy(release.dest) : add(spot, min(0.78 * length(goal, spot), 2.6), safe);
    const targets = [press, near, far, middle, left, right, recover].map(inBounds);
    const facing = xy([Math.cos(heading), Math.sin(heading)]);
    const tracks = targets.map(target => route(p, vel, target, speed, facing));
    const scores = tracks.map(track => evaluate(track, paths, stops, weights, a, av));

    // Challenge from a safe depth while the attacker still has space to accelerate.
    if (a[0] < b[0] - 0.08 && length(b, a) < 3.9 && size(v) < 1
        && p[0] > b[0] + 0.40 && this.tick < 145) {
      const brake = add(p, 0.33, vel);
      const targetDepth = 0.77 + 0.12 * max(0, size(av) - 1);
      const risk = max(0, 0.8 - dot(sub(brake, spot), safe));
      for (let j = 0; j < targets.length; j++) {
        const shade = dot(sub(targets[j], spot), safe);
        scores[j] -= 0.83 * abs(shade - targetDepth) + 0.32 * risk * max(0, 0.8 - shade);
      }
    }
    if (release) scores[6] += 0.76;
    if (this.plan) scores[this.plan.index] += 0.065;
    const best = scores.indexOf(max(...scores));
    this.target = xy(targets[best]);
    this.next = this.tick + 10;
    this.oldV = this.velocity;
    this.decisions++;
    this.plan = {
      t: this.tick / 50,
      defender: i,
      choice: release && best === 6 ? 'Release' : labels[best],
      index: best,
      targets: targets.map(t=>roundedPoint(xy(t))),
      routes: tracks.map(track => track.map(t=>roundedPoint(xy(t)))),
      ball_paths: paths.map(path => path.map(t=>roundedPoint(point(t)))),
      weights: weights.map(to4),
      scores: scores.map(x => round(x, 100000)),
      shot_delay: round(delay, 1000),
    };
  }

  steer(i, heading) {
    const pos = this.pos[i], opp = this.pos[1 - i], b = this.ball, v = this.velocity;
    const vel = this.filtered[i];
    let q = b;
    for (let k = 0; k < 3; k++) q = predict(b, v, clamp((length(q, pos) - 0.24) / 2.4, 0.05, 0.88));
    const sign = 1-2*i;
    const corner = abs(opp[1]) < 0.35 ? sign*this.lane : -Math.sign(opp[1]);
    const aim = [sign*7.5, 0.88*corner];
    const shot = unit(sub(aim, q)), lateral = normal(shot);
    const delta = sub(q, pos), dist = size(delta);
    const ahead = dot(delta, shot), offset = dot(delta, lateral);
    if (abs(offset) > 0.22) this.sides[i] = Math.sign(offset);
    const side = this.sides[i];
    let intent = dist > 0.96 ? 'pursue' : 'line up';
    let face = blend(unit(delta), 0.64, shot, 0.36);
    let dest = add(add(q, -0.12, shot), -0.068 * side, lateral);
    let limit = this.pace;
    if (i !== this.attacker) {
      limit = this.pace * (0.635 + 0.19 * this.press);
      if (this.tick >= this.next || length(v, this.oldV) > 0.85) this.search(i, heading, limit);
      dest = this.target;
      face = blend(unit(sub(b, pos)), 0.80, unit(sub(dest, pos)), 0.20);
      intent = this.plan.choice;
    } else {
      if (ahead < -0.12 || (ahead < 0.12 && abs(offset) > 0.48)) {
        const sweep = ahead < -0.42 && abs(offset) < 0.33;
        dest = add(add(q, sweep ? -0.10 : -0.52, shot), -side * (sweep ? 0.69 : 0.34), lateral);
        face = blend(unit(sub(dest, pos)), 0.54, unit(delta), 0.46);
        intent = 'turn';
        limit = min(limit, 2.15);
      }
      const alternate = this.release(i);
      if (alternate) {
        dest = alternate.dest;
        face = alternate.face;
        intent = 'release';
      }
    }

    // Brake before contact, account for current sideways motion and keep
    // both robots inside their stopping distance to each other and the rails.
    const wait=(this.tick-this.lastMove)/50;
    const attempt=!this.wall&&i===this.attacker&&!this.scored&&!this.assists[i]?this.finish(i,aim):null;
    let wall;
    if(this.wall){
      const plan=boardMove(this,i);
      ({dest,face,intent,wall,limit}=plan);
      if(plan.aim){aim[0]=plan.aim[0];aim[1]=plan.aim[1]}
    }else if(attempt&&(wait<2||this.tick<145)){
      ({dest,face,intent,limit}=attempt);
    }else if(wait>1.25&&this.tick>145&&!this.scored){
      // Let the first run-up finish. A timer can call a player away just
      // before contact, especially after a change of direction in low gravity.
      // At 1 g the runners can change direction within the original 2.1 s
      // interval. Keep alternating approach angles in an Earth-gravity scrum.
      const cycle=this.lunar?0:Math.floor((wait-1.25)/2.1);
      const phase=wait-1.25-2.1*cycle;
      let taker=(this.attacker+cycle)%2;
      if(this.lunar&&wait>3.35){
        if(this.takeAt!==this.lastMove){
          this.takeAt=this.lastMove;
          this.taker=length(this.pos[0],b)<length(this.pos[1],b)?0:1;
        }
        const j=this.taker;
        if(!this.assists[1-j]&&(this.assists[j]||length(this.pos[j],b)>length(this.pos[1-j],b)+1.05))
          this.taker=1-j;
        taker=this.taker;
      }
      if(this.assists[taker])taker=1-taker;
      const inward=sub([clamp(b[0],-6.6,6.6),clamp(b[1],-4.25,4.25)],b);
      const dir=size(inward)>.05?unit(inward):[2*taker-1,0];
      const wing=scale(normal(dir),1-2*(Math.floor(cycle/2)%2));
      face=unit(sub(b,pos));limit=1.55;
      if(i!==taker){dest=add(add(b,1.65,dir),-.88,wing);intent='make room'}
      else if(phase<.78){dest=add(add(b,.74,dir),.34,wing);intent='run-up'}
      else {dest=add(b,.24,face);intent='unpin';limit=1.95}
    }
    const unpin=intent==='unpin'||wall==='escape'||wall==='approach';
    const tx=wall==='escape'?7.54:unpin?7.51:7.3,ty=wall==='escape'?5.14:unpin?5.11:4.92;
    const target=unpin?[clamp(dest[0],-tx,tx),clamp(dest[1],-ty,ty)]:inBounds(dest);
    const err = sub(target, pos), travel = size(err);
    const arrive = (intent === 'pursue' || intent === 'line up') && ahead > 0 && abs(offset) < 0.39;
    const shooting=intent==='shoot'||wall==='escape';
    const speed = shooting?clamp(.85+1.2*travel,1.12,limit):arrive ? clamp(0.87 + 1.22 * travel, 1.08, limit) : min(limit, travel * 1.67);
    const along = unit(err);
    let cmd = add(scale(along, speed), -0.56, add(vel, -dot(along, vel), along));
    const gap = length(opp, pos), toward = unit(sub(opp, pos));
    const closing = dot(cmd, toward);
    const otherSpeed = max(0, -dot(this.filtered[1 - i], toward));
    const safe = shooting?(gap-.58)*1.9-.42*otherSpeed:(gap - 0.63) * 1.48 - 0.46 * otherSpeed;
    if (closing > safe) {
      cmd = add(cmd, safe - closing, toward);
      if (gap < 1.05 && dist > 0.42) cmd = add(cmd, 0.48 * this.lane, normal(toward));
    }
    if (gap < 0.65&&!wall) intent = 'separate';
    if(intent==='shoot')this.shotTarget=aim.slice();
    cmd[0] = clamp(cmd[0], (-tx - pos[0]) * 1.62, (tx - pos[0]) * 1.62);
    cmd[1] = clamp(cmd[1], (-ty - pos[1]) * 1.62, (ty - pos[1]) * 1.62);
    // Account for momentum before a hard approach to a rail.
    for(const [j,edge] of [tx,ty].entries()){
      const lead=.42*vel[j];
      cmd[j]=clamp(cmd[j],(-edge-pos[j]-min(0,lead))*2.4,(edge-pos[j]-max(0,lead))*2.4);
    }
    if (size(cmd) > limit) cmd = scale(unit(cmd), limit);
    if (size(cmd) > 1.75) face = blend(face, 0.53, unit(cmd), 0.47);
    if (size(face) < 0.1) face = this.faces[i];
    this.faces[i] = face;
    return {vel: cmd, face, filtered: vel, aim, intent, wall};
  }

  step(qpos, qvel, headings, goalScored=false, edit=false, assists=[]) {
    const prior=this.attacker;
    this.shotTarget=null;this.height=qpos[74];
    this.assists=assists;this.scored=goalScored;
    this.pos = [pair(qpos, 0), pair(qpos, 36)];
    this.ball = pair(qpos, 72);
    this.velocity = pair(qvel, 70);
    if (length(this.ball, this.mark) > 0.18 || size(this.velocity) > 0.37) {
      this.mark = this.ball;
      this.lastMove = this.tick;
    }
    // A stationary kickoff or placement is not a scrum. In lunar gravity
    // the approach can take several seconds. Only start timing a failed
    // release once a player has actually arrived within striking distance.
    if(this.lunar&&!this.reached&&this.pos.every(p=>length(p,this.ball)>.8))this.lastMove=this.tick;
    else this.reached=true;
    const measured=[pair(qvel,0),pair(qvel,35)];
    if(!edit)this.filtered=this.filtered.map((v,i)=>add(v,.18,sub(measured[i],v)));
    this.wall=this.disableWalls?null:wallPlan(this,edit);
    if(this.wall){
      this.attacker=this.wall.owner;this.advantageTicks=0;
      if(prior!==this.attacker){this.lastChange=this.tick;this.next=this.tick;this.plan=null}
      this.clearShot();
    }else if (!goalScored) {
      if(assists[this.attacker]&&!assists[1-this.attacker]){
        this.attacker=1-this.attacker;this.advantageTicks=0;this.lastChange=this.tick;this.next=this.tick;this.plan=null;
      }else if(!assists[0]&&!assists[1])this.chooseRoles(measured,edit);
    }
    if(edit||prior!==this.attacker||this.assists[this.attacker]||goalScored)this.clearShot();
    const decisions = [this.steer(0, headings[0]), this.steer(1, headings[1])];
    if(!edit)this.tick++;
    return decisions;
  }
}
