// After Hours. A choreographed loop on a separate clock so the match, its
// random stream and both players’ controllers can resume from the same tick.
import * as T from 'three';

const {sin,cos,PI,sqrt}=Math,vec=(...p)=>new T.Vector3(...p);
const {smoothstep:smooth,lerp,clamp}=T.MathUtils;
const enamel=(color,metalness=.27)=>new T.MeshStandardMaterial({color,metalness,roughness:.32});
const glow=color=>new T.MeshBasicMaterial({color});
function add(group,geo,mat,x=0,y=0,z=0){
  const m=new T.Mesh(geo,mat);
  group.add(m);m.position.set(x,y,z);
  return m;
}
function paint(w,h,draw){
  const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
  draw(canvas.getContext('2d'),w,h);
  const tex=new T.CanvasTexture(canvas);tex.colorSpace=T.SRGBColorSpace;return tex;
}
function ring(world){
  const rubber=enamel(0x172137),ice=glow(0x75cdff),fire=glow(0xff9d49);
  add(world,new T.PlaneGeometry(75,75),enamel(0x090f20),0,-.035,0).rotation.x=-PI/2;
  const mat=paint(1024,1024,(c,w,h)=>{
    c.translate(w/2,h/2);
    const g=c.createRadialGradient(0,0,32,0,0,500);
    g.addColorStop(0,'#485876');g.addColorStop(.75,'#313d59');g.addColorStop(1,'#141c30');
    c.fillStyle=g;c.fillRect(-512,-512,1024,1024);
    for(const r of [179,184,396,455,466]){
      c.beginPath();
      for(let i=0;i<8;i++){const a=PI*(i+.5)/4;c.lineTo(cos(a)*r,sin(a)*r)}
      c.closePath();c.lineWidth=r===455?5:1.7;c.strokeStyle=r===455?'#dfa351':'#93a8c4';c.stroke();
    }
    c.textAlign='center';c.fillStyle='#8193ae';c.font='italic 950 80px "Avenir Next",sans-serif';
    c.fillText('03 / 01',0,25);
    for(let j=0;j<8;j++){
      c.rotate(PI/4);c.font='italic 900 22px "Avenir Next",sans-serif';
      c.fillText(j%2?'T O U C H L I N E':'A F T E R   H O U R S',0,399);
    }
  });
  add(world,new T.PlaneGeometry(11.8,11.8),new T.MeshStandardMaterial({map:mat,roughness:.73})).rotation.x=-PI/2;
  const wire=paint(64,64,c=>{
    c.strokeStyle='#88abc0';c.lineWidth=3;c.beginPath();c.moveTo(0,0);c.lineTo(64,64);
    c.moveTo(64,0);c.lineTo(0,64);c.stroke();
  });
  wire.wrapS=wire.wrapT=T.RepeatWrapping;wire.repeat.set(27,18);
  const net=new T.MeshBasicMaterial({map:wire,transparent:true,opacity:.4,side:T.DoubleSide,depthWrite:false});
  const radius=5,half=radius*Math.tan(PI/8),tube=new T.CylinderGeometry(.082,.082,2.58,10);
  const corona=paint(128,128,c=>{
    const g=c.createRadialGradient(64,64,0,64,64,64);
    for(const [t,a] of [[0,1],[.07,.98],[.15,.44],[.39,.13],[1,0]])g.addColorStop(t,'rgba(255,255,255,'+a+')');
    c.fillStyle=g;c.fillRect(0,0,128,128);
  });
  const beam=new T.SpriteMaterial({map:corona,blending:T.AdditiveBlending,depthWrite:false,color:0x92d3ff});
  for(let i=-3;i<=3;i++){
    const segment=new T.Group();segment.rotation.y=i*PI/4;world.add(segment);
    const light=i<0?fire:ice;
    if(Math.abs(i)<3){
      add(segment,new T.PlaneGeometry(2*half,2.46),net,0,1.24,-radius);
      for(const y of [.09,2.54]){
        add(segment,new T.BoxGeometry(2*half,.1,.11),rubber,0,y,-radius);
        add(segment,new T.BoxGeometry(2*half,.018,.012),light,0,y,-radius+.061);
      }
    }
    if(i!==-3){
      add(segment,tube,rubber,half,1.29,-radius);
      add(segment,new T.BoxGeometry(.057,2.09,.028),light,half,1.31,-radius+.082);
    }
    add(segment,new T.BoxGeometry(5.94,.23,.25),rubber,0,4.62,-7.1);
    for(const x of [-2.3,-1.9,-1.5,1.5,1.9,2.3]){
      const bulb=new T.Sprite(beam);bulb.position.set(x,4.59,-6.95);
      bulb.scale.set(2.45,2.45,1);segment.add(bulb);
    }
    for(const y of [1.1,2.9,4.98,6.8])
      add(segment,new T.BoxGeometry(10,.045,.1),y<4?light:rubber,0,y,-12);
  }
  const banner=paint(1024,128,(c,w,h)=>{
    c.fillStyle='#111729';c.fillRect(0,0,w,h);c.textAlign='center';
    c.fillStyle='#ffd392';c.font='italic 900 102px "Avenir Next",sans-serif';c.fillText('T I T A N',512,102);
    for(const x of [63,837])for(let j=0;j<3;j++){
      c.fillStyle=j===1?'#fff':'#ff8e34';c.save();c.translate(x+j*43,31);c.transform(1,0,-.33,1,0,0);c.fillRect(0,0,23,68);c.restore();
    }
  });
  add(world,new T.PlaneGeometry(5.9,.74),new T.MeshBasicMaterial({map:banner}),0,4.05,-6.97);
  const seats=[];
  for(let i=0;i<1500;i++){
    const a=i*2.39996,d=8+(i%14)*.24;
    if(cos(a)>.10)continue;
    seats.push(sin(a)*d,.29+(d-8)*1.92+.19*sin(i*83),cos(a)*d);
  }
  world.add(new T.Points(new T.BufferGeometry().setAttribute('position',new T.Float32BufferAttribute(seats,3)),
    new T.PointsMaterial({color:0x6994bd,size:.035})));
  return corona;
}

