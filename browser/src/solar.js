// All four trackers share the same laminated wing. The joint pivots on the
// rear of the frame, with the blue, active face pointing along local +Z.
import * as T from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

export function installTrackers(base, pivots) {
  const parts=[];
  function box(tint,x,y,z,w,h,d) {
    const g=new T.BoxGeometry(w,h,d).translate(x,y,z);
    const color=new T.Color(tint), a=new Float32Array(g.attributes.position.count*3);
    for(let i=0;i<a.length;i+=3)color.toArray(a,i);
    g.setAttribute('color',new T.BufferAttribute(a,3));
    parts.push(g);
  }
  box(0x9caab9,0,0,.117,3.19,2.02,.079);
  box(0x354050,0,0,.058,2.74,.105,.077);
  for(const s of [-1,1]){
    box(0x4d6071,s*.915,0,.055,.065,1.88,.059);
    box(0xd3dee6,s*1.562,0,.172,.045,2.02,.063);
    box(0xd3dee6,0,s*.985,.172,3.17,.042,.063);
  }
  for(let j=-1;j<=1;j++)box(0x183c76,j*1.027,0,.169,1.001,1.88,.026);
  for(let j=-5;j<=5;j++)box(0x6b91c2,j*.25675,0,.183,.012,1.87,.005);
  for(let j=-3;j<=3;j++)box(0x7795be,0,j*.235,.187,3.055,.012,.005);
  for(const s of [-1,1])box(0xc9d6df,s*.5135,0,.193,.033,1.92,.037);

  const panels=new T.InstancedMesh(mergeGeometries(parts),new T.MeshStandardMaterial({
    name:'Photovoltaic laminate',vertexColors:true,metalness:.29,roughness:.33,
  }),pivots.length);
  for(const g of parts)g.dispose();
  panels.name='Dual-axis solar arrays';
  panels.castShadow=panels.receiveShadow=true;
  base.add(panels);

  const source=new T.Vector3(), target=new T.Vector3(), local=new T.Vector3();
  const last=new T.Vector3(), basis=new T.Matrix3(), matrix=new T.Matrix4();
  const angles=new T.Euler(0,0,0,'YXZ');
  base.trackSun=function(light) {
    light.getWorldPosition(source);
    light.target.getWorldPosition(target);
    panels.updateWorldMatrix(true,false);
    // Normals go to world by M^-T, so the inverse operation uses M^T.
    basis.setFromMatrix4(panels.matrixWorld).transpose();
    local.copy(source).sub(target).applyMatrix3(basis).normalize();
    if (last.distanceToSquared(local)<1e-16)return;
    last.copy(local);
    angles.set(-Math.atan2(local.y,Math.hypot(local.x,local.z)),Math.atan2(local.x,local.z),0);
    matrix.makeRotationFromEuler(angles);
    pivots.forEach((pos,i)=>panels.setMatrixAt(i,matrix.setPosition(pos)));
    panels.instanceMatrix.needsUpdate=true;
    panels.computeBoundingSphere();
  };
}
