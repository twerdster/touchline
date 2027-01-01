// Both cars are drawn in metres with the front at -X. Batch their detail by
// finish so a moving car only needs a single transform update each frame.
import * as T from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

const {sin,cos,PI}=Math;
const vec=(...p)=>new T.Vector3(...p), axle=new T.Quaternion().setFromAxisAngle(vec(1,0,0),PI/2);
const black=0x101319, rubber=0x17191e, trim=0x2c333e, rim=0x9ca7b4, silver=0xedf1f6;
const whiteLED=0xe7faff,redLED=0xff1737,red=0xe20012;

// The sky itself is black. Approximate reflections of sunlit dust, distant
// ridges and the hard light on the horizon without another render pass.
function finish(name,metalness,roughness,intensity){
  const m=new T.MeshStandardMaterial({name,vertexColors:true,side:T.DoubleSide,metalness,roughness});
  if(intensity){
    m.onBeforeCompile=program=>{
      program.uniforms.reflectionStrength={value:intensity};
      program.fragmentShader='uniform float reflectionStrength;\n'+program.fragmentShader.replace(
        '#include <opaque_fragment>',`
          vec3 ray=inverseTransformDirection(reflect(-normalize(vViewPosition),normal),viewMatrix);
          float sky=ray.y-.018*sin(17.*ray.x)-.015*cos(22.*ray.z);
          float sunGlint=pow(max(0.,dot(ray,normalize(vec3(-.5,.72,.54)))),55.);
          float ridge=exp(-abs(sky-.045)*22.)*.28;
          float dust=1.-smoothstep(-.5,.04,sky);
          float edge=pow(1.-max(0.,dot(normal,normalize(vViewPosition))),3.);
          vec3 env=vec3(.036,.077,.15)*(.38+.55*max(sky,0.))+
            vec3(.22,.235,.255)*dust+vec3(.81,.9,1.)*(ridge+sunGlint);
          outgoingLight+=env*reflectionStrength*(.47+.8*edge);
          #include <opaque_fragment>`);
    };
  }
  return m;
}
function body(name){
  const group=new T.Group();group.name=name;
  const parts=new Map(),matte=finish('Tires, trim and hardware',.09,.69,0),
    steel=finish('Satin stainless steel',.44,.34,1.35),
    glazing=finish('Solar control glass',.58,.13,.9),
    paint=finish('Candy red clearcoat',.14,.22,.29),
    light=new T.MeshBasicMaterial({vertexColors:true,side:T.DoubleSide});
  function part(color,g,mat=matte){
    if(g.index){const loose=g.toNonIndexed();g.dispose();g=loose}
    g.deleteAttribute('uv');
    if(!g.attributes.normal)g.computeVertexNormals();
    const c=new T.Color(color),array=new Float32Array(g.attributes.position.count*3);
    for(let i=0;i<array.length;i+=3)c.toArray(array,i);
    g.setAttribute('color',new T.BufferAttribute(array,3));
    if(!parts.has(mat))parts.set(mat,[]);
    parts.get(mat).push(g);
  }
  function panel(color,points,mat){
    const triangles=[];
    for(let i=1;i+1<points.length;i++)triangles.push(...points[0],...points[i],...points[i+1]);
    const g=new T.BufferGeometry();
    g.setAttribute('position',new T.Float32BufferAttribute(triangles,3));
    part(color,g,mat);
  }
  function strip(color,a,b,mat){
    for(let i=1;i<a.length;i++)panel(color,[a[i-1],b[i-1],b[i],a[i]],mat);
  }
  function box(color,pos,dims,mat,tilt=0){
    part(color,new T.BoxGeometry(...dims).rotateZ(tilt).translate(...pos),mat);
  }
  function bar(color,a,b,r,mat){
    const m=vec(...a),dir=vec(...b).sub(m);
    const g=new T.CylinderGeometry(r,r,dir.length(),6);
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(vec(0,1,0),dir.normalize()));
    part(color,g.translate(...m.lerp(vec(...b),.5).toArray()),mat);
  }
  function oval(color,p,size,mat,tilt=0){
    part(color,new T.SphereGeometry(1,16,10).scale(...size).rotateZ(tilt).translate(...p),mat);
  }
  function disc(color,p,r,w,mat,n=24){
    const g=new T.CylinderGeometry(r,r,w,n);
    part(color,g.applyQuaternion(axle).translate(...p),mat);
  }
  function wheel(x,s,z,r,truck){
    const w=r*.31,hub=r*(truck?.63:.72),spokes=truck?7:10;
    const face=z+w;
    disc(rubber,[x,r,s*z],r,w*1.82,matte,32);
    part(0x202226,new T.TorusGeometry(r*.87,r*.12,6,32).translate(x,r,s*(z+.51*w)));
    disc(truck?trim:silver,[x,r,s*face],hub,.022,steel);
    disc(black,[x,r,s*(face+.016)],hub*.91,.015);
    if(!truck){
      disc(0x495361,[x,r,s*(face+.026)],hub*.76,.014,steel);
      box(0xf11a2c,[x+.103,r,s*(face+.031)],[.072,.186,.021],paint);
    }
    const pt=(a,l,d)=>[x+cos(a)*l,r+sin(a)*l,s*(face+d)];
    for(let i=0;i<spokes;i++){
      const a=i*2*PI/spokes;
      if(truck){
        panel(0x414853,[pt(a-.32,.055,.049),pt(a-.235,hub*.99,.016),
          pt(a-.115,r*.83,-.011),pt(a+.115,r*.83,-.011),pt(a+.215,hub*.99,.016),pt(a+.32,.055,.049)]);
        panel(0x232931,[pt(a,.062,.052),pt(a-.115,r*.82,-.008),pt(a+.115,r*.82,-.008)]);
      }else{
        panel(0xd2d7de,[pt(a-.31,.044,.072),pt(a-.04,hub,.042),pt(a+.093,hub,.042),pt(a+.31,.044,.072)],steel);
      }
    }
    disc(truck?0x303846:0x9eabb8,[x,r,s*(face+.063)],hub*.24,.034,steel,12);
    disc(black,[x,r,s*(face+.084)],hub*.13,.012);
    if(truck)for(let i=0;i<28;i++){
      const a=2*PI*i/28;
      box(trim,[x+r*.977*cos(a),r+r*.977*sin(a),s*z],[.029,.058,.238],matte,a);
    }
  }
  function build(){
    for(const [mat,list] of parts){
      const mesh=new T.Mesh(mergeGeometries(list),mat);
      mesh.name=name+' · '+(mat.name||'Running lights');
      mesh.castShadow=mesh.receiveShadow=!mat.isMeshBasicMaterial;
      group.add(mesh);for(const g of list)g.dispose();
    }
    return group;
  }
  return {box,bar,oval,disc,panel,strip,wheel,build,part,steel,glazing,paint,light};
}

