// Policy inputs for the two leads and target poses for all active players.
// The broadcast layer never enters the two visor cameras.
import * as T from 'three';
import {buildPlanTrail} from './planTrail.js';
import {buildMotionTrails} from './motionTrails.js';
const {sin,cos,min,max,hypot,PI,acos}=Math;
const palette=['#ff6277','#60bdff'],labels=['Red','Blue'];
export const broadcastLayer=3;
const playersIn=q=>2+max(0,min(4,Math.floor((q.length/7-62)/30)));
const pelvis=i=>1+30*i+Number(i>=2);
// The policy uses the unnormalised forward axis projected onto the field.
// Tilting the torso shortens that projection and narrows the detection cone.
function halfAngle(dx,dy){return acos(.49/max(.49,hypot(dx,dy)))}

// Solid markers are detections; hollow markers show last-known estimates.
// Reading a diagnostic packet must never feed anything back into control.
export function trackView(frame,i){
  const id=i?frame.league?.blue:frame.league?.red;
  const seen=frame.seen?.[i]||{},q=frame.xyz,start=7*pelvis(i);
  const x=q[start],y=q[start+1],k=start+3;
  const dx=1-2*(q[k+2]**2+q[k+3]**2),dy=2*(q[k]*q[k+3]+q[k+1]*q[k+2]);
  const other=7*pelvis(1-i);
  const limited=id==='vision',semantic=id==='sight';
  return {x,y,heading:Math.atan2(dy,dx),arc:halfAngle(dx,dy),limited,semantic,
    image:seen.image,roster:limited||semantic?null:q,
    ball:semantic?null:limited?seen.ball:[q[427],q[428],q[429]],
    other:semantic?null:limited?seen.other:[q[other],q[other+1],q[other+2]],
    ballVisible:!semantic&&(!limited||!!seen.ballVisible),otherVisible:!semantic&&(!limited||!!seen.otherVisible)};
}

// Render the original camera planes without resampling, world labels or
// invented object boundaries. A channel may overlap another channel.
export function sensorColor(a,k,i){
  const ball=min(1,a[k]),robot=min(1,a[k+140]),posts=min(1,a[k+280]),line=min(1,a[k+420]*2.1);
  const other=i===0?[80,176,255]:[255,78,106],goal=i===0?[54,108,206]:[174,48,78];
  const color=(base,ch,j)=>Math.round(max(base+line*112,other[j]*robot,goal[j]*posts,ch*ball));
  return 'rgb('+color(19,255,0)+','+color(42,231,1)+','+color(47,73,2)+')';
}
function drawMask(ctx,view,i){
  const a=view.image;
  if(!a||a.length<560)return;
  for(let k=0;k<140;k++){
    ctx.fillStyle=sensorColor(a,k,i);
    ctx.fillRect(13+9*(k%14),1+9*Math.floor(k/14),8.5,8.5);
  }
}
function drawMap(c,view,i){
  c.save();c.translate(76,46);c.scale(8.55,-8.55);
  c.lineWidth=.125;c.strokeStyle='#638182';
  c.strokeRect(-7.5,-5.1,15,10.2);
  c.beginPath();c.arc(0,0,1.1,0,2*PI);c.stroke();
  c.beginPath();c.moveTo(0,5.1);c.lineTo(0,-5.1);c.stroke();
  for(let s=0;s<2;s++){
    c.fillStyle=palette[s];c.fillRect(s?7.4:-7.8,-1.5,.4,3);
  }
  const {x,y,heading,arc}=view;
  if(view.limited){
    c.save();c.beginPath();c.rect(-7.5,-5.1,15,10.2);c.clip();
    c.fillStyle=palette[i]+'35';
    c.beginPath();c.moveTo(x,y);c.arc(x,y,20,heading-arc,heading+arc);c.closePath();c.fill();
    c.beginPath();c.arc(x,y,.58,0,2*PI);c.fill();c.restore();
  }
  const mark=(x,y,r,ink,on)=>{
    c.lineWidth=.17;c.strokeStyle=ink;c.fillStyle=ink;
    c.beginPath();c.arc(x,y,r,0,2*PI);
    if(on)c.fill();else c.stroke();
  };
  if(view.roster){
    for(let j=2;j<playersIn(view.roster);j++){
      const k=7*pelvis(j);
      mark(view.roster[k],view.roster[k+1],.31,palette[j%2],true);
    }
  }
  if(view.other)mark(view.other[0],view.other[1],.43,palette[1-i],view.otherVisible);
  c.save();c.translate(x,y);c.rotate(heading);
  c.fillStyle=palette[i];
  c.beginPath();c.moveTo(.98,0);c.lineTo(-.48,.61);c.lineTo(-.27,0);c.lineTo(-.48,-.61);c.closePath();c.fill();
  c.restore();
  if(view.ball)mark(view.ball[0],view.ball[1],.32,'#ffe958',view.ballVisible);
  c.restore();
}

