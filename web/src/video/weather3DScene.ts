import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { resolveWeatherMood, type BroadcastVideoSpec, type ResolvedWeatherMood } from "./videoTypes";

const TAU = Math.PI * 2;
const clamp = THREE.MathUtils.clamp;
const V = THREE.Vector3;
type Spec = BroadcastVideoSpec;

// Indexed, so adding a district or changing particle counts never reshuffles another layer.
function seed(index: number, salt: number) {
  let h = Math.imul(index + 1, 0x9e3779b1) ^ Math.imul(salt, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const palettes = {
  CLEAR:          { high: 0x185da2, low: 0xffdac1, sun: 0xffdeb0, mist: 0x87abc6, cover: .41, light: 3.3 },
  WIND_FLOW:      { high: 0x105183, low: 0xb8e7ed, sun: 0xfff2da, mist: 0x75afbc, cover: .49, light: 2.8 },
  RAIN_STORM:     { high: 0x0a1129, low: 0x7691bb, sun: 0x98cfff, mist: 0x405775, cover: .79, light: .6 },
  SNOWFALL:       { high: 0x102048, low: 0x88a4d4, sun: 0xc8eaff, mist: 0x6a86b6, cover: .54, light: 1.05 },
  HAZE_POLLUTION: { high: 0x57354d, low: 0xffac69, sun: 0xff9446, mist: 0xc16e43, cover: .46, light: 2.2 },
} satisfies Record<ResolvedWeatherMood, object>;

function atmosphere() {
  // Hardware trilinear interpolation supplies coherent 3D noise for both cloud decks and fog.
  const voxels = new Uint8Array(64 ** 3);
  for (let i = 0; i < voxels.length; i++) voxels[i] = seed(i, 39) * 256;
  const volume = new THREE.Data3DTexture(voxels, 64, 64, 64);
  volume.format = THREE.RedFormat;
  volume.wrapS = volume.wrapT = volume.wrapR = THREE.RepeatWrapping;
  volume.magFilter = volume.minFilter = THREE.LinearFilter;
  volume.needsUpdate = true;
  return {
    uTime: { value: 0 }, uWind: { value: new THREE.Vector2() },
    uSun: { value: new V() }, uLight: { value: new THREE.Color() },
    uHigh: { value: new THREE.Color() }, uLow: { value: new THREE.Color() },
    uVolume: { value: volume }, uCover: { value: 0 }, uFlash: { value: 0 },
    uRain: { value: 0 }, uSnow: { value: 0 }, uHaze: { value: 0 }, uFlow: { value: 0 },
  };
}
type Air = ReturnType<typeof atmosphere>;

const weather = `
  uniform vec3 uHigh, uLow, uSun, uLight;
  uniform float uTime, uCover, uFlash, uRain, uSnow, uHaze, uFlow;
  uniform vec2 uWind;
`;
const turbulence = `
  uniform highp sampler3D uVolume;
  float field(vec3 p) { return texture(uVolume, p / 64.).r; }
  float fbm(vec3 p) {
    return .53*field(p) + .27*field(p.zxy*2.04+7.)
         + .135*field(p.yzx*4.15) + .065*field(p*8.4);
  }
`;
const worldVertex = `
  varying vec3 vWorld;
  varying vec2 vUv;
  void main(){
    vWorld = (modelMatrix * vec4(position, 1.)).xyz;
    vUv = uv;
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.);
  }
`;

function skyDome(air: Air) {
  const sky = new THREE.Scene();
  const dome = new THREE.Mesh(new THREE.SphereGeometry(250, 40, 24), new THREE.ShaderMaterial({
    uniforms: air, side: THREE.BackSide, depthWrite: false, vertexShader: worldVertex,
    fragmentShader: weather + turbulence + `
      varying vec3 vWorld;
      void main() {
        vec3 ray = normalize(vWorld-cameraPosition);
        float h = max(ray.y, 0.);
        float mu = clamp(dot(ray,uSun),0.,1.);
        float dist = length(ray-uSun);
        float rayleigh = .75*(1.+mu*mu);
        float g = .81;
        float mie = (1.-g*g)/pow(1.+g*g-2.*g*mu,1.5);
        vec3 sky = mix(uHigh*(.8+.38*rayleigh),uLow,exp(-h*(8.-uHaze*3.)));
        sky += uLight*(.022*mie+.15*pow(mu,12.))*(1.-uRain);
        float radius = .024 + .012*uHaze;
        sky += uLight*(1.-smoothstep(radius-.0015,radius+.0015,dist))*(7.-4.*uSnow)*(1.-uRain);
        vec2 drift = uWind*uTime*.009;
        vec3 wind = vec3(drift.x,0.,drift.y);
        vec3 slope = ray / (.19+h);
        float veil = fbm(6.*slope-wind*.57+13.);
        sky = mix(sky, uLow*.84, smoothstep(.51,.76,veil)*.35);

        // Integrate extinction front to back through the lower deck. Sample towards
        // the light at each step for self-shadow, leaving a silver edge at the terminator.
        float trans = 1.;
        vec3 cloud = vec3(0.);
        float gap = smoothstep(.02,.22,dist)*(1.-uRain)+uRain;
        vec3 shade = mix(uHigh*.62+uLow*.24,vec3(.019,.032,.063),uRain);
        float sheet = exp(-9.*pow(abs(ray.x+.26),2.))*uFlash;
        for(int i=0;i<7;i++){
          float f = (float(i)+.5)/7.;
          vec3 q = slope*(2.6+1.25*f)-wind + vec3(0.,1.8*f,0.);
          q.x *= 1.-.44*uFlow;
          float n = fbm(q);
          float density = smoothstep(.0,.26,n+uCover-.87-.48*(f-.5)*(f-.5));
          float occ = field(q+uSun*.73+vec3(0.,.55,0.));
          float sunlit = clamp(.53+1.9*(n-occ)+.4*f,0.,1.);
          float a = density*(.37+.23*uRain)*mix(.12,1.,gap)*smoothstep(.0,.075,h);
          vec3 scatter = shade+uLight*(.12+sunlit*.65+.027*mie*(1.-density))*(1.-.89*uRain);
          scatter += vec3(.53,.69,1.)*sheet*(.45+1.8*n);
          cloud += trans*a*scatter;
          trans *= 1.-a;
        }
        // Integrate single scattering below the deck. At each point on the eye
        // ray, project toward the sun and test the corresponding cloud shadow.
        vec3 color = sky*trans+cloud;
        if (uRain+uSnow < .5 && ray.y < uSun.y) {
          float shafts = 0.;
          float reach = 1./(.19+uSun.y);
          for (int j=0;j<6;j++) {
            float depth = (float(j)+.5)/6.;
            vec3 tap = mix(uSun,ray,depth)*reach*2.9 - wind;
            tap.x *= 1.-.44*uFlow;
            float shadow = .68*field(tap)+.32*field(tap.zxy*2.04+7.);
            shafts += (1.-smoothstep(.84,1.07,shadow+uCover))*(1.-.42*depth);
          }
          color += uLight*shafts*(.084+.11*uHaze)*exp(-3.7*dist)*smoothstep(.0,.095,uSun.y-ray.y);
        }
        gl_FragColor = vec4(color,1.);
      }
    `,
  }));
  sky.add(dome);
  return { sky, dome };
}

function waterfront(scene: THREE.Scene, air: Air, reflection: THREE.WebGLRenderTarget) {
  const mirrorVP = new THREE.Matrix4();
  const water = new THREE.Mesh(new THREE.PlaneGeometry(320, 240), new THREE.ShaderMaterial({
    uniforms: { ...air, uMirror: { value: reflection.texture }, uVP: { value: mirrorVP } },
    vertexShader: worldVertex,
    fragmentShader: weather + turbulence + `
      varying vec3 vWorld;
      uniform sampler2D uMirror;
      uniform mat4 uVP;
      vec2 rings(vec2 p){
        vec2 cell = floor(p);
        float phase = field(vec3(cell,2.));
        float age = fract(phase*11.+uTime*1.6);
        vec2 d = fract(p)-.5+.2*(vec2(phase,field(vec3(cell,8.)))-.5);
        float r = length(d);
        float wave = r-age*.41;
        return d/max(.01,r)*cos(84.*wave)*exp(-abs(wave)*21.)*(1.-age);
      }
      void main(){
        vec3 eye = normalize(cameraPosition-vWorld);
        vec2 p = vWorld.xz;
        vec2 uv = p*vec2(.58,2.1)-uWind*uTime*.021;
        float a = fbm(vec3(uv,uTime*.62))-.5;
        float b = fbm(vec3(uv*2.1+4.,-uTime*.83))-.5;
        vec2 slope = vec2(b,a)*(.24+.15*uFlow+.17*uRain);
        if(uRain>.5) slope += .27*(rings(p*.94)+rings(p*1.35+17.));
        float frost = uSnow*smoothstep(.32,.74,fbm(vec3(p*.68,5.)));
        slope *= 1.-.84*frost;
        vec3 n = normalize(vec3(slope.x,1.,slope.y));
        float fresnel = .23+.77*pow(1.-clamp(dot(eye,n),0.,1.),4.);
        vec4 projected = uVP*vec4(vWorld,1.);
        vec2 st = projected.xy/projected.w*.5+.5;
        st += slope*vec2(.16,.42);
        vec3 reflected = texture2D(uMirror,clamp(st,.002,.998)).rgb;
        vec3 depth = mix(vec3(.004,.038,.062),uLow*.14,.47+.2*a);
        vec3 color = mix(depth,reflected,fresnel);
        float glint = max(dot(reflect(-eye,n),uSun),0.);
        color += uLight*(5.*pow(glint,620.)+.28*pow(glint,40.))*(1.-.94*uRain);
        color += frost*vec3(.13,.19,.26)+.08*uRain*length(slope);
        gl_FragColor = vec4(color,1.);
      }
    `,
  }));
  water.rotation.x = -Math.PI / 2;
  water.layers.set(1);
  scene.add(water);
  return mirrorVP;
}


function surface(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext("2d")!;
}

function texture(ctx: CanvasRenderingContext2D, color = true) {
  const map = new THREE.CanvasTexture(ctx.canvas);
  if (color) map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.anisotropy = 4;
  return map;
}

function curtainWall() {
  const glass = surface(1024, 1024);
  const gloss = surface(1024, 1024);
  const offices = surface(1024, 1024);
  function fill(c: CanvasRenderingContext2D, color: string) {
    c.fillStyle = color;
    c.fillRect(0, 0, 1024, 1024);
  }
  fill(glass, "#728594");
  fill(gloss, "#bbbbbb");
  fill(offices, "#010306");
  for (let row = 0; row < 32; row++) {
    const y = row * 32;
    const occupancy = seed(row, 45);
    for (let col = 0; col < 64; col++) {
      const x = col * 16;
      const suite = row * 64 + Math.floor(col / 5);
      const index = row * 64 + col;
      const tint = seed(suite, 13);
      glass.fillStyle = tint < .22 ? "#32546b" : tint < .73 ? "#416480" : "#547589";
      glass.fillRect(x + 1, y + 1, 15, 31);
      glass.fillStyle = "rgba(9,22,39,.5)";
      glass.fillRect(x + 1, y + 24, 15, 8);
      glass.fillRect(x + 2, y + 1, 1, 23);
      gloss.fillStyle = seed(index, 9) < .83 ? "#494949" : "#737373";
      gloss.fillRect(x + 1, y + 1, 15, 23);
      if (seed(suite, 4) > occupancy * .45 || seed(index, 17) < .18) continue;
      const shade = 9 + Math.floor(seed(index, 71) * 13);
      offices.fillStyle = tint < .42 ? "#fea973" : tint < .65 ? "#ffe4c7" : "#a3ceec";
      offices.globalAlpha = .2 + .56 * seed(suite, 10);
      offices.fillRect(x + 2, y + 3, 13, shade);
      offices.globalAlpha = .92;
      offices.fillRect(x + 3, y + 4, 11, 2);
      offices.fillStyle = "#0e202d";
      offices.fillRect(x + 4, y + shade, 6, 4);
    }
  }
  return new THREE.MeshStandardMaterial({
    map: texture(glass), roughnessMap: texture(gloss, false), emissiveMap: texture(offices),
    emissive: 0xffffff, roughness: .79, metalness: .58, vertexColors: true,
  });
}

function mesh<G extends THREE.BufferGeometry, M extends THREE.Material>(
  parent: THREE.Object3D, geo: G, material: M, x = 0, y = 0, z = 0,
) {
  const obj = new THREE.Mesh(geo, material);
  obj.position.set(x, y, z);
  parent.add(obj);
  return obj;
}

function batch(parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material, capacity: number) {
  const instances = new THREE.InstancedMesh(geometry, material, capacity);
  parent.add(instances);
  instances.count = 0;
  const part = new THREE.Object3D();
  return (x: number, y: number, z: number, w: number, h: number, d: number, yaw = 0, tilt = 0) => {
    part.position.set(x, y, z);
    part.scale.set(w, h, d);
    part.rotation.set(tilt,yaw,0,"YXZ");
    part.updateMatrix();
    instances.setMatrixAt(instances.count++, part.matrix);
  };
}

function ridges(scene: THREE.Scene, fog: THREE.FogExp2) {
  const layers: THREE.MeshBasicMaterial[] = [];
  for (let j = 0; j < 4; j++) {
    const geo = new THREE.PlaneGeometry(440, 1, 512, 1);
    const pos = geo.getAttribute("position");
    for (let i = 0; i <= 512; i++) {
      const x = pos.getX(i);
      let y = 8 + j * 5 + 4 * Math.sin(x * .054 + j * 9);
      for (let scale = 32; scale >= 1; scale /= 2) {
        const k = Math.floor(i / scale);
        y += .26 * scale * THREE.MathUtils.lerp(seed(k, j + scale), seed(k + 1, j + scale), i / scale - k);
      }
      pos.setY(i, y);
    }
    const material = new THREE.MeshBasicMaterial({ fog: false });
    mesh(scene, geo, material, 0, 0, -85 - 26 * j);
    layers.push(material);
  }
  return (air: Air) => layers.forEach((m, j) => {
    m.color.copy(fog.color).multiplyScalar(.39 + .12 * j).lerp(air.uLow.value, .045 * j * j);
  });
}

function architecture(scene: THREE.Scene, air: Air) {
  const facade = curtainWall();
  const paving = new THREE.MeshStandardMaterial({ color: 0x354454, metalness: .32 });
  const roof = new THREE.MeshStandardMaterial({ metalness: .29 });
  const steel = new THREE.MeshStandardMaterial({ color: 0xa7b5c2, metalness: .76, roughness: .28 });
  const lamps = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.8, 1.85, .84) });
  const signal = new THREE.MeshBasicMaterial();
  const leaves = new THREE.MeshStandardMaterial({ flatShading: true });
  const cube = new THREE.BoxGeometry();
  const cap = new THREE.CylinderGeometry(1, 1, 1, 24);
  const tree = new THREE.IcosahedronGeometry(1, 0);
  const bulb = new THREE.SphereGeometry(1, 8, 6);
  const banks = [-1, 1].map((side, bankIndex) => {
    const bank = new THREE.Group();
    scene.add(bank);
    const deck = batch(bank, cube, paving, 8);
    const trim = batch(bank, cap, steel, 124);
    const frame = batch(bank, cube, steel, 85*8+100);
    const light = batch(bank, bulb, lamps, 150);
    const beacon = batch(bank, bulb, signal, 100);
    const canopy = batch(bank, tree, leaves, 220);
    deck(side * 60, .08, -40, 120, .64, 80);
    deck(side * 33, .1, 3, 30, .6, 6);
    deck(side * 33, .43, 3.4, 29, .08, 3.3);
    // Assemble the curtain walls in one indexed draw per bank. UVs follow perimeter
    // distance and actual storey height, including around clipped corners.
    const positions: number[] = [], uv: number[] = [], colors: number[] = [], indices: number[] = [];
    const rooftops: number[] = [];
    function tier(x: number, z: number, base: number, h: number, radius: number, taper: number,
                  round: boolean, yaw: number, id: number) {
      const sides = round ? 24 : 8;
      const tint = new THREE.Color([0xbfd2df, 0x8aa5be, 0xfff3dc, 0xacc7cc][id % 4]);
      let u = seed(id, 25);
      const v = seed(id, 17);
      function corner(i: number) {
        const a = yaw + TAU * (round ? i / sides : Math.floor(i / 2) / 4 + (i % 2 ? .148 : .102));
        return [Math.cos(a), -Math.sin(a)];
      }
      for (let i = 0; i < sides; i++) {
        const [ax, az] = corner(i), [bx, bz] = corner(i + 1);
        const du = Math.hypot(ax - bx, az - bz) * radius / 12;
        const start = positions.length / 3;
        for (const k of [0, 1, 2, 3]) {
          const top = k > 1;
          const r = radius * (top ? taper : 1);
          const ao = top ? 1 : .52;
          positions.push(x + (k % 2 ? bx : ax) * r, base + (top ? h : 0), z + (k % 2 ? bz : az) * r);
          colors.push(tint.r * ao, tint.g * ao, tint.b * ao);
          uv.push(u + (k % 2 ? du : 0), v + (top ? Math.round(h / .38) / 32 : 0));
        }
        indices.push(start, start+1, start+2, start+2, start+1, start+3);
        const r = radius*taper;
        rooftops.push(x,base+h,z, x+ax*r,base+h,z+az*r, x+bx*r,base+h,z+bz*r);
        // Recessed window bays between upstanding fins on the landmark towers.
        if (h > 5 && radius > 2 && (!round || i % 3 === 0)) {
          frame(x+ax*(radius+r)*.5,base+h*.5,z+az*(radius+r)*.5,
            .055,Math.hypot(h,r-radius),.082,Math.atan2(ax,az),Math.atan2(r-radius,h));
        }
        u += du;
      }
    }

    for (let row = 0; row < 5; row++) {
      for (let i = 0; i < 17; i++) {
        const id = bankIndex * 100 + row * 17 + i;
        const hero = row === 1 && (i === 0 || i === 3);
        const spire = hero && side < 0 && i === 0;
        const round = hero ? (side > 0) === (i === 0) : seed(id, 2) < .26;
        const x = side * (3.3 + i * 6.5 + (row % 2 === 0 ? .95 : 0) + seed(id, 43) - .5);
        const z = -5.9 - row * 7.6 - seed(id, 10);
        const radius = hero ? 2.6 : 1.35 + seed(id, 3) * 1.05;
        const yaw = (seed(id, 8) - .5) * .86;
        const height = hero ? (spire ? 19.5 : i === 0 ? 18.2 : 15.3)
          : (row === 0 ? 3.4 : 5.2) + seed(id, 6) ** 2 * (row === 0 ? 4.2 : 9.5);
        const podium = Math.min(2.3, height * .3);
        tier(x,z,.4,podium, radius*1.19, 1, false, yaw, id);
        let y = .4 + podium;
        const steps = hero ? 4 : 2;
        for (let j = 0; j < steps; j++) {
          const h = (height-podium) * (hero ? [.42,.28,.19,.11][j] : [.76,.24][j]);
          const r = radius * (1 - j * (spire ? .21 : .135));
          tier(x,z,y,h,r,hero ? .88 : .98, round, yaw+j*.065, id+j);
          y += h;
        }
        if (hero) {
          const crown = radius * (spire ? .31 : .54);
          for (let j = 0; j < 8; j++) {
            const a = j * TAU / 8;
            frame(x+Math.sin(a)*crown, y+.54, z+Math.cos(a)*crown, .077,1.16,.077);
          }
          trim(x,y+1.1,z,crown+.04,.09,crown+.04);
          light(x,y+1.12,z,crown,.055,crown);
        }
        if (hero || height > 11) {
          const mast = spire ? 4.4 : hero ? 1.58 : .84;
          trim(x,y+mast/2,z,.062,mast,.062);
          beacon(x,y+mast,z,.104,.104,.104);
        }
      }
    }
    const walls = new THREE.BufferGeometry();
    walls.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    walls.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    walls.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    walls.setIndex(indices);
    walls.computeVertexNormals();
    mesh(bank, walls, facade);
    const terraces = new THREE.BufferGeometry();
    terraces.setAttribute("position",new THREE.Float32BufferAttribute(rooftops,3));
    terraces.computeVertexNormals();
    mesh(bank,terraces,roof);
    for (let i = 0; i < 80; i++) {
      const x = side * (i * 1.18 + .65);
      for (const z of [-2.4, -.32]) {
        const size = .26 + seed(i, z < -1 ? 9 : 2) * .38;
        canopy(x, .6 + size*.62, z, size, size*1.3, size);
      }
      if (i % 2 === 0) {
        frame(x,.89,-.8,.039,1,.039);
        light(x,1.43,-.8,.092,.076,.092);
      }
      light(x,.36,.035,.14,.043,.054);
    }
    return bank;
  });
  const white = new THREE.Color(0xffffff);
  const boulevards = crossing(scene,air,banks);
  return (narrow: boolean, gap: number) => {
    boulevards();
    banks[0].position.x = -gap;
    banks[1].position.x = gap;
    for (const bank of banks) bank.scale.y = narrow ? 1.19 : 1;
    const night = air.uSnow.value + air.uRain.value;
    facade.emissiveIntensity = .82 + night * 1.25 + air.uHaze.value*.49;
    facade.color.copy(air.uLow.value).lerp(air.uHigh.value, .32).lerp(white, .4);
    paving.roughness = air.uRain.value ? .09 : .45;
    paving.color.set(air.uSnow.value ? 0xb9d0e7 : 0x263546);
    roof.color.set(air.uSnow.value ? 0xe7f4ff : 0x5a7085);
    leaves.color.set(air.uSnow.value ? 0xa4bdc9 : 0x163e32);
    signal.color.setRGB(.8 + 5 * Math.pow(Math.max(0,Math.sin(air.uTime.value*4.2)),12), .048, .02);
  };
}


