import {RenderBudget} from './resolution.js';
import {makeContacts,placeContacts,bakePark} from './lighting.js';
import {finishMoon} from './moonFinish.js';
import {finishPitch} from './pitchFinish.js';
import {makeNet} from './net.js';
import {buildPitchDetails} from './pitchDetails.js';
import {Props} from './props.js';
import {BallControl,HeadCameras} from './cameras.js';
import {finishRobots} from './finishes.js';
import {buildSpectators} from './spectators.js';
import * as T from 'three';
import {buildThrusters} from './thrusters.js';
import {buildMoon} from './moon.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {Line2} from 'three/addons/lines/Line2.js';
import {LineMaterial} from 'three/addons/lines/LineMaterial.js';
import {LineGeometry} from 'three/addons/lines/LineGeometry.js';

const v=(x=0,y=0,z=0)=>new T.Vector3(x,y,z);
const clamp=T.MathUtils.clamp;
const mix=T.MathUtils.lerp;
const PI=Math.PI;
const small=()=>innerWidth<740 || innerHeight<500;

// Always start warming after the first paint. A timeout keeps preparation
// moving on browsers with no idle periods while the physics worker starts.
function background(task){
  requestAnimationFrame(()=>window.requestIdleCallback?
    requestIdleCallback(task,{timeout:180}):setTimeout(task,1));
}

// Batch identical rigid primitives across the lineup. The GLB has 73
// primitives per robot. Both colors share most links, but the ankle, torso
// and shoulder geometries carry team-specific vertex colors. Reuse the exact
// geometry and keep a transform anchor for every joint. Camera, pick, pack
// and overlay code continue to address the original simulator body numbers.
export function robotDraws(root,bodies){
  const groups=[];
  for(let link=0;link<30;link++){
    const sides=[1+link,31+link].map(id=>{
      const parts=[];
      const original=bodies[id];
      original.traverse(o=>{if(o.isMesh)parts.push(o)});
      // The GLB exporter bakes every vertex in the link's local frame.
      // Discard the separate draws before compileAsync warms both venues.
      const anchor=new T.Object3D().copy(original,false);
      anchor.matrixAutoUpdate=false;
      original.parent.add(anchor);original.removeFromParent();
      bodies[id]=anchor;
      return parts;
    });
    const shared=sides[0].length===sides[1].length&&sides[0].every((o,i)=>
      o.geometry===sides[1][i].geometry&&o.material===sides[1][i].material);
    for(let side=0;side<(shared?1:2);side++){
      const step=shared?1:2;
      const transforms=new T.InstancedBufferAttribute(new Float32Array(16*6/step),16);
      transforms.setUsage(T.DynamicDrawUsage);
      const parts=sides[side].map(source=>{
        const mesh=new T.InstancedMesh(source.geometry,source.material,6/step);
        mesh.name=source.name+' · squad';
        mesh.instanceMatrix=transforms;
        mesh.castShadow=source.castShadow;mesh.receiveShadow=source.receiveShadow;
        // Move with the formation. The broadcast camera fits all players.
        mesh.frustumCulled=false;
        root.add(mesh);
        return mesh;
      });
      groups.push({link,side,step,parts,transforms});
    }
  }
  return ids=>{
    for(const id of ids)for(let j=0;j<30;j++)bodies[id+j].updateMatrix();
    for(const {link,side,step,parts,transforms} of groups){
      let count=0;
      for(let i=side;i<ids.length;i+=step){
        const body=bodies[ids[i]+link];
        body.matrix.toArray(transforms.array,16*count++);
      }
      transforms.needsUpdate=true;
      for(const mesh of parts)mesh.count=count;
    }
  };
}

