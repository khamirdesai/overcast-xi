import * as THREE from "three";
import {
  type BroadcastVideoSpec,
  type ResolvedWeatherMood,
  resolveWeatherMood,
} from "./videoTypes";

const TWO_PI = Math.PI * 2;
const SKYBOX_RADIUS = 190;

interface MoodPalette {
  zenith: string;
  horizon: string;
  fog: string;
  fogDensity: number;
  sunColor: string;
  sunIntensity: number;
  ambientColor: string;
  ambientIntensity: number;
  groundColor: string;
  groundRoughness: number;
  cloudColor: string;
  cloudOpacity: number;
  windColor: string;
  buildingBase: string;
  windowGlow: string;
}

const MOOD_PALETTES: Record<ResolvedWeatherMood, MoodPalette> = {
  CLEAR: {
    zenith: "#0F4C81",
    horizon: "#5DB8E6",
    fog: "#A9DFDC",
    fogDensity: 0.008,
    sunColor: "#FFF2C2",
    sunIntensity: 2.3,
    ambientColor: "#BCE6F5",
    ambientIntensity: 1.05,
    groundColor: "#142621",
    groundRoughness: 0.68,
    cloudColor: "#FFFFFF",
    cloudOpacity: 0.85,
    windColor: "#6EF3B6",
    buildingBase: "#1B3330",
    windowGlow: "#86EFAC",
  },
  HAZE_POLLUTION: {
    zenith: "#3B2214",
    horizon: "#B86B35",
    fog: "#C47A45",
    fogDensity: 0.026,
    sunColor: "#FF9F43",
    sunIntensity: 1.45,
    ambientColor: "#E09963",
    ambientIntensity: 0.85,
    groundColor: "#241913",
    groundRoughness: 0.82,
    cloudColor: "#D6A178",
    cloudOpacity: 0.62,
    windColor: "#FDBA74",
    buildingBase: "#2B221D",
    windowGlow: "#FBBF24",
  },
  WIND_FLOW: {
    zenith: "#0C3B5E",
    horizon: "#3AB7B0",
    fog: "#74C9C9",
    fogDensity: 0.011,
    sunColor: "#E6FFF8",
    sunIntensity: 2.1,
    ambientColor: "#9AE6DC",
    ambientIntensity: 1.0,
    groundColor: "#112224",
    groundRoughness: 0.55,
    cloudColor: "#ECFEFF",
    cloudOpacity: 0.72,
    windColor: "#5EEAD4",
    buildingBase: "#172E36",
    windowGlow: "#38BDF8",
  },
  RAIN_STORM: {
    zenith: "#09111E",
    horizon: "#283B54",
    fog: "#243448",
    fogDensity: 0.02,
    sunColor: "#8FB3D9",
    sunIntensity: 1.1,
    ambientColor: "#647D9C",
    ambientIntensity: 0.8,
    groundColor: "#0E1621",
    groundRoughness: 0.14,
    cloudColor: "#475569",
    cloudOpacity: 0.9,
    windColor: "#7DD3FC",
    buildingBase: "#151F2E",
    windowGlow: "#93C5FD",
  },
  SNOWFALL: {
    zenith: "#10223B",
    horizon: "#5A7FA3",
    fog: "#A6C2D9",
    fogDensity: 0.018,
    sunColor: "#E0F2FE",
    sunIntensity: 1.45,
    ambientColor: "#C5DFF2",
    ambientIntensity: 1.15,
    groundColor: "#DCEBF5",
    groundRoughness: 0.78,
    cloudColor: "#E2EFF8",
    cloudOpacity: 0.82,
    windColor: "#BAE6FD",
    buildingBase: "#243447",
    windowGlow: "#FDE68A",
  },
};

function hash01(i: number, salt: number): number {
  const x = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

function createSoftParticleTexture(innerColor: string, outerRgba: string): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
  g.addColorStop(0, innerColor);
  g.addColorStop(0.45, outerRgba);
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function createBuildingFacadeTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#111A1E";
  ctx.fillRect(0, 0, 128, 256);
  const cols = 8;
  const rows = 20;
  for (let r = 0; r < rows; r += 1) {
    for (let col = 0; col < cols; col += 1) {
      const rnd = hash01(r * cols + col, 17);
      if (rnd > 0.34) {
        ctx.fillStyle = rnd > 0.8 ? "#FFF6D6" : rnd > 0.56 ? "#B6F7DC" : "#7CB5D9";
        ctx.globalAlpha = 0.45 + rnd * 0.55;
        ctx.fillRect(6 + col * 15, 6 + r * 12, 9, 7);
      }
    }
  }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

function createRoadGridTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#121C1A";
  ctx.fillRect(0, 0, 512, 512);
  ctx.strokeStyle = "rgba(110, 243, 182, 0.22)";
  ctx.lineWidth = 2;
  for (let i = 0; i <= 512; i += 64) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(512, i);
    ctx.stroke();
  }
  // Major avenue crosslines
  ctx.strokeStyle = "rgba(255, 224, 150, 0.38)";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(256, 0);
  ctx.lineTo(256, 512);
  ctx.moveTo(0, 256);
  ctx.lineTo(512, 256);
  ctx.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 5);
  tex.needsUpdate = true;
  return tex;
}

