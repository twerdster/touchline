// Draw every future sample. Each joint stays in the actual reference frame,
// including turns in place, backwards steps, and the shorter lunar cadence.
import * as T from 'three';
import {PLAN_STEPS,PLAN_STRIDE} from './posePlan.js';

// Indices into the compact joint packet. Width is the radius in metres.
const bones=[
  [0,7,.028],[0,1,.021],[1,2,.021],[2,3,.017],[0,4,.021],[4,5,.021],[5,6,.017],
  [8,11,.023],[8,9,.017],[9,10,.014],[11,12,.017],[12,13,.014]
];
const segments=bones.length+2;
const capacity=6*PLAN_STEPS*segments;

// Extrude round-ended links toward the camera. The full set of up to 114
// articulated poses takes a single transparent draw, without extra lights,
// shadow passes, meshes per joint or changes to the head camera image.
function makeMesh(){
  const geo=new T.InstancedBufferGeometry();
  geo.setIndex([0,1,2,0,2,3]);
  geo.setAttribute('position',new T.Float32BufferAttribute([-1,-1,0,1,-1,0,1,1,0,-1,1,0],3));
  for(const name of ['startBone','endBone']){
    geo.setAttribute(name,new T.InstancedBufferAttribute(new Float32Array(capacity*4),4).setUsage(T.DynamicDrawUsage));
  }
  const material=new T.ShaderMaterial({
    transparent:true,depthWrite:false,depthTest:true,toneMapped:false,
    vertexShader:`
      attribute vec4 startBone;
      attribute vec4 endBone;
      varying vec4 ink;
      varying vec3 shape;
      void main(){
        vec3 a=(modelViewMatrix*vec4(startBone.xyz,1.)).xyz;
        vec3 b=(modelViewMatrix*vec4(endBone.xyz,1.)).xyz;
        vec2 v=b.xy-a.xy;
        float size=length(v);
        vec2 u=size>0.00001?v/size:vec2(1.,0.);
        float r=max(abs(startBone.w),-.00092*(a.z+b.z));
        vec3 centre=mix(a,b,position.x*.5+.5);
        centre.xy+=r*(u*position.x+vec2(-u.y,u.x)*position.y);
        shape=vec3((size*.5/r+1.)*position.x,position.y,size*.5/r);
        ink=vec4(startBone.w>0.?vec3(1.,.35,.41):vec3(.24,.82,1.),endBone.w);
        gl_Position=projectionMatrix*vec4(centre,1.);
      }`,
    fragmentShader:`
      varying vec4 ink;
      varying vec3 shape;
      void main(){
        vec2 offset=vec2(max(0.,abs(shape.x)-shape.z),shape.y);
        float edge=1.-smoothstep(.36,1.,dot(offset,offset));
        gl_FragColor=vec4(ink.rgb,ink.a*edge);
      }`
  });
  const mesh=new T.Mesh(geo,material);
  mesh.name='Full pose plan';mesh.renderOrder=6;mesh.frustumCulled=false;mesh.visible=false;
  return mesh;
}
export function buildPlanTrail(root,layer){
  const mesh=makeMesh();
  mesh.layers.set(layer);root.add(mesh);
  const geo=mesh.geometry,A=geo.attributes.startBone,B=geo.attributes.endBone;
  const a=A.array,b=B.array;
  let last=null,offset=0;
  function line(x,y,z,u,v,w,r,alpha){
    const n=offset;offset+=4;
    a[n]=x;a[n+1]=y;a[n+2]=z;a[n+3]=r;
    b[n]=u;b[n+1]=v;b[n+2]=w;b[n+3]=alpha;
  }
  return frame=>{
    const q=frame?.posePlan;
    if(!q){last=null;mesh.visible=false;return}
    if(q===last)return;
    last=q;
    const count=q.length/(PLAN_STRIDE*PLAN_STEPS);
    mesh.visible=false;offset=0;
    if(!Number.isInteger(count)||count<2||count>6)return;
    // Paint the distant, faint references first. Accent five silhouettes
    // through the continuous trail to separate the overlapping limbs.
    for(let t=PLAN_STEPS-1;t>=0;t--){
      const fade=1-.73*t/(PLAN_STEPS-1);
      const accent=t%4===2,opacity=(accent?.72:.125)*fade;
      for(let i=0;i<count;i++){
        const n=(t*count+i)*PLAN_STRIDE;
        if(!(q[n+2]>0)||frame.recovery?.[i])continue;
        const side=(i%2?-1:1)*(accent?1.14:.77);
        for(let l=0;l<bones.length;l++){
          const e=bones[l],j=n+e[0]*3,k=n+e[1]*3;
          line(q[j],q[j+1],q[j+2],q[k],q[k+1],q[k+2],side*e[2],opacity);
        }
        // The G1 head is rigid. Continue the measured trunk through the
        // midpoint of the shoulders, preserving the reference lean.
        const x=(q[n+24]+q[n+33])*.5,y=(q[n+25]+q[n+34])*.5,z=(q[n+26]+q[n+35])*.5;
        const j=n+21,dx=x-q[j],dy=y-q[j+1],dz=z-q[j+2];
        const r=.18/Math.max(.01,Math.sqrt(dx*dx+dy*dy+dz*dz));
        const hx=x+r*dx,hy=y+r*dy,hz=z+r*dz;
        line(q[j],q[j+1],q[j+2],hx,hy,hz,.024*side,opacity);
        line(hx,hy,hz,hx,hy,hz,.077*side,opacity*.9);
      }
    }
    geo.instanceCount=offset/4;
    if(!offset)return;
    for(const attr of [A,B]){
      attr.clearUpdateRanges();attr.addUpdateRange(0,offset);attr.needsUpdate=true;
    }
    mesh.visible=true;
  };
}