// A shared strip builder keeps the cross-section continuous through turns.
// The second UV coordinate runs from -1 to 1 across the luminous core.
function strip(segments: number, point: (u: number) => THREE.Vector3, width: number, flat = false) {
  const geo = new THREE.BufferGeometry();
  const pos: number[] = [], uv: number[] = [], faces: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    const p = point(u);
    for (const sign of [-1,1]) {
      pos.push(p.x, p.y + (flat ? 0 : width*sign), p.z + (flat ? width*sign : 0));
      uv.push(u, sign);
    }
    const k = i * 2;
    if (i) faces.push(k-2,k-1,k, k,k-1,k+1);
  }
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos,3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv,2));
  geo.setIndex(faces);
  return geo;
}

function glow(uniforms: Record<string, THREE.IUniform>, fragmentShader: string, vertexShader = worldVertex) {
  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader, fragmentShader, transparent: true, side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  material.forceSinglePass = true;
  return material;
}

function crossing(scene: THREE.Scene, air: Air, banks: THREE.Group[]) {
  const deck = new THREE.MeshStandardMaterial({ color: 0x425064, metalness: .42 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x839aaf, metalness: .62, roughness: .34 });
  const lights = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2,1.27,.57) });
  const viaduct = new THREE.Group();
  scene.add(viaduct);
  mesh(viaduct,new THREE.BoxGeometry(104,.32,2.1),deck,0,1.03,4);
  const strut = batch(viaduct,new THREE.CylinderGeometry(1,1,1,8),steel,150);
  const marker = batch(viaduct,new THREE.SphereGeometry(1,8,5),lights,128);
  const promenade = new THREE.BoxGeometry(96,.055,1.48);
  const stone = new THREE.MeshStandardMaterial({color:0x718290,roughness:.55});
  const plaza = new THREE.CylinderGeometry(2.1,2.3,.47,36);
  const fountain = new THREE.TorusGeometry(1.1,.047,6,56);
  for (const [index,bank] of banks.entries()) {
    const sign = index ? 1 : -1;
    mesh(bank,promenade,deck,sign*48,.43,-1.56);
    for (const x of [15,32,48]) {
      mesh(bank,plaza,stone,x*sign,.15,.03);
      mesh(bank,fountain,lights,x*sign,.43,.03).rotation.x = Math.PI/2;
    }
  }
  for (const z of [3.07,4.93]) {
    for (const center of [-24,0,24]) {
      const path = new THREE.QuadraticBezierCurve3(new V(center-12,1.16,z),new V(center,8.2,z),new V(center+12,1.16,z));
      mesh(viaduct,new THREE.TubeGeometry(path,48,.09,6),steel);
      mesh(viaduct,new THREE.TubeGeometry(path,48,.035,5),lights,0,.082,0);
      for (let i = 1; i < 16; i++) {
        const p = path.getPoint(i/16);
        strut(p.x,(p.y+1.16)/2,z,.025,p.y-1.16,.025);
        marker(p.x,1.27,z,.052,.052,.052);
      }
    }
    for (let i=-36; i<=36; i+=24) strut(i,.48,z,.39,1.2,.39);
  }
  for (const side of [-1,1]) {
    const trails = glow({ ...air, uDir: { value: side } }, weather + `
      varying vec2 vUv;
      uniform float uDir;
      void main(){
        float lane = vUv.x*17.-uDir*uTime*(1.18+.16*uDir);
        float d = fract(-lane*uDir+.14*sin(lane*1.7));
        float core = 1.-smoothstep(.0,1.,abs(vUv.y));
        vec3 lamp = uDir>0. ? vec3(1.,.86,.62) : vec3(1.,.075,.016);
        float trail = exp(-d*7.)+exp(-d*72.)*3.;
        gl_FragColor = vec4(lamp,core*(.19+trail)*(1.+uRain*.65));
      }
    `);
    const road = strip(1,u=>new V(96*u-48,.57,-1.56+side*.35),.094);
    const sheen = strip(1,u=>new V(96*u-48,.465,-1.56+side*.35),.27,true);
    for (const [index,bank] of banks.entries()) {
      mesh(bank,road,trails,index ? 48 : -48);
      mesh(bank,sheen,trails,index ? 48 : -48);
    }
    mesh(viaduct,strip(1,u=>new V(104*u-52,1.31,4+side*.58),.105),trails);
  }
  return () => {
    deck.roughness = air.uRain.value ? .08 : .38;
    deck.color.set(air.uSnow.value ? 0x98b3c9 : 0x354057);
  };
}

