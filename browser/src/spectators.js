import * as T from 'three';

const v=(x=0,y=0,z=0)=>new T.Vector3(x,y,z);
const smooth=(x,a,b)=>T.MathUtils.smoothstep(x,a,b);
const clamp=T.MathUtils.clamp;

// Read the exported neutral stance once, before the first streamed pose. Fit
// one reduced, vertex-coloured mesh per articulated section using spatial
// clustering. Fans inherit the exact player shell without cloning 30 links
// and all their material passes for every person on the touchline.
function fanModel(bodies,compact) {
  const origin=bodies[1].position, point=p=>v(p.y-origin.y,p.z,p.x-origin.x);
  const anchor=id=>point(bodies[id].position);
  const waist=anchor(15), chin=anchor(16).add(v(0,.337,-.01));
  const shoulder=[anchor(18),anchor(25)], elbow=[anchor(20),anchor(27)];
  const wrist=[anchor(23),anchor(30)];
  const hip=[anchor(2),anchor(8)],knee=[anchor(5),anchor(11)],ankle=[anchor(7),anchor(13)];
  const pelvis=anchor(1);
  const pins=[pelvis,waist,chin,...shoulder,...elbow,...wrist,...hip,...knee,...ankle];
  const jointByLink=[null,0,9,9,9,11,11,13,10,10,10,12,12,14,1,1,1,3,3,3,5,5,5,7,4,4,4,6,6,6,8];
  const sections=pins.map(()=>({positions:[],normals:[],colors:[],indices:[]}));
  const p=v(),n=v(),color=new T.Color();
  for(let link=1;link<=30;link++){
    const root=bodies[link];
    root.updateWorldMatrix(true,true);
    const inv=root.matrixWorld.clone().invert();
    root.traverse(mesh=>{
      if(!mesh.isMesh)return;
      const local=inv.clone().multiply(mesh.matrixWorld).premultiply(root.matrix);
      const basis=new T.Matrix3().getNormalMatrix(local);
      const {position,normal,color:tint}=mesh.geometry.attributes,index=mesh.geometry.index;
      const cells=new Map(), lookup=[],parts=[];
      for(let i=0;i<position.count;i++){
        p.fromBufferAttribute(position,i).applyMatrix4(local);
        n.fromBufferAttribute(normal,i).applyMatrix3(basis);
        const j=link===16&&p.z>=chin.y?2:jointByLink[link];
        const bin=(compact?1.38:1)*(j===0||j===1?.029:j===2?.018:j>=13?.022:j>=9?.032:j>=7?.013:.019);
        const key=j*1e9+Math.round((p.x-origin.x)/bin)*1e6+
          Math.round((p.y-origin.y)/bin)*1e3+Math.round(p.z/bin);
        const {positions:a,normals:b,colors:c}=sections[j], pin=pins[j];
        let k=cells.get(key);
        if(k===undefined){
          k=a.length/3;cells.set(key,k);
          a.push(0,0,0);b.push(0,0,0);c.push(0,0,0,0);
        }
        const at=k*3,shade=k*4;
        a[at]+=p.y-origin.y-pin.x;a[at+1]+=p.z-pin.y;a[at+2]+=p.x-origin.x-pin.z;
        b[at]+=n.y;b[at+1]+=n.z;b[at+2]+=n.x;
        if(tint)color.fromBufferAttribute(tint,i);
        else color.copy(mesh.material.color);
        // Neutral aluminium in place of the competitors' team bands.
        if(color.r>color.g*2.6&&color.r>color.b*3)color.setHex(0x91afc6);
        c[shade]+=color.r;c[shade+1]+=color.g;c[shade+2]+=color.b;c[shade+3]++;
        lookup.push(k);parts.push(j);
      }
      for(let i=0;i<(index?index.count:position.count);i+=3){
        const a=index?index.getX(i):i,b=index?index.getX(i+1):i+1,c=index?index.getX(i+2):i+2;
        if(parts[a]!==parts[b]||parts[b]!==parts[c])continue;
        const j=lookup[a],k=lookup[b],l=lookup[c];
        if(j!==k&&k!==l&&l!==j)sections[parts[a]].indices.push(j,k,l);
      }
    });
  }
  // The playing robot has a rigid head. A short black flex collar bridges
  // the new swivel even at the most oblique glance toward the near corner.
  const collar=new T.CylinderGeometry(.039,.046,.101,12).translate(
    chin.x-waist.x,chin.y-waist.y,chin.z-waist.z);
  const chest=sections[1], offset=chest.positions.length/3;
  chest.positions.push(...collar.attributes.position.array);
  chest.normals.push(...collar.attributes.normal.array);
  for(let i=0;i<collar.attributes.position.count;i++)chest.colors.push(.008,.01,.013,1);
  for(const ix of collar.index.array)chest.indices.push(offset+ix);
  collar.dispose();
  const geometry=sections.map(({positions:a,normals:b,colors:c,indices})=>{
    const g=new T.BufferGeometry(),rgb=[];
    for(let i=0;i<a.length/3;i++){
      const at=3*i,s=4*i,count=c[s+3];
      for(let k=0;k<3;k++){a[at+k]/=count;rgb.push(c[s+k]/count)}
    }
    for(const [name,data] of [['position',a],['normal',b],['color',rgb]])
      g.setAttribute(name,new T.Float32BufferAttribute(data,3));
    g.normalizeNormals();
    return g.setIndex(indices);
  });
  const floor=ankle.map((a,k)=>{
    geometry[13+k].computeBoundingBox();
    return a.y+geometry[13+k].boundingBox.min.y;
  });
  // Measure each limb once. Retain the shell's own dimensions and neutral
  // direction, including the slight bend in the elbows and knees.
  const limb=(base,mid,end,origin)=>base.map((start,k)=>{
    const upper=mid[k].clone().sub(start),lower=end[k].clone().sub(mid[k]);
    return {start:start.clone().sub(origin),a:upper.length(),b:lower.length(),
      upper:upper.normalize(),lower:lower.normalize()};
  });
  return {geometry,floor,pelvis,ankle,arms:limb(shoulder,elbow,wrist,waist),
    legs:limb(hip,knee,ankle,pelvis),waist:waist.clone().sub(pelvis),neck:chin.clone().sub(waist)};
}

