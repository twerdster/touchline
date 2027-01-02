import * as T from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {kitchenSink} from './sink.js';
import {furniture} from '../control/obstacles.js';

// All visible parts of each prop share one draw. Dimensions for the major
// pieces come from the physics model, including openings and leg positions.
const colors={yellow:0xf5d447,iron:0x374350,oak:0xbc8150,rubber:0x19202a,steel:0x9eabb5,
  edge:0xe1ab74,chrome:0xb7c3ca,shell:0xe4ebef,screen:0x21313c,led:0x4bddbf};
function boxedItem(kind){
  const parts=[];
  const add=(x,y,z,w,d,h,key,r=.008)=>{
    const g=new RoundedBoxGeometry(w,d,h,1,Math.min(r,w*.38,d*.38,h*.38));
    const c=new T.Color(colors[key]),v=g.attributes.position,a=new Float32Array(v.count*3);
    for(let i=0;i<v.count;i++){
      const grain=key==='oak'?1+.05*Math.sin(81*v.getX(i)+2.4*Math.sin(4*v.getY(i))):1;
      a[i*3]=c.r*grain;a[i*3+1]=c.g*grain;a[i*3+2]=c.b*grain;
    }
    g.setAttribute('color',new T.BufferAttribute(a,3));
    g.translate(x,y,z);parts.push(g);
  };
  for(const p of furniture[kind].parts)add(...p,kind==='fridge'?.032:.012);
  if(kind==='hurdle'){
    for(const side of [-1,1]){
      add(0,side*.438,0,.078,.066,.067,'rubber');
      for(let i=0;i<3;i++)add(0,side*(.103+.105*i),0,.073,.049,.066,'iron');
    }
  }else if(kind==='fridge'){
    add(.324,0,0,.019,.66,1.497,'rubber');
    add(.346,0,.498,.058,.668,.491,'shell',.019);
    add(.346,0,-.246,.058,.668,.966,'shell',.019);
    for(const z of [.392,.009]){
      add(.413,-.267,z,.03,.034,.247,'chrome');
      for(const sign of [-1,1])add(.39,-.267,z+.104*sign,.046,.033,.031,'iron');
    }
    add(.377,.188,.57,.011,.143,.063,'screen');
    add(.385,.23,.57,.008,.034,.012,'led');
    add(-.326,0,-.499,.016,.565,.359,'iron');
    for(let j=0;j<6;j++)add(-.336,0,-.627+.05*j,.012,.543,.018,'rubber');
    add(.245,0,-.747,.135,.645,.036,'rubber');
  }else if(kind==='chair'){
    for(const i of [-1,1])for(const j of [-1,1]){
      add(.183*i,.181*j,-.416,.043,.043,.028,'rubber');
      add(-.177,.177*i,.302+j*.078,.011,.021,.021,'chrome');
    }
    for(const side of [-1,1])add(0,.181*side,-.27,.37,.025,.026,'iron');
  }else{
    for(const side of [-1,1]){
      add(.305*side,0,.269,.043,1.104,.079,'edge');
      add(0,.54*side,.266,.619,.047,.08,'edge');
      for(const j of [-1,1])add(.304*side,.54*j,-.344,.056,.056,.035,'rubber');
    }
  }
  const merged=mergeGeometries(parts);
  for(const part of parts)part.dispose();
  return new T.Mesh(merged,new T.MeshStandardMaterial({vertexColors:true,roughness:kind==='fridge'?.35:.62,metalness:kind==='fridge'?.32:.09}));
}
function makeItem(kind){
  const mesh=kind==='sink'?kitchenSink():boxedItem(kind);
  mesh.castShadow=mesh.receiveShadow=true;mesh.name=kind;mesh.visible=false;
  return mesh;
}
function shade(){
  const n=32,p=new Uint8Array(n*n*4);
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const f=((x-15.5)**2+(y-15.5)**2)/256;
    p[4*(x+y*n)+3]=Math.round(186*Math.pow(Math.max(0,1-f),2));
  }
  const tex=new T.DataTexture(p,n,n);tex.magFilter=T.LinearFilter;tex.needsUpdate=true;return tex;
}
export class Props {
  constructor(world){
    this.group=new T.Group();
    this.group.name='Pitch objects';this.group.rotation.x=-Math.PI/2;world.add(this.group);
    this.entries=new Map();this.group.visible=false;this.quat=new T.Quaternion();
  }
  tension(t){
    if(!this.line){
      const geometry=new T.BufferGeometry();
      geometry.setAttribute('position',new T.BufferAttribute(new Float32Array(6),3));
      const ink=new T.LineBasicMaterial({color:0xcdff81,transparent:true,depthTest:false,depthWrite:false});
      this.line=new T.Line(geometry,ink);
      this.knob=new T.Mesh(new T.SphereGeometry(.037,10,8),new T.MeshBasicMaterial({color:0xf5ffd7,depthTest:false,depthWrite:false,transparent:true}));
      this.line.frustumCulled=false;this.line.renderOrder=this.knob.renderOrder=20;
      this.group.add(this.line,this.knob);
    }
    const [x,y,z]=t.from,points=this.line.geometry.attributes.position;
    points.setXYZ(0,x,y,z);points.setXYZ(1,t.x,t.y,z);points.needsUpdate=true;
    this.line.material.opacity=.51+.45*Math.min(1,t.force/115);
    this.knob.position.set(t.x,t.y,z);
    this.line.visible=this.knob.visible=true;
  }
  frame(snapshot,dt=.02){
    const tether=snapshot?.tug||snapshot?.pull;
    this.group.visible=!!(snapshot?.items?.length||tether);
    if(!this.group.visible)return;
    if(tether)this.tension(tether);
    else if(this.line)this.line.visible=this.knob.visible=false;
    for(const entry of this.entries.values())entry.mesh.visible=entry.shadow.visible=false;
    for(const {kind,q,serial} of snapshot.items){
      if(!Object.hasOwn(furniture,kind))continue;
      if(!this.entries.has(kind)){
        this.map??=shade();
        const mesh=makeItem(kind);
        const shadow=new T.Mesh(new T.PlaneGeometry(1,1),new T.MeshBasicMaterial({map:this.map,transparent:true,depthWrite:false}));
        this.group.add(mesh,shadow);this.entries.set(kind,{mesh,shadow});
      }
      const entry=this.entries.get(kind),{mesh,shadow}=entry;
      const k=entry.serial===serial&&dt>0?1-Math.exp(-165*dt):1;
      entry.serial=serial;
      mesh.visible=true;
      const p=mesh.position;
      p.set(p.x+k*(q[0]-p.x),p.y+k*(q[1]-p.y),p.z+k*(q[2]-p.z));
      mesh.quaternion.slerp(this.quat.set(q[4],q[5],q[6],q[3]).normalize(),k);
      mesh.updateMatrix();
      const m=mesh.matrix.elements;
      let w=0,h=0,low=Infinity;
      for(const [x,y,z,a,b,c] of furniture[kind].parts){
        const ex=Math.abs(x)+a*.5,ey=Math.abs(y)+b*.5,ez=Math.abs(z)+c*.5;
        w=Math.max(w,Math.abs(m[0])*ex+Math.abs(m[4])*ey+Math.abs(m[8])*ez);
        h=Math.max(h,Math.abs(m[1])*ex+Math.abs(m[5])*ey+Math.abs(m[9])*ez);
        low=Math.min(low,p.z+x*m[2]+y*m[6]+z*m[10]-(Math.abs(m[2])*a+Math.abs(m[6])*b+Math.abs(m[10])*c)*.5);
      }
      shadow.position.set(p.x,p.y,.007);shadow.scale.set(.19+3.22*w,.19+3.22*h,1);
      shadow.material.opacity=.84/(1+5*Math.max(0,low));shadow.visible=true;
    }
  }
}