function windTrails(scene: THREE.Scene, air: Air) {
  const streams = new THREE.Group();
  scene.add(streams);
  const silk = glow(air, weather + `
    varying vec2 vUv;
    varying float vSeed;
    void main(){
      float speed = (.057+.003*length(uWind))*(.85+.43*vSeed);
      float age = fract(vSeed+uTime*speed-vUv.x);
      float life = (1.-smoothstep(.0,.32,age))*smoothstep(0.,.017,age);
      float profile = 1.-smoothstep(0.,.001+life,abs(vUv.y));
      float head = exp(-age*18.);
      vec3 tint = mix(vec3(.025,.93,.57),vec3(.14,.8,1.),vSeed);
      tint = mix(tint,vec3(.62,1.,1.),head);
      float fade = smoothstep(0.,.12,min(vUv.x,1.-vUv.x));
      float amount = mix(.09+.004*length(uWind),1.,uFlow);
      gl_FragColor = vec4(tint,amount*life*profile*(.8+head*2.8)*fade);
    }
  `, weather + `
    varying vec2 vUv;
    varying float vSeed;
    attribute float aSeed;
    void main(){
      vUv = uv;
      vSeed = aSeed;
      vec3 p = position;
      p.y += .51*sin(uv.x*21.+aSeed*14.-uTime*.94);
      p.z += uv.y*.23*sin(13.*uv.x+aSeed*16.);
      gl_Position = projectionMatrix*modelViewMatrix*vec4(p,1.);
    }
  `);
  for (let i = 0; i < 24; i++) {
    const phase = seed(i, 24);
    const lane = Math.floor(i / 4);
    const geo = strip(96, u => {
      const x = (u-.5)*104;
      const z = lane*7.3-20+Math.sin(u*11+lane)*5.6+Math.sin(x*.26)*1.6;
      return new V(x,5+lane*1.98+(i%4)*.51+2.6*Math.sin(u*13+lane),z+(i%4)*.6);
    }, .23+.21*phase);
    geo.setAttribute("aSeed", new THREE.Float32BufferAttribute(new Float32Array(194).fill(phase),1));
    mesh(streams,geo,silk);
  }
  streams.position.z = -6;
  return (yaw: number) => { streams.rotation.y = yaw; };
}

