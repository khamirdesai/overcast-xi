import * as THREE from "three";
import { computeDronePose, drawRealWorldBackdrop } from "./realWorldMapBackdrop";
import { resolveWeatherMood, type BroadcastVideoSpec, type ResolvedWeatherMood } from "./videoTypes";

const TAU = Math.PI * 2;
const clamp = THREE.MathUtils.clamp;
const V = THREE.Vector3;
type Spec = BroadcastVideoSpec;

// Indexed, so changing particle counts never reshuffles another layer.
function seed(index: number, salt: number) {
  let h = Math.imul(index + 1, 0x9e3779b1) ^ Math.imul(salt, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const palettes = {
  CLEAR:          { sky: "#6caada", sun: "#fff0cd", grade: "#ffdb9c", cover: .37 },
  WIND_FLOW:      { sky: "#68bedc", sun: "#f1ffff", grade: "#73f0ff", cover: .45 },
  RAIN_STORM:     { sky: "#344665", sun: "#bad7ff", grade: "#4264a2", cover: .78 },
  SNOWFALL:       { sky: "#879fcd", sun: "#e2f6ff", grade: "#d2eaff", cover: .55 },
  HAZE_POLLUTION: { sky: "#d99a75", sun: "#ffda87", grade: "#ff9c36", cover: .48 },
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
    uDrift: { value: new THREE.Vector2() }, uPanel: { value: 0 },
    uSky: { value: new THREE.Color() }, uLight: { value: new THREE.Color() },
    uAspect: { value: 1 }, uHorizon: { value: 0 },
    uVolume: { value: volume }, uCover: { value: 0 }, uFlash: { value: 0 },
    uRain: { value: 0 }, uSnow: { value: 0 }, uHaze: { value: 0 }, uFlow: { value: 0 },
  };
}
type Air = ReturnType<typeof atmosphere>;

const weather = `
  uniform vec3 uSky, uLight;
  uniform float uAspect, uHorizon;
  uniform float uTime, uCover, uFlash, uRain, uSnow, uHaze, uFlow;
  uniform vec2 uWind, uDrift;
  uniform float uPanel;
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

function mesh<G extends THREE.BufferGeometry, M extends THREE.Material>(
  parent: THREE.Object3D, geo: G, material: M, x = 0, y = 0, z = 0,
) {
  const obj = new THREE.Mesh(geo, material);
  obj.position.set(x, y, z);
  parent.add(obj);
  return obj;
}

// A shared strip builder keeps the cross-section continuous through turns.
// The second UV coordinate runs from -1 to 1 across the luminous core.
function strip(segments: number, point: (u: number) => THREE.Vector3, width: number) {
  const geo = new THREE.BufferGeometry();
  const pos: number[] = [], uv: number[] = [], faces: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    const p = point(u);
    for (const sign of [-1,1]) {
      pos.push(p.x, p.y + width*sign, p.z);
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
    // Add the soft RGB profile while accumulating coverage separately. The
    // usual SRC_ALPHA/ONE for both would square alpha on a clear canvas.
    blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    depthWrite: false,
  });
  material.forceSinglePass = true;
  return material;
}

function cloudDeck(scene: THREE.Scene, air: Air) {
  const deck = mesh(scene, new THREE.PlaneGeometry(2,2), new THREE.ShaderMaterial({
    uniforms: air, transparent: true, depthWrite: false, depthTest: false,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy,0.,1.);
      }
    `,
    fragmentShader: weather + turbulence + `
      varying vec2 vUv;
      void main() {
        float y = 1.-vUv.y;
        float h = uHorizon - y;
        float fade = smoothstep(-.19-.07*uRain,.07,h);
        if (fade < .001) discard;
        vec2 p = vec2((vUv.x-.5)*uAspect,h);
        vec2 sun = vec2(.19*uAspect,.082);
        vec3 ray = normalize(vec3(p,1.));
        vec3 light = normalize(vec3(sun,1.));
        float mu = clamp(dot(ray,light),0.,1.);
        float g = .84;
        float mie = (1.-g*g)/pow(1.+g*g-2.*g*mu,1.5);
        float d = length(sun-p);
        vec3 drift = vec3(uDrift.x,0.,uDrift.y)*.009;
        vec3 slope = ray/(.41+max(-.16,h));
        // Integrate the deck from front to back, including shadowing along
        // the light vector. Only the upper part of the frame pays this cost.
        vec3 cloud = vec3(0.);
        float trans = 1.;
        for(int i=0;i<7;i++){
          float f = (float(i)+.5)/7.;
          vec3 q = slope*(3.6+1.1*f)-drift+vec3(0.,2.*f,0.);
          q.x *= 1.-.38*uFlow;
          float density = fbm(q);
          float occ = field(q+.7*light+vec3(0.,.49,0.));
          float lit = clamp(.43+1.55*(density-occ)+.34*f,0.,1.);
          float a = smoothstep(.82,1.12,density+uCover-.65*(f-.5)*(f-.5));
          a *= (.34+.13*uRain)*mix(smoothstep(.012,.19,d),1.,uRain);
          vec3 color = mix(uSky*.63,uLight,lit*(1.-.8*uRain));
          color += uFlash*vec3(.72,.81,1.)*exp(-5.*abs(p.x+.18))*(.5+density);
          cloud += trans*a*color;
          trans *= 1.-a;
        }
        float shafts = 0.;
        for(int i=0;i<6;i++){
          float depth = (float(i)+.5)/6.;
          vec3 tap = mix(light,ray,depth)*9.-drift;
          shafts += (1.-smoothstep(.76,1.04,field(tap)+uCover))*(1.-.5*depth);
        }
        float disc = 1.-smoothstep(.014,.017,d);
        float halo = (.012*mie+disc+shafts*.105*exp(-3.7*d)*smoothstep(0.,.11,sun.y-h))*(1.-uRain);
        vec3 sky = cloud+trans*uSky+uLight*halo;
        float frost = uSnow*exp(-35.*h*h);
        gl_FragColor = vec4(mix(sky,uLight,.35*frost),
          fade*min(.94,.17+.64*(1.-trans)+halo+.24*frost));
      }
    `,
  }));
  deck.frustumCulled = false;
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
      float edge = abs(vUv.y)/(.03+life);
      float profile = .61*exp(-24.*edge*edge)+.39*exp(-4.*edge*edge);
      float head = exp(-age*18.);
      vec3 tint = mix(vec3(.025,.93,.57),vec3(.14,.8,1.),vSeed);
      tint = mix(tint,vec3(.62,1.,1.),head);
      float fade = smoothstep(0.,.12,min(vUv.x,1.-vUv.x));
      float amount = mix(.055,.68,uFlow)*smoothstep(0.,5.,length(uWind))*(.65+.35*min(1.,length(uWind)/32.));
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
  for (let i = 0; i < 28; i++) {
    const phase = seed(i, 24);
    const lane = Math.floor(i / 4);
    const geo = strip(96, u => {
      const x = (u-.5)*104;
      const z = lane*6.1-18+Math.sin(u*11+lane)*5.6+Math.sin(x*.26)*1.6;
      return new V(x,2+lane*.86+(i%4)*.51+1.6*Math.sin(u*13+lane),z+(i%4)*.6);
    }, .34+.29*phase);
    geo.setAttribute("aSeed", new THREE.Float32BufferAttribute(new Float32Array(194).fill(phase),1));
    mesh(streams,geo,silk);
  }
  streams.position.z = 2;
  return (yaw: number, panels: number) => {
    streams.rotation.y = yaw;
    streams.children.forEach((stream,i) => { stream.visible = i%panels === air.uPanel.value; });
  };
}

