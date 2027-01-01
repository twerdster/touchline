import * as T from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {buildRegolith} from './regolith.js';
import {buildHabitat} from './habitat.js';
import {buildVehicles} from './vehicles.js';
import blueMarble from './textures/earth.jpg';

const PI=Math.PI;
function randomStream(seed){
  return ()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
}

// Draw in the same metre coordinates used by the simulation. The playing
// surface meets the soles at y=0, a little above the surrounding lunar dust.
function deck(small){
  const canvas=document.createElement('canvas');
  const scale=small?80:124, W=canvas.width=Math.round(16.92*scale), H=canvas.height=Math.round(10.96*scale);
  const c=canvas.getContext('2d'), rand=randomStream(74);
  const grain=c.createImageData(W,H);
  for(let i=0;i<grain.data.length;i+=4){
    const n=17*(rand()+rand()-1);
    grain.data[i]=49+n;grain.data[i+1]=77+n;grain.data[i+2]=96+n;grain.data[i+3]=255;
  }
  c.putImageData(grain,0,0);c.translate(W/2,H/2);c.scale(scale,scale);
  c.lineWidth=.007;
  for(let x=-9;x<9;x++)for(let z=-6;z<6;z++){
    c.fillStyle=(x+z)%2?'#a4dfff0b':'#0b142008';c.fillRect(x,z,1,1);
    c.strokeStyle='#07152733';c.strokeRect(x,z,1,1);
    for(let i=0;i<4;i++){
      c.fillStyle='#172e4270'; c.beginPath();c.arc(x+(i&1?.964:.036),z+(i&2?.964:.036),.009,0,PI*2);c.fill();
    }
  }
  function line(x,z,u,w){
    c.beginPath();c.moveTo(x,z);c.lineTo(u,w);c.stroke();
  }
  function disc(x,z,r,fill=false){
    c.beginPath();c.arc(x,z,r,0,2*PI);if(fill)c.fill();else c.stroke();
  }
  c.fillStyle='#88d1e60e';disc(0,0,1.04,true);
  c.strokeStyle=c.fillStyle='#e1f8ff';c.lineWidth=.038;
  c.strokeRect(-7.5,-5.1,15,10.2);line(0,-5.1,0,5.1);disc(0,0,1.04);disc(0,0,.069,true);
  for(const d of [-1,1]){
    c.strokeStyle='#e1f8ff';c.lineWidth=.038;
    c.strokeRect(d*7.5,-2.21,-d*1.36,4.42);disc(d*6.49,0,.057,true);
    for(const s of [-1,1]){
      c.beginPath();const angle=Math.atan2(-s,-d);
      c.arc(7.5*d,5.1*s,.22,angle-PI/4,angle+PI/4);c.stroke();
    }
    c.strokeStyle='#76c6db90';c.lineWidth=.012;
    for(let j=-73;j<=73;j++)line(j*.1,d*5.24,j*.1,d*(j%5===0?5.32:5.275));
    c.strokeStyle=d===1?'#64bbff':'#f3152f';c.lineWidth=.032;
    line(d*7.6,-1.4,d*7.6,1.4);
  }
  const map=new T.CanvasTexture(canvas);
  map.colorSpace=T.SRGBColorSpace;map.anisotropy=small?2:8;
  const mesh=new T.Mesh(new T.PlaneGeometry(16.92,10.96),new T.MeshStandardMaterial({map,roughness:.86}));
  mesh.name='Lunar court';mesh.rotation.x=-PI/2;mesh.receiveShadow=true;
  return mesh;
}