export class Ground{
  constructor(canvas,{antialias=true}={}){
    this.mobile=small()||(navigator.maxTouchPoints>0&&Math.min(innerWidth,innerHeight)<1024);
    this.budget=new RenderBudget();this.shadowTime=0;
    const r=this.renderer=new T.WebGLRenderer({canvas,antialias,alpha:false,powerPreference:this.mobile?'default':'high-performance'});
    // Safari may reclaim GPU resources while another tab is being suspended.
    // Three.js rebuilds programs and buffers. Refill the cached images as well.
    this.contextLost=false;
    canvas.addEventListener('webglcontextlost',e=>{
      e.preventDefault();this.contextLost=true;
    });
    canvas.addEventListener('webglcontextrestored',()=>{
      this.contextLost=false;
      r.shadowMap.needsUpdate=true;
      this.headsets.previous=-1;
      this.idle=0;
      this.cut=true;
      if(this.root)this.queueViews();
    });
    r.localClippingEnabled=true;
    this.treePlane=new T.Plane(v(0,0,-1),6.4);
    r.shadowMap.enabled=true;r.shadowMap.type=T.PCFShadowMap;
    r.shadowMap.autoUpdate=!this.mobile;
    const s=this.world=new T.Scene();
    s.background=new T.Color(0xb5d5df);s.fog=new T.FogExp2(0xc6d8e0,.022);
    this.camera=new T.PerspectiveCamera(44,1,.06,115);
    s.add(new T.HemisphereLight(0xe2efff,0xb2cc99,1.44));
    const sun=new T.DirectionalLight(0xffebcf,2.69);
    sun.position.set(-4.5,9,5.8);sun.castShadow=true;
    sun.shadow.mapSize.setScalar(this.mobile?1024:2048);
    Object.assign(sun.shadow.camera,{left:-10.5,right:10.5,top:9.4,bottom:-9.4,near:.1,far:28});
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.normalBias=.005;sun.shadow.bias=-.00012;sun.shadow.radius=this.mobile?1.25:2.2;
    s.add(sun);
    const fill=new T.DirectionalLight(0xcadfff,.64);fill.position.set(3,2,-4);s.add(fill);
    this.parkLights=[...s.children];
    this.parkSky=s.background;this.parkFog=s.fog;
    this.space=new T.Color(0x030610);
    this.bodies=[];this.quat=new T.Quaternion();
    this.playerIds=[1,31];this.extraContacts=[];
    this.perception=this.targets=false;
    this.view='follow';this.overlay=false;this.lines=[];this.lastPlay=-1;
    this.pitch=.48;this.yaw=.03;this.distance=9;this.target=v(0,.6,0);
    this.offset=0;this.tilt=0;this.zoom=1;this.drag=null;
    this.ballControl=new BallControl(this,canvas);
    this.headsets=new HeadCameras();
    canvas.addEventListener('pointerdown',e=>{
      if(!e.isPrimary||this.ballControl.preview)return;
      canvas.setPointerCapture(e.pointerId);
      this.drag=[e.clientX,e.clientY,this.offset,this.tilt];
    });
    canvas.addEventListener('pointermove',e=>{
      if(!this.drag)return;
      const [x,y,az,el]=this.drag;
      this.offset=az-(e.clientX-x)*.006;
      this.tilt=clamp(el+(e.clientY-y)*.004,-.7,1.1);
    });
    canvas.addEventListener('lostpointercapture',()=>this.drag=null);
    canvas.addEventListener('wheel',e=>{
      e.preventDefault();if(this.ballControl.preview)return;this.zoom=clamp(this.zoom*Math.exp(e.deltaY*.001),.65,1.6);
    },{passive:false});
    canvas.addEventListener('dblclick',()=>this.setView(this.view));
    this.resize();window.addEventListener('resize',()=>this.resize());
  }
  resize(){
    const w=innerWidth,h=innerHeight;
    const budget=this.mobile?620000:2640000;
    const ratio=Math.min(devicePixelRatio,this.mobile?1.32:1.55,Math.sqrt(budget/(w*h)));
    this.pixelRatio=ratio;
    this.renderer.setDrawingBufferSize(w,h,ratio*this.budget.scale);
    this.camera.aspect=w/h;this.camera.updateProjectionMatrix();
    this.lines.forEach(l=>l.material.resolution.set(w,h));
    this.cut=true;
  }
  adapt(dt,clock){
    if(!this.mobile)return;
    const previous=this.budget.scale,scale=this.budget.sample(dt,clock,this.playbackSpeed);
    // A buffer resize must not signal a cut to the camera interpolator.
    if(scale!==previous)this.renderer.setDrawingBufferSize(innerWidth,innerHeight,this.pixelRatio*scale);
  }
  async load(bytes){
    const {scene}=await new GLTFLoader().parseAsync(bytes,'');
    this.world.add(scene);
    this.root=scene.getObjectByName('Match');
    scene.traverse(o=>{
      if(o.userData.body)this.bodies[o.userData.body]=o;
      if(!o.isMesh)return;
      o.receiveShadow=true;
      const name=o.parent.name+' '+o.name;
      o.castShadow=!/hills|grass|park|foliage|trunks|nets/i.test(name);
      if(o.material.map)o.material.map.anisotropy=Math.min(this.mobile?2:8,this.renderer.capabilities.getMaxAnisotropy());
      if(/foliage|hill/i.test(name))o.receiveShadow=false;
      if(/foliage|trunks/i.test(name)){
        o.material=o.material.clone();o.material.clippingPlanes=[this.treePlane];
      }
    });
    if(!this.root||this.bodies.length!==62)throw Error('Incomplete stadium geometry');
    finishPitch(this);
    bakePark(scene,this.parkLights);
    this.setFinish=finishRobots(this.bodies,this.renderer);
    this.crowd=buildSpectators(this.bodies,this.mobile);this.world.add(this.crowd.group);
    this.robotDraws=robotDraws(this.root,this.bodies);
    this.thrusters=buildThrusters(this.bodies);
    this.park=this.root.getObjectByName('Park').children.filter(o=>!['goals','nets'].includes(o.name));
    // Each GLB mesh contains both ends. Split their indices once so a near
    // net can be faded independently when the end-on camera looks through it.
    this.goals=[];
    this.nets=[makeNet(-1),makeNet(1)];
    for(const net of this.nets){this.root.add(net.mesh);this.goals.push(net)}
    {
      const goal=this.root.getObjectByName('goals');
      for(const source of goal.isMesh?[goal]:[...goal.children]){
        const geo=source.geometry;
        const pos=geo.attributes.position,idx=geo.index;
        const ends=[[],[]];
        for(let j=0;j<(idx?.count??pos.count);j+=3){
          const a=idx?idx.getX(j):j;
          ends[+(pos.getX(a)>0)].push(a,idx?idx.getX(j+1):j+1,idx?idx.getX(j+2):j+2);
        }
        for(const [i,indices] of ends.entries()){
          const half=new T.BufferGeometry();
          for(const [name,attr] of Object.entries(geo.attributes))half.setAttribute(name,attr);
          half.setIndex(indices);
          const mesh=new T.Mesh(half,source.material.clone());
          mesh.castShadow=source.castShadow;mesh.receiveShadow=source.receiveShadow;
          this.goals.push({mesh,side:i*2-1,net:false});
          source.parent.add(mesh);
        }
        source.visible=false;
      }
    }
    this.guides=new T.Group();this.root.add(this.guides);this.guides.visible=false;
    for(let i=0;i<11;i++){
      const g=new LineGeometry();
      g.setPositions(new Float32Array(25*3));
      const mat=new LineMaterial({color:0xf5fba9,linewidth:2,transparent:true,opacity:.94,depthTest:false,depthWrite:false,dashed:i>7,dashSize:.14,gapSize:.09});
      mat.resolution.set(innerWidth,innerHeight);
      const line=new Line2(g,mat);line.frustumCulled=false;line.renderOrder=8;this.guides.add(line);this.lines.push(line);
    }
    // A short dart shows the live attacker's intended direction. It is
    // distinct from the defender's hypothetical ball trajectories.
    const shape=new T.Shape();
    shape.moveTo(0,-.012);shape.lineTo(.71,-.012);shape.lineTo(.64,-.075);
    shape.lineTo(1,0);shape.lineTo(.64,.075);shape.lineTo(.71,.012);shape.lineTo(0,.012);
    shape.closePath();
    const material=new T.MeshBasicMaterial({color:0xe2ff9d,side:T.DoubleSide,
      transparent:true,opacity:.96,depthTest:false,depthWrite:false});
    this.shotArrow=new T.Mesh(new T.ShapeGeometry(shape),material);
    this.shotArrow.renderOrder=15;this.shotArrow.visible=false;this.guides.add(this.shotArrow);
    this.contacts=makeContacts(this.root);
    this.details=buildPitchDetails(this);
    this.props=new Props(this.world);
  }
  setScenery(name){
    if(!this.preparing){
      this.preparing=true;
      this.queueViews();
    }
    const lunar=this.lunar=name==='moon';
    this.setFinish?.(lunar);
    if(lunar&&!this.moon){
      this.moon=buildMoon(this.mobile);
      finishMoon(this.moon,this.renderer,this.mobile);
      this.world.add(this.moon.group);
    }
    if(this.moon)this.moon.group.visible=lunar;
    for(const o of [...this.park,...this.parkLights])o.visible=!lunar;
    this.world.fog=lunar?null:this.parkFog;
    this.world.background=lunar?this.space:this.parkSky;
    this.camera.far=lunar?310:115;
    this.cut=true;
  }
  queueViews(){
    // Give the first frame priority on mobile. Safari can also lose the
    // context during startup. Coalesce warmups after a context restoration.
    clearTimeout(this.warmTimer);
    this.warmTimer=setTimeout(()=>background(()=>{
      if(this.contextLost)return;
      try{this.prepareViews()}catch(e){
        if(!this.renderer.getContext().isContextLost())throw e;
      }
    }),this.mobile?1300:0);
  }
  prepareViews(){
    // Temporarily select the other lights and fog. The renderer reads these
    // synchronously when it queues programs. Never hold UI state across await.
    const warm=task=>{
      const {lunar,cut}=this;
      try{
        this.setScenery(lunar?'park':'moon');
        return task();
      }finally{
        this.setScenery(lunar?'moon':'park');
        this.cut=cut;
      }
    };
    const r=this.renderer;
    if(this.mobile)this.headsets.prepare(r);
    const maps=new Set();
    const programs=warm(()=>{
      // Queue lighting programs for the screen. A render target would compile
      // a second linear-output variant of every material and stall live play.
      this.world.traverseVisible(o=>{
        const map=o.material?.map;
        if(map?.image)maps.add(map);
      });
      return r.compileAsync(this.world,this.camera);
    });
    // Prime image uploads separately so the playing surface is already in
    // GPU memory at the first switch. Leave the active framebuffer untouched.
    const upload=()=>{
      if(this.contextLost)return;
      const map=maps.values().next().value;
      if(!map){this.prepared=true;return}
      maps.delete(map);
      r.initTexture(map);
      background(upload);
    };
    programs.then(()=>background(upload)).catch(e=>console.warn('Background shader preparation skipped',e));
  }
  setView(view){this.view=view;this.offset=this.tilt=0;this.zoom=1;this.cut=true}
  plan(plan){
    if(!this.guides)return;
    this.guides.visible=Boolean(plan&&this.overlay);
    if(!this.guides.visible||this.lastPlan===plan)return;
    this.lastPlan=plan;
    const routeColor=plan.defender===0?0xff334e:0x38f5fc;
    const candidateColor=plan.defender===0?0xffcad2:0xc6eaff;
    this.lines.forEach((l,i)=>{
      const paths=i<7?plan.routes[i]:plan.ball_paths[i-7];
      const selected=plan.index===i;
      const points=paths.flatMap(p=>[p[0],p[1],p.length===3?Math.max(.05,p[2]):.035]);
      const attrs=l.geometry.attributes;
      const ends=attrs.instanceStart.data.array;
      for(let k=0;k<24;k++) for(let j=0;j<6;j++) ends[k*6+j]=points[3*k+j];
      attrs.instanceStart.data.needsUpdate=true;
      l.computeLineDistances();
      l.material.color.setHex(i>=7?0xffed75:selected?routeColor:candidateColor);
      l.material.opacity=selected||i===7?1:i>7?.76:.56;
      l.material.linewidth=selected?4.5:i===7?3.5:i>=8?2.3:1.6;
      l.renderOrder=selected?12:i===7?11:8;
    });
  }
  // The match keeps its original body layout, including ball 61. Teammates
  // follow as whole 30-body rigs, alternating Red and Blue. Reuse the lead
  // player's geometry, finishes and shaders, but never its pose or jet state.
  setPlayerCount(count){
    const ids=this.playerIds;
    while(ids.length>count){
      const start=ids.pop();
      for(let j=0;j<30;j++)this.bodies[start+j].visible=false;
      for(const [,mark] of this.contacts.splice(-2))mark.visible=false;
    }
    while(ids.length<count){
      const i=ids.length,start=62+(i-2)*30,source=1+30*(i%2);
      if(!this.bodies[start]){
        for(let j=0;j<30;j++){
          const original=this.bodies[source+j],body=original.clone(true);
          body.userData.body=start+j;
          body.name=original.name+' · '+(1+Math.floor(i/2));
          original.parent.add(body);this.bodies[start+j]=body;
        }
        this.thrusters.add(this.bodies[start+15]);
        this.extraContacts[i]=[6,12].map(offset=>{
          const shadow=this.contacts[0][1].clone();
          shadow.material=shadow.material.clone();
          this.root.add(shadow);
          return [start+offset,shadow];
        });
      }
      for(let j=0;j<30;j++)this.bodies[start+j].visible=true;
      this.contacts.push(...this.extraContacts[i]);
      ids.push(start);
    }
    this.cut=true;
  }
  pose(a,b,t){
    const qa=this.quat;
    const count=2+clamp(Math.floor((a.length/7-62)/30),0,4);
    if(this.playerIds.length!==count)this.setPlayerCount(count);
    // A new kickoff can arrive before the last image of the old lineup.
    if(a.length!==b.length){b=a;t=0}
    const end=62+(count-2)*30;
    for(let i=1;i<end;i++){
      const j=i*7,body=this.bodies[i];
      body.position.set(mix(a[j],b[j],t),mix(a[j+1],b[j+1],t),mix(a[j+2],b[j+2],t));
      body.quaternion.set(a[j+4],a[j+5],a[j+6],a[j+3]).normalize();
      if(t>0)body.quaternion.slerp(qa.set(b[j+4],b[j+5],b[j+6],b[j+3]).normalize(),t);
    }
  }
  render(dt,play=0,packet,paused=false){
    if(!this.root||this.contextLost)return;
    const feeds=this.headsets.mask();
    const changed=this.cut||feeds!==this.feeds||this.packet!==packet||this.guides.visible!==this.pathState||
      this.drag||this.zoom!==this.lastZoom||this.ballControl.preview||this.previewing;
    this.pathState=this.guides.visible;this.feeds=feeds;this.lastZoom=this.zoom;
    this.previewing=!!this.ballControl.preview;this.packet=packet;
    // Allow camera easing to settle. Periodic refresh handles a late texture
    // decode, while controls, pose packets and pointer drags redraw at once.
    if((paused||!packet)&&!changed){
      this.idle+=dt;
      if(this.idle>1.25&&this.idle<2.25)return;
      if(this.idle>=2.25)this.idle=1.25;
    }else this.idle=0;
    if(!paused&&packet)this.adapt(dt,packet.t);
    if(this.ballControl.preview)this.bodies[61].position.copy(this.ballControl.preview);
    placeContacts(this.contacts,this.bodies);
    const pts=[1,31,61].map(i=>this.bodies[i].position),ball=pts[2];
    for(let i=2;i<this.playerIds.length;i++)pts.push(this.bodies[this.playerIds[i]].position);
    this.props.frame(packet?.props,dt);
    for(const net of this.nets)net.frame(packet?.t,play,ball,this.previewing);
    const targetShot=packet?.shotTarget;
    this.shotArrow.visible=!!(this.guides.visible&&targetShot);
    if(this.shotArrow.visible){
      const dx=targetShot[0]-ball.x,dy=targetShot[1]-ball.y;
      const d=Math.hypot(dx,dy);
      if(d<.25)this.shotArrow.visible=false;
      else{
        this.shotArrow.position.set(ball.x+.14*dx/d,ball.y+.14*dy/d,.066);
        this.shotArrow.scale.x=Math.min(d-.14,1.5);
        this.shotArrow.rotation.z=Math.atan2(dy,dx);
      }
    }
    const aspect=this.camera.aspect,portrait=aspect<.89,wide=this.view==='wide',top=this.view==='overhead';
    const mid=(k)=>(Math.max(...pts.map(p=>p[k]))+Math.min(...pts.map(p=>p[k])))*.5;
    const cx=wide?0:mid('x')*.74+ball.x*.26, cy=wide?0:mid('y')*.74+ball.y*.26;
    const horizon=this.lunar&&!top, angle=portrait?-1.13:0;
    const target=v(cx,horizon?(wide?.5:.77):wide?.18:top?.3:.64,-cy);
    // A side-on share link separates the steps. In-game toggles leave the
    // normal broadcast angle and manual orbit untouched.
    const side=this.sidePlan&&(this.showTrails||this.fullPlan)&&!wide&&!top;
    const yaw=(side?(portrait?-.48:0):horizon?angle:portrait?-PI/2:wide?0:-.18*Math.tanh(cx*.4))+this.offset;
    const level=side?.24:horizon?(wide?(portrait?.235:.137):portrait?.226:.082):top?1.48:wide?(portrait?1.06:.84):portrait?.79:.43;
    // For the close practice formations open side-on so the ball stays
    // visible under the raised shoe. Ease back to normal follow after release.
    const at=packet?.t??0;
    const close=this.soleOpening&&!wide&&!top&&play===0?clamp((3.2-at)/1.8,0,1):0;
    const focus=close*close*(3-2*close);
    const pitch=clamp(mix(level,.19,focus)+this.tilt,horizon?.04:.16,1.553);
    const cut=this.cut||this.lastPlay!==play;
    this.lastPlay=play;this.cut=false;
    const ease=cut?1:1-Math.exp(-dt*6.5);
    if((!this.ballControl.preview&&!this.ballControl.live)||cut){
      this.target.lerp(target,ease);
      this.pitch=mix(this.pitch,pitch,ease);this.yaw=mix(this.yaw,mix(yaw,this.offset+.10,focus),ease);
      const cp=Math.cos(this.pitch), sp=Math.sin(this.pitch),sy=Math.sin(this.yaw),ca=Math.cos(this.yaw);
      const back=v(cp*sy,sp,cp*ca),right=v(ca,0,-sy),up=v(-sp*sy,cp,-sp*ca);
      const fov=horizon?(portrait?68:wide?56:51):portrait?56:innerHeight<500?52:43;
      const tan=Math.tan(fov*PI/360);
      const full=wide?[-8.55,8.55].flatMap(x=>[-5.55,5.55].map(y=>v(x,y,0))):pts;
      let fit=top?7.4:portrait?4.1:3.75;
      for(const [i,p] of full.entries()) for(const h of [0,wide?1.65:i===2?p.z+.19:1.72]){
        const delta=v(p.x,h,-p.y).sub(this.target),z=delta.dot(back);
        const pad=wide?.06:i===2?.18:.39;
        fit=Math.max(fit,z+(Math.abs(delta.dot(right))+pad)/(tan*aspect*(wide?.94:.86)),
          z+(Math.abs(delta.dot(up))+.12)/(tan*(innerHeight<500?.58:portrait?.68:.74)));
      }
      this.distance=mix(this.distance,fit,cut?1:1-Math.exp(-dt*(fit>this.distance?13:3.4)));
      const distance=this.distance*this.zoom;
      // Keep the eye in front of perimeter trees, widening the lens when following the far rail.
      const limit=!this.lunar&&back.z>.5?(13.6-this.target.z)/back.z:Infinity;
      const actual=Math.max(2.4,Math.min(distance,limit));
      this.camera.fov=Math.atan(tan*distance/actual)*360/PI;
      this.camera.updateProjectionMatrix();
      // Remove only park vegetation between the lens and the playing area.
      this.treePlane.normal.set(-sy,0,-ca);
      this.treePlane.constant=1.2;
      this.camera.position.copy(this.target).addScaledVector(back,actual);
      this.camera.lookAt(this.target);
    }
    for(const {mesh,side,net} of this.goals){
      const fade=this.lunar&&this.camera.position.x*side>7.44&&this.pitch<.5;
      const mat=mesh.material;
      if(net){mat.opacity=fade?.12:1;continue}
      if(mat.transparent!==fade){
        mat.transparent=fade;mat.depthWrite=!fade;mat.opacity=fade?.21:1;mat.needsUpdate=true;
      }
    }
    if(this.lunar)this.moon.frame(this.camera,portrait,angle,packet?.t??0);
    this.thrusters.frame(this.lunar?packet:null);
    const world=pts.map(p=>v(p.x,p.z,-p.y));
    // Spectators react to the nearest opponent pair, including supporting runs.
    const players=world.slice(0,2);
    for(let i=2;i<this.playerIds.length;i++){
      const runner=world[i+1];
      if(runner.distanceToSquared(world[2])<players[i%2].distanceToSquared(world[2]))players[i%2]=runner;
    }
    this.crowd.frame({dt,time:packet?.t??0,play,score:packet?.score??[0,0],lunar:this.lunar,portrait,camera:this.camera,players,ball:world[2]});
    if(this.mobile){
      this.shadowTime+=dt;
      // Keep the foot and ball contact decals at display cadence. Update the
      // directional light atlas at up to 30 Hz and immediately after a cut.
      // When the match itself lags, halve shadow work until it recovers.
      const period=this.budget.slow?1/15:1/30;
      if(cut||paused||this.shadowTime>=period-1e-4){
        this.renderer.shadowMap.needsUpdate=true;this.shadowTime=0;
      }
    }
    this.details.frame(packet);
    this.robotDraws(this.playerIds);
    this.renderer.render(this.world,this.camera);
    if(packet){
      this.headsets.render(this,dt,cut||paused||this.previewing);
      this.ballControl.frame();
      passPath(packet,this.camera);
    }
  }
}

