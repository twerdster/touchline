import * as T from 'three';

// Store a two-component normal, albedo variation and roughness in one
// 128-square tile. The panel seams and bolt seats line up with moon.js.
function panelCoating(){
  const n=128,mask=n-1,rgba=new Uint8ClampedArray(4*n*n);
  let seed=4207;
  const random=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296-.5);
  const grain=Float32Array.from({length:n*n},random);
  const at=(x,y)=>grain[(y&mask)*n+(x&mask)];
  const relief=new Float32Array(n*n);
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const i=x+y*n,a=Math.min(x,n-1-x)+.5,b=Math.min(y,n-1-y)+.5;
    const groove=Math.max(0,1-Math.min(a,b)/1.85);
    const seat=Math.max(0,1-((a-4.608)**2+(b-4.608)**2)/3.6);
    const grit=grain[i],patch=at(x+1,y)+at(x-1,y)+at(x,y+1)+at(x,y-1);
    const pore=Math.max(0,-grit-.39)*6;
    relief[i]=.062*grit+.026*patch-.27*groove-.27*seat-.073*pore;
    rgba[4*i+2]=128+29*grit+10*patch-36*groove-45*seat-39*pore;
    rgba[4*i+3]=193+28*grit+14*patch+35*groove+21*seat;
  }
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const i=x+y*n;
    rgba[4*i]=127.5+490*(relief[((x-1)&mask)+y*n]-relief[((x+1)&mask)+y*n]);
    rgba[4*i+1]=127.5+490*(relief[x+((y-1)&mask)*n]-relief[x+((y+1)&mask)*n]);
  }
  const tex=new T.DataTexture(new Uint8Array(rgba.buffer),n,n);
  tex.name='Lunar deck · coated panel';
  tex.wrapS=tex.wrapT=T.RepeatWrapping;
  tex.generateMipmaps=true;tex.minFilter=T.LinearMipmapLinearFilter;tex.magFilter=T.LinearFilter;
  tex.needsUpdate=true;return tex;
}

// Bake the narrow band of occlusion under the fixed boards into the court
// albedo. The open mouths of the two goals stay unobstructed.
function boardShade(canvas){
  const c=canvas.getContext('2d');
  c.save();c.setTransform(canvas.width/16.92,0,0,canvas.height/10.96,canvas.width/2,canvas.height/2);
  function shade(z,a,b){
    const g=c.createLinearGradient(0,z-.17,0,z);
    g.addColorStop(0,'rgba(2,10,18,0)');
    g.addColorStop(.72,'rgba(2,10,18,.09)');
    g.addColorStop(1,'rgba(2,10,18,.28)');
    c.fillStyle=g;c.fillRect(a,z-.17,b-a,.18);
  }
  for(let side=0;side<2;side++){
    shade(5.36,-7.82,7.82);
    c.rotate(Math.PI/2);
    shade(7.76,-5.35,-1.5);shade(7.76,1.5,5.35);
    c.rotate(Math.PI/2);
  }
  c.restore();
}

function coatCourt(m,maxAnisotropy){
  const canvas=m.map.image,detail=panelCoating();
  boardShade(canvas);m.map.needsUpdate=true;
  m.map.anisotropy=Math.min(maxAnisotropy,m.map.anisotropy);
  detail.anisotropy=Math.min(2,maxAnisotropy);
  m.roughness=.77;
  m.needsUpdate=true;
  m.customProgramCacheKey=()=>'touchline-coated-deck';
  m.onBeforeCompile=shader=>{
    shader.uniforms.panelDetail={value:detail};
    shader.fragmentShader='uniform sampler2D panelDetail;\n'+shader.fragmentShader
      .replace('#include <map_fragment>',`#include <map_fragment>
        vec4 coat=texture2D(panelDetail,(vMapUv-.5)*vec2(16.92,10.96));
        diffuseColor.rgb*=.68+.64*coat.b;`)
      .replace('#include <roughnessmap_fragment>','float roughnessFactor=.40+.49*coat.a;')
      // The fixed deck's U and V axes point along +X and -Z. Avoid constructing
      // a derivative tangent frame for every fragment of this flat plane.
      .replace('#include <normal_fragment_maps>',`
        vec2 slope=(coat.rg-.5)*.26;
        normal=normalize(normal+viewMatrix[0].xyz*slope.x-viewMatrix[2].xyz*slope.y);`);
  };
}

// The existing basin uses grayscale RGBA, leaving two unused channels.
// Preserve its original linear gray in B and pack wrapped slopes in RG.
// This keeps one lookup, the same dimensions and the original mip count.
function dust(m,maxAnisotropy){
  const {data:p,width:n}=m.map.image,mask=n-1;
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const i=4*(x+y*n);
    const dx=p[4*(((x-1)&mask)+y*n)+2]-p[4*(((x+1)&mask)+y*n)+2];
    const dz=p[4*(x+((y-1)&mask)*n)+2]-p[4*(x+((y+1)&mask)*n)+2];
    p[i]=Math.max(0,Math.min(255,128+dx));
    p[i+1]=Math.max(0,Math.min(255,128+dz));
  }
  m.map.anisotropy=Math.min(maxAnisotropy,m.map.anisotropy);
  m.map.needsUpdate=true;
  m.needsUpdate=true;
  m.customProgramCacheKey=()=>'touchline-basin';
  m.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`
      vec3 grit=texture2D(map,vMapUv).rgb;
      diffuseColor.rgb*=grit.b;`)
      .replace('#include <normal_fragment_maps>',`
        vec2 slope=(grit.rg-.50196)*.42;
        normal=normalize(normal+viewMatrix[0].xyz*slope.x+viewMatrix[2].xyz*slope.y);`);
  };
}

// A low-contrast ground reflection and grazing-angle edge for the existing
// station glazing. Its horizon follows the view in the visor feeds as well.
function glazing(m){
  m.needsUpdate=true;
  m.customProgramCacheKey=()=>'touchline-station-glass';
  m.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',`
      float horizon=dot(reflect(-geometryViewDir,normal),viewMatrix[1].xyz);
      float fresnel=1.-clamp(dot(geometryViewDir,normal),0.,1.);
      float ground=1.-smoothstep(-.18,.08,horizon);
      outgoingLight+=vec3(.68,.81,1.)*(.039*ground+.11*fresnel*fresnel);
      #include <opaque_fragment>`);
  };
}

export function finishMoon(moon,renderer,mobile){
  const limit=Math.min(mobile?2:8,renderer.capabilities.getMaxAnisotropy());
  coatCourt(moon.group.getObjectByName('Lunar court').material,limit);
  dust(moon.group.getObjectByName('Impact basin').material,limit);
  moon.base.traverse(mesh=>{
    const m=mesh.material;
    if(!m?.isMeshStandardMaterial)return;
    switch(m.name){
      case 'Upper glazing':case 'Observatory glazing':glazing(m);break;
      case 'Brushed aluminium':m.roughness=.36;m.metalness=.55;break;
      case 'Ceramic insulation':m.roughness=.72;m.metalness=.035;break;
      case 'Photovoltaic laminate':m.roughness=.26;m.metalness=.32;break;
    }
  });
}