function cybertruck(){
  const {box,bar,panel,strip,wheel,build,steel,glazing,light}=body('Cybertruck');
  const metal=0xc4c9cf,edge=0xdce2e6,window=0x0b1723;
  box(black,[0,.558,0],[5.25,.46,1.58]);
  box(0x90969d,[.03,.942,0],[5.34,.34,1.835],steel);
  function across(a,b,color,mat){
    panel(color,[[a[0],a[1],a[2]],[b[0],b[1],b[2]],[b[0],b[1],-b[2]],[a[0],a[1],-a[2]]],mat);
  }
  // The upper fold runs uninterrupted from the frunk over the ridge to the bed.
  const nose=[-2.822,1.077,.938],hood=[-1.633,1.431,.91],apex=[-.388,1.882,.776],
    rear=[1.219,1.647,.83],tail=[2.802,1.386,.983];
  across(nose,hood,edge,steel);across(hood,apex,window,glazing);
  across(apex,rear,0x141d27,glazing);across(rear,tail,0x2f3741);
  for(let i=1;i<16;i++){
    const t=i/16;
    box(0x48505a,[1.219+t*1.583,1.65-t*.261,0],[.013,.013,1.65+.298*t]);
  }
  across([-2.82,.615,.943],nose,0xb6bec5,steel);
  across([2.803,.59,.976],tail,0xb1b7bf,steel);
  box(black,[-2.825,1.04,0],[.038,.098,1.915]);
  box(whiteLED,[-2.848,1.058,0],[.019,.047,1.884],light);
  box(0x191e26,[-2.701,.499,0],[.339,.29,1.956]);
  box(0x0c1014,[-2.876,.497,0],[.029,.132,1.19]);
  for(let i=-6;i<=6;i++)box(0x313a42,[-2.894,.498,i*.088],[.011,.114,.015]);
  box(0x747d88,[-2.713,.341,0],[.234,.067,1.34],steel);
  box(black,[2.736,.475,0],[.261,.305,1.988]);
  box(black,[2.815,1.306,0],[.046,.132,1.992]);
  box(redLED,[2.844,1.331,0],[.016,.048,1.969],light);
  box(0x191d22,[2.811,.744,0],[.033,.189,.401]);
  for(const s of [-1,1]){
    const side=([x,y,z])=>[x,y,s*z],pt=(x,y,z=1.003)=>[x,y,s*z];
    const belt=x=>1.096+.048*(x+2.8);
    const sill=[[-2.805,.522],[-2.446,.504],[-2.365,.775],[-2.066,1.026],[-1.601,1.026],[-1.295,.763],[-1.157,.389],
      [1.124,.389],[1.278,.755],[1.577,1.026],[2.043,1.026],[2.344,.748],[2.424,.462],[2.797,.521]];
    const fold=sill.map(([x])=>pt(x,belt(x),.978));
    strip(metal,sill.map(([x,y])=>pt(x,y)),fold,steel);
    // Real polygonal wheel openings, independent from the circular tire mesh.
    for(const x of [-1.833,1.811]){
      wheel(x,s,.89,.451,true);
      const inner=[[-.538,.382],[-.473,.743],[-.233,.934],[.224,.934],[.478,.737],[.561,.375]];
      const outer=[[-.657,.37],[-.572,.808],[-.282,1.062],[.276,1.062],[.578,.808],[.672,.39]];
      strip(0x202631,inner.map(([dx,y])=>pt(x+dx,y,1.085)),outer.map(([dx,y])=>pt(x+dx,y,1.041)));
      strip(trim,outer.map(([dx,y])=>pt(x+dx,y,1.041)),outer.map(([dx,y])=>pt(x+dx,y,.979)));
      strip(black,inner.map(([dx,y])=>pt(x+dx,y,1.085)),inner.map(([dx,y])=>pt(x+dx,y,.767)));
    }
    box(0x1c2430,pt(-.023,.367,.969),[2.475,.119,.151]);
    strip(metal,[nose,hood,apex,rear,tail].map(side),[nose,hood,apex,rear,tail].map(([x])=>pt(x,belt(x),.978)),steel);
    const taper=(x,y)=>pt(x,y,.994-.264*(y-belt(x)));
    panel(window,[taper(-2.307,1.158),taper(-.374,1.839),taper(1.107,1.611),taper(1.302,1.326)],glazing);
    for(const [x,u,v] of [[-1.245,-1.444,1.445],[.002,-.124,1.797],[1.263,1.052,1.625]]){
      bar(0x30373e,pt(x,.409,1.009),pt(x,belt(x),.989),.008);
      bar(black,taper(x,belt(x)+.036),taper(u,v),.027);
    }
    for(const x of [-.113,1.129])box(0x464b52,pt(x,belt(x)-.069,.991),[.137,.019,.022],steel,.042);
    bar(edge,pt(-2.737,belt(-2.737),.979),pt(2.789,belt(2.789),.979),.012,steel);
    bar(edge,side(nose),side(apex),.026,steel);bar(edge,side(apex),side(tail),.025,steel);
    bar(black,pt(-1.28,1.186,.978),pt(-1.332,1.274,1.133),.028);
    box(black,pt(-1.304,1.289,1.164),[.197,.105,.18]);
    box(0x47627b,pt(-1.201,1.292,1.164),[.01,.075,.143],glazing);
    box(whiteLED,pt(-2.877,.596,.792),[.046,.045,.249],light);
    box(0xff8513,pt(-2.544,.787,1.011),[.112,.026,.022],light);
    box(redLED,pt(2.614,1.34,.995),[.294,.043,.023],light);
    box(redLED,pt(2.64,.638,1.007),[.144,.038,.027],light);
  }
  return build();
}