// Analytic two-link IK using the joint anchors measured from the player GLB.
// Evaluate all targets in the parent frame, including the shoulder rotation.
const ray=vec(),pole=vec(),axis=vec(),goal=vec(),feet=[vec(),vec()];
function reach(parts,j,{start,a,b,upper,lower},end,sign,hand){
  ray.subVectors(end,start);
  const d=clamp(ray.length(),Math.abs(a-b)+.001,a+b-.0001);
  ray.normalize();
  if(hand)pole.set(.63*sign,-.83,-.82);else pole.set(.12*sign,0,1);
  pole.addScaledVector(ray,-pole.dot(ray)).normalize();
  const l=(a*a-b*b+d*d)/(2*d);
  const first=parts[j],second=parts[j+2],tip=parts[j+4];
  first.position.copy(start);second.position.copy(start).addScaledVector(ray,l).addScaledVector(pole,sqrt(Math.max(0,a*a-l*l)));
  tip.position.copy(start).addScaledVector(ray,d);
  first.quaternion.setFromUnitVectors(upper,axis.subVectors(second.position,start).normalize());
  second.quaternion.setFromUnitVectors(lower,axis.subVectors(tip.position,second.position).normalize());
  if(hand)tip.quaternion.copy(second.quaternion);
}
function athlete(world,rig,boss,shadow){
  const root=new T.Group();world.add(root);
  const finish=new T.MeshStandardMaterial({vertexColors:true,color:boss?0xffcd74:0xffffff,metalness:.27,roughness:.36});
  const parts=rig.geometry.map(g=>new T.Mesh(g,finish));
  root.add(parts[0]);parts[0].add(parts[1],...parts.slice(9));parts[1].add(...parts.slice(2,9));
  parts[1].position.copy(rig.waist);parts[2].position.copy(rig.neck);
  const shade=add(world,new T.PlaneGeometry(2.15,1.48),new T.MeshBasicMaterial({map:shadow,
    color:0x030716,transparent:true,opacity:.92,depthWrite:false}),0,.008,0);
  shade.rotation.x=-PI/2;
  if(boss){
    root.scale.set(2.44,2.03,2.05);shade.scale.setScalar(2);
    const gold=enamel(0xf69928,.43),black=enamel(0x111626,.48),bright=glow(0xffe399);
    const shell=new T.IcosahedronGeometry(1,1);
    add(parts[2],shell,black,0,.091,.014).scale.set(.133,.147,.135);
    add(parts[2],new T.BoxGeometry(.19,.024,.035),bright,0,.084,.139);
    add(parts[1],shell,gold,0,.209,.065).scale.set(.215,.146,.102);
    add(parts[1],new T.BoxGeometry(.122,.017,.02),bright,0,.221,.161);
    for(let k=0;k<2;k++){
      const s=1-2*k;
      add(parts[1],shell,gold,...rig.arms[k].start.toArray()).scale.set(.137,.108,.142);
      add(parts[7+k],shell,black).scale.set(.108,.117,.117);
      add(parts[7+k],shell,gold,0,-.048,.017).scale.set(.116,.102,.122);
      add(parts[2],new T.BoxGeometry(.039,.102,.104),gold,s*.123,.094,.006);
    }
  }
  return ({x,z,yaw,t,run=0,fall=0,hop=0,duck=0,twist=0,punch=0,side=1})=>{
    root.position.set(x,hop,z);root.rotation.y=yaw;
    shade.position.set(x,.008,z);shade.material.opacity=.95-.55*hop;
    const body=parts[0],cycle=t*12.9;
    body.position.set(.018*cos(cycle),rig.pelvis.y-rig.floor[0]-(boss?.084:.066)-.19*duck-.38*fall+.027*run*cos(2*cycle),0);
    body.rotation.x=-.97*fall;
    for(let k=0;k<2;k++){
      const sign=1-2*k,foot=feet[k],leg=rig.legs[k];
      foot.copy(rig.ankle[k]);foot.x+=sign*(boss?.092:.022);
      const up=Math.max(0,sign*cos(cycle))*run;
      foot.y+=.19*up-rig.floor[k]+.08*fall;
      foot.z+=sign*lerp(boss?.123:.103,.268*sin(cycle),run)+.14*fall;
      const dx=foot.x-body.position.x-leg.start.x,dz=foot.z-leg.start.z;
      body.position.y=Math.min(body.position.y,foot.y-leg.start.y+sqrt(Math.max(0,(leg.a+leg.b-.0004)**2-dx*dx-dz*dz)));
    }
    const lean=(boss?.089:.108)+.23*run+.38*duck+.18*punch;
    parts[1].rotation.set(lean,twist+.20*run*sin(cycle),.035*cos(cycle)+.09*side*punch,'YXZ');
    parts[2].rotation.set((boss?.31:-.12)-lean*.65,-twist*.56,0);
    for(let k=0;k<2;k++){
      const sign=1-2*k,strike=side===sign?punch:0;
      reach(parts,9+k,rig.legs[k],goal.copy(feet[k]).sub(body.position),sign,false);
      parts[13+k].rotation.x=.52*run*Math.max(0,sign*cos(cycle));
      goal.copy(rig.arms[k].start);
      goal.x+=sign*((boss?.065:-.031)+.072*run+.21*fall-(boss?.22:.091)*strike);
      goal.y+=lerp(boss?-.093:.055,-.152-.157*sign*sin(cycle),run)+.101*fall-(boss?.029:.016)*strike;
      goal.z+=lerp(.252,.091-.245*sign*sin(cycle),run)+.268*strike-.17*fall;
      reach(parts,3+k,rig.arms[k],goal,sign,true);
    }
  };
}

