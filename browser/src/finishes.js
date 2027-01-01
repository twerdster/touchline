import {DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat} from 'three';

// Two interleaved loops of yarn over a 24 mm repeat. Project in link-local
// space, so fibres move with a limb and there is no cylindrical UV seam.
// The mip chain averages the loops to a constant at match-view distances.
function clothMap(renderer) {
  const n=128, pixels=new Uint8Array(n*n*4);
  const tau=2*Math.PI;
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const u=x*tau/n, v=y*tau/n;
    const row=7*v, warp=8*u+0.8*Math.sin(row);
    const knit=Math.sin(warp)*Math.sin(row)+0.46*Math.cos(2*warp+row);
    const thread=Math.cos(2*warp-row)*Math.sin(3*row);
    const luminance=Math.round(127.5+56*knit+33*thread+9*Math.cos(4*u));
    pixels.set([luminance,luminance,luminance,255],4*(x+n*y));
  }
  const map=new DataTexture(pixels,n,n,RGBAFormat);
  map.wrapS=map.wrapT=RepeatWrapping;
  map.magFilter=LinearFilter;
  map.minFilter=LinearMipmapLinearFilter;
  map.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());
  map.generateMipmaps=true;
  map.needsUpdate=true;
  return map;
}

const fibre=/* glsl */`
  vec3 weaveCoords=linkPos*41.66667;
  vec3 weight=linkNormal*linkNormal;
  weight*=weight;
  weight/=max(dot(weight,vec3(1.0)),0.001);
  float loopLight=dot(weight,vec3(
      texture2D(knitMap,weaveCoords.yz).r,
      texture2D(knitMap,weaveCoords.xz).r,
      texture2D(knitMap,weaveCoords.xy).r));
  diffuseColor.rgb*=0.24+1.52*loopLight;
`;

// A compact analytic environment avoids six extra cubemap passes per player.
// The reflection direction is in world space, including in the two head feeds.
const finish=/* glsl */`
  vec3 ref=transformDirectionByInverseViewMatrix(reflect(-geometryViewDir,normal),viewMatrix);
  float edge=pow(1.0-clamp(dot(normal,geometryViewDir),0.0,1.0),4.0);
  float altitude=ref.y;
  float horizon=smoothstep(-0.12,0.30,altitude);
  vec3 sky=mix(vec3(.48,.64,.82),vec3(.016,.022,.037),moonFinish);
  vec3 ground=mix(vec3(.174,.145,.111),vec3(.29,.28,.272),moonFinish);
  vec3 soft=mix(ground,sky,horizon);
  vec3 keyDirection=mix(vec3(-4.5,9.,5.8),vec3(-17.,26.,20.),moonFinish);
  float key=dot(ref,normalize(keyDirection));
`;
const mirror=/* glsl */`
  float above=smoothstep(-.18,.20,altitude);
  vec3 env=mix(ground*.38,sky*(.76-.48*max(altitude,0.)),above);
  float glint=smoothstep(.993,1.,key);
  float rimLight=pow(max(0.,1.-abs(ref.x*.32+ref.y-.81)),38.)
                *smoothstep(.10,.94,-ref.z);
  float brightEdge=pow(max(0.0,1.0-abs(altitude-.56)),13.0)
                  *smoothstep(.48,.95,abs(ref.x));
  env+=vec3(.78,.88,1.)*(.79*rimLight+.98*brightEdge+glint*3.);
  outgoingLight*=.49;
  outgoingLight+=env*(.054+.59*edge);
`;
const satin=/* glsl */`
  vec3 strip=vec3(1.,.97,.94)*(
    .26*pow(max(0.,1.-abs(altitude-.47)),3.)+
    .65*pow(max(key,0.),10.));
  outgoingLight+=(strip+soft*.46)*diffuseColor.rgb*(.61+.65*edge);
  outgoingLight+=.13*edge*soft;
`;

/** Apply finishes only to physical players. Returns the Moon/Park lighting switch. */
export function finishRobots(bodies,renderer){
  const knitMap={value:clothMap(renderer)}, moonFinish={value:0};
  const materials=new Map();
  for(let id=1;id<=60;id++)bodies[id]?.traverse(mesh=>{
    if(!mesh.isMesh)return;
    const original=mesh.material;
    if(materials.has(original)){
      mesh.material=materials.get(original);
      return;
    }
    const r=Math.round(1000*original.roughness);
    const kind=r===55?'mirror':r===270||r===290?'satin':
        r===740||r===760||r===510?'knit':null;
    if(!kind)return;
    // glTF may share a material with the ball or pitch. Keep those unchanged.
    const m=original.clone();
    materials.set(original,m);
    mesh.material=m;
    if(kind==='satin'){m.metalness=.61;m.roughness=r===270 ? .33 : .28;}
    if(kind==='mirror'){m.roughness=.11;m.metalness=.32;}
    m.customProgramCacheKey=()=>'touchline-'+kind;
    m.onBeforeCompile=shader=>{
      if(kind==='knit'){
        shader.uniforms.knitMap=knitMap;
        const vary='varying vec3 linkPos; varying vec3 linkNormal;\n';
        shader.vertexShader=vary+shader.vertexShader.replace('#include <begin_vertex>',
          '#include <begin_vertex>\nlinkPos=position;linkNormal=normal;');
        shader.fragmentShader=vary+'uniform sampler2D knitMap;\n'+shader.fragmentShader
          .replace('#include <color_fragment>','#include <color_fragment>\n'+fibre)
          .replace('#include <opaque_fragment>',`
            float rim=1.0-clamp(dot(normal,geometryViewDir),0.0,1.0);
            outgoingLight+=vec3(.017,.019,.023)*rim*rim*(.31+1.38*loopLight);
            #include <opaque_fragment>`);
      }else{
        shader.uniforms.moonFinish=moonFinish;
        shader.fragmentShader='uniform float moonFinish;\n'+shader.fragmentShader
          .replace('#include <opaque_fragment>',finish+(kind==='mirror'?mirror:satin)+'\n#include <opaque_fragment>');
      }
    };
  });
  return lunar=>{moonFinish.value=Number(Boolean(lunar));};
}