// Project the requested lane while lining up and the measured endpoints on
// reception. The line is a pitch annotation, never a ball trajectory command.
function passPath({squad,t},camera){
  const svg=document.getElementById('passPath');
  const order=squad?.pass,rec=order?.phase==='flight'?null:squad?.recent,p=rec||order;
  const a=rec?.origin??order?.start,b=rec?.destination??order?.aim;
  if(!a||!b){if(svg.style.display!=='none')svg.style.display='none';return}
  const project=([x,y])=>v(x,.045,-y).project(camera);
  const A=project(a),B=project(b);
  if(Math.abs(A.z)>1||Math.abs(B.z)>1){svg.style.display='none';return}
  const x=(B.x+1)*innerWidth*.5,y=(1-B.y)*innerHeight*.5;
  const path=svg.firstElementChild,ring=svg.lastElementChild;
  path.setAttribute('d','M'+(A.x+1)*innerWidth*.5+' '+(1-A.y)*innerHeight*.5+'L'+x+' '+y);
  path.setAttribute('stroke-dasharray',rec?'none':order.phase==='flight'?'9 6':'3 7');
  ring.setAttribute('cx',x);ring.setAttribute('cy',y);
  svg.style.color=p.from%2?'#93d8ff':'#ff969d';
  svg.style.opacity=rec?Math.min(.94,Math.max(0,(1.5-(t-rec.t))*1.28)):order.phase==='flight'?.95:.62;
  svg.style.display='block';
}
