import {CanvasTexture,LinearFilter,MeshBasicMaterial,Mesh,PlaneGeometry,Vector3} from 'three';

// Two scales of occlusion in one decal. A small core anchors the contact
// patch while a wide, low-opacity skirt softens the player/ground junction.
// Only the five existing receivers are used. There is no screen-space pass.
function contactMap(){
  const canvas=document.createElement('canvas');canvas.width=canvas.height=64;
  const ctx=canvas.getContext('2d');
  const gradient=ctx.createRadialGradient(32,32,0,32,32,32);
  for(const [r,a] of [[0,.86],[.18,.74],[.34,.45],[.55,.20],[.82,.048],[1,0]])
    gradient.addColorStop(r,'rgba(3,9,17,'+a+')');
  ctx.fillStyle=gradient;ctx.fillRect(0,0,64,64);
  const map=new CanvasTexture(canvas);
  map.magFilter=LinearFilter;
  return map;
}

export function makeContacts(root){
  const map=contactMap();
  const foot=new PlaneGeometry(.44,.31),sphere=new PlaneGeometry(.33,.33);
  const marks=[7,13,37,43,61].map(i=>{
    const shadow=new Mesh(i===61?sphere:foot,new MeshBasicMaterial({map,transparent:true,depthWrite:false}));
    root.add(shadow);return [i,shadow];
  });
  return marks;
}

const sole=new Vector3(),forward=new Vector3();
export function placeContacts(marks,bodies){
  for(const [id,shadow] of marks){
    const body=bodies[id],ball=id===61;
    if(ball){
      sole.copy(body.position);sole.z-=.11;
    }else{
      // In the exported frame the sole runs from x=-64 to +142 mm.
      // Follow the centre of its support patch instead of the ankle pivot.
      sole.set(.039,0,-.035).applyQuaternion(body.quaternion).add(body.position);
      forward.set(1,0,0).applyQuaternion(body.quaternion);
      shadow.rotation.z=Math.atan2(forward.y,forward.x);
    }
    const h=Math.max(0,sole.z);
    const fade=1/(1+h*(ball?10:14));
    shadow.position.set(sole.x,sole.y,.006);
    shadow.material.opacity=(ball?.98:.89)*fade*fade;
    shadow.visible=shadow.material.opacity>.012;
    shadow.scale.set(1+.36*(1-fade),ball?1+.40*(1-fade):.73+.34*(1-fade),1);
  }
}

// Sky and sun directions stay fixed. Bake the diffuse irradiance for distant
// park scenery once, avoiding per-pixel GGX on matte leaves and far ridges.
// Their material is never shared with a shiny or moving part of the stadium.
export function bakePark(scene,lights){
  const [sky,key,fill]=lights,normal=new Vector3(),sun=key.position.clone().normalize(),rim=fill.position.clone().normalize();
  scene.updateMatrixWorld(true);
  scene.traverse(mesh=>{
    if(!mesh.isMesh||!(/foliage|hills/i.test(mesh.name+' '+mesh.parent.name)))return;
    const source=mesh.material,geo=mesh.geometry;
    if(!geo.attributes.color||source.map)return;
    const color=geo.attributes.color.clone(),n=geo.attributes.normal;
    const light=(k,t,a,b)=>(sky.intensity*(sky.groundColor[k]*(1-t)+sky.color[k]*t)
      +key.color[k]*a+fill.color[k]*b)/Math.PI;
    for(let i=0;i<n.count;i++){
      normal.fromBufferAttribute(n,i).transformDirection(mesh.matrixWorld);
      const t=.5+.5*normal.y,a=key.intensity*Math.max(0,normal.dot(sun)),b=fill.intensity*Math.max(0,normal.dot(rim));
      // The GLB stores normalized bytes. Values over one would wrap to black.
      color.setXYZ(i,Math.min(1,color.getX(i)*light('r',t,a,b)),
        Math.min(1,color.getY(i)*light('g',t,a,b)),Math.min(1,color.getZ(i)*light('b',t,a,b)));
    }
    geo.setAttribute('color',color);
    mesh.material=new MeshBasicMaterial({vertexColors:true,side:source.side,color:source.color,
      clippingPlanes:source.clippingPlanes});
  });
}
