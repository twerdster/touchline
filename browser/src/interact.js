import {Plane,Raycaster,Vector3} from 'three';

// A selection takes one throw. Normal taps and drags immediately go back to
// the ball, players and orbit. Everything below emits targets, never poses.
export function bindPlayground(ground,canvas,send,canPlay,status){
 const tray=document.getElementById('propTray'),cursor=document.getElementById('throwMarker');
 const options=Array.from(tray.querySelectorAll('[data-kind]'));
 const ray=new Raycaster(),plane=new Plane(new Vector3(0,1,0),0),world=new Vector3();
 let kind=null,active=null;
 function choose(k){
   kind=k;
   options.forEach(btn=>btn.setAttribute('aria-pressed',String(btn.dataset.kind===k)));
   canvas.classList.toggle('throwing',!!kind);
   if(kind)status('Tap the pitch to throw · Drag to aim',1600);
 }
 for(const btn of options)btn.onclick=()=>choose(kind===btn.dataset.kind?null:btn.dataset.kind);
 document.getElementById('clearProps').onclick=()=>{cancel();send({type:'clearProps'})};
 function project(e,h){
   ray.setFromCamera({x:2*e.clientX/innerWidth-1,y:1-2*e.clientY/innerHeight},ground.camera);
   plane.constant=-h;
   if(!ray.ray.intersectPlane(plane,world))return;
   return {x:world.x,y:-world.z};
 }
 function pick(e){
   const ball=ground.ballControl,mouse=e.pointerType==='mouse';
   if(ball.xy&&Math.hypot(e.clientX-ball.xy.x,e.clientY-ball.xy.y)<=Math.max(mouse?17:28,ball.radius+7))return;
   let nearest=Infinity,hit;
   for(const [i,id] of (ground.playerIds??[1,31]).entries()){
     const pelvis=ground.bodies[id]?.position;
     if(!pelvis)continue;
     for(const offset of [0,4,6,10,12,15,18,21,25,28]){
       ground.bodies[id+offset].getWorldPosition(world);
       const depth=world.distanceTo(ground.camera.position);
       world.project(ground.camera);
       if(Math.abs(world.z)>1)continue;
       const radius=(offset===15?.205:.137)*innerHeight/(2*depth*Math.tan(ground.camera.fov*Math.PI/360));
       const d=Math.hypot(e.clientX-(1+world.x)*innerWidth/2,e.clientY-(1-world.y)*innerHeight/2);
       if(d>Math.max(mouse?9:17,radius+4)||d+.9*depth>=nearest)continue;
       hit={player:i,h:pelvis.z,x:pelvis.x,y:pelvis.y};nearest=d+.9*depth;
     }
   }
   return hit;
 }
 function move(e){
   if(active?.id!==e.pointerId)return;
   e.stopImmediatePropagation();
   const end=project(e,active.h);
   if(!end)return;
   active.end=end;
   if(active.kind){
     cursor.hidden=false;cursor.style.transform='translate('+e.clientX+'px,'+e.clientY+'px)';
     return;
   }
   if(!active.pulling&&Math.hypot(e.clientX-active.mx,e.clientY-active.my)<4)return;
   active.pulling=true;
   const {player,x,y,start}=active;
   send({type:'tug',player,x:x+end.x-start.x,y:y+end.y-start.y});
 }
 function cancel(){
   if(active?.pulling)send({type:'tug',release:true});
   if(active&&canvas.hasPointerCapture(active.id))canvas.releasePointerCapture(active.id);
   active=null;cursor.hidden=true;choose(null);
 }
 canvas.addEventListener('pointerdown',e=>{
   if(!e.isPrimary||e.button!==0||active||!canPlay(!!kind)||ground.ballControl.preview)return;
   const target=kind?{kind,h:0}:pick(e);
   if(!target)return;
   const start=project(e,target.h);if(!start)return;
   active={...target,start,end:start,id:e.pointerId,mx:e.clientX,my:e.clientY};
   e.preventDefault();e.stopImmediatePropagation();canvas.setPointerCapture(e.pointerId);
   move(e);
 },true);
 canvas.addEventListener('pointermove',move,true);
 for(const type of ['pointerup','lostpointercapture','pointercancel'])canvas.addEventListener(type,e=>{
   if(e.pointerId!==active?.id)return;
   e.stopImmediatePropagation();
   if(type==='pointerup'&&active.kind){
     const {start,end,kind}=active,dx=end.x-start.x,dy=end.y-start.y,k=Math.min(1.8,3/(Math.hypot(dx,dy)||1));
     const cmd={type:'throw',kind,x:end.x,y:end.y};
     if(Math.hypot(dx,dy)>.12)Object.assign(cmd,{vx:k*dx,vy:k*dy});
     send(cmd);
   }
   cancel();
 },true);
 window.addEventListener('blur',cancel);
 window.addEventListener('keydown',e=>{if(e.key==='Escape')cancel()});
 return cancel;
}
