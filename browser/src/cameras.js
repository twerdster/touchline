import {PerspectiveCamera,Vector3,Raycaster,Plane,FramebufferTexture,Vector2,
  OrthographicCamera,ShaderMaterial,PlaneGeometry,Mesh,Scene} from 'three';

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
  mask(){
    return Number(!this.views[0].frame.hidden)+2*Number(!this.views[1].frame.hidden);
  }
  prepare(r){
    if(this.screen)return;
    this.screen=new Scene();
    this.blit=new OrthographicCamera(-1,1,1,-1,0,2);
    this.blit.position.z=1;
    // Cache the display-encoded framebuffer. Sampling the RGB values directly
    // avoids a second colour conversion and a second set of lighting programs.
    const material=new ShaderMaterial({
      depthTest:false,depthWrite:false,uniforms:{image:{value:null}},
      vertexShader:'varying vec2 tex;void main(){tex=uv;gl_Position=vec4(position,1.);}',
      fragmentShader:'varying vec2 tex;uniform sampler2D image;void main(){gl_FragColor=texture2D(image,tex);}'
    });
    this.quad=new Mesh(new PlaneGeometry(2,2),material);
    this.screen.add(this.quad);
    r.compileAsync(this.screen,this.blit).catch(()=>{});
  }
  render(ground,dt,force){
    const mask=this.mask();
    force=force||mask!==this.previous;
    this.previous=mask;
    if(!mask)return;
    const {renderer:r,guides,world,bodies}=ground;
    const paths=guides.visible,shadows=r.shadowMap.autoUpdate;
    const auto=world.matrixWorldAutoUpdate;
    // The main view already updated the rigid transforms for this pose.
    world.matrixWorldAutoUpdate=false;
    if(ground.mobile)this.prepare(r);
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
      for(const view of this.views){
        const {frame,id,camera}=view;
        if(frame.hidden)continue;
        const rect=frame.getBoundingClientRect(),m=bodies[id].matrixWorld;
        const w=Math.round(rect.width),h=Math.round(rect.height);
        if(!w||!h)continue;
        const box=[Math.round(rect.left),innerHeight-Math.round(rect.bottom),w,h];
        r.setScissor(...box);r.setViewport(...box);
        if(ground.mobile){
          // At 60 Hz the two insets each need a new pose about every 2-3
          // paints. Their last camera images remain visible between updates.
          const scale=r.getPixelRatio(),pw=Math.round(w*scale),ph=Math.round(h*scale);
          if(view.cache?.image.width!==pw||view.cache?.image.height!==ph){
            view.cache?.dispose();
            view.cache=new FramebufferTexture(pw,ph);
            force=true;
          }
          view.age=(view.age||0)+dt;
          if(!force&&view.age<1/24){
            this.quad.material.uniforms.image.value=view.cache;
            r.render(this.screen,this.blit);
            continue;
          }
          view.age=force?view.id===16?0:1/48:view.age%(1/24);
        }
        camera.aspect=w/h;camera.updateProjectionMatrix();
        camera.position.copy(lens).applyMatrix4(m);
        camera.up.set(0,0,1).transformDirection(m);
        const forward=new Vector3(1,0,-.31).transformDirection(m);
        camera.lookAt(forward.add(camera.position));
        r.render(world,camera);
        if(ground.mobile){
          const scale=r.getPixelRatio();
          r.copyFramebufferToTexture(view.cache,new Vector2(Math.round(box[0]*scale),Math.round(box[1]*scale)));
        }
      }
    }finally{
      world.matrixWorldAutoUpdate=auto;
      r.setScissorTest(false);r.setViewport(0,0,innerWidth,innerHeight);
      r.shadowMap.autoUpdate=shadows;guides.visible=paths;
      faded.forEach((m,i)=>m.opacity=opacity[i]);
      ground.treePlane.constant=clip;crowd.visible=visible;if(base)base.visible=baseVisible;
    }
  }
}

// Live local grabs are intercepted in bindPlayground's capture phase.
// Paused edits and the streamed host use a placement preview on release.
export class BallControl{
  constructor(ground,canvas){
    this.ground=ground;this.ray=new Raycaster();
    this.plane=new Plane(new Vector3(0,1,0),-.11);
    this.handle=document.getElementById('ballTarget');
    this.preview=null;this.active=null;this.live=false;
    canvas.addEventListener('pointerdown',e=>{
      if(!e.isPrimary||e.button!==0||this.live||this.active||this.preview||!this.xy)return;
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
      if(point)this.preview.set(Math.max(-7.28,Math.min(7.28,point.x)),Math.max(-4.90,Math.min(4.90,-point.z)),.11);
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