function installViewLayout(){
  if(typeof document==='undefined'||document.getElementById('coach-layout'))return;
  const style=document.createElement('style');
  style.id='coach-layout';
  style.textContent=`
  /* Keep both visor feeds clear of the venue controls and policy selector
     even when the policy cards are switched off. */
  @media(min-width:508px) and (max-width:879px) and (min-height:456px){
    .feed{top:calc(var(--top) + 158px);width:min(21vw,30vh)}
  }
  @media(min-width:620px) and (max-width:879px) and (max-height:455px){
    .feed{top:var(--top);width:min(calc(50vw - 222px),128px)}
    #blueView{right:calc(var(--margin) + 54px)}
  }
  @media(min-width:780px) and (max-width:879px) and (max-height:455px){
    body:has(.feed:not([hidden])) #gravity{position:fixed;right:var(--margin);top:calc(var(--top) + 105px);height:37px}
    body:has(.feed:not([hidden])) #quickBoost{height:37px}
  }
  @media(min-width:508px) and (max-width:619px) and (max-height:455px){
    .feed{top:calc(var(--top) + 43px);width:min(16vw,91px)}
    body:has(.feed:not([hidden])) :is(#quickBoost,#scenery,#gravity){top:calc(var(--top) + 108px)}
    body:has(.feed:not([hidden])):has(#propTray:not([hidden])) #notice{top:calc(var(--top) + 79px);font-size:.72rem;padding:4px 8px}
  }
  @media(min-width:508px) and (max-width:643px) and (max-height:455px){
    .feed span{font-size:8px;padding:3px}
  }
  .policyViews{position:fixed;left:var(--margin);right:var(--margin);bottom:calc(var(--low) + 78px);display:flex;align-items:end;justify-content:space-between;pointer-events:none;z-index:1}
  .policyViews figure{box-sizing:border-box;width:clamp(127px,13vw,171px);margin:0;background:rgba(5,19,25,.92);box-shadow:0 4px 14px #00121a26;border:1px solid #cde6eb36;border-radius:11px;padding:7px;color:var(--kit);font-size:11px;line-height:1.2;font-weight:650;text-align:center}
  .policyViews canvas{display:block;width:100%;margin:4px auto}
  .policyViews figcaption{color:#f7fdfd;text-transform:capitalize;text-overflow:ellipsis;overflow:hidden;white-space:nowrap;font-size:12px;font-weight:600}
  body[data-cage=true] .policyViews{display:none}
  @media(max-width:860px){.policyViews{bottom:calc(var(--low) + 84px)}.policyViews figure{width:112px;padding:6px;font-size:10px}.policyViews figcaption{font-size:11px}}
  @media(max-width:507px) and (orientation:portrait){.policyViews{top:calc(var(--top) + 133px);bottom:auto;align-items:start}.policyViews figure{width:min(30vw,123px);padding:5px 3px}.policyViews canvas{max-width:95px}}
  @media(max-width:507px) and (orientation:portrait){body:has(.policyViews:not([hidden])) #notice{top:calc(var(--top) + 244px)}}
  @media(max-height:570px){.policyViews figure{width:99px;padding:4px 2px;font-size:9px}.policyViews canvas{max-width:85px;margin-block:2px}.policyViews figcaption{font-size:10px}.policyViews{bottom:calc(var(--low) + 64px)}}
  @media(min-width:780px) and (min-height:531px) and (max-height:570px){.policyViews{bottom:calc(var(--low) + 74px)}}
  @media(max-height:416px) and (min-width:508px) and (max-width:779px){
    .policyViews{bottom:calc(var(--low) + 59px)}
    .policyViews figure{width:92px;padding:3px 1px}
    .policyViews figure>span{font-size:8.5px;letter-spacing:-.16px;white-space:nowrap}
    .policyViews canvas{max-width:70px}
  }
  @media(max-height:350px) and (min-width:508px) and (max-width:779px){
    .policyViews figure{width:88px;padding:2px 1px}
    .policyViews canvas{max-width:58px}
  }
  @media(min-width:508px) and (max-width:620px) and (max-height:455px){
    body:has(.policyViews:not([hidden])) .legend>span:nth-of-type(2){display:none}
  }`;
  document.head.append(style);
}