// A fan plants one foot, transfers weight, steps in with the other, then
// holds that new stance until the action moves away. Time is match time.
function updateStep(f,now,pressure,reset){
  if(reset){
    f.lead=0;f.from=0;f.to=0;f.stepAt=-Infinity;f.net=0;
  }
  if(pressure>f.threshold)f.net=1;
  if(pressure<.28)f.net=0;
  if(f.net!==f.to&&now-f.stepAt>1.12){
    f.from=f.to;f.to=f.net;f.stepAt=now;
  }
  const u=clamp((now-f.stepAt)/f.stepTime,0,1);
  f.lead=T.MathUtils.lerp(f.from,f.to,smooth(u,.21,.93));
  f.swing=Math.sin(Math.PI*smooth(u,.21,.93));
  f.transfer=Math.sin(Math.PI*smooth(u,0,1));
}

// Clip envelopes have independent attack, sustain and release times. Staggering
// the response to a shared event avoids a single crowd-wide animation loop.
const pulse=(age,a,b,c,d)=>smooth(age,a,b)*(1-smooth(age,c,d));
const mix=T.MathUtils.lerp;
function reaction(){
  let last,goals,goalAt,missAt,shotAt,shotSide,shotZ,previous=v();
  return (now,score,ball,players)=>{
    const total=score[0]+score[1];
    const reset=last===undefined||now<last||total<goals;
    const elapsed=reset?0:now-last,dt=Math.min(.2,elapsed);
    if(reset){
      goalAt=missAt=shotAt=-Infinity;
      shotSide=0;
    }else if(total>goals){
      goalAt=now;
      shotSide=0;missAt=shotAt=-Infinity;
    }else if(elapsed>0&&elapsed<.27&&now-goalAt>.94){
      const vx=(ball.x-previous.x)/elapsed,vz=(ball.z-previous.z)/elapsed;
      const side=Math.sign(ball.x),speed=Math.hypot(vx,vz);
      const gap=7.5-Math.abs(ball.x),eta=gap/(side*vx);
      // Ignore manual ball placement and line returns, which can move
      // several metres between two samples without a strike.
      if(speed>13||Math.abs(side*vx)>11)shotSide=0;
      else if(side*vx>1.45&&eta>=0&&eta<.98&&Math.abs(ball.z+vz*eta)<1.96&&ball.y<1.86){
        if(!shotSide||side!==shotSide||now-shotAt>1.1)shotAt=now;
        shotSide=side;shotZ=ball.z+vz*eta;
      }else if(shotSide&&now-shotAt<1.35){
        const offPost=Math.abs(shotZ)>1.34&&shotSide*ball.x>7.4;
        const block=shotSide*previous.x>6.15&&shotSide*vx<-.34;
        if(offPost||block){missAt=now;shotSide=0}
      }else shotSide=0;
    }
    if(reset||elapsed>0)previous.copy(ball);
    last=now;goals=total;
    const [a,b]=players;
    const far=Math.max(Math.hypot(ball.x-a.x,ball.z-a.z),Math.hypot(ball.x-b.x,ball.z-b.z));
    const duel=(1-smooth(far,.66,1.86))*(1-smooth(Math.hypot(a.x-b.x,a.z-b.z),.87,2.16));
    const threat=smooth(Math.abs(ball.x),5.44,7.26)*(1-smooth(Math.abs(ball.z),.95,2.36));
    return {reset,dt,goalAt,missAt,shotAt,pressure:Math.max(duel,.87*threat)};
  };
}

