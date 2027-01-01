// Pitch coordinates use Z up. MuJoCo stops the ball on the compliant faces
// in engine._pitch. The web mesh takes its load from the measured penetration
// of that sphere, never from a goal event or a timer that changes the shot.
import {BufferAttribute,BufferGeometry,DoubleSide,DynamicDrawUsage,Mesh,MeshBasicMaterial,Sphere,Vector3} from 'three';

const front=7.50,depth=.85,back=front+depth,post=1.5,bar=1.85,foot=.021,radius=.11;
const {abs,max,min,sin,PI}=Math;

function cord(){
  // Filter in cord space. The physical grid is the UV lattice, so the yarn
  // and knots stretch along the same sloping triangles as the membrane.
  const mat=new MeshBasicMaterial({color:0xe9f1ed,side:DoubleSide,transparent:true,depthWrite:false});
  mat.forceSinglePass=true;
  mat.onBeforeCompile=shader=>{
    shader.vertexShader='varying vec2 cell;\n'+shader.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      cell=uv;
    `);
    shader.fragmentShader='varying vec2 cell;\n'+shader.fragmentShader.replace('#include <color_fragment>',`
      #include <color_fragment>
      vec2 d=abs(fract(cell+.5)-.5);
      vec2 w=max(fwidth(cell),vec2(.001));
      vec2 strand=1.-smoothstep(vec2(.0),vec2(.047)+.76*w,d);
      // Alternate the upper strand at each crossing. Blend to coverage when
      // individual cells are sub-pixel, avoiding flashes during an orbit.
      float knot=1.-smoothstep(.018,.070+.39*min(w.x,w.y),length(d));
      float warp=mod(floor(cell.x+.5)+floor(cell.y+.5),2.);
      float coverage=max(max(strand.x,strand.y),knot);
      vec2 fade=smoothstep(vec2(.33),vec2(.97),w);
      strand=mix(strand,vec2(.055),fade);
      float weave=mix(strand.x,strand.y,warp);
      float alpha=mix(coverage,max(strand.x,strand.y),max(fade.x,fade.y));
      diffuseColor.rgb*=.82+.18*weave+.06*knot;
      diffuseColor.a*=.91*alpha;
    `);
  };
  return mat;
}

export function makeNet(side){
  const xyz=[],uv=[],triangles=[],panels=[];
  // Each face is pinned around its frame. The interior degrees of freedom
  // are transverse displacement and velocity at approximately 10 cm knots.
  function panel(cols,rows,axis,normal,point){
    const base=xyz.length/3,step=cols+1;
    const free=[];
    for(let j=0;j<=rows;j++)for(let i=0;i<=cols;i++){
      const index=base+j*step+i;
      xyz.push(...point(i/cols,j/rows));uv.push(i,j);
      if(i&&j&&i<cols&&j<rows)free.push(index);
      if(i&&j)triangles.push(index-step-1,index-step,index,index-step-1,index,index-1);
    }
    panels.push({free,step,axis,normal,awake:false});
  }
  const sag=(u,v)=>sin(PI*u)*sin(PI*v);
  panel(30,19,0,side,(u,v)=>[side*(back+.034*sag(u,v)),post*(2*u-1),foot+(bar-foot)*v]);
  for(const edge of [-1,1])
    panel(9,19,1,edge,(u,v)=>[side*(front+depth*u),edge*(post+.02*sag(u,v)),foot+(bar-foot)*v]);
  panel(30,9,2,1,(u,v)=>[side*(front+depth*v),post*(2*u-1),bar-.042*sag(u,v)]);

  const geo=new BufferGeometry(),rest=Float32Array.from(xyz);
  const positions=new BufferAttribute(rest.slice(),3).setUsage(DynamicDrawUsage);
  geo.setAttribute('position',positions);
  geo.setAttribute('uv',new BufferAttribute(Float32Array.from(uv),2));
  geo.setIndex(triangles);
  geo.boundingSphere=new Sphere(new Vector3(side*(front+depth/2),0,bar/2),2.25);
  const mesh=new Mesh(geo,cord());
  mesh.name=side>0?'Blue goal net':'Red goal net';
  const n=rest.length/3,deflection=new Float32Array(n),velocity=new Float32Array(n);
  let lastTime,previousPlay,active=false;
  function reset(){
    if(!active)return;
    active=false;
    for(const p of panels)p.awake=false;
    positions.array.set(rest);positions.needsUpdate=true;
    deflection.fill(0);velocity.fill(0);
  }
  function frame(t,play,ball,placing=false){
    if(!ball||!Number.isFinite(t))return;
    const dt=t-lastTime,cut=previousPlay!==play||dt<0||dt>.25||placing;
    lastTime=t;previousPlay=play;
    if(cut){reset();return}
    if(!(dt>0))return;
    const x=side*ball.x,y=abs(ball.y),z=ball.z;
    const near=x>=front-radius&&x<back+.84&&y<=post+.15&&z<=bar+.15;
    if(!active&&!near)return;
    const steps=Math.ceil(dt*180),h=dt/steps;
    let updated=false;active=false;
    for(const p of panels){
      const {axis,normal,free,step}=p;
      const depthIn=axis===0?x+radius-back:axis===1?normal*ball.y+radius-post:z+radius-bar;
      const loaded=near&&depthIn>0&&
        (axis===0?y<post&&z<bar:axis===1?y<post+.07&&z<bar&&x>=front:z<bar+.07&&y<post&&x>=front);
      if(!p.awake&&!loaded)continue;
      updated=true;
      // Discretized damped wave equation. At dt <= 1/180 and spacing of
      // 0.095 m, a wave moving at 6 m/s stays below the 2D stability limit.
      let peak=0;
      for(let k=0;k<steps;k++){
        for(const i of free){
          const d=deflection[i],v=velocity[i];
          const laplacian=deflection[i-1]+deflection[i+1]+deflection[i-step]+deflection[i+step]-4*d;
          velocity[i]=v+h*(3600*laplacian-38*d-10*v);
        }
        for(const i of free){
          let d=deflection[i]+velocity[i]*h;
          if(loaded){
            // Enforce a local soft pocket around the actual point of contact.
            // Keep the ball inside the cloth as the solver winds it back out.
            const j=i*3;
            const a=axis===0?rest[j+1]-ball.y:rest[j]-ball.x;
            const b=axis===2?rest[j+1]-ball.y:rest[j+2]-ball.z;
            const r2=a*a+b*b;
            if(r2<.34){
              const load=min(.78,depthIn);
              const target=load*max(0,1-r2/(.058+.36*load))**2;
              if(target>d&&target>0){
                velocity[i]=max(0,min(5,(target-deflection[i])/h));
                d=target;
              }
            }
          }
          deflection[i]=d;
          peak=max(peak,abs(d),abs(velocity[i])*.01);
        }
      }
      p.awake=loaded||peak>.0003;active=active||p.awake;
      for(const i of free){
        if(!p.awake)velocity[i]=deflection[i]=0;
        const j=3*i+axis;
        positions.array[j]=rest[j]+normal*deflection[i];
      }
    }
    if(updated)positions.needsUpdate=true;
  }
  return {mesh,side,net:true,frame};
}