function weatherLayers(scene: THREE.Scene, air: Air) {
  // Distribute billboards through the view frustum. At every depth wrap outside the
  // image, and use the same velocity for the drop path and its shutter streak.
  const plane = new THREE.PlaneGeometry(2,2);
  const quads = new THREE.InstancedBufferGeometry();
  quads.setAttribute("position",plane.getAttribute("position"));
  quads.setIndex(plane.index);
  const seeds = new Float32Array(3400 * 4);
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
      vec3 color = mix(vec3(.88,.95,1.),vec3(1.,.71,.28),uHaze);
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
      vec3 drift = mat3(viewMatrix)*vec3(uDrift.x,0.,uDrift.y);
      float drag = mix(.073,.36,uRain);
      vec2 motion = vec2((velocity.x+velocity.z*.12)*drag,-fall);
      vec2 travel = vec2((drift.x+drift.z*.12)*drag,drift.y*.032*(1.-uRain)-fall*uTime);
      float theta = uTime*(.68+s)+aSeed.x*41.;
      vec2 swirl = vec2(sin(theta)+.32*cos(2.3*theta),cos(theta*.74)*.55);
      swirl *= .58+min(length(uWind)*.024,1.4);
      vec2 origin = aSeed.xy+uPanel*vec2(.39,.71);
      vec2 xy = (fract(origin+(travel+swirl*(1.-uRain))/span)-.5)*span;
      vBlur = 1.-smoothstep(5.,18.,z);
      vGlint = pow(.5+.5*sin(theta*4.),12.);
      vCorner = position.xy;
      vec2 offset = position.xy*(.024+s*.061)*(1.+vBlur*.51);
      if(uRain>.5) offset = vec2(position.x*(.019+.018*s),0.) + position.y*motion*.013;
      gl_Position = projectionMatrix*vec4(xy+offset,-z,1.);
    }
  `));
  particles.frustumCulled = false;

  particles.renderOrder = 8;

  const mist = new THREE.Group();
  scene.add(mist);
  const fog = new THREE.ShaderMaterial({
    uniforms: air, transparent: true, depthWrite: false, vertexShader: worldVertex,
    fragmentShader: weather + turbulence + `
      varying vec2 vUv;
      varying vec3 vWorld;
      void main(){
        vec3 q = vWorld*.14-vec3(uDrift.x,0.,uDrift.y)*.013;
        q.y *= 1.8;
        float density = fbm(q+vec3(0.,uTime*.06,0.));
        float band = 1.-smoothstep(.0,.49,abs(vUv.y-.42+.17*(density-.5)));
        vec3 color = mix(vec3(.84,.92,1.),vec3(1.,.63,.24),uHaze);
        gl_FragColor = vec4(color,band*(.09+.18*uHaze)*smoothstep(.24,.78,density));
      }
    `,
  });
  const sheet = new THREE.PlaneGeometry(156, 14);
  for (let i=0;i<5;i++) {
    const layer = mesh(mist,sheet,fog,0,4+2*Math.sin(i*4),-2-i*7.6);
    layer.rotation.y = Math.sin(i*7)*.16;
    layer.renderOrder = -i-1;
  }
  const dome = mesh(scene,new THREE.SphereGeometry(1,96,40,0,TAU,0,Math.PI/2),glow(air, `
    varying vec3 vWorld;
    varying vec2 vUv;
    void main(){
      vec3 n = normalize(cross(dFdx(vWorld),dFdy(vWorld)));
      float edge = pow(clamp(1.-abs(dot(n,normalize(cameraPosition-vWorld))),0.,1.),3.);
      float band = vUv.y*9.;
      float ring = 1.-smoothstep(.0,max(.014,fwidth(band)*1.35),abs(fract(band+.5)-.5));
      gl_FragColor = vec4(1.,.65,.24,.014+.37*edge+.094*ring);
    }
  `),0,-2,0);
  return (meters: number, aspect: number, panels: number) => {
    particles.visible = !!(air.uRain.value || air.uSnow.value || air.uHaze.value);
    quads.instanceCount = (air.uRain.value ? 2800 : air.uSnow.value ? 3400 : 2000)/panels;
    dome.visible = !!air.uHaze.value;
    dome.scale.set(Math.min(27,aspect*17), 3.6 + 12 * meters / (meters + 850), 16);
    mist.visible = !!(air.uSnow.value || air.uHaze.value);
    mist.scale.y = dome.visible ? .57 + dome.scale.y / 24 : .68;
  };
}


function forecastArc(scene: THREE.Scene, air: Air) {
  // Interpolate between adjacent hours only. Missing PM readings stay gaps.
  const steps = 6;
  const geometry = strip(23*steps, u => {
    const angle = (u-.5)*2.36;
    return new V(19*Math.sin(angle),0,5+8*Math.cos(angle));
  }, .5);
  const pos = geometry.getAttribute("position");
  const faces = geometry.getIndex()!;
  const best = new THREE.BufferAttribute(new Float32Array(pos.count),1);
  geometry.setAttribute("aBest",best);
  const curve = mesh(scene, geometry, glow(air, weather+`
    varying vec2 vUv;
    varying float vBest;
    void main(){
      float pulse = exp(-38.*abs(fract(uTime*.13)-vUv.x));
      float edge = abs(vUv.y);
      float glow = .68*exp(-64.*edge*edge)+.28*exp(-4.*edge*edge);
      vec3 tint = mix(vec3(.36,.82,1.),vec3(.35,1.,.59),vBest);
      gl_FragColor = vec4(mix(tint,vec3(1.),pulse*.66),glow*(.85+.5*pulse));
    }
  `, `
    varying vec2 vUv;
    varying float vBest;
    attribute float aBest;
    void main(){
      vUv = uv;
      vBest = aBest;
      gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.);
    }
  `));
  curve.frustumCulled = false;
  const marker = new THREE.Object3D();
  const dots = new THREE.InstancedMesh(new THREE.SphereGeometry(.14,10,8),
    new THREE.MeshBasicMaterial({ transparent:true, opacity:.9, depthWrite:false }),24);
  dots.frustumCulled = false;
  scene.add(dots);
  const blue = new THREE.Color("#b1edff"), green = new THREE.Color("#6cffb3");
  let prior: Spec["exploreData"] | undefined;
  return (spec: Spec, narrow: boolean) => {
    curve.visible = dots.visible = spec.templateId === "CLEAN_WINDOW_BROADCAST";
    if (!curve.visible) return;
    curve.scale.x = dots.scale.x = narrow ? .46 : 1;
    const data = spec.exploreData;
    if (data === prior) return;
    prior = data;
    const slots = (data.hourly48?.length ? data.hourly48 : data.hourly).slice(0,24);
    const peak = Math.max(1,...slots.map(h => h.pm25 ?? 0));
    const window = data.bestWindow;
    let count = 0;
    dots.count = 0;
    slots.forEach((slot,i) => {
      if (slot.pm25 == null) return;
      const inWindow = window.avgPm25 != null &&
        (slot.hourLocal-window.startHour+24)%24 < (window.endHour-window.startHour+24)%24;
      const start = 2*i*steps;
      const y = 1+7*slot.pm25/peak;
      marker.position.set(pos.getX(start),y,pos.getZ(start));
      marker.updateMatrix();
      dots.setMatrixAt(dots.count,marker.matrix);
      dots.setColorAt(dots.count++,inWindow ? green : blue);
      const next = slots[i+1]?.pm25;
      if (next == null) return;
      for (let j=0;j<=steps;j++) {
        const k = start+2*j;
        const h = THREE.MathUtils.lerp(y,1+7*next/peak,THREE.MathUtils.smoothstep(j/steps,0,1));
        pos.setY(k,h-.61);
        pos.setY(k+1,h+.61);
        best.setX(k,Number(inWindow));
        best.setX(k+1,Number(inWindow));
        if (j) {
          faces.set([k-2,k-1,k,k,k-1,k+1],count);
          count += 6;
        }
      }
    });
    geometry.setDrawRange(0,count);
    faces.needsUpdate = pos.needsUpdate = best.needsUpdate = dots.instanceMatrix.needsUpdate = true;
    if (dots.instanceColor) dots.instanceColor.needsUpdate = true;
  };
}

function arena(scene: THREE.Scene, air: Air) {
  const group = new THREE.Group();
  scene.add(group);
  const prism = new THREE.CylinderGeometry(.93,1.1,1,6);
  const ring = new THREE.TorusGeometry(1.56,.083,8,64);
  const models = Array.from({length:6},(_,i) => {
    const winner = {value: 0};
    const body = mesh(group,prism,glow({...air,uWin:winner},weather+`
      varying vec2 vUv;
      uniform float uWin;
      void main(){
        float rim = smoothstep(.43,.5,abs(vUv.y-.5));
        float facet = pow(.5+.5*cos(vUv.x*37.699),18.);
        float scan = exp(-24.*abs(fract(uTime*.36)-vUv.y));
        vec3 tint = mix(vec3(.68,.57,1.),vec3(.27,1.,.72),uWin);
        gl_FragColor = vec4(tint,.105+.24*rim+.16*facet+.18*scan);
      }
    `));
    const halo = mesh(group,ring,glow(air,weather+`
      varying vec2 vUv;
      void main(){
        float pulse = .5+.5*cos(vUv.x*12.566-uTime*3.);
        gl_FragColor = vec4(.54,1.,.8,.46+.26*pulse);
      }
    `));
    const x = (i-2.5)*4.45;
    body.position.set(x,0,11-x*x*.023);
    return {body,halo,winner};
  });
  return (spec: Spec, narrow: boolean) => {
    group.visible = spec.templateId === "ML_DL_MODEL_ARENA";
    if (!group.visible) return;
    group.scale.x = narrow ? .63 : 1;
    const entries = spec.exploreData.aiEnsemble?.models;
    const peak = entries?.reduce((max,m)=>Math.max(max,m.predictedPm25),1) ?? 1;
    models.forEach(({body,halo,winner},i)=>{
      const m = entries?.[i];
      body.visible = !!m;
      halo.visible = !!m?.bestInCity;
      winner.value = Number(halo.visible);
      if (!m) return;
      const h = Math.max(.3,8*m.predictedPm25/peak);
      body.position.y = h*.5;
      body.scale.y = h;
      body.rotation.y = air.uTime.value*.2+i;
      halo.position.copy(body.position);
      halo.position.y = h+.5;
      halo.rotation.x = Math.PI/2+.13*Math.cos(air.uTime.value*1.6);
    });
  };
}

function satellite(scene: THREE.Scene, air: Air) {
  const group = new THREE.Group(), orbiter = new THREE.Group();
  scene.add(group);
  group.add(orbiter);
  const metal = new THREE.MeshStandardMaterial({color:0xefd8b0,metalness:.55,roughness:.26});
  const cells = new THREE.MeshStandardMaterial({color:0x233960,metalness:.56,roughness:.18});
  const gold = new THREE.MeshBasicMaterial({color:0xffce72,transparent:true,opacity:.81,depthWrite:false});
  mesh(orbiter,new THREE.CylinderGeometry(.42,.54,1,10),metal);
  mesh(orbiter,new THREE.CylinderGeometry(.19,.68,.4,24),gold,0,-.63);
  const panel = new THREE.BoxGeometry(.54,.92,.09);
  mesh(orbiter,new THREE.BoxGeometry(5.8,.08,.08),metal);
  for (const sign of [-1,1]) for (let i=0;i<4;i++) mesh(orbiter,panel,cells,sign*(1+i*.58));
  const cone = mesh(group,new THREE.ConeGeometry(5.3,1,48,1,true),glow(air,weather+`
    varying vec2 vUv;
    void main(){
      float scan = fract(vUv.y+uTime*.56);
      float intensity = .034+.14*pow(vUv.y,4.)+.16*exp(-scan*32.);
      gl_FragColor = vec4(1.,.56,.14,intensity);
    }
  `));
  const footprint = mesh(group,new THREE.TorusGeometry(5.25,.062,6,72),gold);
  footprint.rotation.x = Math.PI/2;
  const axis = new V();
  return (spec: Spec, narrow: boolean) => {
    group.visible = spec.templateId === "POLLUTION_FORENSICS";
    if (!group.visible) return;
    const t = air.uTime.value;
    orbiter.position.set((narrow ? 4 : 13)*Math.sin(t*.35+.83), narrow ? 8 : 11, 5+3*Math.cos(t*.35));
    orbiter.scale.setScalar(narrow ? .76 : 1);
    orbiter.rotation.set(.35,.23,-.19+.08*Math.sin(t*.73));
    footprint.position.set((narrow ? 3.1 : 11)*Math.sin(t*.61),.18,13);
    axis.subVectors(orbiter.position,footprint.position);
    // Shear the cone so its footprint always lies on the ground plane.
    cone.matrixAutoUpdate = false;
    cone.matrix.set(
      1, axis.x, 0, footprint.position.x+axis.x*.5,
      0, axis.y, 0, footprint.position.y+axis.y*.5,
      0, axis.z, 1, footprint.position.z+axis.z*.5,
      0, 0, 0, 1
    );
    cone.matrixWorldNeedsUpdate = true;
  };
}

function links(scene: THREE.Scene, air: Air) {
  const dispatch = new THREE.Group();
  scene.add(dispatch);
  const arc = (path: THREE.QuadraticBezierCurve3, offset: number, duel: boolean) =>
    mesh(duel ? scene : dispatch,strip(80,u=>path.getPoint(u),.48),
      glow({...air,uOffset:{value:offset},uDuel:{value:Number(duel)}},weather+`
        varying vec2 vUv;
        uniform float uOffset, uDuel;
        void main(){
          float pulse = exp(-21.*fract(uTime*.46-vUv.x+uOffset));
          float edge = abs(vUv.y);
          float core = .55*exp(-52.*edge*edge)+.24*exp(-4.*edge*edge);
          vec3 tint = mix(vec3(.15,1.,.64),vec3(.48,.86,1.),uDuel*(1.-vUv.x));
          gl_FragColor = vec4(mix(tint,vec3(1.),pulse),core*(.72+.68*pulse));
        }
      `));
  for (let i=0;i<8;i++) {
    const a = TAU*(i+.5)/8;
    const x = 21*Math.sin(a), z = 12*Math.cos(a);
    arc(new THREE.QuadraticBezierCurve3(new V(0,0,6),new V(x*.55,12+i%3*2,6+z*.5),
      new V(x,0,6+z)),i*.17,false);
  }
  const arch = arc(new THREE.QuadraticBezierCurve3(
    new V(-16,0,8),new V(0,14,-2),new V(16,0,8)),0,true);
  return (spec: Spec, narrow: boolean) => {
    dispatch.visible = spec.templateId === "SQUAD_DISPATCH_ALERT";
    dispatch.scale.x = narrow ? .38 : 1;
    arch.visible = spec.templateId === "CITY_VERSUS_DUEL" && !!spec.compareData;
    arch.scale.x = narrow ? .31 : 1;
  };
}

function createEngine(renderer: THREE.WebGLRenderer) {
  const air = atmosphere();
  const clouds = new THREE.Scene(), weatherScene = new THREE.Scene(), telemetry = new THREE.Scene();
  cloudDeck(clouds,air);
  const streams = windTrails(weatherScene,air);
  const layers = weatherLayers(weatherScene,air);
  const templates = [forecastArc(telemetry,air),arena(telemetry,air),satellite(telemetry,air),links(telemetry,air)];
  const key = new THREE.DirectionalLight(0xffedcb,2.8);
  key.position.set(5,10,7);
  telemetry.add(key,new THREE.HemisphereLight(0xffffff,0x9aadcf,1.9));

  // Match MapLibre's perspective (the camera is 1.5 viewport heights away).
  const camera = new THREE.PerspectiveCamera(2*Math.atan(1/3)*180/Math.PI,1,.1,200);
  function viewport(x: number, width: number, height: number) {
    renderer.setViewport(x,0,width,height);
    camera.aspect = width/height;
    camera.updateProjectionMatrix();
  }
  renderer.autoClear = false;
  return (spec: Spec, tSec: number, durationSec: number, width: number, height: number,
          mood: ResolvedWeatherMood, flash: number) => {
    if (renderer.domElement.width !== width || renderer.domElement.height !== height)
      renderer.setSize(width,height,false);
    const narrow = height > width;
    const compare = spec.templateId === "CITY_VERSUS_DUEL" ? spec.compareData : null;
    const pose = computeDronePose(spec.exploreData.place,tSec,durationSec,narrow,!!compare);
    const pitch = THREE.MathUtils.degToRad(pose.pitch);
    camera.position.set(0,60*Math.cos(pitch),60*Math.sin(pitch));
    camera.lookAt(0,0,0);
    const palette = palettes[mood];
    air.uTime.value = tSec;
    air.uAspect.value = width/height;
    air.uHorizon.value = .17+.08*(pose.pitch-66)/7;
    air.uFlash.value = flash;
    air.uSnow.value = Number(mood === "SNOWFALL");
    air.uRain.value = Number(mood === "RAIN_STORM");
    air.uHaze.value = Number(mood === "HAZE_POLLUTION");
    air.uFlow.value = Number(mood === "WIND_FLOW");
    air.uSky.value.set(palette.sky).convertLinearToSRGB();
    air.uLight.value.set(palette.sun).convertLinearToSRGB();
    air.uCover.value = palette.cover;
    renderer.clear();
    const cities = compare ? [spec.exploreData,compare] : [spec.exploreData];
    cities.forEach(({place,current},i) => {
      // Meteorological direction is the bearing air comes FROM. Local +X
      // projects east at bearing zero, +Z projects south.
      const from = current.windDirDeg ?? 270;
      const direction = THREE.MathUtils.degToRad(from-pose.bearing);
      const speed = clamp(current.windKmh ?? 0,0,150);
      air.uPanel.value = i;
      air.uWind.value.set(-Math.sin(direction),Math.cos(direction)).multiplyScalar(speed);
      // Integrate downwind motion over the orbit, independent of frame order.
      // Multiplying the latest direction by elapsed time can reverse a drop's
      // path as the drone turns, leaving its streak pointing the wrong way.
      const drift = air.uDrift.value.set(0,0);
      const samples = 16;
      for (let j=0;j<samples;j++) {
        const t = tSec*(j+.5)/samples;
        const {bearing} = computeDronePose(place,t,durationSec,narrow,!!compare);
        const angle = THREE.MathUtils.degToRad(from-bearing);
        drift.x -= Math.sin(angle);
        drift.y += Math.cos(angle);
      }
      drift.multiplyScalar(speed*tSec/samples);
      if (i === 0) {
        viewport(0,width,height);
        renderer.render(clouds,camera);
      }
      const panel = Math.floor(width/cities.length);
      viewport(i*panel,i ? width-panel : panel,height);
      streams(-direction-Math.PI/2,cities.length);
      layers(Math.max(0,current.boundaryLayerM ?? 450),camera.aspect,cities.length);
      renderer.render(weatherScene,camera);
    });
    viewport(0,width,height);
    for (const update of templates) update(spec,narrow);
    renderer.render(telemetry,camera);
  };
}

let renderer: THREE.WebGLRenderer | undefined;
let engine: ReturnType<typeof createEngine> | undefined;
let failed = false;

export function renderWeather3DBackdrop(
  ctx: CanvasRenderingContext2D, tSec: number, durationSec: number,
  spec: BroadcastVideoSpec, width: number, height: number
): void {
  if (width <= 0 || height <= 0) return;
  if (!drawRealWorldBackdrop(ctx,tSec,durationSec,spec,width,height)) {
    const earth = ctx.createLinearGradient(0,0,0,height);
    earth.addColorStop(0,"#547184");
    earth.addColorStop(.36,"#29474b");
    earth.addColorStop(1,"#101d24");
    ctx.fillStyle = earth;
    ctx.fillRect(0,0,width,height);
  }
  const mood = resolveWeatherMood(spec);
  const cycle = tSec % 5.83;
  const pulse = (at: number, breadth: number) => Math.exp(-(((cycle-at)/breadth)**2));
  const flash = mood === "RAIN_STORM" ? pulse(2.18,.067)+.65*pulse(2.39,.13)+.47*pulse(5.22,.095) : 0;
  const grade = ctx.createLinearGradient(0,0,0,height);
  const tint = palettes[mood].grade;
  grade.addColorStop(0,tint+"44");
  grade.addColorStop(.43,tint+(mood === "HAZE_POLLUTION" ? "23" : "0a"));
  grade.addColorStop(1,"#07132521");
  ctx.fillStyle = grade;
  ctx.fillRect(0,0,width,height);
  if (flash > .001) {
    const sheet = ctx.createRadialGradient(width*.36,0,0,width*.36,0,height*.95);
    sheet.addColorStop(0,`rgba(226,242,255,${flash*.71})`);
    sheet.addColorStop(1,"rgba(176,207,255,0)");
    ctx.fillStyle = sheet;
    ctx.fillRect(0,0,width,height);
  }

  if (failed) return;
  try {
    if (!renderer) {
      renderer = new THREE.WebGLRenderer({
        alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true,
        antialias: true, powerPreference: "high-performance",
      });
      renderer.setClearColor(0x000000, 0);
      renderer.debug.onShaderError = (gl,program,vertex,fragment) => {
        throw new Error([gl.getProgramInfoLog(program),gl.getShaderInfoLog(vertex),
          gl.getShaderInfoLog(fragment)].filter(Boolean).join("\n") || "Weather shader unavailable");
      };
    }
    if (renderer.getContext().isContextLost()) return;
    engine ??= createEngine(renderer);
    engine(spec,tSec,durationSec,width,height,mood,flash);
    ctx.drawImage(renderer.domElement, 0, 0, width, height);
  } catch (error) {
    if (!renderer?.getContext().isContextLost()) {
      console.warn("Weather overlay unavailable",error);
      failed = true;
      renderer?.dispose();
      engine = renderer = undefined;
    }
  }
}
