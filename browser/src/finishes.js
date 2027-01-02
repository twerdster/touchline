import {DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat} from 'three';

// A single linear 128² tile shared by all links. RG encodes the slopes of
// the yarn, B its height, A a separate rolled-metal grain. Every channel
// tends to neutral as the stitches and tooling marks disappear into mips.
function surfaceMap(renderer){
  const n=128, pixels=new Uint8Array(n*n*4), tau=2*Math.PI/n;
  const height=new Float32Array(n*n);
  let state=2718;
  const grain=()=>((state=(Math.imul(1664525,state)+1013904223)>>>0)>>>16)/65535-.5;
  for(let y=0;y<n;y++){
    const row=7*tau*y, shift=.8*Math.sin(row), loop=Math.sin(row);
    const line=grain();
    for(let x=0;x<n;x++){
      const warp=8*tau*x+shift, k=y*n+x;
      height[k]=.5+.24*Math.sin(warp)*loop+.092*Math.cos(2*warp+row)
        +.065*Math.cos(2*warp-row)*Math.sin(3*row)+grain()*.046;
      pixels[k*4+3]=Math.round(127.5+154*line+100*grain());
    }
  }
  const at=(x,y)=>height[(x&127)+n*(y&127)];
  const slope=d=>Math.round(127.5+Math.max(-127,Math.min(127,390*d)));
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const k=4*(y*n+x);
    pixels[k]=slope(at(x-1,y)-at(x+1,y));
    pixels[k+1]=slope(at(x,y-1)-at(x,y+1));
    pixels[k+2]=Math.round(at(x,y)*255);
  }
  const map=new DataTexture(pixels,n,n,RGBAFormat);
  map.wrapS=map.wrapT=RepeatWrapping;
  map.magFilter=LinearFilter;
  map.minFilter=LinearMipmapLinearFilter;
  map.anisotropy=Math.min(2,renderer.capabilities.getMaxAnisotropy());
  map.generateMipmaps=true;
  map.needsUpdate=true;
  return map;
}

// The rigid glTF links have no UVs. Project in their own coordinate systems,
// using the rotation columns to bring slopes into view space. The branch is
// uniform across each draw, so texture gradients stay defined at the cutoff.
// Rigid link axes and camera depth vary by instance, never within a
// primitive. Pass them flat so the textile weave stays anchored to its link.
const detail=/* glsl */`
  varying vec3 linkPos;
  flat varying mat3 linkAxes;
  flat varying float distanceToLink;
`;
const fibre=/* glsl */`
  float yarn=0.;
  if(distanceToLink<3.2){
    vec3 st=linkPos*26.;
    vec3 a=texture2D(surfaceMap,st.yz).rgb-.5;
    vec3 b=texture2D(surfaceMap,st.xz).rgb-.5;
    float blend=dot(normal,linkAxes[0]);
    blend=clamp(blend*blend,0.,1.);
    float fade=1.-smoothstep(.85,3.2,distanceToLink);
    vec3 gradient=vec3(b.r*(1.-blend),a.r*blend,mix(b.g,a.g,blend));
    normal=normalize(normal+linkAxes*gradient*(.39*fade));
    yarn=mix(b.b,a.b,blend)*fade;
    diffuseColor.rgb*=1.+.95*yarn;
    roughnessFactor-=.13*yarn;
  }
`;
const grain=/* glsl */`
  if(distanceToLink<2.8){
    vec2 st=vec2(linkPos.x+.69*linkPos.y,linkPos.z+.11*linkPos.y);
    float grain=(texture2D(surfaceMap,st*vec2(2.8,7.5)).a-.5)
       *(1.-smoothstep(.6,2.8,distanceToLink));
    normal=normalize(normal+.061*grain*linkAxes[2]);
    roughnessFactor+=grain*.094;
    diffuseColor.rgb*=1.+grain*.039;
  }
`;