function weatherLayers(scene: THREE.Scene, air: Air) {
  // Distribute billboards through the view frustum. At every depth wrap outside the
  // image, and use the same velocity for the drop path and its shutter streak.
  const plane = new THREE.PlaneGeometry(2,2);
  const quads = new THREE.InstancedBufferGeometry();
  quads.setAttribute("position",plane.getAttribute("position"));
  quads.setIndex(plane.index);
  const seeds = new Float32Array(3200 * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = seed(i, 784);
  quads.setAttribute("aSeed", new THREE.InstancedBufferAttribute(seeds,4));
  const particles = mesh(scene,quads,glow(air, weather + `
    varying vec2 vCorner;
    varying float vGlint, vBlur;
    void main(){
      float r = length(vCorner);
      float soft = 1.-smoothstep(.18,.98,r);
      float crossLight = exp(-abs(vCorner.x*vCorner.y)*82.)*(1.-smoothstep(.0,1.,r));
      float alpha = mix(soft*soft,soft*.39,vBlur)+crossLight*vGlint*.52;
      vec3 color = mix(vec3(.66,.82,1.),vec3(1.,.51,.13),uHaze);
      alpha *= mix(.76,.39,uHaze);
      if(uRain>.5) alpha = soft*(.19+.36*vGlint+.4*uFlash);
      gl_FragColor = vec4(color,alpha);
    }
  `, weather + `
    attribute vec4 aSeed;
    varying vec2 vCorner;
    varying float vGlint, vBlur;
    void main(){
      float s = aSeed.w;
      float z = 4. + 51.*aSeed.z;
      vec2 span = vec2(2.15*z)/vec2(projectionMatrix[0][0], projectionMatrix[1][1]);
      float fall = uSnow*(1.25+s*1.4)+uRain*(19.+s*14.);
      vec3 velocity = mat3(viewMatrix)*vec3(uWind.x,0.,uWind.y);
      vec2 motion = vec2(velocity.x,-fall)+vec2(velocity.z*.12,0.);
      motion.x *= mix(.073,.36,uRain);
      float theta = uTime*(.68+s)+aSeed.x*41.;
      vec2 swirl = vec2(sin(theta)+.32*cos(2.3*theta),cos(theta*.74)*.55);
      vec2 xy = (fract(aSeed.xy+(motion*uTime+swirl*(1.-uRain))/span)-.5)*span;
      vBlur = 1.-smoothstep(5.,18.,z);
      vGlint = pow(.5+.5*sin(theta*4.),12.);
      vCorner = position.xy;
      vec2 offset = position.xy*(.034+s*.087)*(1.+vBlur*.51);
      if(uRain>.5) offset = vec2(position.x*(.019+.018*s),0.) + position.y*motion*.023;
      gl_Position = projectionMatrix*vec4(xy+offset,-z,1.);
    }
  `));
  particles.frustumCulled = false;
  particles.layers.set(1);
  particles.renderOrder = 8;

  const mist = new THREE.Group();
  scene.add(mist);
  const fog = new THREE.ShaderMaterial({
    uniforms: air, transparent: true, depthWrite: false, vertexShader: worldVertex,
    fragmentShader: weather + turbulence + `
      varying vec2 vUv;
      varying vec3 vWorld;
      void main(){
        vec3 q = vWorld*.14-vec3(uWind.x,0.,uWind.y)*uTime*.013;
        q.y *= 1.8;
        float density = fbm(q+vec3(0.,uTime*.06,0.));
        float band = 1.-smoothstep(.0,.49,abs(vUv.y-.42+.17*(density-.5)));
        vec3 color = mix(vec3(.44,.6,.86),vec3(.93,.31,.082),uHaze);
        gl_FragColor = vec4(color,band*(.095+.39*uHaze)*smoothstep(.24,.78,density));
      }
    `,
  });
  const sheet = new THREE.PlaneGeometry(156, 14);
  for (let i=0;i<5;i++) {
    const layer = mesh(mist,sheet,fog,0,4+2*Math.sin(i*4),8-i*8.8);
    layer.rotation.y = Math.sin(i*7)*.16;
    layer.renderOrder = -i-1;
  }
  const dome = mesh(scene,new THREE.SphereGeometry(1,96,40,0,TAU,0,Math.PI/2),glow(air, `
    varying vec3 vWorld;
    varying vec2 vUv;
    void main(){
      vec3 n = normalize(cross(dFdx(vWorld),dFdy(vWorld)));
      float edge = pow(1.-abs(dot(n,normalize(cameraPosition-vWorld))),3.);
      float band = vUv.y*9.;
      float ring = 1.-smoothstep(.0,max(.014,fwidth(band)*1.35),abs(fract(band+.5)-.5));
      gl_FragColor = vec4(1.,.43,.13,.024+.39*edge+.17*ring);
    }
  `),0,0,-11);
  return (meters: number) => {
    particles.visible = !!(air.uRain.value || air.uSnow.value || air.uHaze.value);
    quads.instanceCount = air.uRain.value ? 3000 : air.uSnow.value ? 3200 : 2100;
    dome.visible = !!air.uHaze.value;
    dome.scale.set(39, 3.6 + 22 * meters / (meters + 850), 31);
    mist.visible = !!(air.uSnow.value || air.uHaze.value);
    mist.scale.y = dome.visible ? .57 + dome.scale.y / 24 : .68;
  };
}


function forecastArc(scene: THREE.Scene, air: Air) {
  const group = new THREE.Group();
  scene.add(group);
  const geometry = new THREE.CylinderGeometry(.37,.42,1,12);
  const glass = glow(air, weather + `
    varying vec2 vUv;
    varying vec3 vWorld;
    varying float vBest;
    void main(){
      float rim = smoothstep(.32,.49,abs(vUv.y-.5));
      float grid = pow(.5+.5*cos(vUv.y*92.),12.);
      float wave = exp(-3.*abs(vWorld.x-14.*sin(uTime*.85)));
      vec3 c = mix(vec3(.09,.57,.99),vec3(.04,1.,.46),vBest);
      gl_FragColor = vec4(c,.17+rim*.54+.09*grid+wave*.47+.3*vBest);
    }
  `, `
    varying vec2 vUv;
    varying vec3 vWorld;
    varying float vBest;
    attribute float aBest;
    void main(){
      vBest = aBest;
      vUv = uv;
      vWorld = (modelMatrix*instanceMatrix*vec4(position,1.)).xyz;
      gl_Position = projectionMatrix*viewMatrix*vec4(vWorld,1.);
    }
  `);
  const columns = new THREE.InstancedMesh(geometry,glass,24);
  columns.frustumCulled = false;
  group.add(columns);
  const best = new THREE.InstancedBufferAttribute(new Float32Array(24),1);
  geometry.setAttribute("aBest",best);
  const tipGeo = new THREE.SphereGeometry(.127,10,6);
  const tips = new THREE.InstancedMesh(tipGeo,new THREE.MeshBasicMaterial(),24);
  tips.frustumCulled = false;
  group.add(tips);
  const blue = new THREE.Color(.28,1.5,2.5), green = new THREE.Color(.3,3,1.25);
  const matrix = new THREE.Matrix4();
  const track = (u: number) => new V(15*Math.sin((u-.5)*2.34),.82, 11+5*Math.cos((u-.5)*2.34));
  const points = Array.from({length:24},(_,i)=>track(i/23));
  mesh(group,new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points),80,.045,6),
    new THREE.MeshBasicMaterial({color:blue}));
  // Link adjacent samples only. Missing hours leave real gaps in the curve.
  const trend = strip(23,u=>track(u),.06);
  const vertices = trend.getAttribute("position");
  const faces = trend.getIndex()!;
  if (vertices instanceof THREE.BufferAttribute) vertices.setUsage(THREE.DynamicDrawUsage);
  faces.setUsage(THREE.DynamicDrawUsage);
  mesh(group,trend,glow(air,`
    varying vec2 vUv;
    void main(){gl_FragColor = vec4(.24,1.35,1.85,1.-.68*abs(vUv.y));}
  `)).frustumCulled = false;
  return (spec: Spec, narrow: boolean) => {
    group.visible = spec.templateId === "CLEAN_WINDOW_BROADCAST";
    if (!group.visible) return;
    group.scale.x = narrow ? .83 : 1;
    const data = spec.exploreData, b = data.bestWindow;
    const slots = data.hourly48?.length ? data.hourly48 : data.hourly;
    let peak = 12;
    for (let i=0; i<24; i++) peak = Math.max(peak, slots[i]?.pm25 ?? 0);
    let count = 0, faceCount = 0;
    for (let i=0; i<24; i++) {
      const slot = slots[i];
      if (slot?.pm25 == null) continue;
      const inWindow = b.avgPm25 != null &&
        (slot.hourLocal-b.startHour+24)%24 < (b.endHour-b.startHour+24)%24;
      const h = Math.max(.07,5.9*slot.pm25/peak);
      const {x,y,z} = points[i];
      const k = i*2;
      vertices.setY(k,y+h-.06);
      vertices.setY(k+1,y+h+.06);
      if (i > 0 && slots[i-1].pm25 != null) {
        faces.setX(faceCount++,k-2);
        faces.setX(faceCount++,k-1);
        faces.setX(faceCount++,k);
        faces.setX(faceCount++,k);
        faces.setX(faceCount++,k-1);
        faces.setX(faceCount++,k+1);
      }
      columns.setMatrixAt(count,matrix.makeScale(1,h,1).setPosition(x,y+h*.5,z));
      best.setX(count,Number(inWindow));
      tips.setMatrixAt(count,matrix.makeTranslation(x,y+h,z));
      tips.setColorAt(count,inWindow ? green : blue);
      count++;
    }
    trend.setDrawRange(0,faceCount);
    faces.needsUpdate = vertices.needsUpdate = true;
    tips.count = columns.count = count;
    best.needsUpdate = tips.instanceMatrix.needsUpdate = columns.instanceMatrix.needsUpdate = true;
    if (tips.instanceColor) tips.instanceColor.needsUpdate = true;
  };
}

