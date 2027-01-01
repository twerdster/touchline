import * as T from 'three';

const tau = 2 * Math.PI;
const {sin, cos, abs, max, min, sqrt, exp} = Math;
const clamp = x => min(1, max(0, x));
const ease = x => (x = clamp(x), x * x * (3 - 2 * x));

function seeded(seed) {
  return () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296);
}

// A seamless 12 m tile. Bake tiny impact bowls and the grazing illumination
// into the albedo once, leaving the per-frame work to the standard material.
function dustTexture(size) {
  const mask = size - 1, random = seeded(5369);
  const tone = new Float32Array(size * size);
  const pixels = new Uint8Array(size * size * 4);
  for (let n = 4; n <= 128; n *= 2) {
    const a = Float32Array.from({length: n*n}, () => random() - .5);
    const weight = 56 / Math.pow(n / 4, .16);
    for (let y = 0; y < size; y++) {
      const sy = y * n / size, j = sy | 0, j0 = j*n, j1 = ((j + 1) % n)*n;
      const fy = ease(sy - j);
      for (let x = 0; x < size; x++) {
        const sx = x * n / size, i = sx | 0, k = (i+1) % n, fx = ease(sx - i);
        const row0 = a[j0+i] + fx * (a[j0+k] - a[j0+i]);
        const row1 = a[j1+i] + fx * (a[j1+k] - a[j1+i]);
        tone[y*size+x] += weight * (row0 + fy * (row1 - row0));
      }
    }
  }
  for (let i = 0; i < (size===512?1450:400); i++) {
    const cx = random() * size, cy = random() * size;
    const radius = 1.1 + 9 * random() ** 5, dia = 1.6 * radius;
    const strength = 9 + 33*random();
    for (let j = Math.floor(cy - dia); j < cy + dia; j++) {
      for (let k = Math.floor(cx - dia); k < cx + dia; k++) {
        const x = (k - cx)/radius, z = (j - cy)/radius, r = sqrt(x*x + z*z);
        if (r > 1.55) continue;
        const rim = exp(-26*(r-1)*(r-1));
        const light = (.65*x - .76*z) * (1 - ease((r-.85)/.52));
        tone[(j & mask)*size+(k & mask)] += strength*(light + .36*rim - .3*max(0, 1-r*r));
      }
    }
  }
  for (let i = 0; i < tone.length; i++) {
    const val = min(255, max(60, 185 + tone[i] + 53*(random()-.5)));
    pixels[4*i] = pixels[4*i+1] = pixels[4*i+2] = val;
    pixels[4*i+3] = 255;
  }
  const map = new T.DataTexture(pixels, size, size);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.generateMipmaps = true;
  map.magFilter = T.LinearFilter;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.anisotropy = 4;
  map.needsUpdate = true;
  return map;
}

// Each range occupies a different radial band. Its crest position meanders,
// exposing craters and valleys through the gaps in the foreground ridge.
function mountains(angle, radius, phase) {
  const a = angle + phase;
  const crest = .50 + .21*sin(5*a + 1) + .12*cos(11*a + phase) + .085*sin(23*a)
    + .054*cos(43*a - .6) + .032*sin(86*a + phase) + .024*cos(117*a);
  const center = radius * (1 + .11*sin(4*a) + .036*cos(9*a + 1));
  const width = radius * (.18 + .048*cos(a*7 + phase));
  return [center, width, radius * (.017 + .078*crest)];
}