export function buildSpectators(bodies,compact=false) {
  const group=new T.Group();
  group.name='Touchline spectators';
  const rig=fanModel(bodies,compact);
  const {geometry,floor,pelvis,ankle,arms,legs,waist,neck}=rig;
  // Each small group has a different mix of reactions. Left and right here
  // describe the robot, so the spectator's left is screen right from the pitch.
  const fans=[[-6.24,-6.56,'pump'],[-5.28,-6.22,'clap'],[-3.91,-6.38,'jump'],[-2.45,-6.16,'wave'],
    [1.8,-6.4,'clap'],[3.1,-6.21,'jump'],[4.84,-6.35,'pump'],[6.13,-6.58,'both']].map(([x,z,style],i)=>({
    x,z,style,heading:Math.atan2(-x,-z),scale:1+.021*Math.sin(i*13.837),
    phase:i*2.39996,lag:.05+(i*7%11)*.035,gaze:0,focus:0,side:i%3===0?-1:1,
    rate:.84+.06*((i*3)%7),threshold:.44+.041*((i*5)%8),stepTime:.41+.024*(i%5),stepLength:.139+.02*(i%4)
  }));
  const names=['Pelvis','Chest','Visor','Left arm','Right arm','Left forearm','Right forearm',
    'Left hand','Right hand','Left thigh','Right thigh','Left shin','Right shin','Left shoe','Right shoe'];
  const mat=new T.MeshStandardMaterial({vertexColors:true,roughness:.44,metalness:.16});
  const meshes=geometry.map((g,i)=>{
    const mesh=new T.InstancedMesh(g,i===2?new T.MeshStandardMaterial({
      vertexColors:true,roughness:.16,metalness:.22}):mat,fans.length);
    mesh.name=names[i];
    mesh.castShadow=!compact;mesh.receiveShadow=true;
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    mesh.boundingSphere=new T.Sphere(v(0,1,-6.34),7.55);
    group.add(mesh);
    return mesh;
  });
  const node=new T.Object3D(),matrices=meshes.map(()=>new T.Matrix4());
  function place(i,j,parent,p,scale=1){
    node.position.copy(p);node.scale.setScalar(scale);node.updateMatrix();
    const m=matrices[j].copy(node.matrix);
    if(parent>=0)m.premultiply(matrices[parent]);
    meshes[j].setMatrixAt(i,m);
  }
  function joint(i,j,parent,p,rx,ry,rz,scale=1){
    node.rotation.set(rx,ry,rz,'YXZ');
    place(i,j,parent,p,scale);
  }

  // Solve two bones with a bend direction. The feet have world-space
  // targets, while the arms reach relative to the rotated shoulder line.
  const line=v(),pole=v(),bend=v(),axis=v(),wrist=v(),palm=v(),local=v();
  function solve(i,j,parent,limb,target,px,py,pz,hand){
    const {start,a,b,upper,lower}=limb;
    line.copy(target).sub(start);
    const length=clamp(line.length(),Math.abs(a-b)+.002,a+b-.0002);
    line.normalize();
    pole.set(px,py,pz);pole.addScaledVector(line,-line.dot(pole)).normalize();
    const along=(a*a-b*b+length*length)/(2*length);
    bend.copy(start).addScaledVector(line,along).addScaledVector(pole,Math.sqrt(Math.max(0,a*a-along*along)));
    axis.subVectors(bend,start).normalize();
    node.quaternion.setFromUnitVectors(upper,axis);
    place(i,j,parent,start);
    wrist.copy(start).addScaledVector(line,length);
    axis.subVectors(wrist,bend).normalize();
    node.quaternion.setFromUnitVectors(lower,axis);
    place(i,j+2,parent,bend);
    if(hand){
      // Articulate at the cuff so palms can face each other during a clap.
      if(hand.align>0){
        palm.set(hand.x,hand.y,hand.z).normalize();
        axis.lerp(palm,hand.align).normalize();
        node.quaternion.setFromUnitVectors(lower,axis);
      }
      place(i,j+4,parent,wrist);
    }else{
      node.quaternion.identity();
      place(i,j+4,parent,target);
    }
  }
  const observe=reaction(),origin=v(),root=v(),goal=v(),hand={},feet=[v(),v()];
  function frame({time,score,lunar,camera,players,ball}){
    const now=time||0;
    const {reset,dt,goalAt,missAt,shotAt,pressure}=observe(now,score,ball,players);
    group.visible=!(camera.position.z< -5.6&&camera.position.y<4.5);
    for(const [i,f] of fans.entries()){
      const {x,z,heading,scale,phase,lag,rate,side,style}=f;
      const dist=Math.hypot(ball.x-x,ball.z-z);
      const az=clamp(Math.atan2(ball.x-x,ball.z-z)-heading,-1.32,1.32);
      const elevation=Math.atan2(1.25-ball.y,dist);
      const t=now-goalAt-lag,miss=now-missAt-lag,shot=now-shotAt-lag;
      const cheer=pulse(t,0,.35,2.05+.12*(i%4),3.18+.08*(i%4));
      const shock=pulse(miss,0,.32,.86,1.69);
      const anticipation=pulse(shot,0,.2,.78,1.26)*(1-shock);
      const attention=Math.max(pressure*(.97-.21*smooth(dist,3.9,9)),anticipation);
      f.focus=mix(f.focus,attention,reset?1:1-Math.exp(-dt*(attention>f.focus?6.8:2.85)*rate));
      // A brief look at a neighbour, followed by a return to play. Glances
      // and conversational gestures fade when a challenge starts.
      const cycle=(now+1.27*i)%(10.4+rate*3.2);
      const social=pulse(cycle,3.3,3.85,4.52,5.18)*(1-f.focus)*(1-anticipation)*(1-cheer)*(1-shock);
      const glance=(i%2===0?1:-1)*social;
      const direction=mix(az,(i%2===0?.88:-.88),social);
      f.gaze=mix(f.gaze,direction,reset?1:1-Math.exp(-dt*(7.8+rate)));
      const focus=f.focus*(1-cheer)*(1-shock);
      updateStep(f,now,focus,reset);
      const clock=now*rate+phase,breath=Math.sin(clock*2.32),sway=Math.sin(clock*1.38);
      const pump=cheer?.5+.5*Math.sin(t*rate*10.7+phase):0;
      const hopTime=style==='jump'?t-.26:-1;
      // Compact two-foot hop with a loading crouch and landing compression.
      const hop=hopTime>0&&hopTime<.32?4.905*hopTime*(.32-hopTime):0;
      const load=style==='jump'?pulse(t,0,.14,.16,.26)+.83*pulse(t,.58,.7,.73,.95):0;
      const shift=.044*sway+.012*glance+.012*Math.sin(clock*.73)-side*f.transfer*.065+cheer*side*.023*(2*pump-1);
      const squat=.012+.005*breath+focus*(.071+.011*(i%4))+.092*load+.025*cheer*(1-pump);
      const forward=-.025-.04*focus+f.lead*.069-.044*load;
      origin.set(x,lunar?-.023:.002,z);
      node.rotation.set(0,heading,0);node.position.copy(origin);node.scale.setScalar(scale);node.updateMatrix();
      const localToWorld=node.matrix;
      root.set(shift,pelvis.y-floor[0]+hop-squat,forward);
      // Keep each stance within the measured reach of both legs. A wide
      // step or a large lateral weight transfer lowers the pelvis as needed.
      for(let k=0;k<2;k++){
        const sign=1-2*k,lead=sign===side,foot=feet[k],leg=legs[k];
        foot.copy(ankle[k]);
        foot.x+=sign*(.017+.013*(i%3)+(lead?.032*f.lead:0));
        foot.y+=hop-floor[k]+(lead?.059*f.swing:0);
        foot.z+=(lead?.014+f.lead*f.stepLength:-.031);
        const dx=foot.x-root.x-leg.start.x,dz=foot.z-root.z-leg.start.z;
        const reach=Math.sqrt(Math.max(0,(leg.a+leg.b-.0004)**2-dx*dx-dz*dz));
        root.y=Math.min(root.y,foot.y-leg.start.y+reach);
      }
      local.copy(root).applyMatrix4(localToWorld);
      joint(i,0,-1,local,0,heading,0,scale);
      for(let k=0;k<2;k++){
        goal.copy(feet[k]).sub(root);
        solve(i,9+k,0,legs[k],goal,k===0?.12:-.12,0,1,null);
      }
      const lean=.065+.016*breath+focus*(.27+.043*(i%3))+.19*load-.15*cheer-.14*shock;
      const twist=.47*f.gaze+.028*sway+cheer*side*.14*(pump-.5);
      joint(i,1,0,waist,lean,twist,.024*sway+.054*cheer*side*(2*pump-1));
      joint(i,2,1,neck,clamp(elevation*(1-social)-lean-.07*anticipation-.24*cheer+.15*shock,-.45,.55),
        f.gaze-twist+(shock?.16*shock*Math.sin(11*miss):0),-.026*sway+.11*shock*side);
      for(let k=0;k<2;k++){
        const sign=1-2*k,dominant=sign===side;
        // Wrist positions in the chest frame, relative to each shoulder.
        const rest=.5+.5*Math.sin(.88*clock+sign*.42);
        let lateral=.054+.022*rest, high=-.345+.042*rest,front=.062+.069*rest;
        if(dominant&&i%3===0){lateral=.004;high=-.231;front=.071}
        if(style==='clap'){lateral=-.054;high=-.18+.015*breath;front=.206}
        if((i%2===0?1:-1)===sign){
          lateral=mix(lateral,.135,social);
          high=mix(high,-.046+.045*Math.sin(cycle*8.1),social);
          front=mix(front,.257,social);
        }
        const taut=focus*(dominant?1:.8);
        const call=dominant&&(i===1||i===3||i===6);
        lateral=mix(lateral,call?-.081:-.023,taut);
        high=mix(high,call?.078:-.068+.049*breath,taut);
        front=mix(front,call?.173:.265,taut);
        const reach=anticipation*(1-cheer)*(dominant?1:.23);
        lateral=mix(lateral,.035,reach);high=mix(high,.048,reach);front=mix(front,.34,reach);
        let align=0;
        if(shock){
          const clutch=i%3!==0||dominant;
          lateral=mix(lateral,clutch?-.004:.182,shock);
          high=mix(high,clutch?.166:-.015,shock);
          front=mix(front,clutch?.103:.212,shock);
          align=shock*.75;
        }
        if(cheer){
          let across=.13,up=.296+.045*pump,out=.09;
          if(style==='clap'){
            const beat=(1-Math.cos((t-.22)*rate*16.2))*.5;
            across=-.118+.139*beat;up=.046+.059*Math.sin(t*rate*3.73);out=.232;
            align=cheer;
          }else if(style==='pump'){
            up=dominant?.16+.167*pump:-.036+.068*(1-pump);across=dominant?.061:.026;
            out=dominant?.17-.05*pump:.218;
          }else if(style==='wave'){
            across=dominant?.08+.14*Math.sin(7.45*t):.065;
            up=dominant?.308:.044+.082*pump;out=dominant?.087:.222;
          }else if(style==='jump'){
            across=.119+.061*pump;up=.315-.064*load;out=.065;
          }
          lateral=mix(lateral,across,cheer);high=mix(high,up,cheer);front=mix(front,out,cheer);
        }
        goal.copy(arms[k].start);goal.x+=sign*lateral;goal.y+=high;goal.z+=front;
        hand.align=align;hand.x=shock?-sign*.51:0;hand.y=.96;hand.z=.35;
        solve(i,3+k,1,arms[k],goal,sign*.64,-.87,-.75,hand);
      }
    }
    for(const mesh of meshes)mesh.instanceMatrix.needsUpdate=true;
  }
  return {group,frame,rig};
}