function arena(scene: THREE.Scene, air: Air) {
  const group = new THREE.Group();
  scene.add(group);
  const gem = new THREE.CylinderGeometry(.73,1.29,1,6);
  const cap = new THREE.ConeGeometry(.73,1.24,6);
  const ring = new THREE.TorusGeometry(1.42,.043,6,64);
  const violet = new THREE.Color(.96,.69,2.5), mint = new THREE.Color(.25,2.9,1.63);
  const models = Array.from({length:6},(_,i)=>{
    const material = new THREE.MeshStandardMaterial({
      metalness:.47, roughness:.14, flatShading:true, emissiveIntensity:.25,
    });
    const base = mesh(group,gem,material);
    const crown = mesh(group,cap,material);
    const halo = mesh(group,ring,new THREE.MeshBasicMaterial());
    const x = (i-2.5)*4.35;
    for (const part of [base,crown,halo]) part.position.set(x,0,14.5-x*x*.023);
    return { base, crown, halo, material };
  });
  const beam = mesh(group,new THREE.CylinderGeometry(.11,.86,8,24,1,true),glow(air,`
    varying vec2 vUv;
    void main(){ gl_FragColor = vec4(.14,1.,.62,.31*pow(1.-vUv.y,2.)); }
  `));
  return (spec: Spec, narrow: boolean) => {
    group.visible = spec.templateId === "ML_DL_MODEL_ARENA";
    if (!group.visible) return;
    group.scale.x = narrow ? .86 : 1;
    const entries = spec.exploreData.aiEnsemble?.models;
    const peak = entries?.reduce((max,m)=>Math.max(max,m.predictedPm25),10) ?? 10;
    beam.visible = false;
    models.forEach(({base,crown,halo,material},i)=>{
      const m = entries?.[i];
      const win = m?.bestInCity;
      const h = m ? .6 + 6.6*m.predictedPm25/peak : .6;
      base.scale.y = Math.max(.3,h);
      base.position.y = base.scale.y*.5 + .15;
      crown.position.y = base.scale.y+.77;
      halo.position.y = base.scale.y+.21;
      const angle = air.uTime.value*.72+i;
      base.rotation.y = crown.rotation.y = angle*.27;
      halo.rotation.set(Math.PI/2+.21*Math.cos(angle),.25*Math.sin(angle),0);
      material.color.set(win ? 0x32ceb1 : 0x6961bf);
      material.emissive.copy(win ? mint : violet).multiplyScalar(m ? .61 : .12);
      halo.material.color.copy(win ? mint : violet);
      if (win) {
        beam.visible = true;
        beam.position.copy(crown.position);
        beam.position.y += 4;
      }
    });
  };
}