interface BuildingMeta {
  mesh: THREE.Mesh;
  baseX: number;
  baseZ: number;
  height: number;
  island: 0 | 1; // 0 = left/center primary city, 1 = right duel city
}

interface RibbonMeta {
  line: THREE.Line;
  geom: THREE.BufferGeometry;
  seedX: number;
  seedY: number;
  seedZ: number;
  speed: number;
  len: number;
  phase: number;
}

interface WeatherEngine3D {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  fog: THREE.FogExp2;
  skyMat: THREE.ShaderMaterial;
  sunMesh: THREE.Mesh;
  sunHalo: THREE.Sprite;
  ambLight: THREE.AmbientLight;
  dirLight: THREE.DirectionalLight;
  groundMesh: THREE.Mesh;
  groundMat: THREE.MeshStandardMaterial;
  buildings: BuildingMeta[];
  cloudsGroup: THREE.Group;
  cloudMats: THREE.MeshStandardMaterial[];
  pblCeilingMesh: THREE.Mesh;
  pblRingMat: THREE.MeshBasicMaterial;
  snowPoints: THREE.Points;
  snowGeom: THREE.BufferGeometry;
  snowMat: THREE.PointsMaterial;
  rainLines: THREE.LineSegments;
  rainGeom: THREE.BufferGeometry;
  rainMat: THREE.LineBasicMaterial;
  hazePoints: THREE.Points;
  hazeGeom: THREE.BufferGeometry;
  hazeMat: THREE.PointsMaterial;
  smogSprites: THREE.Sprite[];
  smogSpriteMat: THREE.SpriteMaterial;
  windRibbons: RibbonMeta[];
  dataGroup: THREE.Group;
  hourBars: THREE.Mesh[];
  monoliths: THREE.Mesh[];
  satelliteCone: THREE.Mesh;
  radarRings: THREE.Mesh[];
  duelBridgeArc: THREE.Line;
  squadTurf: THREE.Mesh;
  squadArcs: THREE.Line[];
  width: number;
  height: number;
}

let cachedEngine: WeatherEngine3D | null = null;
let webglFailed = false;