function basin(compact) {
  const random = seeded(22054);
  const impacts = [];
  for (let i=0; i<92; i++) {
    const angle = random()*tau, radius = 22 + 70*random()**1.8;
    const r = min(radius*.11, (radius-19)*.63, 1.3+6*random()**2);
    impacts.push([radius*cos(angle), radius*sin(angle), r, r*(.11+random()*.12)]);
  }
  const count = compact?168:288, rings = compact?76:135;
  const positions = [], colors = [], uv = [], indices = [];
  const ranges = Array.from({length: count}, (_,j) => [
    mountains(tau*j/count, 42, .5),
    mountains(tau*j/count, 82, 1.8),
    mountains(tau*j/count, 158, 3.3),
  ]);
  for (let k=0; k<=rings; k++) {
    const step = (k-1)*134/(rings-1);
    const radius = k<2 ? k*19 : 19 + .36*step + .0092*step**2;
    // Test only craters whose bounding circles intersect this annulus.
    const reach = .5*(.29+.013*k);
    const nearby = impacts.filter(([x,z,s])=>abs(Math.hypot(x,z)-radius)<=1.55*s+reach);
    for (let j=0;j<count;j++) {
      const t = j*tau/count;
      const r = radius + (k>1 ? (random()-.5)*(.29+.013*k) : 0);
      const x = r*cos(t), z = r*sin(t);
      let h = 0, shade = 1;
      if (k>1) {
        const d = ease((r-19)/6);
        const grain = (.08+.002*r)*(random()-.5);
        h = d*(.45*sin(.18*x)*cos(.26*z) + .14*cos(.63*x+.29*z) + .09*sin(.71*z) + grain);
        for (const [center, width, peak] of ranges[j]) {
          const slope = abs(r-center) / width;
          if (slope < 1) h += peak * (1-slope)**1.3;
        }
        if (r<110) for (const [cx,cz,size,depth] of nearby) {
          const dx = x-cx, dz = z-cz, dd = dx*dx + dz*dz;
          if (dd>size*size*2.4) continue;
          const u = sqrt(dd)/size;
          h += depth * (.44*exp(-16*(u-1)*(u-1)) - max(0,1-u*u));
          shade *= .78 + .22*ease(u);
        }
        shade *= 1+d*((random()-.5)*.20 + .1*sin(.86*x)*cos(.94*z));
      }
      const value = .34*shade*(.98 + .085*cos(.33*x + .63*z) + .06*sin(.28*z));
      positions.push(x,h-.025,z);
      colors.push(value*.975,value,value*1.055);
      uv.push(x/12,z/12);
      if(k<rings) {
        const a=k*count+j, b=k*count+(j+1)%count;
        if(k) indices.push(a,b,a+count);
        indices.push(b,b+count,a+count);
      }
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  g.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  g.setIndex(indices);
  g.computeVertexNormals();
  // Bake the extra contrast of bare rock on sunward crests and the deep
  // shade of troughs, which fall outside the pitch's realtime shadow map.
  const normals = g.getAttribute('normal'), albedo = g.getAttribute('color');
  const sunLength = Math.sqrt(77);
  for (let i=2*count;i<normals.count-count;i++) {
    const facing = (-4*normals.getX(i)+6*normals.getY(i)+5*normals.getZ(i))/sunLength;
    const contrast = .28 + .87*ease((facing-.22)/.64);
    const inside = i-count, outside = i+count;
    const curve = (positions[3*inside+1] + positions[3*outside+1])*.5 - positions[3*i+1];
    const gain = contrast*(1-.42*ease(curve/.32));
    albedo.setXYZ(i,gain*albedo.getX(i),gain*albedo.getY(i),gain*albedo.getZ(i));
  }
  const mesh = new T.Mesh(g,new T.MeshStandardMaterial({
    map:dustTexture(compact?256:512),vertexColors:true,roughness:1,metalness:0,
  }));
  mesh.receiveShadow = true;
  mesh.name = 'Impact basin';
  return mesh;
}

function basalt(group,compact) {
  const random = seeded(183356);
  const samples = [[],[],[],[]];
  function place(x,z,r) {
    if(abs(x)<8.95+r && abs(z)<5.82+r) return;
    if(x>8.5-r && x<17.5+r && abs(z)<8.4+r) return;
    if(abs(x)<12.5+r && z< -6.55+r && z> -15.5-r) return;
    if(x*x+z*z > 18.5**2) return;
    const variant = r>.16 ? 3 : Math.floor(random()*3);
    samples[variant].push([x,z,r]);
  }
  // Broken boulders cast off clusters of smaller fragments.
  for(let j=0;j<(compact?110:285);j++) {
    const a = random()*tau, d = 4.9+13.2*random(), x = d*cos(a), z = d*sin(a);
    const size=.041+.39*random()**4;
    place(x,z,size);
    for(let k=0;k<8;k++) {
      const angle = random()*tau, dist = .09+random()*(.9+size*2);
      place(x+dist*cos(angle),z+dist*sin(angle),size*(.08+.26*random()));
    }
  }
  const material = new T.MeshStandardMaterial({roughness:1, flatShading:true});
  const transform = new T.Object3D(), tint = new T.Color();
  const shadows = [];
  for(let j=0;j<samples.length;j++) {
    const geometry=new T.IcosahedronGeometry(1,j===3?1:0);
    const pos=geometry.getAttribute('position');
    for(let k=0;k<pos.count;k++) {
      const x=pos.getX(k), y=pos.getY(k), z=pos.getZ(k);
      const s=1+.14*sin(x*(5+j)+z*7)*cos(y*6+j)+.09*sin(z*4-j);
      pos.setXYZ(k,s*x+.18*y,s*y,s*z);
    }
    geometry.computeVertexNormals();
    const instances=new T.InstancedMesh(geometry,material,samples[j].length);
    instances.name='Basalt '+j;
    instances.receiveShadow=true;
    samples[j].forEach(([x,z,r],i)=>{
      const base=r*(.72+.55*random()), h=r*(.36+.57*random());
      transform.position.set(x,-.025,z);
      transform.rotation.set(.3*(random()-.5),random()*tau,.24*(random()-.5));
      transform.scale.set(base,h,r*.85);
      transform.updateMatrix();
      instances.setMatrixAt(i,transform.matrix);
      const albedo=.095+.16*random();
      instances.setColorAt(i,tint.setRGB(albedo,albedo*1.02,albedo*1.08));
      shadows.push([x,z,r,base,h]);
    });
    group.add(instances);
  }

  // Grounded contact shade is independent of the near-field shadow atlas.
  const g=new T.CircleGeometry(1,9);
  g.rotateX(-Math.PI/2);
  const shadow=new T.InstancedMesh(g,new T.MeshBasicMaterial({
    color:0x111722,transparent:true,opacity:.61,depthWrite:false,
    polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,
  }),shadows.length);
  shadow.name='Basalt shadows';
  shadows.forEach(([x,z,r,width,h],i)=>{
    transform.position.set(x+17/52*h,-.022,z-20/52*h);
    transform.rotation.set(0,Math.atan2(20,17),0);
    transform.scale.set(max(width,r)+.36*h,1,.79*r);
    transform.updateMatrix();
    shadow.setMatrixAt(i,transform.matrix);
  });
  group.add(shadow);
}

export function buildRegolith(compact=false) {
  const terrain=new T.Group();
  terrain.name='Lunar terrain';
  terrain.add(basin(compact));
  basalt(terrain,compact);
  return terrain;
}
