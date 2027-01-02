// The field, players and net live in the Match root's Z-up frame.
// Everything here follows the match clock, including the flight of a leaf.
import * as T from 'three';
import {broadcastLayer,buildCoachView} from './coachView.js';

const {sin,cos,PI,abs,min,max,hypot}=Math;
const kits=[0xf51e3e,0x147eff];
function generator(seed){
  return ()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296);
}

function tile(w,h,paint){
  const el=document.createElement('canvas');
  el.width=w;el.height=h;
  paint(el.getContext('2d'));
  const texture=new T.CanvasTexture(el);
  texture.colorSpace=T.SRGBColorSpace;
  return texture;
}

// The shield matches the defending team's scoreboard icon. The team text
// remains upright when the camera swings behind either net or looks down.
function badge(side){
  const blue=side===1;
  const map=tile(320,96,c=>{
    c.fillStyle=blue?'#0759be':'#b4122e';
    c.strokeStyle='rgba(255,255,255,.92)';c.lineWidth=4;
    c.beginPath();c.roundRect(4,4,312,88,20);c.fill();c.stroke();
    c.fillStyle='#fff';
    c.beginPath();c.moveTo(31,25);c.lineTo(71,25);c.lineTo(71,59);
    c.lineTo(51,74);c.lineTo(31,59);c.closePath();c.fill();
    c.fillStyle=blue?'#9cdbff':'#ffa3ac';
    c.beginPath();c.moveTo(31,25);c.lineTo(56,25);c.lineTo(40,66);c.lineTo(31,59);c.fill();
    c.fillStyle='#fff';c.textAlign='center';c.textBaseline='middle';
    c.font='900 65px Arial, sans-serif';
    c.fillText(blue?'BLUE':'RED',189,52);
  });
  const sign=new T.Sprite(new T.SpriteMaterial({map,depthWrite:false,fog:false}));
  sign.name=(blue?'Blue':'Red')+' defended goal';
  sign.center.set(.5,0);sign.position.set(7.56*side,0,1.93);
  sign.layers.set(broadcastLayer);sign.renderOrder=3;
  return sign;
}

function dressGoals(g){
  for(const {mesh,side,net} of g.goals){
    const mat=mesh.material,team=kits[+(side===1)];
    if(net){
      mat.color.setHex(side===1?0x80beff:0xff919e);
    }else if(mat.roughness===.47||mat.roughness===.52){
      // Reuse the split GLB tubes. Keep white collars, end caps and feet.
      mat.color.setHex(team);mat.emissive.setHex(team);mat.emissiveIntensity=.28;
    }
  }
  const signs=[badge(-1),badge(1)],position=new T.Vector3();
  g.root.add(...signs);
  return ()=>{
    const h=max(1,g.renderer.domElement.clientHeight);
    const perPixel=2*Math.tan(g.camera.fov*PI/360)/h;
    for(const sign of signs){
      position.set(sign.position.x,sign.position.z,0);
      const d=g.camera.position.distanceTo(position);
      const w=min(3.15,max(.92,48*perPixel*d));
      sign.scale.set(w,.3*w,1);
      const behind=g.camera.position.x*Math.sign(sign.position.x)>7.44;
      sign.visible=!behind||g.pitch>=.50||g.view==='wide';
    }
  };
}

// A curled, two-tone leaf with a midrib. Folded geometry keeps a readable
// silhouette as the tip and stem rotate into the wind.
function leafGeometry(){
  const xyz=[],colors=[],indices=[];
  const segments=8;
  for(let k=0;k<=segments;k++){
    const t=k/segments,s=sin(PI*t),breadth=.027*s**.75*(1.14-.34*t);
    for(const j of [-1,0,1]){
      xyz.push(.132*(t-.5),breadth*j+.003*sin(2*PI*t),
        .006*cos(PI*t)+abs(j)*s*.009+.005*t*t);
      const tone=j===0?1.13:j>0?.58:.83;
      colors.push(tone,tone,tone);
    }
    if(k)for(let j=0;j<2;j++){
      const i=k*3+j;
      indices.push(i-3,i,i+1,i-3,i+1,i-2);
    }
  }
  const geom=new T.BufferGeometry();
  geom.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
  geom.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  geom.setIndex(indices);
  return geom;
}