export function buildCage(ground){
  const r=ground.renderer,world=new T.Scene(),camera=new T.PerspectiveCamera(45,1,.05,55);
  world.background=new T.Color(0x040817);world.fog=new T.FogExp2(0x060a1d,.043);
  world.add(new T.HemisphereLight(0xeef5ff,0xabb6dc,1.67));
  for(const [color,power,x,y,z] of [[0xffe2c2,2.91,4,6,3],[0x61bfff,4.4,-4,3,-4],[0xff6221,3.7,4,2,-3]]){
    const light=new T.DirectionalLight(color,power);light.position.set(x,y,z);world.add(light);
  }
  const shadow=ring(world);
  const fighters=[0,1,2,3].map(i=>athlete(world,ground.crowd.rig,i===3,shadow));
  const impact=new T.PointLight(0xffb253,0,3);world.add(impact);
  const size=new T.Vector2();
  function render(time,{promo=false}={}){
    const round=4.42,phase=time%round;
    let swing=0,turn=0,hand=1,flash=0;
    for(let i=0;i<3;i++){
      const lane=i-1,hit=[1.98,1.51,2.49][i],after=phase-hit;
      const distance=after<0?1-Math.pow(phase/hit,1.21):1-(1-clamp(after/.83,0,1))**2;
      const x=lane*lerp(.91,2.16,distance),z=lerp(lane?-.89:-.42,lane?2.54:3.08,distance);
      const hop=4.905*Math.max(0,after*(.72-after));
      const fall=smooth(after,0,.57)*(1-smooth(after,.8,1.32));
      const duck=smooth(after,.72,1.12)*(1-smooth(after,1.15,1.74));
      const run=smooth(phase,.01,.31)*(1-smooth(after,-.28,.02));
      const punch=smooth(after,-.35,-.06)*(1-smooth(after,0,.23));
      const jab=smooth(after,-.21,0)*(1-smooth(after,.028,.23));
      if(jab>0){
        swing=jab;hand=lane||-1;turn=(lane*.85-hand*.34)*jab;
        if(Math.abs(after)<.085){flash=1-Math.abs(after)/.085;impact.position.set(x,1.28,z)}
      }
      fighters[i]({x,z,yaw:Math.atan2(-x,-1.69-z),t:phase+.18*i,run,fall,hop,duck,
        twist:.13*lane-punch*.33,punch,side:i===0?-1:1});
    }
    fighters[3]({x:0,z:-1.72,yaw:turn*.58,t:phase*.52,twist:turn*.42+.07*sin(phase*4.28),
      punch:swing,side:hand,duck:.08+.078*sin(phase*4.28)+.6*swing});
    impact.intensity=5.6*flash;
    r.getSize(size);camera.aspect=size.x/size.y;
    const tall=camera.aspect<1,arc=promo?-.16+.31*(time-.55):.31*sin(.57*time);
    const radius=tall?(promo?8.61:10.5):(promo?7.19:8.24);
    camera.position.set(radius*sin(arc),promo?(tall?1.62:1.32):2.69+.61*sin(.62*time),radius*cos(arc));
    camera.fov=tall?2*Math.atan(.404/camera.aspect)*180/PI:Math.max(33,2*Math.atan(.59/camera.aspect)*180/PI);
    camera.lookAt(0,promo?1.49:1.24,.09);camera.rotateZ((promo?-.036:0)+flash*.012);
    camera.updateProjectionMatrix();r.render(world,camera);
  }
  r.compileAsync(world,camera).catch(()=>{}); // First visible render can also finish compilation.
  return {render,world,camera};
}