function makeCards(){
  const cards=document.createElement('div');
  cards.className='policyViews';cards.hidden=true;
  // These are purely diagnostic. A touch always reaches the pitch below.
  const displays=labels.map((name,i)=>{
    const box=document.createElement('figure'),title=document.createElement('span');
    const canvas=document.createElement('canvas'),caption=document.createElement('figcaption');
    canvas.width=304;canvas.height=184;
    const ctx=canvas.getContext('2d');ctx.scale(2,2);
    box.style.setProperty('--kit',palette[i]);box.append(title,canvas,caption);cards.append(box);
    return (frame,view)=>{
      const label=name+' · '+(view.semantic?'14 × 10':view.limited?'Limited sight':'World state');
      if(title.textContent!==label)title.textContent=label;
      const action=frame.league?.actions?.[i],task=frame.intent?.[i];
      const execution=frame.squad||task==='step over'||task==='strike'||task==='drag-back';
      const intent=frame.recovery?.[i]?'Recovering':
        execution||!action||action==='classic'||action==='motor'?task||frame.roles?.[i]||'Tracking':action;
      if(caption.textContent!==intent)caption.textContent=intent;
      ctx.clearRect(0,0,152,92);
      if(view.semantic)drawMask(ctx,view,i);else drawMap(ctx,view,i);
    };
  });
  document.body.append(cards);
  let previous=-1;
  return frame=>{
    cards.hidden=!frame;
    if(!frame){previous=-1;return}
    if(previous>=0&&frame.t>=previous&&frame.t-previous<.071)return;
    previous=frame.t;
    for(let i=0;i<2;i++)displays[i](frame,trackView(frame,i));
  };
}

function viewingCone(i){
  const mat=new T.MeshBasicMaterial({vertexColors:true,transparent:true,depthWrite:false,
    side:T.DoubleSide,color:palette[i]});
  mat.forceSinglePass=true;
  const xyz=[],rgba=[],arc=halfAngle(1,0);
  function triangle(a,b,c){
    for(const [x,y,o] of [a,b,c]){
      xyz.push(x,y,.018);rgba.push(1,1,1,o);
    }
  }
  // A feathered sector indicates the forward bearing. Its fade is visual
  // falloff only. The mini map shows the full in-bounds detection area.
  for(let k=0;k<40;k++){
    const a=-arc+2*arc*k/40,b=-arc+2*arc*(k+1)/40;
    triangle([0,0,.28],[4*cos(a),4*sin(a),0],[4*cos(b),4*sin(b),0]);
  }
  for(const sign of [-1,1]){
    const x=cos(arc),y=sign*sin(arc);
    triangle([.17*x,.17*y,.8],[.17*x-.026*y,.17*y+.026*x,.8],[4*x,4*y,0]);
  }
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
  geo.setAttribute('color',new T.Float32BufferAttribute(rgba,4));
  const cone=new T.Mesh(geo,mat);
  cone.name=labels[i]+' optical bearing';cone.layers.set(broadcastLayer);
  cone.visible=false;cone.renderOrder=2;
  return cone;
}