function roadster(){
  const {box,bar,panel,strip,wheel,build,steel,glazing,paint,light,oval,part}=body('Roadster');
  // Sweep an open two-seater hull through nose, arches, doors and haunches.
  // Rings have corresponding vertices to keep the clearcoat highlight smooth.
  const sections=[
    [-1.986,.394,.421,.418],[-1.932,.651,.498,.477],[-1.795,.788,.585,.574],
    [-1.515,.862,.704,.62],[-1.208,.879,.747,.667],[-.95,.847,.701,.723],
    [-.672,.821,.686,.742],[-.368,.809,.658,.691],[.036,.804,.654,.686],
    [.361,.831,.681,.713],[.682,.892,.766,.783],[.966,.91,.836,.84],
    [1.248,.901,.845,.822],[1.592,.862,.786,.788],[1.826,.799,.743,.796],
    [1.935,.693,.689,.763],[1.976,.488,.617,.682]
  ];
  const g=new T.BufferGeometry(),points=[],indices=[];
  sections.forEach(([x,w,y,h],i)=>{
    const d=Math.max(0,Math.abs(x)-1.56);
    const half=[[0,h],[.48*w,h-.007],[.75*w,y],[.915*w,y-.023],[.994*w,y-.096],
      [w,Math.max(.274,y*.554)],[w*.965,.164+.156*d],[w*.86,.138+.158*d],[0,.139+.158*d]];
    const ring=half.concat(half.slice(1,-1).reverse().map(([z,k])=>[-z,k]));
    for(let j=0;j<ring.length;j++){
      points.push(x,ring[j][1],ring[j][0]);
      if(i){
        const n=ring.length,k=i*n+j,l=i*n+(j+1)%n;
        indices.push(k-n,l-n,k,k,l-n,l);
      }
    }
    if(!i||i===sections.length-1)for(let j=1;j<ring.length-1;j++){
      const n=i*ring.length;
      if(i)indices.push(n,n+j,n+j+1);else indices.push(n,n+j+1,n+j);
    }
  });
  g.setAttribute('position',new T.Float32BufferAttribute(points,3));
  g.setIndex(indices);g.computeVertexNormals();part(red,g,paint);
  box(0x17191d,[.021,.174,0],[3.461,.097,1.581]);
  oval(black,[-1.922,.321,0],[.101,.115,.523]);
  oval(0x242834,[-1.969,.298,0],[.062,.062,.415]);
  box(0x30323a,[-1.97,.315,0],[.135,.013,.74]);
  oval(black,[1.906,.407,0],[.094,.136,.665]);
  oval(0x130f15,[.024,.713,0],[.836,.113,.677]);
  oval(trim,[.577,.819,0],[.229,.089,.676]);
  const glassTop=[],glassBottom=[];
  for(let j=-9;j<=9;j++){
    const d=j/9;
    glassTop.push([-.149+.12*d*d,1.18-.041*d*d,.613*d]);
    glassBottom.push([-.827+.205*d*d,.747-.036*d*d,.723*d]);
  }
  strip(0x174361,glassTop,glassBottom,glazing);
  for(let i=1;i<glassTop.length;i++)bar(black,glassTop[i-1],glassTop[i],.026);
  for(const s of [-1,1]){
    const pt=(x,y,z)=>[x,y,z*s];
    for(const x of [-1.201,1.158]){
      const z=x>0?.809:.78;
      const outer=z+.098;
      const arch=[],lip=[];
      for(let n=0;n<=20;n++){
        const a=-.37+(PI+.74)*n/20;
        arch.push(pt(x+.352*cos(a),.315+.352*sin(a),outer+.004));
        lip.push(pt(x+.38*cos(a),.312+.387*sin(a),outer));
      }
      strip(0xf41624,arch,lip,paint);
      panel(black,arch);
      wheel(x,s,z,.317,false);
    }
    oval(0x192632,pt(-1.681,.589,.589),[.242,.043,.117],glazing,.37);
    oval(whiteLED,pt(-1.741,.593,.585),[.126,.022,.066],light,.374);
    oval(black,pt(-1.871,.354,.599),[.053,.076,.118],glazing);
    oval(whiteLED,pt(-1.914,.34,.583),[.024,.023,.06],light);
    oval(black,pt(-1.259,.682,.319),[.202,.018,.071],undefined,.141);
    oval(black,pt(1.91,.603,.505),[.088,.093,.235]);
    for(const z of [.418,.589])oval(0xff4936,pt(1.988,.61,z),[.024,.059,.061],light);
    oval(trim,pt(1.908,.227,.593),[.064,.049,.094],steel);
    panel(black,[pt(.387,.329,.839),pt(.802,.625,.894),pt(.752,.282,.906)]);
    bar(0xef252b,pt(-.924,.219,.834),pt(.794,.24,.874),.046,paint);
    bar(0x590819,pt(.393,.312,.844),pt(.557,.652,.879),.009);
    bar(0xff6770,pt(-.788,.631,.797),pt(.49,.648,.838),.008,paint);
    bar(0x31242a,pt(.269,.607,.837),pt(.375,.612,.843),.013);
    bar(black,pt(-.62,.72,.729),pt(-.029,1.14,.613),.039);
    bar(black,pt(-.47,.681,.772),pt(-.501,.793,.938),.022);
    oval(red,pt(-.53,.808,.934),[.106,.058,.09],paint);
    oval(0x343d50,pt(-.433,.813,.943),[.021,.045,.082],glazing);
    oval(black,pt(.331,.873,.316),[.123,.214,.189],undefined,.19);
    bar(black,pt(.612,.825,.492),pt(.517,1.091,.46),.038);
    bar(black,pt(.517,1.091,.46),pt(.475,1.113,0),.041);
    for(let n=0;n<5;n++)box(0x69121b,pt(.936+.072*n,.849,.341),[.033,.014,.367]);
  }
  // Empty pressurised suit, seated on the left under the open roll hoop.
  oval(0xe6e3df,[.157,.881,.309],[.132,.15,.184]);
  oval(0xf8f5ee,[.142,1.062,.31],[.139,.16,.132]);
  oval(0x1b2838,[.062,1.067,.313],[.096,.112,.133],glazing);
  for(const d of [-.13,.13])bar(0xe7e5e1,[.143,.939,.307+d],[-.176,.866,.309+d],.054);
  bar(0xc8d2db,[-1.881,.514,-.042],[-1.881,.514,.042],.007,steel);
  return build();
}

