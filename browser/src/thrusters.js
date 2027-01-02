// The pack follows the measured torso. Each gimbal points up in the simulator's
// Z-up frame even if the runner leans forward. No animation affects the forces.
import * as T from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

const PI=Math.PI;
function shell(){
  const geometries=[];
  function part(g,x,y,z,color){
    if(g.index)g=g.toNonIndexed();
    g.translate(x,y,z);g.deleteAttribute('uv');
    const c=new T.Color(color),a=new Float32Array(g.attributes.position.count*3);
    for(let i=0;i<a.length;i+=3)c.toArray(a,i);
    g.setAttribute('color',new T.BufferAttribute(a,3));geometries.push(g);
  }
  const body=(x,y,z,w,d,h,r,c)=>part(new RoundedBoxGeometry(w,d,h,1,r),x,y,z,c);
  body(-.101,0,.176,.052,.194,.198,.015,0x222933);
  body(-.132,0,.188,.041,.121,.163,.012,0xd4d3ca);
  for(let i=0;i<5;i++)body(-.154,0,.142+i*.009,.004,.085,.005,.002,0x272e36);
  for(const sign of [-1,1]){
    const y=.098*sign;
    body(-.122,y,.192,.078,.069,.206,.026,0x9da6ad);
    body(-.142,y,.197,.046,.073,.139,.015,0x32383e);
    for(const z of [.125,.25,.279]){
      const ring=new T.CylinderGeometry(.038,.038,.011,16).rotateX(PI/2);
      part(ring,-.124,y,z,z===.279?0xf5c76f:0x131920);
    }
  }
  return mergeGeometries(geometries);
}
function plume(){
  // A tapered translucent gas plume. Radius/brightness fall off towards the tip.
  const geometry=new T.LatheGeometry([[.013,0],[.025,.042],[.021,.09],[.017,.18],[.001,.36]]
    .map(([r,h])=>new T.Vector2(r,h)),12).rotateX(PI/2);
  const material=new T.ShaderMaterial({
    transparent:true,depthWrite:false,blending:T.AdditiveBlending,toneMapped:false,
    vertexShader:`varying float h; void main(){
      h=position.z/.36;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
    }`,
    fragmentShader:`varying float h; void main(){
      vec3 c=mix(vec3(1.,.98,.94),vec3(.20,.64,1.),smoothstep(.03,.43,h));
      gl_FragColor=vec4(c,.64*(1.-smoothstep(.10,.94,h)));
    }`
  });
  const mesh=new T.Mesh(geometry,material);mesh.renderOrder=4;return mesh;
}
export function buildThrusters(bodies){
  const packShape=shell(),housing=new T.MeshStandardMaterial({vertexColors:true,metalness:.45,roughness:.39});
  const nozzle=new T.LatheGeometry([[.017,0],[.022,.009],[.014,.02],[.024,.044],[.019,.044],[.009,.022],[0,.019]]
    .map(([r,h])=>new T.Vector2(r,h)),20).rotateX(PI/2);
  const alloy=new T.MeshStandardMaterial({color:0x6a727d,metalness:.6,roughness:.36,side:T.DoubleSide});
  const flame=plume(),led=new T.SphereGeometry(.008,10,6);
  const hot=new T.MeshBasicMaterial({color:0xe4fdff,toneMapped:false});
  const packs=[];
  function add(torso){
    const index=packs.length,pack=new T.Mesh(packShape,housing);
    pack.name=(index%2?'Blue':'Red')+' · lunar descent pack';
    // A teammate's torso was cloned with the lead player's pack. Bind a
    // fresh set of gimbals, sharing the existing meshes' geometry and ink.
    if(index>=2)torso.getObjectByName(pack.name)?.removeFromParent();
    pack.scale.setScalar(.78);pack.position.set(-.029,0,.042);
    pack.visible=false;pack.castShadow=true;torso.add(pack);
    const ports=[-1,1].map(sign=>{
      const bell=new T.Mesh(nozzle,alloy);
      bell.position.set(-.124,sign*.098,.29);pack.add(bell);
      const exhaust=flame.clone();exhaust.position.z=.039;bell.add(exhaust);
      const core=new T.Mesh(led,hot);core.position.z=.043;bell.add(core);
      return {bell,core,exhaust,sign};
    });
    packs.push({torso,pack,ports});
  }
  add(bodies[16]);add(bodies[46]);
  function frame(packet){
    for(let i=0;i<packs.length;i++){
      const {torso,pack,ports}=packs[i];
      pack.visible=torso.visible&&packet?.lunar===true&&packet.boosters!==false;
      if(!pack.visible)continue;
      const power=T.MathUtils.clamp(packet.jets?.[i]||0,0,1);
      for(const {bell,core,exhaust,sign} of ports){
        bell.quaternion.copy(torso.quaternion).invert();
        core.visible=exhaust.visible=power>0;
        if(!power)continue;
        const flicker=1+.075*Math.sin(197*packet.t+sign*4.5+i*2);
        exhaust.scale.set(.40+.16*power,.40+.16*power,(.12+.17*power)*flicker);
      }
    }
  }
  return {frame,packs,add};
}