function barriers(){
  // Keep the boards at the actual collision planes. Batch the seams, amber
  // safety tabs and inset guide lights by finish, including the outer faces.
  const frame=new T.Group(),metal=[],light=[],amber=[],dark=[];
  function box(parts,x,y,z,w,h,d){parts.push(new T.BoxGeometry(w,h,d).translate(x,y,z))}
  box(dark,0,-.042,0,16.92,.08,10.96);
  for(const s of [-1,1])for(const [side,a,b,n] of [[true,-7.82,7.82,15],[false,-5.36,-1.5,4],[false,1.5,5.36,4]]){
    function panel(batch,x,y,offset,w,h,d){
      if(side)box(batch,x,y,s*(5.39+offset),w,h,d);
      else box(batch,s*(7.79+offset),y,x,d,h,w);
    }
    const step=(b-a)/n;
    panel(dark,(a+b)/2,.238,0,b-a,.476,.06);
    // Clear safety panel edges and the 12° bank share the existing batches.
    panel(metal,(a+b)/2,1.631,.01,b-a,.018,.02);
    for(let i=0;i<=n;i+=2)panel(metal,a+step*i,1.054,.02,.015,1.156,.019);
    const angle=PI/15,center=(a+b)/2,plane=(side?5.36:7.76);
    function bank(batch,lo,hi){
      const depth=(lo+hi)/2,h=.0016+(.38-depth)*Math.tan(angle),w=(hi-lo)/Math.cos(angle);
      const part=side?new T.BoxGeometry(b-a,.002,w):new T.BoxGeometry(w,.002,b-a);
      if(side)part.rotateX(-s*angle).translate(center,h,s*(plane-depth));
      else part.rotateZ(s*angle).translate(s*(plane-depth),h,center);
      batch.push(part);
    }
    bank(dark,0,.23);bank(light,.23,.29);bank(dark,.29,.38);
    for(let i=0;i<n;i++){
      const m=a+step*(i+.5);
      panel(metal,m,.264,0,step-.018,.392,.069);
      panel(dark,m,.235,0,step-.095,.232,.072);
      panel(light,m,.383,0,step-.14,.02,.075);
      panel(metal,m,.477,0,step-.01,.018,.084);
      for(const t of [-1,1]){
        panel(amber,m+t*(step*.5-.035),.431,0,.041,.11,.087);
        panel(dark,m+t*(step*.5-.077),.431,0,.021,.11,.087);
      }
    }
  }
  for(const [arr,mat] of [[metal,new T.MeshStandardMaterial({color:0x526477,metalness:.32,roughness:.54})],
    [dark,new T.MeshStandardMaterial({color:0x19232e,roughness:.82})],
    [light,new T.MeshBasicMaterial({color:0x8de5ff})],[amber,new T.MeshBasicMaterial({color:0xff982d})]]){
    const mesh=new T.Mesh(mergeGeometries(arr),mat);
    arr.forEach(g=>g.dispose());mesh.receiveShadow=mesh.castShadow=!!mat.isMeshStandardMaterial;
    frame.add(mesh);
  }
  return frame;
}

function stars(){
  const rand=randomStream(129),geo=new T.BufferGeometry(),xyz=[],tints=[];
  for(let i=0;i<5600;i++){
    const u=rand(),a=rand()*PI*2,r=Math.sqrt(1-u*u),c=.1+.88*rand()**6;
    xyz.push(265*r*Math.sin(a),265*u,265*r*Math.cos(a));
    tints.push(c*(.76+rand()*.24),c*(.8+rand()*.2),c);
  }
  geo.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
  geo.setAttribute('color',new T.Float32BufferAttribute(tints,3));
  return new T.Points(geo,new T.PointsMaterial({size:1.18,sizeAttenuation:false,vertexColors:true,depthWrite:false}));
}