function buildEngine(width: number, height: number): WeatherEngine3D | null {
  if (webglFailed) return null;
  if (cachedEngine) {
    if (cachedEngine.width !== width || cachedEngine.height !== height) {
      cachedEngine.width = width;
      cachedEngine.height = height;
      cachedEngine.renderer.setSize(width, height, false);
      cachedEngine.camera.aspect = width / height;
      cachedEngine.camera.updateProjectionMatrix();
    }
    return cachedEngine;
  }

  let renderer: THREE.WebGLRenderer;
  try {
    const offscreen = document.createElement("canvas");
    offscreen.width = width;
    offscreen.height = height;
    renderer = new THREE.WebGLRenderer({
      canvas: offscreen,
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(1);
    renderer.setSize(width, height, false);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
  } catch {
    webglFailed = true;
    return null;
  }

  const scene = new THREE.Scene();
  const fog = new THREE.FogExp2("#A9DFDC", 0.008);
  scene.fog = fog;

  const camera = new THREE.PerspectiveCamera(44, width / height, 0.5, 450);

  // Sky Dome Shader
  const skyGeo = new THREE.SphereGeometry(SKYBOX_RADIUS, 24, 16);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      topColor: { value: new THREE.Color("#0F4C81") },
      midColor: { value: new THREE.Color("#5DB8E6") },
      bottomColor: { value: new THREE.Color("#A9DFDC") },
    },
    vertexShader: `
      varying vec3 vPos;
      void main() {
        vPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 midColor;
      uniform vec3 bottomColor;
      varying vec3 vPos;
      void main() {
        float h = clamp(normalize(vPos).y, -0.2, 1.0);
        vec3 col = h >= 0.0
          ? mix(midColor, topColor, pow(h, 0.65))
          : mix(midColor, bottomColor, clamp(-h * 4.5, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  scene.add(new THREE.Mesh(skyGeo, skyMat));

  // Sun / Celestial Orb + Halo
  const haloTex = createSoftParticleTexture("#FFFFFF", "rgba(255,235,175,0.45)");
  const sunMesh = new THREE.Mesh(
    new THREE.SphereGeometry(5.5, 20, 16),
    new THREE.MeshBasicMaterial({ color: "#FFF2C2", fog: false })
  );
  sunMesh.position.set(42, 48, -78);
  scene.add(sunMesh);

  const sunHalo = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: haloTex,
      color: "#FFE7A0",
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    })
  );
  sunHalo.scale.set(46, 46, 1);
  sunHalo.position.copy(sunMesh.position);
  scene.add(sunHalo);

  // Lighting
  const ambLight = new THREE.AmbientLight("#BCE6F5", 1.05);
  scene.add(ambLight);
  const dirLight = new THREE.DirectionalLight("#FFF2C2", 2.1);
  dirLight.position.set(42, 54, -40);
  scene.add(dirLight);
  const rimLight = new THREE.DirectionalLight("#38BDF8", 0.55);
  rimLight.position.set(-40, 22, 45);
  scene.add(rimLight);

  // Terrain / City Plaza Ground
  const roadTex = createRoadGridTexture();
  const groundMat = new THREE.MeshStandardMaterial({
    color: "#142621",
    map: roadTex,
    roughness: 0.68,
    metalness: 0.25,
  });
  const groundMesh = new THREE.Mesh(new THREE.PlaneGeometry(240, 240), groundMat);
  groundMesh.rotation.x = -Math.PI / 2;
  groundMesh.position.y = 0;
  scene.add(groundMesh);

  // Procedural 3D Skyline (72 Buildings grouped across Left + Right districts for Single or Duel)
  const facadeTex = createBuildingFacadeTexture();
  const bldgGroup = new THREE.Group();
  const buildings: BuildingMeta[] = [];
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  const sharedBldgMat = new THREE.MeshStandardMaterial({
    color: "#1B3330",
    map: facadeTex,
    emissive: "#86EFAC",
    emissiveMap: facadeTex,
    emissiveIntensity: 0.45,
    roughness: 0.42,
    metalness: 0.55,
  });

  for (let i = 0; i < 72; i += 1) {
    const island: 0 | 1 = i < 36 ? 0 : 1;
    const localIdx = i % 36;
    const ring = 1 + Math.floor(localIdx / 9);
    const angle = ((localIdx % 9) / 9) * TWO_PI + ring * 0.45;
    const dist = 3.2 + ring * 3.1 + hash01(i, 3) * 2.4;
    const bx = (island === 0 ? -10 : 10) + Math.cos(angle) * dist;
    const bz = Math.sin(angle) * (dist * 0.85) - 2;
    const w = 1.4 + hash01(i, 5) * 1.9;
    const depth = 1.4 + hash01(i, 7) * 1.9;
    const h = (localIdx === 0 ? 15.5 : 3.2 + hash01(i, 11) * 11.5) * (ring === 1 ? 1.18 : 0.86);

    const mesh = new THREE.Mesh(boxGeo, sharedBldgMat.clone());
    mesh.scale.set(w, h, depth);
    mesh.position.set(bx, h / 2, bz);
    bldgGroup.add(mesh);
    buildings.push({ mesh, baseX: bx, baseZ: bz, height: h, island });
  }
  scene.add(bldgGroup);

  // Volumetric 3D Cloud Clusters
  const cloudsGroup = new THREE.Group();
  const cloudMats: THREE.MeshStandardMaterial[] = [];
  const puffGeo = new THREE.IcosahedronGeometry(1, 1);
  for (let c = 0; c < 10; c += 1) {
    const cluster = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({
      color: "#FFFFFF",
      transparent: true,
      opacity: 0.82,
      roughness: 0.95,
      metalness: 0.0,
    });
    cloudMats.push(mat);
    for (let k = 0; k < 5; k += 1) {
      const puff = new THREE.Mesh(puffGeo, mat);
      const sx = 2.8 + hash01(c * 7 + k, 19) * 2.4;
      const sy = 1.3 + hash01(c * 7 + k, 23) * 1.0;
      puff.scale.set(sx, sy, sx * 0.8);
      puff.position.set((k - 2) * 2.2, (k === 2 ? 0.9 : 0) + hash01(k, c) * 0.5, (k % 2 - 0.5) * 1.6);
      cluster.add(puff);
    }
    cluster.position.set(-45 + c * 11, 24 + (c % 3) * 3.5, -28 + (c % 4) * 14);
    cloudsGroup.add(cluster);
  }
  scene.add(cloudsGroup);

  // Translucent 3D Planetary Boundary Layer (PBL) Inversion Lid
  const pblRingMat = new THREE.MeshBasicMaterial({
    color: "#F97316",
    transparent: true,
    opacity: 0.16,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const pblCeilingMesh = new THREE.Mesh(new THREE.RingGeometry(2, 34, 48), pblRingMat);
  pblCeilingMesh.rotation.x = -Math.PI / 2;
  pblCeilingMesh.position.y = 14;
  scene.add(pblCeilingMesh);

  // 3D Snowfall Points (900 soft flakes)
  const snowCount = 900;
  const snowPos = new Float32Array(snowCount * 3);
  const snowGeom = new THREE.BufferGeometry();
  snowGeom.setAttribute("position", new THREE.BufferAttribute(snowPos, 3));
  const softTex = createSoftParticleTexture("#FFFFFF", "rgba(255,255,255,0.65)");
  const snowMat = new THREE.PointsMaterial({
    map: softTex,
    color: "#FFFFFF",
    size: 0.85,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
  });
  const snowPoints = new THREE.Points(snowGeom, snowMat);
  scene.add(snowPoints);

  // 3D Slanted Rain Streaks (1000 LineSegments = 2000 vertices)
  const rainCount = 1000;
  const rainPos = new Float32Array(rainCount * 6);
  const rainGeom = new THREE.BufferGeometry();
  rainGeom.setAttribute("position", new THREE.BufferAttribute(rainPos, 3));
  const rainMat = new THREE.LineBasicMaterial({
    color: "#93C5FD",
    transparent: true,
    opacity: 0.68,
    depthWrite: false,
  });
  const rainLines = new THREE.LineSegments(rainGeom, rainMat);
  scene.add(rainLines);

  // 3D Airborne PM2.5 Particulate Haze (750 glowing motes + 16 smog puff sprites)
  const hazeCount = 750;
  const hazePos = new Float32Array(hazeCount * 3);
  const hazeGeom = new THREE.BufferGeometry();
  hazeGeom.setAttribute("position", new THREE.BufferAttribute(hazePos, 3));
  const hazeMat = new THREE.PointsMaterial({
    map: softTex,
    color: "#F59E0B",
    size: 0.95,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  const hazePoints = new THREE.Points(hazeGeom, hazeMat);
  scene.add(hazePoints);

  const smogSprites: THREE.Sprite[] = [];
  const smogTex = createSoftParticleTexture("rgba(234,130,50,0.42)", "rgba(180,83,9,0.18)");
  const smogSpriteMat = new THREE.SpriteMaterial({
    map: smogTex,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  });
  for (let s = 0; s < 16; s += 1) {
    const sp = new THREE.Sprite(smogSpriteMat);
    sp.scale.set(22, 11, 1);
    scene.add(sp);
    smogSprites.push(sp);
  }

  // 3D Flowing Wind-Stream Ribbons (24 lines along windDirDeg)
  const windRibbons: RibbonMeta[] = [];
  for (let r = 0; r < 24; r += 1) {
    const pts = new Float32Array(12 * 3);
    const geom = new THREE.BufferGeometry();
    geom.setAttribute("position", new THREE.BufferAttribute(pts, 3));
    const mat = new THREE.LineBasicMaterial({
      color: "#6EF3B6",
      transparent: true,
      opacity: 0.78,
    });
    const line = new THREE.Line(geom, mat);
    scene.add(line);
    windRibbons.push({
      line,
      geom,
      seedX: (hash01(r, 31) - 0.5) * 46,
      seedY: 2.5 + hash01(r, 37) * 18,
      seedZ: (hash01(r, 41) - 0.5) * 44,
      speed: 7 + hash01(r, 43) * 8,
      len: 7 + hash01(r, 47) * 6,
      phase: hash01(r, 53),
    });
  }

  // Template-Specific 3D Holographic Data Sculptures
  const dataGroup = new THREE.Group();
  scene.add(dataGroup);

  const hourBars: THREE.Mesh[] = [];
  const barGeo = new THREE.BoxGeometry(0.95, 1, 0.95);
  for (let i = 0; i < 24; i += 1) {
    const m = new THREE.Mesh(
      barGeo,
      new THREE.MeshStandardMaterial({
        color: "#22C55E",
        emissive: "#146C43",
        emissiveIntensity: 0.65,
        transparent: true,
        opacity: 0.88,
        roughness: 0.25,
      })
    );
    const theta = -Math.PI * 0.82 + (i / 23) * Math.PI * 0.64;
    m.position.set(Math.cos(theta) * 20, 1, Math.sin(theta) * 18 + 8);
    dataGroup.add(m);
    hourBars.push(m);
  }

  const monoliths: THREE.Mesh[] = [];
  const monoGeo = new THREE.CylinderGeometry(0.9, 1.15, 1, 6);
  for (let i = 0; i < 6; i += 1) {
    const m = new THREE.Mesh(
      monoGeo,
      new THREE.MeshStandardMaterial({
        color: "#BFB0FF",
        emissive: "#6366F1",
        emissiveIntensity: 0.6,
        transparent: true,
        opacity: 0.9,
      })
    );
    m.position.set(-15 + i * 6, 4, 11);
    dataGroup.add(m);
    monoliths.push(m);
  }

  const satelliteCone = new THREE.Mesh(
    new THREE.ConeGeometry(9.5, 24, 24, 1, true),
    new THREE.MeshBasicMaterial({
      color: "#F59E0B",
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  satelliteCone.position.set(0, 12, 0);
  dataGroup.add(satelliteCone);

  const radarRings: THREE.Mesh[] = [];
  for (let r = 0; r < 3; r += 1) {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(4.5 + r * 4.2, 5.1 + r * 4.2, 40),
      new THREE.MeshBasicMaterial({
        color: r === 0 ? "#F59E0B" : "#34D399",
        transparent: true,
        opacity: 0.65,
        side: THREE.DoubleSide,
      })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.2 + r * 0.08;
    dataGroup.add(ring);
    radarRings.push(ring);
  }

  const bridgePts: THREE.Vector3[] = [];
  for (let k = 0; k <= 24; k += 1) {
    const u = k / 24;
    bridgePts.push(new THREE.Vector3(-12 + u * 24, Math.sin(u * Math.PI) * 9 + 1.5, 0));
  }
  const duelBridgeArc = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(bridgePts),
    new THREE.LineBasicMaterial({ color: "#65F3AC", transparent: true, opacity: 0.85 })
  );
  dataGroup.add(duelBridgeArc);

  const squadTurf = new THREE.Mesh(
    new THREE.CircleGeometry(7.2, 32),
    new THREE.MeshBasicMaterial({
      color: "#22C55E",
      transparent: true,
      opacity: 0.35,
      side: THREE.DoubleSide,
    })
  );
  squadTurf.rotation.x = -Math.PI / 2;
  squadTurf.position.y = 0.16;
  dataGroup.add(squadTurf);

  const squadArcs: THREE.Line[] = [];
  for (let a = 0; a < 4; a += 1) {
    const ang = (a / 4) * TWO_PI + 0.4;
    const pts: THREE.Vector3[] = [];
    for (let s = 0; s <= 16; s += 1) {
      const u = s / 16;
      pts.push(
        new THREE.Vector3(
          Math.cos(ang) * (14 * (1 - u)),
          Math.sin(u * Math.PI) * 7.5 + 0.4,
          Math.sin(ang) * (14 * (1 - u))
        )
      );
    }
    const arc = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: "#5DE9DD", transparent: true, opacity: 0.8 })
    );
    dataGroup.add(arc);
    squadArcs.push(arc);
  }

  cachedEngine = {
    renderer,
    scene,
    camera,
    fog,
    skyMat,
    sunMesh,
    sunHalo,
    ambLight,
    dirLight,
    groundMesh,
    groundMat,
    buildings,
    cloudsGroup,
    cloudMats,
    pblCeilingMesh,
    pblRingMat,
    snowPoints,
    snowGeom,
    snowMat,
    rainLines,
    rainGeom,
    rainMat,
    hazePoints,
    hazeGeom,
    hazeMat,
    smogSprites,
    smogSpriteMat,
    windRibbons,
    dataGroup,
    hourBars,
    monoliths,
    satelliteCone,
    radarRings,
    duelBridgeArc,
    squadTurf,
    squadArcs,
    width,
    height,
  };
  return cachedEngine;
}

function draw2DFallbackBackdrop(
  ctx: CanvasRenderingContext2D,
  resolvedMood: ResolvedWeatherMood,
  width: number,
  height: number
) {
  const pal = MOOD_PALETTES[resolvedMood];
  const g = ctx.createLinearGradient(0, 0, 0, height);
  g.addColorStop(0, pal.zenith);
  g.addColorStop(0.55, pal.horizon);
  g.addColorStop(1, pal.groundColor);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, width, height);
}

/**
 * Renders the deterministic live Three.js 3D city + volumetric weather scene into `ctx`.
 */
export function renderWeather3DBackdrop(
  ctx: CanvasRenderingContext2D,
  tSec: number,
  durationSec: number,
  spec: BroadcastVideoSpec,
  width: number,
  height: number
): void {
  const mood = resolveWeatherMood(spec);
  const eng = buildEngine(width, height);
  if (!eng) {
    draw2DFallbackBackdrop(ctx, mood, width, height);
    return;
  }

  const pal = MOOD_PALETTES[mood];
  const dur = Math.max(1, durationSec);
  const p = Math.max(0, Math.min(1, tSec / dur));
  const d = spec.exploreData;
  const cur = d.current;
  const windDeg = cur.windDirDeg ?? 295;
  const windKmh = Math.max(4, cur.windKmh ?? 12);
  const pblM = Math.max(40, Math.min(2200, cur.boundaryLayerM ?? 450));
  const pm25 = cur.pm25 ?? 28;
  const windRad = ((windDeg + 180) * Math.PI) / 180;
  const wx = Math.sin(windRad);
  const wz = Math.cos(windRad);

  // 1. Storm Lightning Flash Envelope (deterministic pulses at t=3.8s & t=8.4s)
  let flash = 0;
  if (mood === "RAIN_STORM") {
    const f1 = Math.max(0, 1 - Math.abs(tSec - 3.8) / 0.18);
    const f2 = Math.max(0, 1 - Math.abs(tSec - 8.4) / 0.16);
    flash = Math.max(f1, f2);
  }

  // 2. Sync Atmosphere, Sky Shader & Lighting
  (eng.skyMat.uniforms.topColor.value as THREE.Color).set(pal.zenith);
  (eng.skyMat.uniforms.midColor.value as THREE.Color).set(pal.horizon);
  (eng.skyMat.uniforms.bottomColor.value as THREE.Color).set(pal.fog);
  eng.fog.color.set(pal.fog);
  const pmBoost = Math.min(0.015, (pm25 / 150) * 0.01);
  eng.fog.density = pal.fogDensity + (mood === "HAZE_POLLUTION" ? pmBoost : pmBoost * 0.25);

  (eng.sunMesh.material as THREE.MeshBasicMaterial).color.set(pal.sunColor);
  eng.sunHalo.material.color.set(pal.sunColor);
  eng.sunHalo.material.opacity = mood === "RAIN_STORM" ? 0.28 + flash * 0.55 : 0.72;
  eng.sunMesh.visible = mood !== "SNOWFALL";

  eng.ambLight.color.set(pal.ambientColor);
  eng.ambLight.intensity = pal.ambientIntensity + flash * 1.4;
  eng.dirLight.color.set(pal.sunColor);
  eng.dirLight.intensity = pal.sunIntensity + flash * 2.2;
  eng.groundMat.color.set(pal.groundColor);
  eng.groundMat.roughness = pal.groundRoughness;

  // 3. Position City Districts (Single centered skyline OR Split Duel Islands)
  const isDuel = spec.templateId === "CITY_VERSUS_DUEL";
  const otherPm = spec.compareData?.current.pm25 ?? 15;
  for (let i = 0; i < eng.buildings.length; i += 1) {
    const b = eng.buildings[i];
    const mat = b.mesh.material as THREE.MeshStandardMaterial;
    const xShift = isDuel ? (b.island === 0 ? -12 : 12) : b.island === 0 ? 10 : -10;
    const zShift = isDuel ? 0 : b.island === 0 ? 0 : 1.5;
    b.mesh.position.x = b.baseX + xShift;
    b.mesh.position.z = b.baseZ + zShift;

    const cityPm = isDuel ? (b.island === 0 ? pm25 : otherPm) : pm25;
    if (isDuel) {
      mat.color.set(cityPm <= 25 ? "#163D32" : cityPm >= 55 ? "#38251C" : pal.buildingBase);
      mat.emissive.set(cityPm <= 25 ? "#4ADE80" : cityPm >= 55 ? "#FB923C" : pal.windowGlow);
    } else {
      mat.color.set(pal.buildingBase);
      mat.emissive.set(pal.windowGlow);
    }
    mat.emissiveIntensity = mood === "CLEAR" ? 0.28 : mood === "SNOWFALL" ? 0.72 : 0.55;
  }

  // 4. Clouds Drifting with Real Wind Direction
  eng.cloudMats.forEach((m) => {
    m.color.set(pal.cloudColor);
    m.opacity = pal.cloudOpacity;
  });
  eng.cloudsGroup.children.forEach((cl, idx) => {
    const drift = (tSec * (windKmh * 0.11 + (idx % 3) * 0.35)) % 96;
    const bx = -46 + ((idx * 10 + drift) % 96);
    const bz = -30 + ((idx * 13 + wz * drift * 0.4) % 60);
    cl.position.set(bx, 24 + (idx % 3) * 3.2, bz);
  });

  // 5. 3D PBL Inversion Lid Height (visible ceiling when trapped/hazy)
  const pblY = Math.max(7.5, Math.min(24, (pblM / 800) * 18 + 6));
  eng.pblCeilingMesh.position.y = pblY;
  eng.pblCeilingMesh.visible = mood === "HAZE_POLLUTION" || pblM < 320;
  eng.pblRingMat.color.set(pblM < 220 ? "#EA580C" : "#F59E0B");
  eng.pblRingMat.opacity = mood === "HAZE_POLLUTION" ? 0.22 + 0.06 * Math.sin(tSec * 2.5) : 0.11;

  // 6. Deterministic 3D Snowfall
  eng.snowPoints.visible = mood === "SNOWFALL";
  if (eng.snowPoints.visible) {
    const arr = eng.snowGeom.attributes.position.array as Float32Array;
    const count = arr.length / 3;
    for (let i = 0; i < count; i += 1) {
      const sx = (hash01(i, 61) - 0.5) * 68;
      const sz = (hash01(i, 67) - 0.5) * 64;
      const sy = hash01(i, 71) * 34;
      const fallSpeed = 2.8 + hash01(i, 73) * 2.6;
      const sway = Math.sin(tSec * 1.9 + i * 0.7) * 1.25;
      const y = 34 - ((34 - sy + tSec * fallSpeed) % 34);
      const x = ((sx + wx * tSec * 3.2 + sway + 102) % 68) - 34;
      const z = ((sz + wz * tSec * 3.2 + 96) % 64) - 32;
      arr[i * 3] = x;
      arr[i * 3 + 1] = y;
      arr[i * 3 + 2] = z;
    }
    eng.snowGeom.attributes.position.needsUpdate = true;
  }

  // 7. Deterministic 3D Slanted Rain Streaks
  eng.rainLines.visible = mood === "RAIN_STORM";
  if (eng.rainLines.visible) {
    const arr = eng.rainGeom.attributes.position.array as Float32Array;
    const count = arr.length / 6;
    const dropLen = 2.1;
    const tiltX = wx * 0.65 + 0.18;
    const tiltZ = wz * 0.65;
    for (let i = 0; i < count; i += 1) {
      const sx = (hash01(i, 79) - 0.5) * 62;
      const sz = (hash01(i, 83) - 0.5) * 60;
      const sy = hash01(i, 89) * 36;
      const speed = 22 + hash01(i, 97) * 10;
      const yTop = 36 - ((36 - sy + tSec * speed) % 36);
      const xTop = ((sx + tSec * wx * 4.5 + 93) % 62) - 31;
      const zTop = ((sz + tSec * wz * 4.5 + 90) % 60) - 30;
      arr[i * 6] = xTop;
      arr[i * 6 + 1] = yTop;
      arr[i * 6 + 2] = zTop;
      arr[i * 6 + 3] = xTop + tiltX;
      arr[i * 6 + 4] = yTop - dropLen;
      arr[i * 6 + 5] = zTop + tiltZ;
    }
    eng.rainGeom.attributes.position.needsUpdate = true;
  }

  // 8. Deterministic 3D Pollution Haze & Swirling Smog Billows
  const showHaze = mood === "HAZE_POLLUTION" || pm25 >= 35;
  eng.hazePoints.visible = showHaze;
  eng.smogSprites.forEach((sp) => {
    sp.visible = mood === "HAZE_POLLUTION";
  });
  if (showHaze) {
    eng.hazeMat.opacity = mood === "HAZE_POLLUTION" ? 0.78 : Math.min(0.45, pm25 / 120);
    const arr = eng.hazeGeom.attributes.position.array as Float32Array;
    const count = arr.length / 3;
    for (let i = 0; i < count; i += 1) {
      const sx = (hash01(i, 101) - 0.5) * 56;
      const sz = (hash01(i, 103) - 0.5) * 52;
      const sy = 0.8 + hash01(i, 107) * Math.max(8, pblY - 1);
      const drift = tSec * (1.2 + hash01(i, 109) * 1.4);
      arr[i * 3] = ((sx + wx * drift + 84) % 56) - 28;
      arr[i * 3 + 1] = sy + Math.sin(tSec * 1.1 + i) * 0.45;
      arr[i * 3 + 2] = ((sz + wz * drift + 78) % 52) - 26;
    }
    eng.hazeGeom.attributes.position.needsUpdate = true;

    if (mood === "HAZE_POLLUTION") {
      eng.smogSprites.forEach((sp, sIdx) => {
        const angle = (sIdx / eng.smogSprites.length) * TWO_PI + tSec * 0.08;
        const rad = 8 + (sIdx % 3) * 6.5;
        sp.position.set(
          Math.cos(angle) * rad + wx * Math.sin(tSec * 0.4) * 3,
          3.2 + (sIdx % 4) * 2.1,
          Math.sin(angle) * rad + wz * Math.sin(tSec * 0.4) * 3
        );
      });
    }
  }

  // 9. 3D Flowing Wind-Stream Ribbons (Always visible, speed-scaled)
  const ribbonSpeedScale = mood === "WIND_FLOW" ? 1.55 : 0.72 + windKmh / 24;
  eng.windRibbons.forEach((rb) => {
    const mat = rb.line.material as THREE.LineBasicMaterial;
    mat.color.set(pal.windColor);
    mat.opacity = mood === "WIND_FLOW" ? 0.92 : mood === "SNOWFALL" ? 0.42 : 0.62;
    const arr = rb.geom.attributes.position.array as Float32Array;
    const headProg = (rb.phase + (tSec * rb.speed * ribbonSpeedScale) / 56) % 1;
    const travel = (headProg - 0.5) * 62;
    for (let k = 0; k < 12; k += 1) {
      const segOff = (k / 11) * rb.len;
      const distAlong = travel - segOff;
      const px = rb.seedX + wx * distAlong;
      const pz = rb.seedZ + wz * distAlong;
      const py = rb.seedY + Math.sin(tSec * 2.2 + k * 0.45 + rb.phase * 6) * 0.95;
      arr[k * 3] = px;
      arr[k * 3 + 1] = py;
      arr[k * 3 + 2] = pz;
    }
    rb.geom.attributes.position.needsUpdate = true;
  });

  // 10. Template-Specific 3D Extruded Data Sculptures
  const tpl = spec.templateId;
  const bw = d.bestWindow;
  const slots = (d.hourly48?.length ? d.hourly48 : d.hourly).slice(0, 24);
  const maxSlotPm = Math.max(40, ...slots.map((s) => s.pm25 ?? 0));

  eng.hourBars.forEach((m, i) => {
    m.visible = tpl === "CLEAN_WINDOW_BROADCAST";
    if (!m.visible) return;
    const s = slots[i];
    const hr = s?.hourLocal ?? i;
    const isBest =
      bw.avgPm25 != null &&
      (hr - bw.startHour + 24) % 24 < (bw.endHour - bw.startHour + 24) % 24;
    const pm = s?.pm25 ?? 22;
    const targetH = Math.max(1.0, (pm / maxSlotPm) * 11.5);
    const anim = Math.min(1, Math.max(0.18, (p * 3.5 - i * 0.02)));
    const h = targetH * anim;
    m.scale.set(1, h, 1);
    m.position.y = h / 2;
    const mat = m.material as THREE.MeshStandardMaterial;
    mat.color.set(isBest ? "#22C55E" : "#38BDF8");
    mat.emissive.set(isBest ? "#22C55E" : "#0F4C81");
    mat.emissiveIntensity = isBest ? 1.15 : 0.45;
  });

  const models = d.aiEnsemble?.models ?? [];
  const maxModPm = Math.max(30, ...models.map((m) => m.q90));
  eng.monoliths.forEach((m, i) => {
    m.visible = tpl === "ML_DL_MODEL_ARENA" && i < models.length;
    if (!m.visible) return;
    const mod = models[i];
    const h = Math.max(2.2, (mod.predictedPm25 / maxModPm) * 14.5) * Math.min(1, 0.25 + p * 2.8);
    m.scale.set(1, h, 1);
    m.position.y = h / 2;
    const mat = m.material as THREE.MeshStandardMaterial;
    mat.color.set(mod.bestInCity ? "#22C55E" : "#A78BFA");
    mat.emissive.set(mod.bestInCity ? "#146C43" : "#4C1D95");
    mat.emissiveIntensity = mod.bestInCity ? 1.25 : 0.5;
  });

  eng.satelliteCone.visible = tpl === "POLLUTION_FORENSICS";
  eng.radarRings.forEach((ring, rIdx) => {
    ring.visible = tpl === "POLLUTION_FORENSICS";
    if (!ring.visible) return;
    const s = 1 + 0.08 * Math.sin(tSec * 2.4 - rIdx);
    ring.scale.set(s, s, 1);
  });
  if (eng.satelliteCone.visible) {
    eng.satelliteCone.rotation.y = tSec * 0.55;
    eng.satelliteCone.position.x = Math.sin(tSec * 0.45) * 4;
  }

  eng.duelBridgeArc.visible = tpl === "CITY_VERSUS_DUEL";
  eng.squadTurf.visible = tpl === "SQUAD_DISPATCH_ALERT";
  eng.squadArcs.forEach((arc, aIdx) => {
    arc.visible = tpl === "SQUAD_DISPATCH_ALERT";
    if (arc.visible) {
      const mat = arc.material as THREE.LineBasicMaterial;
      mat.opacity = 0.45 + 0.45 * Math.sin(tSec * 4 - aIdx * 0.9);
    }
  });

  // 11. Cinematic Sweeping 3D Broadcast Camera Orbit
  const orbitAzimuth = -0.58 + p * 1.16;
  const dist = isDuel ? (width < height ? 46 : 38) : width < height ? 42 : 34;
  const camY = 12.5 + Math.sin(p * Math.PI) * 5.5;
  eng.camera.position.set(
    Math.sin(orbitAzimuth) * dist,
    camY,
    Math.cos(orbitAzimuth) * dist
  );
  eng.camera.lookAt(0, isDuel ? 4.5 : 5.5, 0);

  eng.renderer.render(eng.scene, eng.camera);
  ctx.drawImage(eng.renderer.domElement, 0, 0, width, height);
}
