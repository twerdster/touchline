import {PerspectiveCamera,Vector3,Raycaster,Plane} from 'three';

// Torso-local mount at the front of the visor. The rigid head has no independent
// neck actuator. Read its actual transform including roll, never aim at the ball.
const lens=new Vector3(.092,0,.443);
export class HeadCameras {
  constructor(){
    this.views=['orange','blue'].map((name,i)=>({
      frame:document.getElementById(name+'View'),id:16+i*30,
      camera:new PerspectiveCamera(85,1,.025,310)
    }));
  }
  render(ground){
    if(this.views.every(v=>v.frame.hidden))return;
    const {renderer:r,guides,world,bodies}=ground;
    const paths=guides.visible,shadows=r.shadowMap.autoUpdate;
    // Broadcast occlusion fixes should never remove objects from a visor.
    const clip=ground.treePlane.constant,crowd=ground.crowd.group,visible=crowd.visible;
    const base=ground.moon?.base,baseVisible=base?.visible;
    const faded=ground.goals.map(g=>g.mesh.material).filter(m=>m.transparent);
    const opacity=faded.map(m=>m.opacity);
    faded.forEach(m=>m.opacity=1);
    ground.treePlane.constant=1000;crowd.visible=true;if(base)base.visible=true;
    guides.visible=false;r.shadowMap.autoUpdate=false;
    r.setScissorTest(true);
    try {
      for(const {frame,id,camera} of this.views){
        if(frame.hidden)continue;
        const rect=frame.getBoundingClientRect(),m=bodies[id].matrixWorld;
        const w=Math.round(rect.width),h=Math.round(rect.height);
        if(!w||!h)continue;
        camera.aspect=w/h;camera.updateProjectionMatrix();
        camera.position.copy(lens).applyMatrix4(m);
        camera.up.set(0,0,1).transformDirection(m);
        const forward=new Vector3(1,0,-.31).transformDirection(m);
        camera.lookAt(forward.add(camera.position));
        const box=[Math.round(rect.left),innerHeight-Math.round(rect.bottom),w,h];
        r.setScissor(...box);r.setViewport(...box);
        r.render(world,camera);
      }
    }finally{
      r.setScissorTest(false);r.setViewport(0,0,innerWidth,innerHeight);
      r.shadowMap.autoUpdate=shadows;guides.visible=paths;
      faded.forEach((m,i)=>m.opacity=opacity[i]);
      ground.treePlane.constant=clip;crowd.visible=visible;if(base)base.visible=baseVisible;
    }
  }
}

// Pointer capture keeps ownership of the ball through touch drags that end
// over the HUD. The plane passes through the ball centre, not the turf.
export class BallControl{
  constructor(ground,canvas){
    this.ground=ground;this.ray=new Raycaster();
    this.plane=new Plane(new Vector3(0,1,0),-.11);
    this.handle=document.getElementById('ballTarget');
    this.preview=null;this.active=null;
    canvas.addEventListener('pointerdown',e=>{
      if(!e.isPrimary||e.button!==0||this.active||this.preview||!this.xy)return;
      const dx=e.clientX-this.xy.x,dy=e.clientY-this.xy.y;
      if(Math.hypot(dx,dy)>Math.max(e.pointerType==='mouse'?17:28,this.radius+7))return;
      if(!this.begin?.())return;
      e.preventDefault();e.stopImmediatePropagation();
      this.active={id:e.pointerId,dx,dy,x:e.clientX,y:e.clientY};
      this.preview=ground.bodies[61].position.clone();
      canvas.setPointerCapture(e.pointerId);
      this.handle.classList.add('holding');
    });
    canvas.addEventListener('pointermove',e=>{
      if(!this.active||e.pointerId!==this.active.id)return;
      const a=this.active;
      if(!a.moved&&Math.hypot(e.clientX-a.x,e.clientY-a.y)<3)return;
      a.moved=true;
      const x=2*(e.clientX-a.dx)/innerWidth-1,y=1-2*(e.clientY-a.dy)/innerHeight;
      this.ray.setFromCamera({x,y},ground.camera);
      const point=this.ray.ray.intersectPlane(this.plane,new Vector3());
      if(point)this.preview.set(Math.max(-4.78,Math.min(4.78,point.x)),Math.max(-3.2,Math.min(3.2,-point.z)),.11);
    });
    for(const event of ['pointerup','pointercancel','lostpointercapture']){
      canvas.addEventListener(event,e=>{
        if(this.active?.id!==e.pointerId)return;
        const drop=event==='pointerup'&&this.active.moved;
        this.active=null;
        if(!drop)this.clear();
        this.end(drop?this.preview:null);
      });
    }
  }
  clear(){this.preview=this.active=null;this.handle.classList.remove('holding')}
  frame(){
    const {camera,bodies}=this.ground;
    const world=this._world||(this._world=new Vector3());
    const view=this._view||(this._view=new Vector3());
    bodies[61].getWorldPosition(world);
    view.copy(world).applyMatrix4(camera.matrixWorldInverse);
    // Camera looks down -Z. Behind the lens, project() still yields screen xy.
    if(view.z>=0){
      this.xy=null;this.radius=0;this.handle.hidden=true;
      return;
    }
    this.handle.hidden=false;
    const dist=world.distanceTo(camera.position);
    const p=world.project(camera);
    // Keep xy even when the centre sits past a screen edge.
    const xy={x:(p.x+1)*innerWidth*.5,y:(1-p.y)*innerHeight*.5};
    this.xy=this.active?null:xy;
    this.radius=.055*innerHeight/(dist*Math.tan(camera.fov*Math.PI/360));
    if(this.handle.classList.contains('hint')){
      const margin=Math.min(innerWidth/2,108);
      const shift=Math.min(innerWidth-margin,Math.max(margin,xy.x))-xy.x;
      this.handle.style.setProperty('--shift',shift+'px');
      this.handle.classList.toggle('above',xy.y>innerHeight-160);
    }
    this.handle.style.transform='translate3d('+xy.x+'px,'+xy.y+'px,0)';
    this.handle.style.setProperty('--diam',Math.max(36,this.radius*2+17)+'px');
  }
}