// A single draw covers every planned pose. Each link is a tapered, rounded
// ellipsoid between the reference joint positions supplied by MuJoCo FK.
const links=[
  [1,16,.059],[1,2,.036],[1,8,.036],
  [2,5,.034],[5,7,.03],[8,11,.034],[11,13,.03],
  [17,24,.041],[17,20,.03],[20,23,.024],[24,27,.03],[27,30,.024]
];
function skeletons(root){
  const capacity=6*66; // 23 links and joints, up to 25 dashes and a 16-sided ring each.
  const mesh=new T.InstancedMesh(new T.SphereGeometry(1,8,6),
    new T.MeshBasicMaterial({transparent:true,opacity:.71,depthWrite:false,depthTest:false}),capacity);
  mesh.name='Next commanded poses and aiming points';
  mesh.layers.set(broadcastLayer);mesh.visible=false;mesh.frustumCulled=false;
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);mesh.renderOrder=7;
  root.add(mesh);
  const obj=new T.Object3D(),axis=new T.Vector3(0,0,1),delta=new T.Vector3(),
    a=new T.Vector3(),b=new T.Vector3(),ink=palette.map(s=>new T.Color(s)),white=new T.Color(0xbef9ff);
  function stick(a,b,r,color){
    if(mesh.count>=capacity)return;
    delta.subVectors(b,a);const d=delta.length();
    if(d<.0001)return;
    obj.position.lerpVectors(a,b,.5);
    obj.quaternion.setFromUnitVectors(axis,delta.multiplyScalar(1/d));
    obj.scale.set(r,r,d*.5+r*.53);
    obj.updateMatrix();mesh.setMatrixAt(mesh.count,obj.matrix);mesh.setColorAt(mesh.count++,color);
  }
  return frame=>{
    mesh.count=0;mesh.visible=false;
    if(!frame)return;
    const pose=frame.future,count=playersIn(frame.xyz);
    for(let i=0;i<count;i++){
      const base=pelvis(i)-1,team=ink[i%2];
      if(pose?.length>=3*(base+31)&&!frame.recovery?.[i]){
        for(const [u,v,r] of links){
          a.fromArray(pose,(base+u)*3);b.fromArray(pose,(base+v)*3);
          stick(a,b,r,team);
        }
        for(const j of [5,7,11,13,20,23,27,30]){
          a.fromArray(pose,(base+j)*3);b.copy(a);b.z+=.011;
          stick(a,b,.043,white);
        }
        a.fromArray(pose,(base+17)*3);b.fromArray(pose,(base+24)*3);
        a.lerp(b,.5);b.fromArray(pose,(base+16)*3);stick(a,b,.055,team);
        // Continue the spine toward the rigid head, including forward lean.
        b.subVectors(a,b).normalize().multiplyScalar(.27).add(a);
        stick(a,b,.038,team);
        a.lerp(b,.64);stick(a,b,.092,team);
      }
      const goal=frame.aim?.[i],k=7*(base+1);
      if(!goal||frame.recovery?.[i])continue;
      const x=goal[0],y=goal[1],ox=frame.xyz[k],oy=frame.xyz[k+1],d=hypot(x-ox,y-oy);
      // Dashed guide to the planned kick or interception. Marks end at
      // the current requested target, not at a projected physics outcome.
      const n=min(26,Math.floor(d/.21));
      for(let j=1;j<n;j++){
        a.set(ox+(x-ox)*j/n,oy+(y-oy)*j/n,.037);
        b.set(ox+(x-ox)*(j+.55)/n,oy+(y-oy)*(j+.55)/n,.037);
        stick(a,b,i<2?.017:.013,team);
      }
      for(let j=0;j<16;j++){
        const u=j*PI/8,v=(j+1)*PI/8;
        a.set(x+.14*cos(u),y+.14*sin(u),.038);b.set(x+.14*cos(v),y+.14*sin(v),.038);
        stick(a,b,i<2?.021:.016,team);
      }
    }
    if(mesh.count){
      mesh.visible=true;mesh.instanceMatrix.needsUpdate=true;mesh.instanceColor.needsUpdate=true;
    }
  };
}

export function buildCoachView(g){
  installViewLayout();
  g.camera.layers.enable(broadcastLayer);
  const cones=[viewingCone(0),viewingCone(1)],poses=skeletons(g.root),trail=buildPlanTrail(g.root,broadcastLayer);
  const paths=buildMotionTrails(g.root,broadcastLayer);
  g.root.add(...cones);
  let cards;
  return frame=>{
    const enabled=!!(frame&&g.perception&&!g.previewing);
    if(enabled&&!cards)cards=makeCards();
    cards?.(enabled?frame:null);
    paths(g.showTrails&&!g.previewing?frame:null);
    trail(g.fullPlan&&!g.previewing?frame:null);
    poses(g.targets&&!g.previewing?frame:null);
    for(let i=0;i<2;i++){
      const cone=cones[i],id=i?frame?.league?.blue:frame?.league?.red;
      cone.visible=enabled&&id==='vision'&&!frame.recovery?.[i];
      if(!cone.visible)continue;
      const body=g.bodies[1+i*30],q=body.quaternion;
      cone.position.set(body.position.x,body.position.y,0);
      const x=1-2*(q.y*q.y+q.z*q.z),y=2*(q.w*q.z+q.x*q.y);
      cone.rotation.z=Math.atan2(y,x);
      cone.scale.y=Math.tan(halfAngle(x,y))/Math.tan(halfAngle(1,0));
    }
  };
}