function earth(small){
  const planet=new T.Group(),texture=new T.TextureLoader().load(blueMarble);
  texture.colorSpace=T.SRGBColorSpace;
  const vertexShader=`
    varying vec2 st;
    varying vec3 n;
    varying vec3 eye;
    void main(){
      vec4 p=modelViewMatrix*vec4(position,1.);
      st=uv; n=normalMatrix*normal; eye=-p.xyz;
      gl_Position=projectionMatrix*p;
    }`;
  // A soft terminator and blue limb keep coastlines and clouds visible even
  // when the whole globe covers only a few dozen pixels on a phone.
  const material=new T.ShaderMaterial({
    uniforms:{marble:{value:texture}},vertexShader,
    fragmentShader:`
      uniform sampler2D marble;
      varying vec2 st;
      varying vec3 n;
      varying vec3 eye;
      void main(){
        vec3 norm=normalize(n);
        float sun=dot(norm,normalize(vec3(-.72,.57,.48)));
        float rim=1.-clamp(dot(norm,normalize(eye)),0.,1.);
        vec3 rgb=texture2D(marble,st).rgb;
        float daylight=smoothstep(-.14,.24,sun);
        rgb=rgb*(.017+daylight*(.51+max(sun,0.)*.82));
        rgb+=vec3(.026,.21,.50)*(.17+daylight*.83)*pow(rim,1.9);
        rgb+=vec3(.32,.68,1.)*pow(rim,6.)*(.28+.72*daylight);
        gl_FragColor=vec4(rgb,1.);
        #include <colorspace_fragment>
      }`
  });
  const globe=new T.Mesh(new T.SphereGeometry(1,small?48:96,small?28:64),material);
  globe.rotation.order='ZXY';globe.rotation.z=-.34;globe.rotation.x=.18;globe.rotation.y=-1.81;
  const halo=new T.Mesh(new T.SphereGeometry(1.085,small?40:80,small?24:48),new T.ShaderMaterial({
    vertexShader,fragmentShader:`
      varying vec3 n;
      varying vec3 eye;
      void main(){
        float f=abs(dot(normalize(eye),normalize(n)));
        gl_FragColor=vec4(.25,.63,1.,.40*pow(smoothstep(.0,.399,f),3.));
      }`,
    side:T.BackSide,transparent:true,depthWrite:false,blending:T.AdditiveBlending
  }));
  planet.add(globe,halo);
  return planet;
}

export function buildMoon(small){
  const group=new T.Group(),base=buildHabitat(),sky=stars(),globe=earth(small);
  const sun=new T.DirectionalLight(0xfff6eb,3.36);
  sun.castShadow=true;sun.shadow.mapSize.setScalar(small?1024:2048);
  Object.assign(sun.shadow.camera,{left:-20,right:20,bottom:-18,top:18,far:70});
  sun.shadow.normalBias=.007;sun.shadow.bias=-.00012;sun.shadow.radius=small?.89:1.5;
  sun.shadow.camera.updateProjectionMatrix();
  sun.position.set(-17,26,20);
  const fill=new T.DirectionalLight(0xb7d9ff,.88);
  fill.position.set(4,5,-6);
  group.add(buildRegolith(small),deck(small),barriers(),sky,globe,base,sun,fill,new T.HemisphereLight(0xb2cef6,0xaabed2,.85));
  const dir=new T.Vector3(),vehicles=buildVehicles();
  group.add(vehicles.truck,vehicles.car);
  let lastAngle, lastAspect;
  function frame(camera,portrait,angle,timeSeconds=0){
    vehicles.frame(camera,portrait,angle,timeSeconds);
    if(angle!==lastAngle||camera.aspect!==lastAspect){
      base.position.set(-Math.sin(angle)*16.3,0,-Math.cos(angle)*16.3);
      base.rotation.y=angle;
      base.scale.setScalar(.92);
      base.translateX(portrait?.6:-1.05);
      base.getObjectByName("Lunar cargo lander and pad").position.x=portrait?-7.1:-19.28;
      globe.rotation.y=angle;
      const a=(portrait?.158:Math.min(.32,.198*camera.aspect))-angle;
      const h=portrait?.16:.163;
      dir.set(Math.sin(a)*Math.cos(h),Math.sin(h),-Math.cos(a)*Math.cos(h));
      globe.scale.setScalar(portrait?18:17.3);
      lastAngle=angle;lastAspect=camera.aspect;
    }
    base.trackSun(sun);
    sky.position.copy(camera.position);
    globe.position.copy(camera.position).addScaledVector(dir,228);
    base.visible=camera.position.dot(base.position)<128;
  }
  return {group,frame,base};
}
