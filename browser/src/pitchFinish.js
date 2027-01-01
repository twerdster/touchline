// A single 85 KiB mip chain for the turf and ball. The gradients are baked
// from wrapped, directional tufts so they average to a flat normal at distance.
// RG hold the slopes, B the grass tint and A the local height/roughness.
import {DataTexture,LinearFilter,LinearMipmapLinearFilter,RepeatWrapping} from 'three';

function pileTexture(){
  const n=128,mask=n-1,size=n*n;
  const pile=new Float32Array(size),pixels=new Uint8ClampedArray(size*4);
  let seed=184963;
  const random=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296)-.5;
  for(let i=0;i<size;i++)pile[i]=random();
  // Deposit short overlapping strokes in the direction of cut.
  for(let i=0;i<size;i++){
    const x=i&mask,y=i>>7,s=random(),t=random()>0?1:-1;
    pile[((y+1)&mask)*n+x]+=s*.84;
    pile[((y+2)&mask)*n+((x+t)&mask)]+=s*.53;
    pile[((y+3)&mask)*n+((x+t)&mask)]+=s*.25;
  }
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const p=y*n+x;
    const a=pile[y*n+((x-1)&mask)],b=pile[y*n+((x+1)&mask)];
    const c=pile[((y-1)&mask)*n+x],d=pile[((y+1)&mask)*n+x];
    pixels[4*p]=128+104*(a-b);
    pixels[4*p+1]=128+104*(c-d);
    pixels[4*p+2]=128+75*pile[p]+36*(a+b+c+d);
    pixels[4*p+3]=128+114*pile[p];
  }
  const map=new DataTexture(new Uint8Array(pixels.buffer),n,n);
  map.wrapS=map.wrapT=RepeatWrapping;
  map.minFilter=LinearMipmapLinearFilter;map.magFilter=LinearFilter;
  map.generateMipmaps=true;map.needsUpdate=true;
  return map;
}

function meadow(mesh,detail,renderer,mobile){
  const m=mesh.material=mesh.material.clone();
  m.map.anisotropy=Math.min(mobile?2:8,renderer.capabilities.getMaxAnisotropy());
  m.roughness=.89;
  m.customProgramCacheKey=()=>'touchline-pile';
  m.onBeforeCompile=shader=>{
    shader.uniforms.pileMap={value:detail};
    shader.fragmentShader='uniform sampler2D pileMap;\n'+shader.fragmentShader
      .replace('#include <map_fragment>',`
        #include <map_fragment>
        vec2 field=(vMapUv-0.5)*vec2(16.92,10.96);
        vec4 tuft=texture2D(pileMap,field*.96)-0.5;
        float pigment=${mobile?'tuft.b':'texture2D(pileMap,field*.132).b-0.5'};
        float paint=smoothstep(.13,.68,diffuseColor.r);
        // Slightly warmer dry patches and darker fibres where the paint thins.
        vec3 green=vec3(.95,.97,.91)+vec3(.48,.26,-.035)*pigment+.52*tuft.a;
        diffuseColor.rgb*=mix(green,vec3(.97+.19*tuft.a),paint);
        // Baked board contact falloff in field coordinates, open across each goal.
        vec2 edge=vec2(7.76,5.36)-abs(field);
        float shade=smoothstep(0.,.21,abs(edge.y))*
          mix(1.,smoothstep(0.,.21,abs(edge.x)),smoothstep(1.42,1.55,abs(field.y)));
        diffuseColor.rgb*=.68+.32*shade;
      `)
      .replace('#include <roughnessmap_fragment>',`
        #include <roughnessmap_fragment>
        roughnessFactor+=.105*tuft.a-.13*paint;
      `)
      .replace('#include <normal_fragment_maps>',`
        #include <normal_fragment_maps>
        // Field UVs run along world X and Z. No derivative tangent frame.
        normal=normalize(normal+mat3(viewMatrix)*vec3(tuft.r,0.,tuft.g)*.56);
      `);
  };
}

function leather(mesh,detail){
  // The truncated-icosahedron ball already has recessed, stitched borders.
  // Derive wear from their actual radii. Local grain turns with the panels.
  const m=mesh.material=mesh.material.clone();
  m.roughness=.49;m.metalness=0;
  m.customProgramCacheKey=()=>'touchline-leather';
  m.onBeforeCompile=shader=>{
    shader.uniforms.pileMap={value:detail};
    const varying='varying vec4 vLeather;\n';
    shader.vertexShader=varying+shader.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      vLeather=vec4(position*6.6,
        clamp((.1101-length(position))*1100.,0.,1.));
    `);
    shader.fragmentShader=varying+'uniform sampler2D pileMap; uniform mat3 normalMatrix;\n'+shader.fragmentShader
      .replace('#include <roughnessmap_fragment>',`
        #include <roughnessmap_fragment>
        // Fade between local planes to avoid stretching around the equator.
        vec3 w=vLeather.xyz*vLeather.xyz;
        w*=w;w/=max(.001,w.x+w.y+w.z);
        vec3 x=(texture2D(pileMap,vLeather.yz).rga-.5)*w.x;
        vec3 y=(texture2D(pileMap,vLeather.zx).rga-.5)*w.y;
        vec3 z=(texture2D(pileMap,vLeather.xy).rga-.5)*w.z;
        float pebble=x.b+y.b+z.b;
        diffuseColor.rgb*=.935+.14*pebble-.22*vLeather.w;
        roughnessFactor+=.2*pebble+.18*vLeather.w;
      `)
      .replace('#include <normal_fragment_maps>',`
        #include <normal_fragment_maps>
        vec3 grain=vec3(y.g+z.r,z.g+x.r,x.g+y.r);
        normal=normalize(normal+normalMatrix*grain*.27);
      `);
  };
}

export function finishPitch(ground){
  const detail=pileTexture();
  meadow(ground.root.getObjectByName('grass'),detail,ground.renderer,ground.mobile);
  ground.bodies[61].traverse(mesh=>{if(mesh.isMesh)leather(mesh,detail)});
}