export function buildVehicles(){
  const truck=cybertruck(),car=roadster(),axisY=vec(0,1,0);
  truck.scale.setScalar(.94);
  for(const surface of car.children)surface.castShadow=false;
  // A distant prop with a foreshortened orbit, separate from the gravity of
  // the local match. Sample the clock directly, including seeks and pauses.
  function frame(camera,portrait,angle,t=0){
    truck.rotation.y=(portrait?.62:.44)+angle;
    truck.position.set(portrait?-.99:-.44,-.024,portrait?-12.04:-10.65).applyAxisAngle(axisY,angle);
    // Keep the truck out of the way when a manual orbit goes behind it.
    truck.visible=camera.position.dot(truck.position)<57 || camera.position.y>4;
    // One inclined ellipse per three-minute match. Use a sky-relative centre
    // so the play camera can follow a runner without dragging the orbit along the pitch.
    const phase=2*PI*((t%180)/180),az=(portrait?-.04:-.214)-angle,alt=portrait?.131:.15;
    const depth=(portrait?94:75)+(portrait?5.5:8.4)*cos(phase);
    const across=(portrait?7.1:11.4)*sin(phase),up=(portrait?3.5:3.3)*cos(phase);
    const horizontal=depth*cos(alt)-up*sin(alt);
    car.position.set(sin(az)*horizontal+cos(az)*across,depth*sin(alt)+up*cos(alt),
      -cos(az)*horizontal+sin(az)*across).add(camera.position);
    car.rotation.set(.20+.30*cos(phase),angle+.26+.52*sin(phase),.16+.24*sin(2*phase),'YXZ');
  }
  return {truck,car,frame};
}
