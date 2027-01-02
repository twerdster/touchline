// Local metres, Z up, with the tap on the back (+X) ledge. Use one mesh for
// the entire kitchen sink, including the drain and the two tap handles.
import * as T from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

export function kitchenSink(){
  const parts=[];
  function append(g,paint){
    const p=g.attributes.position,n=g.attributes.normal;
    const colors=new Float32Array(p.count*3),c=new T.Color(paint);
    for(let i=0;i<p.count;i++){
      // A narrow highlight and a dark band suggest brushed metal even with
      // the phone renderer's sky reflections disabled.
      const band=n.getZ(i)*.66+n.getY(i)*.74;
      const k=paint===chrome?.38+.48*(band*.5+.5)+.6*Math.exp(-90*(band-.28)**2):1;
      colors.set([k*c.r,k*c.g,k*c.b],i*3);
    }
    g.setAttribute('color',new T.BufferAttribute(colors,3));
    parts.push(g);
  }
  const chrome=0xc8d9e5;
  const xyz=[],rgb=[],indices=[],corners=5,stride=4*corners;
  // Sweep from the underside over the rolled rim, down into the bowl.
  // Cooler inner rings bake in a little occlusion below the lip.
  function ring(x,z,w,d,r,paint){
    const color=new T.Color(paint),start=xyz.length/3;
    for(let i=0;i<stride;i++){
      const j=Math.floor(i/corners),a=(j+(i%corners)/(corners-1))*Math.PI/2;
      xyz.push(x+(j===0||j===3?1:-1)*(w/2-r)+r*Math.cos(a),
        (j<2?1:-1)*(d/2-r)+r*Math.sin(a),z);
      rgb.push(color.r,color.g,color.b);
      if(!start)continue;
      const p=start+i,q=start+(i+1)%stride;
      indices.push(p-stride,q-stride,p,p,q-stride,q);
    }
  }
  ring(0,-.310,.511,.810,.048,0xb2c0c7);
  ring(0,-.305,.546,.844,.059,0xd6e0e5);
  ring(0,-.285,.562,.864,.059,0xe7eef0);
  ring(0,-.077,.580,.880,.056,0xf3f6f8);
  ring(0,-.064,.572,.872,.054,0xffffff);
  ring(0,-.060,.554,.854,.050,0xf8fcff);
  ring(-.041,-.060,.442,.809,.073,0xf3f7f9);
  ring(-.041,-.064,.421,.792,.068,0xffffff);
  ring(-.041,-.082,.410,.788,.064,0xd2dfe5);
  ring(-.041,-.225,.395,.772,.073,0xb7cbd6);
  ring(-.041,-.257,.374,.751,.078,0x95aab6);
  ring(-.041,-.270,.326,.701,.088,0xb5c6cf);
  const inner=xyz.length/3-stride;
  for(let i=1;i<stride-1;i++)indices.push(0,i+1,i,inner,inner+i,inner+i+1);
  const body=new T.BufferGeometry();
  body.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
  body.setAttribute('color',new T.Float32BufferAttribute(rgb,3));
  body.setIndex(indices);
  body.computeVertexNormals();
  parts.push(body);
  const point=(x,z)=>new T.Vector3(x,0,z);
  const pipe=new T.CurvePath();
  pipe.add(new T.LineCurve3(point(.228,-.02),point(.228,.163)));
  pipe.add(new T.CubicBezierCurve3(point(.228,.163),point(.228,.33),point(-.018,.33),point(-.018,.163)));
  pipe.add(new T.LineCurve3(point(-.018,.163),point(-.018,.115)));
  append(new T.TubeGeometry(pipe,30,.022,10,false),chrome);
  function cylinder(x,y,z,r,h,color){
    const g=new T.CylinderGeometry(r,r,h,16);
    g.rotateX(Math.PI/2);g.translate(x,y,z);append(g,color);
  }
  cylinder(.228,0,-.052,.049,.02,chrome);
  cylinder(.228,0,-.002,.034,.084,chrome);
  cylinder(-.018,0,.115,.031,.064,chrome);
  cylinder(-.018,0,.083,.027,.008,0x303f48);
  for(const s of [-1,1]){
    cylinder(.228,s*.155,-.050,.046,.02,chrome);
    cylinder(.228,s*.155,-.018,.025,.05,chrome);
    cylinder(.228,s*.155,.013,.036,.030,chrome);
    cylinder(.228,s*.155,.03,.023,.006,s<0?0x137af9:0xe93339);
    const lever=new T.BoxGeometry(.031,.09,.021);
    lever.translate(.228,s*.205,.013);append(lever,chrome);
  }
  cylinder(-.018,0,-.267,.061,.008,chrome);
  cylinder(-.018,0,-.262,.047,.004,0x24333c);
  cylinder(-.018,0,-.258,.030,.006,chrome);
  for(const g of parts)g.deleteAttribute('uv');
  const geometry=mergeGeometries(parts);
  for(const g of parts)g.dispose();
  return new T.Mesh(geometry,new T.MeshStandardMaterial({vertexColors:true,roughness:.27,metalness:.17}));
}