// The same world-space environment is seen by all three cameras. The key
// follows the actual park and outpost suns. No rendered reflection probes.
const environment=/* glsl */`
  vec3 ref=transformDirectionByInverseViewMatrix(reflect(-geometryViewDir,normal),viewMatrix);
  float edge=1.-clamp(dot(normal,geometryViewDir),0.,1.);
  edge*=edge;edge*=edge;
  float y=ref.y;
  vec3 sky=mix(vec3(.53,.69,.91),vec3(.022,.033,.059),moonFinish);
  vec3 ground=mix(vec3(.095,.160,.081),vec3(.252,.251,.265),moonFinish);
  vec3 env=mix(ground,sky,smoothstep(-.15,.23,y));
  float key=dot(ref,mix(vec3(-.3874,.7748,.4993),vec3(-.4599,.7034,.5411),moonFinish));
`;
const mirror=/* glsl */`
  float horizon=1.-smoothstep(.01,.118,abs(y+.013));
  float band=1.-smoothstep(.019,.094,abs(ref.x*.32+y-.81));
  float side=(1.-smoothstep(.007,.085,abs(y-.56)))*smoothstep(.48,.95,abs(ref.x));
  float accent=band*smoothstep(.10,.94,-ref.z)+.84*side;
  vec3 reflection=env*(.44-.22*max(y,0.))+
    vec3(.73,.88,1.)*(.30*horizon+accent)+vec3(1.,.94,.82)*smoothstep(.991,1.,key)*2.4;
  outgoingLight=.50*outgoingLight+reflection*(.068+.60*edge);
`;
const satin=/* glsl */`
  float broad=max(0.,1.-abs(y-.47));broad*=broad*broad;
  float spec=max(key,0.);spec*=spec;spec*=spec;spec*=spec;
  vec3 strip=vec3(1.,.97,.94)*(.25*broad+.49*spec);
  outgoingLight+=(strip+env*.47)*diffuseColor.rgb*(.67+.59*edge);
  outgoingLight+=env*(.13*edge+.008);
`;

/** Match the roughness tags in models/optimus.py, only on the 60 player links. */
export function finishRobots(bodies,renderer){
  const tile={value:surfaceMap(renderer)}, moonFinish={value:0}, materials=new Map();
  for(let id=1;id<=60;id++)bodies[id]?.traverse(mesh=>{
    if(!mesh.isMesh)return;
    const original=mesh.material;
    if(materials.has(original)){mesh.material=materials.get(original);return}
    const r=Math.round(1000*original.roughness);
    const kind=r===55?'mirror':r===740||r===760?'knit':
      r===270||r===290||r===355||r===370?'satin':null;
    // Gloves (510), gaskets (630) and team bands (320) use the original
    // dielectric/painted glTF finishes, without an inappropriate cloth sheen.
    if(!kind)return;
    const m=original.clone();
    materials.set(original,m);
    mesh.material=m;
    if(kind==='satin'){
      m.metalness=r===270?.61:r===290?.69:r===355?.28:.47;
      m.roughness=r===270?.33:r===290?.275:r===355?.39:.32;
    }
    if(kind==='mirror'){m.roughness=.105;m.metalness=.28}
    m.customProgramCacheKey=()=>'touchline-'+kind;
    m.onBeforeCompile=shader=>{
      if(kind!=='mirror'){
        shader.uniforms.surfaceMap=tile;
        shader.vertexShader=detail+shader.vertexShader.replace('#include <begin_vertex>',`
          #include <begin_vertex>
          linkPos=position;
          mat4 linkView=modelViewMatrix*instanceMatrix;
          linkAxes=mat3(linkView);
          distanceToLink=-linkView[3].z;`);
        shader.fragmentShader='uniform sampler2D surfaceMap;\n'+detail+shader.fragmentShader.replace('#include <normal_fragment_maps>',
          '#include <normal_fragment_maps>\n'+(kind==='knit'?fibre:grain));
      }
      if(kind==='knit'){
        shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',`
          float rim=1.-clamp(dot(normal,geometryViewDir),0.,1.);
          outgoingLight+=vec3(.014,.017,.023)*rim*rim*(.86+.65*yarn);
          #include <opaque_fragment>`);
      }else{
        shader.uniforms.moonFinish=moonFinish;
        shader.fragmentShader='uniform float moonFinish;\n'+shader.fragmentShader.replace(
          '#include <opaque_fragment>',environment+(kind==='mirror'?mirror:satin)+'\n#include <opaque_fragment>');
      }
    };
  });
  return lunar=>{moonFinish.value=Number(Boolean(lunar))};
}