// Closed-form motion has the same result at 24 and 120 Hz. A leaf descends,
// skitters a little along the ground, then settles until its next gust.
export function leafPose(id,time,obj){
  const seed=id*3.723,cycle=26+id%5;
  const age=time+(id+.45)*cycle/12,flight=Math.floor(age/cycle);
  const t=age-cycle*flight,phase=seed+flight*1.41,air=max(0,1-t/10);
  const flutter=t*4.9+phase+.38*sin(t*1.5);
  const wind=sin(phase*5.11),climb=min(1,air*3);
  const x=4.8*sin(phase*2.14)-2.4+.52*min(t,10)+.23*sin(flutter*.87)*climb;
  const y=4.9*cos(phase*1.54)+wind*.19*(min(t,10)-5)+.24*sin(flutter*.64)*climb;
  const roll=.91*sin(flutter)+.2*sin(flutter*1.84);
  const pitch=.64*cos(flutter*.73);
  obj.position.set(x+.24*(1-climb),y,.015+air*(5.6+.33*sin(flutter*.84)));
  obj.rotation.set(roll*climb,pitch*climb,phase+sin(flutter*.7)*climb+.51*min(t,10));
  obj.scale.setScalar(min(1,t*.85,(cycle-t)*.75)*(.73+.25*cos(seed)+.1));
  obj.updateMatrix();
}
function buildLeaves(root){
  const mat=new T.MeshBasicMaterial({side:T.DoubleSide,vertexColors:true});
  const count=12,mesh=new T.InstancedMesh(leafGeometry(),mat,count);
  mesh.name='Windblown park leaves';
  mesh.frustumCulled=false;mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  const obj=new T.Object3D(),color=new T.Color();
  const palette=[0xb2a243,0xcf8330,0x90a936,0xd4a345,0x819539];
  for(let k=0;k<count;k++)mesh.setColorAt(k,color.setHex(palette[k%palette.length]));
  root.add(mesh);
  return {mesh,update(time){
    for(let k=0;k<count;k++){
      leafPose(k,time,obj);mesh.setMatrixAt(k,obj.matrix);
    }
    mesh.instanceMatrix.needsUpdate=true;
  }};
}

function scuffTexture(){
  // Broken fibres are warmer than freshly cut grass. A transparent skirt
  // allows successive contacts to darken a heavily played lane gradually.
  return tile(96,64,c=>{
    const random=generator(927);
    c.translate(48,32);c.scale(1.5,1);
    const wash=c.createRadialGradient(0,0,1,0,0,31);
    wash.addColorStop(0,'rgba(119,93,49,.18)');
    wash.addColorStop(1,'rgba(69,83,56,0)');
    c.fillStyle=wash;c.fillRect(-32,-32,64,64);
    for(let k=0;k<195;k++){
      const angle=random()*PI*2,r=27*random()**.76,x=r*cos(angle),y=r*sin(angle);
      c.strokeStyle=k%4===0?'#d4be73':k%3===0?'#614728':'#475433';
      c.globalAlpha=(.22+.65*random())*(1-r/34);c.lineWidth=.6+2*random();
      c.beginPath();c.moveTo(x,y);c.lineTo(x+1+random()*4,y-3*random());c.stroke();
    }
  });
}

// One decal per plant or scrape, never one per image. A pivot makes a
// second mark only if it moved across a substantial part of the outsole.
export function newFootprint(track,x,y,z,yaw){
  if(z>.028){track.down=false;return false}
  if(z>.014||abs(x)>7.6||abs(y)>5.14)return false;
  if(track.down&&hypot(track.x-x,track.y-y)<.105&&cos(track.yaw-yaw)>.72)return false;
  track.down=true;track.x=x;track.y=y;track.yaw=yaw;
  return true;
}
function buildWear(g){
  const capacity=g.mobile?1536:2304;
  const mat=new T.MeshBasicMaterial({transparent:true,opacity:.72,depthWrite:false,map:scuffTexture()});
  const mesh=new T.InstancedMesh(new T.PlaneGeometry(.31,.195),mat,capacity);
  mesh.count=0;mesh.name='Stud marks in the grass';
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);mesh.frustumCulled=false;
  mesh.renderOrder=-2;g.root.add(mesh);
  const tracks=[],sole=new T.Vector3(),dir=new T.Vector3(),obj=new T.Object3D();
  let next=0;
  function press(id){
    const foot=g.bodies[id];
    if(!foot)return;
    const track=tracks[id]??={};
    sole.set(.039,0,-.035).applyQuaternion(foot.quaternion).add(foot.position);
    dir.set(1,0,0).applyQuaternion(foot.quaternion);
    const yaw=Math.atan2(dir.y,dir.x);
    if(!newFootprint(track,sole.x,sole.y,sole.z,yaw))return;
    const k=next++%capacity;
    obj.position.set(sole.x,sole.y,.0028);
    obj.rotation.z=yaw+.12*sin(next*2.27);
    obj.scale.set(.96+.27*sin(next),.96+.18*cos(next*1.92),1);
    obj.updateMatrix();mesh.setMatrixAt(k,obj.matrix);
    mesh.instanceMatrix.addUpdateRange(k*16,16);
    mesh.instanceMatrix.needsUpdate=true;
    mesh.count=min(capacity,next);
  }
  return {mesh,reset(){
    mesh.count=next=0;tracks.length=0;
  },update(){
    press(7);press(13);press(37);press(43);
    for(let start=62;start+29<g.bodies.length;start+=30){
      if(g.bodies[start]?.visible){press(start+6);press(start+12)}
    }
  }};
}

export function buildPitchDetails(g){
  const signs=dressGoals(g),leaves=buildLeaves(g.root),wear=buildWear(g),coach=buildCoachView(g);
  let last=-1,generation,play=-1;
  return {frame(f){
    signs();
    const t=f?.t??0;
    if(f&&(t<last||generation!==f.generation))wear.reset();
    const enterPark=!g.lunar&&!leaves.mesh.visible;
    leaves.mesh.visible=wear.mesh.visible=!g.lunar;
    if(!g.lunar&&(enterPark||last!==t||play!==f?.play||generation!==f?.generation)){
      leaves.update(t);
      if(f&&last<t)wear.update();
    }
    last=t;generation=f?.generation;play=f?.play;
    coach(f);
  }};
}
