// The outpost is assembled once in metres. The field is outside its local +Z face.
// Parts of each finish share one draw call, including tubing, solar cells and bolts.
import * as T from 'three';
import {installTrackers} from './solar.js';
import {outpost} from './outpost.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

const PI = Math.PI;
const TAU = PI * 2;
const v = (x, y, z) => new T.Vector3(x, y, z);
const axisY = v(0, 1, 0);
const yaw = angle => new T.Quaternion().setFromAxisAngle(axisY, angle);
const pitch = angle => new T.Quaternion().setFromAxisAngle(v(1, 0, 0), angle);
const roll = angle => new T.Quaternion().setFromAxisAngle(v(0, 0, 1), angle);
const lengthwise = new T.Quaternion().setFromAxisAngle(v(0, 0, 1), -PI / 2);

export function buildHabitat() {
  const group = new T.Group();
  group.name = 'Selene research station';
  const batches = new Map();
  function finish(name, color, roughness, metalness, glow = null) {
    const material = new T.MeshStandardMaterial({name, color, roughness, metalness});
    if (glow !== null) material.emissive.setHex(glow);
    batches.set(material, []);
    return material;
  }
  const white = finish('Ceramic insulation', 0xe3e4df, .61, .1);
  const light = finish('Shell panels', 0xb3c2d0, .51, .23);
  const trim = finish('Brushed aluminium', 0x8798a7, .41, .48);
  const graphite = finish('Seals and trusses', 0x303d4b, .63, .37);
  const dark = finish('Rubber', 0x111820, .7, .07);
  const orange = finish('Safety orange', 0xf76a26, .44, .16);
  const gold = finish('Thermal foil', 0xc48e48, .52, .49);
  const glass = finish('Observatory glazing', 0x143954, .16, .48, 0x071d32);
  const skyGlass = finish('Upper glazing', 0x296792, .2, .32, 0x0f3251);
  const amber = finish('Cabin lighting', 0xeca750, .42, .08, 0xffa041);
  const warm = finish('Diffusers', 0xffe7c3, .42, .08, 0xffd391);
  const beacon = finish('Signal lamps', 0xff5e37, .22, .07, 0xff2906);
  const ice = finish('Airlock lights', 0xb1edff, .35, .12, 0x9bebff);
  const unitBox = new T.BoxGeometry();
  const tubes = new Map();
  const transform = new T.Matrix4();
  const identity = new T.Quaternion();
  function add(mat, geometry, pos, scale, quat=identity) {
    const g = geometry.clone();
    g.applyMatrix4(transform.compose(pos, quat, scale));
    batches.get(mat).push(g);
  }
  function box(mat, pos, size, rotation) {
    add(mat, unitBox, v(...pos), v(...size), rotation);
  }
  function cyl(mat, pos, radius, height, rotation, sides=16, top=1) {
    const key = sides + ':' + top;
    if (!tubes.has(key)) tubes.set(key, new T.CylinderGeometry(top, 1, 1, sides));
    add(mat, tubes.get(key), v(...pos), v(radius, height, radius), rotation);
  }
  function rod(mat, a, b, radius, sides=6) {
    const start=v(...a), end=v(...b);
    const vector=end.clone().sub(start);
    const len=vector.length();
    const angle=new T.Quaternion().setFromUnitVectors(axisY, vector.normalize());
    cyl(mat, start.lerp(end, .5).toArray(), radius, len, angle, sides);
  }
  function cable(mat, points, radius, steps=16) {
    const curve=new T.CatmullRomCurve3(points.map(p=>v(...p)));
    batches.get(mat).push(new T.TubeGeometry(curve, steps, radius, 6, false));
  }
  function jack(x, z, h) {
    cyl(graphite, [x,.05,z], .27, .1, identity, 10, .72);
    cyl(trim, [x,h/2,z], .103, h);
    cyl(orange, [x,h*.7,z], .12, .1);
  }

  // Two thermal blankets cover the tunnel shells. Split collars and a pair
  // of continuous utility lines cross the pressurised joints.
  function tunnel(a,b,r,z,panels) {
    const x=(a+b)/2, y=r+.39, step=(b-a)/panels;
    cyl(graphite, [x,y,z], r*.94,b-a+.19,lengthwise,28);
    box(graphite,[x,.4,z],[b-a,.16,1.1]);
    for (let j=0;j<panels;j++) {
      const u=a+(j+.5)*step;
      cyl(j%3===0?light:white,[u,y,z],r,step-.049,lengthwise,28);
      for(const sign of [-1,1]) {
        cyl(trim,[u+sign*(step*.5-.048),y,z],r+.019,.042,lengthwise,28);
      }
      if(j===panels-1||j===0){
        cyl(orange,[u,y,z],r+.018,.149,lengthwise,28);
        for (const dir of [-1,1])cyl(dark,[u+dir*.121,y,z],r+.01,.037,lengthwise,28);
        continue;
      }
      const front=z+r;
      box(graphite,[u,y+.12,front-.021],[step*.79,.57,.135]);
      box(trim,[u,y+.14,front+.04],[step*.7,.432,.061]);
      box(dark,[u,y+.14,front+.073],[step*.62,.36,.047]);
      box(j%4===0?skyGlass:amber,[u,y+.14,front+.099],[step*.54,.247,.018]);
      box(white,[u,y+.46,front+.079],[step*.8,.042,.17],pitch(.14));
      box(graphite,[u,y+.13,front+.127],[.038,.31,.028]);
      box(trim,[u,y-.36,front-.043],[step*.43,.105,.022]);
    }
    for(const u of [a+.42,b-.42]){
      for(const dz of [-.53,.53])jack(u,z+dz,.64);
      rod(graphite,[u-.28,.1,z+.63],[u+.22,.68,z+.45],.05);
    }
    for(const [dy,dz,mat] of [[.62,.83,white],[.75,.73,trim],[-.74,.78,graphite],[-.63,.86,gold]]){
      rod(mat,[a,y+dy*r,z+dz*r],[b,y+dy*r,z+dz*r],.045,9);
    }
    for(const u of [a-.045,b+.045]){
      cyl(trim,[u,y,z],r*.99,.116,lengthwise,28);
      cyl(white,[u,y,z],r*.89,.23,lengthwise,28);
      cyl(graphite,[u,y,z],r*.6,.252,lengthwise,20);
    }
  }
  tunnel(-11.08,-5.38,1.01,-1.52,6);
  tunnel(-2.66,3.65,.94,-1.52,7);

  // The main observation hub has flat port surrounds and a glazed ribbed cap.
  const X=-4, Z=-1.38;
  for(let j=0;j<8;j++){
    const a=TAU*j/8;
    jack(X+Math.sin(a)*1.68,Z+Math.cos(a)*1.68,.48);
  }
  for(const [y,r,h,mat] of [
    [.35,1.97,.19,graphite],[.535,2.04,.19,trim],[1.37,1.997,1.66,white],
    [.74,2.01,.106,orange],[1.58,2.015,.7,graphite],[2.025,2.075,.188,white],
    [2.16,2.036,.099,trim],[2.26,1.99,.118,orange],[2.39,1.9,.17,light],
    [2.472,1.68,.11,dark],
  ])cyl(mat,[X,y,Z],r,h,identity,20);
  for(let j=0;j<20;j++){
    const a=(j+.5)*TAU/20,rot=yaw(a);
    const facet=(mat,r,y,w,h,d)=>box(mat,[X+Math.sin(a)*r,y,Z+Math.cos(a)*r],[w,h,d],rot);
    facet(light,2,1.58,.538,.563,.065);
    facet(dark,2.045,1.59,.46,.432,.058);
    facet(j%5===1?skyGlass:amber,2.085,1.59,.398,.32,.044);
    facet(j%3===2?amber:warm,2.115,1.7,.382,.056,.02);
    facet(trim,1.995,1.001,.046,.36,.072);
    facet(graphite,1.984,1.152,.39,.071,.052);
    if(j%2===0)facet(white,2.046,.88,.14,.066,.05);
  }
  // Crown panels share the same curved profile as the radial braces.
  const center=v(X,2.49,Z),R=1.68,H=1.41;
  const crownPoint=(t,a)=>[X+R*Math.sin(t)*Math.sin(a),2.49+H*Math.cos(t),Z+R*Math.sin(t)*Math.cos(a)];
  const cap=(mat,start,end)=>{
    const geo = new T.SphereGeometry(1,48,7,0,TAU,start,end-start);
    add(mat,geo,center,v(R,H,R));geo.dispose();
  };
  cap(skyGlass,0,.88);cap(glass,.88,PI/2);
  for(let j=0;j<16;j++){
    const a=j*TAU/16;
    cable(j%2?trim:white,Array.from({length:8},(_,i)=>crownPoint(.147+i*(PI/2-.147)/7,a)),j%2?.025:.046,12);
  }
  for (const theta of [.51,.88,1.25,1.53]){
    const torus = new T.TorusGeometry(R*Math.sin(theta),theta===.88?.035:.023,6,48);
    add(trim,torus,v(X,2.49+H*Math.cos(theta),Z),v(1,1,1),pitch(PI/2));torus.dispose();
  }
  cyl(white,[X,3.88,Z],.29,.126,identity,16,.66);
  cyl(trim,[X,3.98,Z],.065,.099);
  cyl(beacon,[X,4.06,Z],.048,.08);

  // Pressure lock with concentric octagonal frames, quick-release dogs,
  // a glazed inset and a grated six-step boarding stair.
  const face=pitch(PI/2).multiply(yaw(PI/8));
  for(const [r,z,h,mat] of [[1.15,.61,.76,light],[1.093,.99,.16,graphite],[1.012,1.08,.11,orange],[.925,1.14,.085,white],[.845,1.19,.06,dark],[.752,1.223,.038,trim]]){
    cyl(mat,[X,1.32,z],r,h,face,8);
  }
  for(const side of [-1,1]){
    box(white,[X+side*.295,1.32,1.255],[.559,1.185,.061]);
    box(orange,[X+side*.295,.937,1.295],[.555,.095,.025]);
    for(let i=0;i<4;i++)box(graphite,[X+side*(.089+i*.135),.937,1.312],[.053,.091,.01],roll(-side*.49));
    box(graphite,[X+side*.278,1.53,1.293],[.36,.306,.026]);
    box(glass,[X+side*.278,1.53,1.32],[.29,.234,.026]);
    box(ice,[X+side*.858,1.35,1.216],[.056,.606,.071]);
    box(graphite,[X+side*.127,1.19,1.32],[.085,.13,.079]);
    rod(orange,[X+side*.616,.087,1.964],[X+side*.616,.856,1.35],.031);
    rod(trim,[X+side*.616,.61,1.933],[X+side*.616,1.237,1.356],.029);
    for(const s of [0,1])rod(trim,[X+side*.616,.16+s*.55,1.93-s*.54],[X+side*.616,.60+s*.59,1.93-s*.54],.023);
  }
  for (let j=0;j<6;j++) {
    const z=1.923-j*.116,y=.086+j*.108;
    box(graphite,[X,y,z],[1.264,.092,.154]);
    box(j%2?orange:light,[X,y+.026,z+.069],[1.23,.037,.015]);
  }
  for(let j=0;j<8;j++){
    const a=j*PI/4;
    cyl(trim,[X+Math.sin(a)*.971,1.32+Math.cos(a)*.971,1.161],.055,.091,pitch(PI/2),8);
  }
  box(graphite,[X,2.196,1.07],[.968,.164,.2]);
  box(warm,[X,2.181,1.177],[.78,.079,.048]);

  // Roof-mounted Ka-band terminal. A true concave reflector, 12 reinforcing
  // ribs and the feed suspended on three struts keep its silhouette readable.
  const dishCenter=v(1.31,3.39,-1.66), look=v(-.54,.62,.57).normalize();
  const orient=new T.Quaternion().setFromUnitVectors(axisY,look);
  const local=(a,y,b)=>v(a,y,b).applyQuaternion(orient).add(dishCenter).toArray();
  box(graphite,[1.55,2.3,-1.7],[1.37,.17,1.1]);
  cyl(white,[1.55,2.56,-1.7],.329,.38,identity,12,.73);
  for(const s of [-1,1]){
    rod(trim,[1.39,2.442,-1.7+s*.31],[1.572,3.165,-1.99+s*.19],.094);
  }
  cyl(orange,[1.57,3.117,-1.94],.208,.55,pitch(PI/2));
  const radius=1.24, depth=.366;
  const bowl=new T.LatheGeometry(Array.from({length:10},(_,i)=>new T.Vector2(radius*i/9,depth*(i/9)**2)),36);
  const reflector=finish('White reflector',0xe4e7ea,.48,.27);
  reflector.side=T.DoubleSide;
  add(reflector,bowl,dishCenter,v(1,1,1),orient);bowl.dispose();
  const edge=new T.TorusGeometry(radius,.035,6,36);
  add(trim,edge,dishCenter.clone().addScaledVector(look,depth),v(1,1,1),orient.clone().multiply(pitch(PI/2)));edge.dispose();
  for(let n=0;n<12;n++){
    const a=TAU*n/12,s=Math.sin(a),c=Math.cos(a);
    cable(light,Array.from({length:6},(_,i)=>local(s*radius*i/5,depth*(i/5)**2-.01,c*radius*i/5)),.016,7);
    if(n%4===0)rod(graphite,local(s*radius*.82,depth*.68,c*radius*.82),local(0,.927,0),.026);
  }
  cyl(graphite,local(0,.874,0),.117,.265,orient,12,.63);
  cyl(gold,local(0,.707,0),.114,.092,orient,12,.69);

  // Slim triangulated tracking tower with two cross-polarized aerials.
  for(const sign of [-1,1]){
    for(const z of [-1.83,-1.18]){
      rod(white,[-8.77+sign*.325,2.16,z],[-8.77+sign*.133,3.87,-1.5+(z+1.5)*.4],.04);
    }
    for(let i=0;i<4;i++){
      const y=2.23+i*.393;
      rod(trim,[-8.77+sign*(.31-i*.044),y,-1.39],[-8.77-sign*(.264-i*.044),y+.393,-1.39],.024);
    }
  }
  box(orange,[-8.77,3.895,-1.5],[.49,.112,.49]);
  rod(white,[-8.77,3.88,-1.5],[-8.77,4.78,-1.5],.036);
  for(let i=0;i<3;i++)box(trim,[-8.77,4.06+.225*i,-1.5],[1.13-.22*i,.028,.044]);
  cyl(beacon,[-8.77,4.823,-1.5],.054,.093);

  // The rear row clears the front wings at the morning elevation.
  const pivots=[];
  for(let row=0;row<2;row++)for(let col=0;col<2;col++){
    const x=6.03+col*3.86+row*.4,y=1.61+row*1.05,z=-.86-3.82*row;
    pivots.push(v(x,y,z));
    jack(x,z,.53);
    rod(trim,[x,.13,z],[x,y,z],.096);
    cyl(graphite,[x,y-.088,z],.148,.185);
    cyl(orange,[x,y-.18,z],.149,.045);
    for(let k=0;k<3;k++){
      const a=k*TAU/3,pt=[x+.69*Math.sin(a),.06,z+.69*Math.cos(a)];
      rod(graphite,pt,[x,y*.49,z],.043);
      cyl(trim,pt,.146,.077);
    }
  }
  installTrackers(group,pivots);
  outpost({group,box,cyl,rod,cable,white,light,trim,graphite,dark,orange,gold,glass,skyGlass,ice,beacon});
  cable(graphite,[[2.44,.7,-.76],[3.61,.17,-.068],[6.29,.116,-.166],[7.98,.26,-1.08]],.06);
  cable(gold,[[2.44,.61,-.77],[3.979,.14,.024],[6.462,.091,.008],[8.237,.278,-1.047]],.035);
  // Sealed instrument and cargo pallets with lifting ribs.
  function caseBox(x,z,base,w,h,mat) {
    box(graphite,[x,base+.06,z],[w+.1,.11,.85]);
    box(mat,[x,base+h*.5+.076,z],[w,h,.795]);
    for(const s of [-1,1]){
      box(trim,[x+s*w*.337,base+h*.5+.094,z],[.078,h+.082,.833]);
      box(dark,[x+s*w*.23,base+h*.6+.076,z+.401],[.138,.052,.022]);
    }
    box(light,[x,base+h+.095,z],[w+.025,.044,.835]);
  }
  caseBox(-7.643,.366,0,1.44,.658,orange);
  caseBox(-7.643,.374,.751,1.417,.522,white);
  caseBox(-6.267,.242,0,1.015,.58,light);
  caseBox(.18,.669,0,1.17,.638,light);
  caseBox(1.62,.43,0,1.343,.688,orange);

  for (const [material,parts] of batches) {
    if(!parts.length)continue;
    const geometry=mergeGeometries(parts,false);
    geometry.computeBoundingSphere();
    const obj=new T.Mesh(geometry,material);
    obj.name=material.name;
    obj.castShadow=material.emissive.getHex()===0;
    obj.receiveShadow=true;
    group.add(obj);
    for(const g of parts)g.dispose();
  }
  for(const g of tubes.values())g.dispose();
  unitBox.dispose();
  return group;
}