function satellite(scene: THREE.Scene, air: Air) {
  const group = new THREE.Group(), orbiter = new THREE.Group();
  scene.add(group);
  group.add(orbiter);
  const metal = new THREE.MeshStandardMaterial({color:0xefd8b0,metalness:.55,roughness:.26});
  const cells = new THREE.MeshStandardMaterial({color:0x233960,metalness:.56,roughness:.18});
  const gold = new THREE.MeshBasicMaterial({color:new THREE.Color(3,1.6,.43)});
  mesh(orbiter,new THREE.CylinderGeometry(.42,.54,1,10),metal);
  mesh(orbiter,new THREE.CylinderGeometry(.19,.68,.4,24),gold,0,-.63);
  const panel = new THREE.BoxGeometry(.54,.92,.09);
  mesh(orbiter,new THREE.BoxGeometry(5.8,.08,.08),metal);
  for (const sign of [-1,1]) for (let i=0;i<4;i++) mesh(orbiter,panel,cells,sign*(1+i*.58));
  const cone = mesh(group,new THREE.ConeGeometry(5.3,1,48,1,true),glow(air,weather+`
    varying vec2 vUv;
    void main(){
      float scan = fract(vUv.y+uTime*.56);
      float intensity = .06+.21*pow(vUv.y,4.)+.24*exp(-scan*32.);
      gl_FragColor = vec4(1.,.56,.14,intensity);
    }
  `));
  const footprint = mesh(group,new THREE.TorusGeometry(5.25,.062,6,72),gold);
  footprint.rotation.x = Math.PI/2;
  const up = new V(0,1,0), axis = new V();
  return (spec: Spec, narrow: boolean) => {
    group.visible = spec.templateId === "POLLUTION_FORENSICS";
    if (!group.visible) return;
    const t = air.uTime.value;
    orbiter.position.set((narrow ? 6 : 12)+2.3*Math.sin(t*.35), narrow ? 23 : 19.8, 8);
    orbiter.rotation.set(.35,.23,-.19+.08*Math.sin(t*.73));
    footprint.position.set((narrow ? 6 : 11)*Math.sin(t*.61),.18,13);
    axis.subVectors(orbiter.position,footprint.position);
    cone.scale.y = axis.length();
    cone.quaternion.setFromUnitVectors(up,axis.normalize());
    cone.position.lerpVectors(orbiter.position,footprint.position,.5);
  };
}

