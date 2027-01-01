// The pads occupy the shelf behind the main hab. A foreshortened perspective
// model keeps the far lander and its work lights inside the phone depth range.
import * as T from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

const tau=2*Math.PI, v=(...p)=>new T.Vector3(...p);
const yaw=a=>new T.Quaternion().setFromAxisAngle(v(0,1,0),a);
const roll=a=>new T.Quaternion().setFromAxisAngle(v(0,0,1),a);

export function outpost(site) {
  const {group,box,cyl,rod,cable,white,light,trim,graphite,dark,orange,gold,glass,skyGlass,ice,beacon}=site;
  // Six-wheel service vehicle parked across the access road. The paired
  // rocker beams and independent hubs leave daylight under the chassis.
  function rover(x,z) {
    const centre=v(x,0,z),heading=yaw(.39);
    const toSite=p=>v(...p).sub(centre).applyQuaternion(heading).add(centre).toArray();
    const rotate=q=>q?heading.clone().multiply(q):heading;
    const box=(mat,p,d,q)=>site.box(mat,toSite(p),d,rotate(q));
    const cyl=(mat,p,r,h,q,n,k)=>site.cyl(mat,toSite(p),r,h,rotate(q),n,k);
    const rod=(mat,a,b,r)=>site.rod(mat,toSite(a),toSite(b),r);
    box(graphite,[x,.65,z],[3.28,.34,1.55]);
    box(trim,[x,.85,z],[3.46,.113,1.63]);
    const axle=new T.Quaternion().setFromAxisAngle(v(1,0,0),Math.PI/2);
    for(const s of [-1,1]){
      for(let i=-1;i<=1;i++){
        const a=x+1.33*i,b=z+s*.94;
        cyl(dark,[a,.418,b],.43,.334,axle,16);
        cyl(graphite,[a,.418,b+s*.143],.32,.104,axle);
        cyl(light,[a,.418,b+s*.197],.20,.04,axle,10);
        cyl(trim,[a,.418,b+s*.227],.107,.04,axle,8);
        if(i)rod(trim,[a,.418,b],[x,.73,b],.053);
        for(let j=0;j<6;j++){
          const t=j*tau/6;
          cyl(dark,[a+.14*Math.cos(t),.418+.14*Math.sin(t),b+s*.224],.028,.033,axle,6);
        }
        box(trim,[a,.921,b],[.586,.044,.407]);
        for(const k of [-1,1])box(trim,[a+k*.37,.853,b],[.235,.044,.407],roll(-k*.705));
        for(let n=0;n<12;n++){
          const t=n*tau/12;
          box(graphite,[a+.43*Math.sin(t),.418+.43*Math.cos(t),b],[.084,.03,.361],roll(-t));
        }
      }
      box(white,[x-.935,1.377,z+s*.09],[1.296,.94,1.45]);
      box(dark,[x-.94,1.657,z+s*.83],[1.24,.584,.075]);
      box(skyGlass,[x-1,1.66,z+s*.87],[.98,.44,.036]);
      box(graphite,[x-.761,1.655,z+s*.91],[.054,.486,.039]);
      rod(trim,[x-1.36,1.988,z+s*.892],[x-1.744,1.27,z+s*.892],.047);
      rod(trim,[x-1.744,1.27,z+s*.892],[x-1.628,.968,z+s*.892],.048);
      rod(white,[x-.252,1.317,z+s*.857],[x-.252,1.923,z+s*.857],.048);
      box(trim,[x-.467,1.272,z+s*.919],[.14,.034,.039]);
      box(orange,[x-.955,1.126,z+s*.862],[1.29,.13,.042]);

      rod(graphite,[x+.034,1.023,z+s*.7],[x+1.653,1.023,z+s*.7],.048);
    }
    box(white,[x-.826,1.991,z],[1.319,.133,1.88]);
    box(graphite,[x-1.567,1.617,z],[.138,.832,1.744],roll(-.447));
    box(skyGlass,[x-1.631,1.653,z],[.067,.633,1.566],roll(-.447));
    box(graphite,[x-1.681,1.675,z],[.067,.699,.069],roll(-.447));
    box(white,[x-1.698,1.169,z],[.26,.237,1.788]);
    box(graphite,[x-1.846,1.13,z],[.05,.093,.84]);
    box(trim,[x-1.758,.947,z],[.239,.122,1.94]);
    for(const s of [-1,1]){
      box(ice,[x-1.838,1.167,z+s*.682],[.061,.081,.276]);
      box(dark,[x-.683,2.091,z+s*.74],[.768,.09,.078]);
      rod(trim,[x-.201,1.319,z+s*.746],[x+.256,1.792,z+s*.746],.03);
      rod(trim,[x+.256,1.792,z+s*.746],[x+1.579,1.792,z+s*.746],.028);
      rod(trim,[x+1.579,1.792,z+s*.746],[x+1.579,1.048,z+s*.746],.028);
    }
    box(white,[x+.692,1.177,z],[1.46,.53,1.308]);
    for(let i=0;i<3;i++)box(trim,[x+.18+.52*i,1.19,z],[.058,.58,1.37]);
    cyl(trim,[x+.623,1.977,z],.043,1.122);
    box(dark,[x+.623,2.473,z],[.435,.247,.221]);
    for(const s of [-1,1])cyl(glass,[x+.623+s*.105,2.473,z+.123],.067,.073,axle,12);
    cyl(beacon,[x+.623,2.658,z],.068,.114);

    // Two wheel trails pressed into the level dust. Share one transparent
    // batch, avoiding per-mark alpha blending and shadow-map passes.
    const trail=[];
    for(const s of [-1,1])for(let i=0;i<53;i++){
      const d=i*.108,u=d-1.17,curve=.033*Math.max(0,u)**2;
      const path=toSite([x+d,-.022,z+s*.944+curve]);
      for(const k of [-1,1]){
        const g=new T.PlaneGeometry(.041,.16);
        g.rotateX(-Math.PI/2).translate(0,0,k*.078).rotateY(.39-.066*Math.max(0,u)+k*.19);
        g.translate(...path);trail.push(g);
      }
    }
    const tracks=new T.Mesh(mergeGeometries(trail),new T.MeshBasicMaterial({
      color:0x282935,transparent:true,opacity:.37,depthWrite:false,
      polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,
    }));
    for(const g of trail)g.dispose();
    tracks.name='Rover tread impressions';group.add(tracks);
  }
  rover(9.676,3.25);

  // Insulated tanks, service lines and a low horizontal cargo hangar.
  for(let i=0;i<3;i++){
    const x=-14.8+1.545*i,z=-4.56;
    cyl(graphite,[x,.25,z],.678,.43);
    cyl(i===1?light:white,[x,1.63,z],.701,2.45,undefined,20);
    cyl(light,[x,2.969,z],.704,.226,undefined,20,.56);
    cyl(graphite,[x,3.146,z],.252,.164);
    for(const y of [.729,2.359,2.791])cyl(y===2.359?orange:trim,[x,y,z],.726,.092);
    for(const s of [-1,1])rod(trim,[x+s*.385,.475,z+.563],[x+s*.385,2.78,z+.563],.036);
    cable(gold,[[x,3.25,z],[x,3.382,z+.457],[x,3.042,z+.906],[x,.458,z+.906],[x,.179,z+1.17]],.051);
  }
  rod(graphite,[-15.5,.23,-3.4],[-8.09,.23,-3.4],.115);
  const span=roll(-Math.PI/2);
  for(let i=0;i<8;i++){
    const x=-6.87+i*1.46;
    cyl(i%3===0?light:white,[x,1.507,-8.52],2.13,1.448,span,24);
    cyl(trim,[x-.7,1.507,-8.52],2.159,.097,span,24);
    box(graphite,[x,1.796,-6.445],[1.21,.658,.196]);
    box(i%3?glass:skyGlass,[x,1.796,-6.327],[1.076,.474,.05]);
    box(white,[x,2.172,-6.347],[1.266,.053,.283]);
    box(orange,[x,.75,-6.52],[1.449,.181,.046]);
  }
  for(let i=0;i<2;i++){
    const x=1.15+i*1.11;
    cyl(graphite,[x,3.67,-8.2],.282,.306);
    rod(trim,[x,3.739,-8.2],[x,4.93-i*.38,-8.2],.05);
    cyl(ice,[x,4.98-i*.38,-8.2],.064,.124);
  }

  // Keep the deep-space vehicle in its own batch, separate from the primary
  // shadow atlas. Its brushed highlights are baked into the curved profiles.
  const parts=[], steel=0xb0bdc4, porcelain=0xe2e7e5, seam=0x627180;
  const charcoal=0x192432, bay=0x244766;
  function part(g,color,x,y,z,q) {
    if(q)g.applyQuaternion(q);
    g.translate(x,y,z);
    const tint=new T.Color(color), n=g.attributes.position.count, colors=new Float32Array(3*n);
    for(let i=0;i<n;i++)tint.toArray(colors,3*i);
    g.setAttribute('color',new T.BufferAttribute(colors,3));
    parts.push(g);
  }
  function drum(color,y,r,h,top=r,x=0,z=0,n=40){
    part(new T.CylinderGeometry(top,r,h,n),color,x,y,z);
  }
  function block(color,x,y,z,w,h,d,q){
    part(new T.BoxGeometry(w,h,d),color,x,y,z,q);
  }
  function strut(color,a,b,r){
    const p=v(...a),q=v(...b),dir=q.clone().sub(p),mid=p.lerp(q,.5);
    part(new T.CylinderGeometry(r,r,dir.length(),8),color,mid.x,mid.y,mid.z,
      new T.Quaternion().setFromUnitVectors(v(0,1,0),dir.normalize()));
  }
  drum(0x48515d,-.71,4.48,1.52,3.77);
  drum(0x8a949a,.07,3.79,.064);
  drum(charcoal,.106,2.96,.026);
  drum(0x6a727d,.13,2.79,.029);
  drum(charcoal,1.418,1.038,.48);
  for(let i=0;i<6;i++){
    const a=i*tau/6+.21,s=Math.sin(a),c=Math.cos(a),at=(r,y)=>[r*s,y,r*c];
    drum(charcoal,.974,.251,.57,.43,.63*s,.63*c,14);
    strut(porcelain,at(1.045,2.79),at(2.217,.356),.108);
    strut(seam,at(.97,1.436),at(2.217,.358),.079);
    strut(steel,at(.995,2.21),at(1.49,1.841),.069);
    drum(steel,.279,.304,.19,.68,2.21*s,2.21*c,10);
    drum(charcoal,.18,.374,.076,undefined,2.21*s,2.21*c,10);
  }
  // Rolled barrel sections, split bands and a continuous ogive.
  drum(steel,4.491,1.104,6.073);
  for(let i=0;i<13;i++){
    const y=1.704+.438*i;
    drum([0xa5b0ba,0xb6c1c9,0xb0bfc9,0xafbbc4][i%4],y,1.119,.432);
    drum(seam,y-.211,1.124,.013);
  }
  for(const y of [1.5,2.847,6.22,7.345])drum(seam,y,1.13,.054);
  drum(porcelain,8.638,1.116,2.48);
  drum(charcoal,7.798,1.135,.332);
  drum(steel,8.574,1.131,.095);
  drum(charcoal,9.45,1.135,.69);
  for(let k=0;k<24;k++){
    const a=k*tau/24, s=Math.sin(a),c=Math.cos(a);
    block(k%3?bay:0x355a77,s*1.137,9.51,c*1.137,.22,.456,.036,yaw(a));
    block(steel,s*1.138,7.807,c*1.138,.073,.37,.04,yaw(a));
    if(k%3===0)block(charcoal,s*1.13,8.29,c*1.13,.153,.126,.055,yaw(a));
  }
  const profile=[[1.115,9.857],[1.101,10.338],[1.049,10.811],[.94,11.19],[.785,11.578],
    [.611,11.94],[.417,12.224],[.239,12.421],[.132,12.502],[.072,12.529],[0,12.531]];
  part(new T.LatheGeometry(profile.map(p=>new T.Vector2(...p)),40),porcelain,0,0,0);
  drum(steel,9.872,1.136,.064);
  // Side service spine and folded stabilisers, kept clear of the leg trusses.
  for (const sign of [-1,1]) {
    const side=sign*1.057;
    block(steel,side,4.935,.226,.146,6.565,.117);
    for(const [y,height,dx] of [[3.16,2.6,.47],[10.074,1.18,.224]]) {
      const shape=new T.Shape();
      shape.moveTo(.969,y-.37*height);
      shape.lineTo(1.112+dx,y-.485*height);
      shape.lineTo(1.112+dx,y-.185*height);
      shape.lineTo(1.015,y+.403*height);
      shape.lineTo(.969,y+.403*height);
      shape.closePath();
      const fin=new T.ExtrudeGeometry(shape,{depth:.113,bevelEnabled:false});
      // The extruded contour has hard edge normals and unshared vertices.
      fin.setIndex(Array.from({length:fin.attributes.position.count},(_,i)=>i));
      part(fin,steel,0,0,-.056*sign,yaw(sign===1?0:Math.PI));
      strut(seam,[sign*(1.108+dx),y-.18*height,0],[sign*1.018,y+.408*height,0],.024);
    }
  }
  for(let i=0;i<16;i++){
    const a=i*tau/16;
    block(i%2?porcelain:0xf17831,3.54*Math.sin(a),.214,3.54*Math.cos(a),.292,.178,.153,yaw(a));
  }
  const ship=new T.Mesh(mergeGeometries(parts),new T.MeshStandardMaterial({
    vertexColors:true,metalness:.31,roughness:.39,
  }));
  for(const g of parts)g.dispose();
  ship.name='Lunar cargo lander and pad';
  ship.position.set(-19.28,0,-17.9);
  ship.rotation.y=.147;
  group.add(ship);
}
