// Five separate ribbons per player. The vertex shader turns the local tangent
// into a screen-space normal, so orbiting never turns a trail edge-on.
import * as T from 'three';
import {PATH_STEPS,PATH_POINTS,PATH_STRIDE} from './posePlan.js';

const sides=2*PATH_STEPS,vertices=sides+4;
const perPlayer=PATH_POINTS*vertices,maxPlayers=6;
const indicesPerPlayer=PATH_POINTS*PATH_STEPS*6;

function trailMaterial(size){
  return new T.ShaderMaterial({
    // Tangents can reverse as a hand swings back toward the camera. Keep
    // both windings in a single pass, including the terminal dot.
    side:T.DoubleSide,forceSinglePass:true,
    transparent:true,depthWrite:false,depthTest:true,toneMapped:false,
    uniforms:{viewportSize:{value:size}},
    vertexShader:`
      attribute vec4 trailStyle;
      attribute vec3 trailVector;
      uniform vec2 viewportSize;
      varying vec3 tint;
      varying vec3 across;
      void main(){
        vec4 p=projectionMatrix*modelViewMatrix*vec4(position,1.);
        float part=abs(trailStyle.w);
        bool red=trailStyle.w>0.;
        vec3 team=red?vec3(1.,.18,.26):vec3(.08,.69,1.);
        vec3 light=red?vec3(1.,.84,.73):vec3(.75,.99,1.);
        // Pale crest, medium hands, saturated boots. Each side has a slight
        // tint difference, even when the arms cross in projection.
        float lift=part<1.5?.82:part<2.5?.51:part<3.5?.34:part<4.5?.17:.025;
        tint=mix(team,light,lift);
        across=trailStyle.xyz;
        vec2 offset;
        float scale=clamp(viewportSize.y/600.,.92,1.22);
        if(across.z<0.){
          offset=across.xy*(part<1.5?3.2:2.75)*scale;
        }else{
          vec4 v=projectionMatrix*modelViewMatrix*vec4(trailVector,0.);
          vec2 tangent=(v.xy*p.w-p.xy*v.w)*viewportSize;
          vec2 normal=vec2(-tangent.y,tangent.x)*inversesqrt(max(1.e-10,dot(tangent,tangent)));
          float radius=mix(1.93,1.16,across.z);
          offset=normal*across.x*scale*radius;
        }
        p.xy+=2.*offset*p.w/viewportSize;
        gl_Position=p;
      }`,
    fragmentShader:`
      varying vec3 tint;
      varying vec3 across;
      void main(){
        vec3 rim=vec3(.045,.078,.105);
        if(across.z<0.){
          float d=length(across.xy);
          vec3 color=mix(mix(tint,vec3(1.),.75),tint,smoothstep(.18,.48,d));
          color=mix(color,rim,smoothstep(.61,.83,d));
          gl_FragColor=vec4(color,.91*(1.-smoothstep(.77,1.,d)));
        }else{
          float d=abs(across.x);
          vec3 color=mix(tint,rim,smoothstep(.48,.86,d));
          float alpha=(.98-.62*across.z)*(1.-smoothstep(.62,1.,d));
          gl_FragColor=vec4(color,alpha);
        }
      }`
  });
}

export function buildMotionTrails(root,layer){
  const geo=new T.BufferGeometry(),size=new T.Vector2(1,1);
  const attr=(n,dim=3)=>new T.BufferAttribute(new Float32Array(n*dim),dim);
  const capacity=maxPlayers*perPlayer;
  const pos=attr(capacity),dir=attr(capacity),style=attr(capacity,4);
  geo.setAttribute('position',pos.setUsage(T.DynamicDrawUsage));
  geo.setAttribute('trailVector',dir.setUsage(T.DynamicDrawUsage));
  geo.setAttribute('trailStyle',style);
  const indices=new T.BufferAttribute(new Uint16Array(indicesPerPlayer*maxPlayers),1);
  geo.setIndex(indices.setUsage(T.DynamicDrawUsage));
  geo.setDrawRange(0,0);
  for(let i=0;i<maxPlayers;i++)for(let j=0;j<PATH_POINTS;j++){
    const base=i*perPlayer+j*vertices,part=(i%2?-1:1)*(j+1);
    for(let k=0;k<PATH_STEPS;k++){
      const f=k/(PATH_STEPS-1);
      style.setXYZW(base+2*k,-1,0,f,part);
      style.setXYZW(base+2*k+1,1,0,f,part);
    }
    for(let k=0;k<4;k++)style.setXYZW(base+sides+k,k%2?1:-1,k<2?-1:1,-1,part);
  }
  const mesh=new T.Mesh(geo,trailMaterial(size));
  mesh.name='Motion trails';mesh.visible=false;mesh.renderOrder=6;
  mesh.frustumCulled=false;mesh.layers.set(layer);
  mesh.onBeforeRender=renderer=>renderer.getSize(size);
  root.add(mesh);
  let last=null,lastMask=0;
  function select(mask){
    if(lastMask===mask)return;
    lastMask=mask;
    let n=0;
    for(let i=0;i<maxPlayers;i++)if(mask&(1<<i)){
      for(let j=0;j<PATH_POINTS;j++){
        const base=i*perPlayer+j*vertices;
        for(let k=0;k<PATH_STEPS;k++){
          // N-1 ribbon quads and one separate circular tip, never a
          // connection between the head, arms, legs or other players.
          const a=base+(k===PATH_STEPS-1?sides:2*k);
          const ix=indices.array;
          ix[n++]=a;ix[n++]=a+1;ix[n++]=a+2;
          ix[n++]=a+2;ix[n++]=a+1;ix[n++]=a+3;
        }
      }
    }
    geo.setDrawRange(0,n);indices.needsUpdate=true;
  }
  return frame=>{
    const q=frame?.motionPaths;
    if(!q){last=null;mesh.visible=false;return}
    if(last===q)return;
    last=q;
    const count=q.length/(PATH_STEPS*PATH_STRIDE);
    mesh.visible=false;
    if(![2,4,6].includes(count))return;
    const stride=count*PATH_STRIDE;
    let mask=0;
    for(let i=0;i<count;i++){
      if(!(q[i*PATH_STRIDE+2]>0)||frame.recovery?.[i])continue;
      mask|=1<<i;
      for(let j=0;j<PATH_POINTS;j++){
        const source=i*PATH_STRIDE+j*3,base=i*perPlayer+j*vertices;
        for(let k=0;k<PATH_STEPS;k++){
          const a=base+2*k,b=source+stride*k;
          const left=k?b-stride:b,right=k===PATH_STEPS-1?b:b+stride;
          pos.setXYZ(a,q[b],q[b+1],q[b+2]);pos.copyAt(a+1,pos,a);
          dir.setXYZ(a,q[right]-q[left],q[right+1]-q[left+1],q[right+2]-q[left+2]);
          dir.copyAt(a+1,dir,a);
        }
        for(let k=0;k<4;k++)pos.copyAt(base+sides+k,pos,base+sides-1);
      }
    }
    select(mask);
    if(!mask)return;
    for(const a of [pos,dir]){
      a.clearUpdateRanges();a.addUpdateRange(0,3*perPlayer*count);a.needsUpdate=true;
    }
    mesh.visible=true;
  };
}