function dispatch(scene: THREE.Scene, air: Air) {
  const group = new THREE.Group();
  scene.add(group);
  const pitch = surface(1024,512);
  for (let i=0;i<16;i++) {
    pitch.fillStyle = i%2 ? "#108458" : "#0b704f";
    pitch.fillRect(i*64,0,64,512);
  }
  pitch.strokeStyle = "#d0ffdc";
  pitch.lineWidth = 5;
  pitch.strokeRect(38,32,948,448);
  pitch.strokeRect(38,133,138,246);
  pitch.strokeRect(848,133,138,246);
  pitch.beginPath();
  pitch.moveTo(512,32);
  pitch.lineTo(512,480);
  pitch.stroke();
  pitch.beginPath();
  pitch.arc(512,256,71,0,TAU);
  pitch.stroke();
  const emerald = new THREE.MeshBasicMaterial({color:new THREE.Color(.15,2.3,1.18)});
  const field = mesh(group,new THREE.PlaneGeometry(16,9),new THREE.MeshBasicMaterial({map:texture(pitch)}),0,.51,15);
  field.rotation.x = -Math.PI/2;
  mesh(group,new THREE.CylinderGeometry(11.5,10.7,.67,64),new THREE.MeshStandardMaterial({color:0x184657}),0,.14,15).scale.z=.61;
  const lip = new THREE.TorusGeometry(11.36,.105,6,96);
  const rim = mesh(group,lip,emerald,0,.65,15);
  rim.rotation.x = Math.PI/2;
  rim.scale.y = .61;
  for (let i=0;i<6;i++) {
    const arc = new THREE.QuadraticBezierCurve3(new V(0,.6,15),new V((i-2.5)*3,13+i%3*3,10),new V((i-2.5)*8,2,-1));
    mesh(group,strip(64,u=>arc.getPoint(u),.118),glow({...air,uOffset:{value:i*.17}},weather+`
      varying vec2 vUv;
      uniform float uOffset;
      void main(){
        float pulse = fract(uTime*.59-vUv.x+uOffset);
        gl_FragColor = vec4(.16,1.,.64,(.73+3.*exp(-pulse*16.))*(1.-abs(vUv.y)));
      }
    `));
  }
  return (spec: Spec, narrow: boolean) => {
    group.visible = spec.templateId === "SQUAD_DISPATCH_ALERT";
    group.scale.x = narrow ? .74 : 1;
  };
}

function comparison(scene: THREE.Scene, air: Air) {
  const tint = new THREE.Color();
  const arch = mesh(scene, strip(96,u=>new V((u-.5)*2,4.7+10*Math.sin(Math.PI*u),1),.31),
    glow({...air,uTint:{value:tint}},weather+`
      varying vec2 vUv;
      uniform vec3 uTint;
      void main(){
        float pulse = .5+.5*cos(uTime*2.7-vUv.x*18.);
        float core = 1.-abs(vUv.y);
        gl_FragColor = vec4(uTint, core*(.85+pulse+2.*pow(core,6.)));
      }
    `));
  return (spec: Spec, gap: number) => {
    arch.visible = spec.templateId === "CITY_VERSUS_DUEL";
    arch.scale.x = gap+3.5;
    const a = spec.exploreData.bestWindow.avgPm25, b = spec.compareData?.bestWindow.avgPm25;
    tint.set(a == null || b == null || a === b ? 0xf4f7ff : a < b ? 0x7ddcff : 0x65f3ac);
  };
}


