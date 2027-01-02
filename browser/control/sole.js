// Restrict the intervention to the 28 explicitly named shoe-floor contacts.
// No player transforms, actuator limits, ball, boards or player collisions change.
// Impedance, friction, torsional radius, contact dimensions, contact time,
// tangential damping. The contact force is solved at 200 Hz.
const profiles={stable:[.990,.995,.001,1.45,.030,4,.016,240]};
export function surface(model,profile){
 const p=profiles[profile];
 if(!p)throw Error('Unknown outsole '+profile);
 if(!model.pair_solimp||!model.pair_friction||!model.pair_dim)throw Error('MuJoCo pair parameters missing');
 const floor=model.geom('floor'),floorId=floor.id;floor.delete();
 let count=0;
 for(let i=0;i<(model.nu/29||2);i++)for(const side of ['left','right'])for(let j=1;j<=7;j++){
  const team=i<2?['a','d'][i]:'team'+i;
  const shoe=model.geom(team+'_'+side+'_foot'+j+'_collision'),id=shoe.id;shoe.delete();
  for(let k=0;k<model.npair;k++){
    const a=model.pair_geom1[k],b=model.pair_geom2[k];
    if(!(a===id&&b===floorId||b===id&&a===floorId))continue;
    model.pair_solimp.set(p.slice(0,3),5*k);
    model.pair_friction.set([p[3],p[3],p[4]],5*k);
    model.pair_dim[k]=p[5];
    model.pair_solref[2*k]=p[6]||.016;
    model.pair_solreffriction.set(p[7]?[0,-p[7]]:[.010,1],2*k);
    count++;
  }
 }
 if(count!==14*(model.nu/29||2))throw Error('Missing explicit floor pair');
}