function createEngine(renderer: THREE.WebGLRenderer) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42,1,.25,340);
  const mirror = new THREE.PerspectiveCamera();
  camera.layers.enable(1);
  const environment = new RoomEnvironment();
  const generator = new THREE.PMREMGenerator(renderer);
  const studio = generator.fromScene(environment,.04);
  environment.dispose();
  generator.dispose();
  scene.environment = studio.texture;
  const fog = new THREE.FogExp2(0x87abc6);
  scene.fog = fog;
  const key = new THREE.DirectionalLight(), ambient = new THREE.HemisphereLight(0xffffff,0x394558);
  scene.add(key,ambient);
  const air = atmosphere();
  const {sky,dome} = skyDome(air);
  const clouds = new THREE.WebGLRenderTarget(1,1,{type:THREE.HalfFloatType, depthBuffer:false});
  const reflection = new THREE.WebGLRenderTarget(1,1,{type:THREE.HalfFloatType});
  // Reproject the same HDR cloud deck into the reflected camera. Draw at far
  // depth after opaque surfaces, before glass and atmospheric overlays.
  const reprojection = new THREE.Matrix4();
  const backdrop = mesh(scene,new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
    depthWrite:false,
    uniforms:{ uSky:{value:clouds.texture}, uReproject:{value:reprojection} },
    vertexShader:`
      uniform mat4 uReproject;
      varying vec4 vClip;
      void main(){
        vClip = uReproject*vec4(position.xy,1.,1.);
        gl_Position = vec4(position.xy,1.,1.);
      }
    `,
    fragmentShader:`
      varying vec4 vClip;
      uniform sampler2D uSky;
      void main(){gl_FragColor=texture2D(uSky,clamp(.5+.5*vClip.xy/vClip.w,.001,.999));}
    `,
  }));
  backdrop.frustumCulled = false;
  backdrop.renderOrder = 99;
  const mirrorVP = waterfront(scene,air,reflection);
  const mountains = ridges(scene,fog);
  const banks = architecture(scene,air);
  const streams = windTrails(scene,air);
  const layers = weatherLayers(scene,air);
  const templates = [forecastArc(scene,air),arena(scene,air),satellite(scene,air),dispatch(scene,air)];
  const compare = comparison(scene,air);
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene,camera));
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(1,1),.35,.42,.80));
  composer.addPass(new OutputPass());
  const target = new V(), rotation = new THREE.Matrix4();
  let w = 0, h = 0;

  return (tSec: number, durationSec: number, spec: Spec, width: number, height: number) => {
    const narrow = width < height;
    if (w !== width || h !== height) {
      w = width;
      h = height;
      camera.aspect = w/h;
      camera.fov = narrow ? 59 : 42;
      camera.updateProjectionMatrix();
      mirror.projectionMatrix.copy(camera.projectionMatrix);
      mirror.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
      renderer.setSize(width,height,false);
      composer.setSize(width,height);
      clouds.setSize(Math.ceil(w/2), Math.ceil(h/2));
      reflection.setSize(Math.ceil(w/2), Math.ceil(h/2));
    }
    const p = clamp(tSec/Math.max(durationSec,.001),0,1);
    const pan = -Math.cos(p*Math.PI);
    const duel = spec.templateId === "CITY_VERSUS_DUEL";
    const gap = duel ? narrow ? 4.6 : 9.8 : 0;
    const current = spec.exploreData.current;
    const mood = resolveWeatherMood(spec), palette = palettes[mood];
    const direction = (current.windDirDeg ?? 293)*Math.PI/180;
    const speed = clamp(current.windKmh ?? 12,0,110);
    // Meteorological bearings describe where air comes from. North is -Z.
    air.uWind.value.set(-Math.sin(direction),Math.cos(direction)).multiplyScalar(speed);
    air.uTime.value = tSec;
    air.uSnow.value = Number(mood === "SNOWFALL");
    air.uRain.value = Number(mood === "RAIN_STORM");
    air.uHaze.value = Number(mood === "HAZE_POLLUTION");
    air.uFlow.value = Number(mood === "WIND_FLOW");
    air.uHigh.value.set(palette.high);
    air.uLow.value.set(palette.low);
    air.uLight.value.set(palette.sun);
    air.uCover.value = palette.cover;
    air.uSun.value.set(narrow ? .158 : .39, narrow ? .178 : .14,-1).normalize();
    const cycle = tSec % 5.83;
    const pulse = (at: number, breadth: number) => Math.exp(-(((cycle-at)/breadth)**2));
    const flash = air.uRain.value*(pulse(2.18,.067)+.65*pulse(2.39,.13)+.47*pulse(5.22,.095));
    air.uFlash.value = flash;
    fog.color.set(palette.mist).lerp(air.uLight.value,flash*.42);
    fog.density = .0048 + air.uHaze.value*(.002+clamp(current.pm25 ?? 40,0,200)*.000012)
      + .0022*air.uSnow.value + .0013*air.uRain.value;
    key.position.copy(air.uSun.value);
    key.position.y += .36;
    key.color.copy(air.uLight.value);
    key.intensity = palette.light + flash*6;
    ambient.color.copy(air.uLow.value);
    ambient.intensity = .76 + flash*2.7;
    scene.environmentIntensity = .34 + .13*palette.light + flash*.5;
    mountains(air);
    banks(narrow,gap);
    streams(-direction - Math.PI/2);
    layers(Math.max(0,current.boundaryLayerM ?? 450));
    for (const update of templates) update(spec,narrow);
    compare(spec,gap);

    camera.position.set(pan*(narrow ? 3.8 : 8.4), (narrow ? 13 : 10.6)+.98*(1-pan*pan),
      (narrow ? 61 : 55)-pan*2.1);
    target.set(duel ? 0 : narrow ? -.6 : -1.5, narrow ? 13.7 : 7.4,0);
    camera.lookAt(target);
    camera.updateMatrixWorld();
    dome.position.copy(camera.position);
    renderer.setRenderTarget(clouds);
    renderer.render(sky,camera);

    mirror.position.copy(camera.position);
    mirror.position.y *= -1;
    mirror.lookAt(target.x,-target.y,target.z);
    mirror.updateMatrixWorld();
    mirrorVP.multiplyMatrices(mirror.projectionMatrix,mirror.matrixWorldInverse);
    reprojection.copy(camera.projectionMatrix)
      .multiply(rotation.extractRotation(camera.matrixWorldInverse))
      .multiply(rotation.extractRotation(mirror.matrixWorld))
      .multiply(mirror.projectionMatrixInverse);
    renderer.setRenderTarget(reflection);
    renderer.render(scene,mirror);
    reprojection.identity();
    renderer.setRenderTarget(null);
    // Explicit zero keeps the passes independent of the composer's internal timer.
    composer.render(0);
  };
}

let engine: ReturnType<typeof createEngine> | undefined;
let renderer: THREE.WebGLRenderer | undefined;
let failed = false;

export function renderWeather3DBackdrop(
  ctx: CanvasRenderingContext2D,
  tSec: number,
  durationSec: number,
  spec: BroadcastVideoSpec,
  width: number,
  height: number
): void {
  if (width <= 0 || height <= 0) return;
  if (!failed) {
    try {
      if (!renderer) {
        const offscreen = document.createElement("canvas");
        renderer = new THREE.WebGLRenderer({
          canvas: offscreen, antialias: true, alpha: false,
          preserveDrawingBuffer: true, powerPreference: "high-performance",
        });
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.02;
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        if (!renderer.extensions.has("EXT_color_buffer_float") &&
            !renderer.extensions.has("EXT_color_buffer_half_float")) throw new Error("HDR unavailable");
        renderer.debug.onShaderError = (gl,program,vertex,fragment) => {
          throw new Error([gl.getProgramInfoLog(program),gl.getShaderInfoLog(vertex),
            gl.getShaderInfoLog(fragment)].filter(Boolean).join("\n") || "Weather shader unavailable");
        };
        // The generated PMREM and render targets lose their contents on reset.
        offscreen.addEventListener("webglcontextrestored", () => { engine = undefined; });
      }
      if (!renderer.getContext().isContextLost()) {
        engine ??= createEngine(renderer);
        engine(tSec,durationSec,spec,width,height);
        if (!renderer.getContext().isContextLost()) {
          ctx.drawImage(renderer.domElement, 0, 0, width, height);
          return;
        }
      }
    } catch (error) {
      if (!renderer?.getContext().isContextLost()) {
        console.warn("Weather renderer switched to the atmospheric fallback",error);
        failed = true;
        renderer?.dispose();
        engine = renderer = undefined;
      }
    }
  }
  const palette = palettes[resolveWeatherMood(spec)];
  const gradient = ctx.createLinearGradient(0,0,0,height);
  const color = new THREE.Color();
  gradient.addColorStop(0,color.set(palette.high).getStyle());
  gradient.addColorStop(.49,color.set(palette.low).getStyle());
  gradient.addColorStop(.66,color.set(palette.mist).getStyle());
  gradient.addColorStop(1,"#091624");
  ctx.fillStyle = gradient;
  ctx.fillRect(0,0,width,height);
}

