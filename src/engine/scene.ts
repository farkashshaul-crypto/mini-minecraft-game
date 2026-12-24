import * as THREE from 'three';
import type { AtmosphereTheme, WorldCell } from '../types.ts';
import type { AssetBank } from './textures.ts';
import type { UnderCluster } from '../game/worldGen.ts';
import {
  StudioSoftware3DRenderer,
  type RenderChipItem,
  type RenderCloudItem,
  type RenderSparkleItem,
} from './software3d.ts';
import { diagnostics } from '../state/diagnostics.ts';

export type RenderBackend = 'webgl' | 'software3d';

export interface CameraGoal {
  theta: number;
  phi: number;
  zoom: number;
  target: THREE.Vector3;
}

export interface FrameRenderInput {
  world: Map<string, WorldCell>;
  springs: Array<{ key: string; scale: number }>;
  chips: RenderChipItem[];
  lightPositions: Array<[number, number, number]>;
  cutoffY: number;
  peelLevel: number;
  furnaceActive: boolean;
  highlightKey: string | null;
  highlightNormal: THREE.Vector3 | null;
  highlightOpacity: number;
  flashKey: string | null;
  timeSec: number;
}

export const START_POS = new THREE.Vector3(20, 19, 20);
export const START_TARGET = new THREE.Vector3(0, -0.4, 0);
const START_OFFSET = START_POS.clone().sub(START_TARGET);

export const CAMERA_RADIUS = START_OFFSET.length();
export const START_THETA = Math.atan2(START_OFFSET.x, START_OFFSET.z);
export const START_PHI = Math.acos(START_OFFSET.y / CAMERA_RADIUS);
export const MIN_POLAR = 0.22;
export const MAX_POLAR = Math.PI / 2.25;
export const MIN_ZOOM = 26;
export const MAX_ZOOM = 110;
export const MAX_PIXEL_RATIO = 2.0;

export function computeTargetForViewport(width: number, height: number): THREE.Vector3 {
  if (width < 960 && height > width) {
    return new THREE.Vector3(0, -1.25, 0);
  }
  if (width < 700) {
    return new THREE.Vector3(0, -1.1, 0);
  }
  return START_TARGET.clone();
}

export function computeDefaultZoom(width: number, height: number): number {
  const topReserve = width >= 680 ? 72 : 112;
  const barReserve = width >= 960 ? 78 : 178;
  const usableH = Math.max(240, height - topReserve - barReserve - 16);
  const fit = Math.min(width / 17.5, usableH / 16.0);
  return Math.max(MIN_ZOOM, Math.min(48, fit));
}

interface ThemeLightPreset {
  skyTop: number;
  skyHorizon: number;
  hemiSky: number;
  hemiGround: number;
  hemiInt: number;
  sunColor: number;
  sunInt: number;
  sunPos: [number, number, number];
  rimColor: number;
  rimInt: number;
  lanternBoost: number;
  cloudColor: number;
  cloudOpacity: number;
}

const THEME_LIGHT_PRESETS: Record<AtmosphereTheme, ThemeLightPreset> = {
  morning: {
    skyTop: 0x56aef2,
    skyHorizon: 0xf2ece0,
    hemiSky: 0xecf8ff,
    hemiGround: 0x8c8268,
    hemiInt: 1.04,
    sunColor: 0xfff7e8,
    sunInt: 2.32,
    sunPos: [14, 23, 11],
    rimColor: 0xdcf0ff,
    rimInt: 0.56,
    lanternBoost: 0.96,
    cloudColor: 0xffffff,
    cloudOpacity: 0.72,
  },
  workshop: {
    skyTop: 0x5a95d2,
    skyHorizon: 0xf6cba0,
    hemiSky: 0xffebd0,
    hemiGround: 0x9a6f49,
    hemiInt: 0.98,
    sunColor: 0xffd38f,
    sunInt: 2.15,
    sunPos: [16, 13, -7],
    rimColor: 0xffb268,
    rimInt: 0.68,
    lanternBoost: 1.38,
    cloudColor: 0xfff0db,
    cloudOpacity: 0.64,
  },
  obsidian: {
    skyTop: 0x192e54,
    skyHorizon: 0x5c729e,
    hemiSky: 0xb8d6ff,
    hemiGround: 0x635b73,
    hemiInt: 0.96,
    sunColor: 0xe2eeff,
    sunInt: 1.65,
    sunPos: [-11, 17, 10],
    rimColor: 0xffc982,
    rimInt: 0.78,
    lanternBoost: 1.9,
    cloudColor: 0xc2d4f0,
    cloudOpacity: 0.44,
  },
};

interface RenderTier {
  name: string;
  antialias: boolean;
  shadows: boolean;
  shadowSize: number;
  power: WebGLPowerPreference;
  dprCap: number;
  precision: 'highp' | 'mediump';
}

// 3 hardware WebGL tiers first; ONLY if all WebGL contexts return null (embedded iPad preview),
// mount StudioSoftware3DRenderer at DPR 2.0 with real angled 4×4 sun shadows.
const RENDER_TIERS: readonly RenderTier[] = [
  { name: 'מלא', antialias: true, shadows: true, shadowSize: 2048, power: 'default', dprCap: 2.0, precision: 'highp' },
  { name: 'מאוזן', antialias: false, shadows: true, shadowSize: 1024, power: 'default', dprCap: 2.0, precision: 'highp' },
  { name: 'קל', antialias: false, shadows: false, shadowSize: 1024, power: 'low-power', dprCap: 1.5, precision: 'mediump' },
];

interface SparkleParticle {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  phase: number;
  color: THREE.Color;
  life: number;
  maxLife: number;
  curScale: number;
}

interface CloudOrbitItem {
  puff: THREE.Group;
  mat: THREE.MeshStandardMaterial;
  baseAngle: number;
  radius: number;
  baseY: number;
  scale: number;
  speed: number;
  bobPhase: number;
  curAng: number;
  curY: number;
  curOpacity: number;
}

export interface SceneRig {
  readonly backend: RenderBackend;
  readonly canvas: HTMLCanvasElement;
  readonly renderer: THREE.WebGLRenderer | null;
  readonly scene: THREE.Scene;
  readonly camera: THREE.OrthographicCamera;
  readonly sunLight: THREE.DirectionalLight;
  readonly view: CameraGoal;
  readonly goal: CameraGoal;
  readonly pointLights: THREE.PointLight[];
  readonly dustMotes: THREE.Points;
  getTheme: () => AtmosphereTheme;
  setTheme: (theme: AtmosphereTheme) => void;
  getLanternBoost: () => number;
  getGpuConfig: () => {
    pixelRatio: number;
    preserveDrawingBuffer: boolean;
    shadowMapSize: [number, number];
    shadows: boolean;
    tier: string;
  };
  spawnSparkle: (worldPos: THREE.Vector3, colorHex?: number, count?: number) => void;
  updateAtmosphere: (timeSec: number, dt: number) => void;
  updateDust: (timeSec: number) => void;
  updateLights: (positions: Array<[number, number, number]>, timeSec: number) => void;
  resetView: (width: number, height: number) => void;
  stepCamera: (dt: number) => void;
  resize: (width: number, height: number, autoFitZoom?: boolean) => boolean;
  renderScene: (frameInput?: FrameRenderInput) => void;
  sampleColors: (frameInput?: FrameRenderInput) => { colors: number; lumaSpread: number; w: number; h: number };
  markTexturesNeedsUpdate: () => void;
  markShadowsDirty: () => void;
  setContextLostFlag: (lost: boolean) => void;
  releaseContext: () => void;
  dispose: () => void;
}

function errText(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

function tryCreateWebGLTier(
  container: HTMLElement,
): { renderer: THREE.WebGLRenderer; tier: RenderTier } | null {
  const ctxNames: Array<'webgl2' | 'webgl' | 'experimental-webgl'> = [
    'webgl2',
    'webgl',
    'experimental-webgl',
  ];
  for (let i = 0; i < RENDER_TIERS.length; i++) {
    const tier = RENDER_TIERS[i];
    const canvas = document.createElement('canvas');
    container.appendChild(canvas);
    const attrs: WebGLContextAttributes = {
      antialias: tier.antialias,
      alpha: false,
      depth: true,
      stencil: false,
      powerPreference: tier.power,
      failIfMajorPerformanceCaveat: false,
      preserveDrawingBuffer: false,
    };
    let gl: RenderingContext | null = null;
    for (const name of ctxNames) {
      try {
        const candidate = canvas.getContext(name, attrs);
        if (
          candidate &&
          typeof (candidate as WebGLRenderingContext).isContextLost === 'function' &&
          !(candidate as WebGLRenderingContext).isContextLost()
        ) {
          gl = candidate;
          break;
        }
      } catch {
        // Ignore unavailable context name
      }
    }
    if (!gl) {
      try {
        canvas.remove();
      } catch {
        // Ignore
      }
      // If even bare WebGL contexts are blocked, exit immediately with zero console errors
      if (i === 0) {
        let bareAvailable = false;
        const probe = document.createElement('canvas');
        for (const name of ctxNames) {
          try {
            const pc = probe.getContext(name) as WebGLRenderingContext | null;
            if (pc) {
              bareAvailable = true;
              pc.getExtension?.('WEBGL_lose_context')?.loseContext();
              break;
            }
          } catch {
            // Ignore
          }
        }
        if (!bareAvailable) return null;
      }
      continue;
    }
    try {
      const r = new THREE.WebGLRenderer({
        canvas,
        context: gl as WebGLRenderingContext,
        antialias: tier.antialias,
        alpha: false,
        depth: true,
        stencil: false,
        powerPreference: tier.power,
        precision: tier.precision,
        failIfMajorPerformanceCaveat: false,
        preserveDrawingBuffer: false,
      });
      r.outputColorSpace = THREE.SRGBColorSpace;
      r.toneMapping = THREE.ACESFilmicToneMapping;
      r.toneMappingExposure = 1.08;
      r.shadowMap.enabled = tier.shadows;
      r.shadowMap.type = THREE.PCFSoftShadowMap;
      r.shadowMap.autoUpdate = false;
      r.setPixelRatio(Math.min(window.devicePixelRatio || 1, tier.dprCap));
      r.debug.onShaderError = (glc, program) => {
        let info = '';
        try {
          info = (glc.getProgramInfoLog(program) || '').slice(0, 140);
        } catch {
          info = '';
        }
        diagnostics.add('error', `שגיאת שיידר ברמת «${tier.name}»${info ? `: ${info}` : ''}`);
      };
      diagnostics.add(
        i === 0 ? 'info' : 'warn',
        `מנוע התלת-ממד עלה ברמת «${tier.name}» (יחס פיקסלים ${Math.min(window.devicePixelRatio || 1, tier.dprCap).toFixed(1)}, צללים ${tier.shadows ? tier.shadowSize : 'כבוי'})`,
      );
      return { renderer: r, tier };
    } catch (err) {
      diagnostics.add(
        'warn',
        `ניסיון WebGL ברמת «${tier.name}» לא זמין: ${errText(err)}`,
      );
      try {
        canvas.remove();
      } catch {
        // Ignore
      }
    }
  }
  return null;
}

export function createSceneRig(
  container: HTMLElement,
  assets: AssetBank,
  underClusters: UnderCluster[],
): SceneRig {
  const webglAttempt = tryCreateWebGLTier(container);
  let renderer: THREE.WebGLRenderer | null = null;
  let softRenderer: StudioSoftware3DRenderer | null = null;
  let backend: RenderBackend = 'webgl';
  let tier: RenderTier;

  if (webglAttempt) {
    renderer = webglAttempt.renderer;
    tier = webglAttempt.tier;
    backend = 'webgl';
  } else {
    softRenderer = new StudioSoftware3DRenderer(assets, underClusters);
    container.appendChild(softRenderer.domElement);
    backend = 'software3d';
    tier = {
      name: 'מלא (תוכנתי)',
      antialias: false,
      shadows: true,
      shadowSize: 2048,
      power: 'default',
      dprCap: MAX_PIXEL_RATIO,
      precision: 'highp',
    };
    diagnostics.add(
      'info',
      `WebGL חסום בתצוגה המוטמעת — מנוע התלת-ממד החד פעיל (יחס פיקסלים ${Math.min(window.devicePixelRatio || 1, tier.dprCap).toFixed(1)}, צללי שמש אמיתיים)`,
    );
  }

  const scene = new THREE.Scene();

  let currentTheme: AtmosphereTheme = 'morning';
  const initPreset = THEME_LIGHT_PRESETS.morning;

  const skyTopColor = new THREE.Color(initPreset.skyTop);
  const horizonColor = new THREE.Color(initPreset.skyHorizon);
  scene.background = horizonColor;

  const fog = new THREE.Fog(initPreset.skyHorizon, 40, 82);
  scene.fog = fog;

  const skyGeo = new THREE.SphereGeometry(240, 24, 16);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      topColor: { value: skyTopColor },
      bottomColor: { value: horizonColor },
      uScreenH: { value: 712 },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 bottomColor;
      uniform float uScreenH;
      varying vec3 vWorldPos;
      void main() {
        float sy = clamp(gl_FragCoord.y / max(uScreenH, 1.0), 0.0, 1.0);
        float t = smoothstep(0.0, 0.96, sy);
        gl_FragColor = vec4(mix(bottomColor, topColor, t * 0.92), 1.0);
      }
    `,
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.frustumCulled = false;
  skyDome.renderOrder = -10;
  scene.add(skyDome);

  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 460);

  const sunLight = new THREE.DirectionalLight(initPreset.sunColor, initPreset.sunInt);
  sunLight.position.set(...initPreset.sunPos);
  sunLight.castShadow = tier.shadows;
  sunLight.shadow.mapSize.set(tier.shadowSize, tier.shadowSize);
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.022;
  sunLight.shadow.radius = 2.8;
  sunLight.shadow.camera.left = -11.8;
  sunLight.shadow.camera.right = 11.8;
  sunLight.shadow.camera.top = 11.8;
  sunLight.shadow.camera.bottom = -11.8;
  sunLight.shadow.camera.near = 2;
  sunLight.shadow.camera.far = 64;
  scene.add(sunLight);

  const hemiLight = new THREE.HemisphereLight(
    initPreset.hemiSky,
    initPreset.hemiGround,
    initPreset.hemiInt,
  );
  scene.add(hemiLight);

  const rimLight = new THREE.DirectionalLight(initPreset.rimColor, initPreset.rimInt);
  rimLight.position.set(-13, 10, -14);
  scene.add(rimLight);

  let goalPreset: ThemeLightPreset = initPreset;
  let curHemiInt = initPreset.hemiInt;
  let curSunInt = initPreset.sunInt;
  let curRimInt = initPreset.rimInt;
  let curLanternBoost = initPreset.lanternBoost;
  const goalSkyTopCol = new THREE.Color(initPreset.skyTop);
  const goalHorizonCol = new THREE.Color(initPreset.skyHorizon);
  const goalHemiSkyCol = new THREE.Color(initPreset.hemiSky);
  const goalHemiGroundCol = new THREE.Color(initPreset.hemiGround);
  const goalSunCol = new THREE.Color(initPreset.sunColor);
  const goalSunPos = new THREE.Vector3(...initPreset.sunPos);
  const goalRimCol = new THREE.Color(initPreset.rimColor);
  const goalCloudCol = new THREE.Color(initPreset.cloudColor);
  const tmpSunDir = new THREE.Vector3().copy(sunLight.position).normalize();

  // Rear-sky drifting 3D voxel clouds (never cross in front of island underside)
  const cloudGeo = new THREE.BoxGeometry(1, 1, 1);
  const cloudMat = new THREE.MeshStandardMaterial({
    color: initPreset.cloudColor,
    roughness: 1,
    metalness: 0,
    transparent: true,
    opacity: initPreset.cloudOpacity,
    depthWrite: false,
  });
  const cloudGroup = new THREE.Group();
  const cloudItems: CloudOrbitItem[] = [];
  const cloudDefs: Array<[number, number, number, number, number]> = [
    [0.35, 16.5, 3.2, 1.05, 0.021],
    [1.42, 18.8, 4.4, 0.92, 0.017],
    [2.48, 16.2, 2.2, 0.98, 0.024],
    [3.55, 19.6, 4.8, 1.15, 0.019],
    [4.62, 17.4, 2.8, 0.88, 0.023],
    [5.58, 19.0, 3.9, 1.02, 0.018],
  ];
  const puffBoxes: Array<[number, number, number, number, number, number]> = [
    [0, 0, 0, 3.2, 0.56, 1.7],
    [0.88, 0.38, 0.12, 1.8, 0.46, 1.25],
    [-0.95, 0.28, -0.08, 1.5, 0.4, 1.15],
  ];
  cloudDefs.forEach(([a, r, y, sc, spd], idx) => {
    const mat = cloudMat.clone();
    const puff = new THREE.Group();
    for (const [bx, by, bz, sx, sy, sz] of puffBoxes) {
      const m = new THREE.Mesh(cloudGeo, mat);
      m.position.set(bx, by, bz);
      m.scale.set(sx, sy, sz);
      puff.add(m);
    }
    puff.scale.setScalar(sc);
    puff.position.set(Math.sin(a) * r, y, Math.cos(a) * r);
    puff.rotation.y = a;
    cloudGroup.add(puff);
    cloudItems.push({
      puff,
      mat,
      baseAngle: a,
      radius: r,
      baseY: y,
      scale: sc,
      speed: spd,
      bobPhase: idx * 1.1,
      curAng: a,
      curY: y,
      curOpacity: 0,
    });
  });
  scene.add(cloudGroup);

  const pointLights: THREE.PointLight[] = [];
  for (let i = 0; i < 8; i++) {
    const pl = new THREE.PointLight(0xffb44a, 0, 8.5, 1.5);
    pl.castShadow = false;
    pl.visible = false;
    scene.add(pl);
    pointLights.push(pl);
  }

  const MAX_SPARKLES = 72;
  const sparkleGeo = new THREE.OctahedronGeometry(0.115, 0);
  const sparkleMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const sparkleInst = new THREE.InstancedMesh(sparkleGeo, sparkleMat, MAX_SPARKLES);
  sparkleInst.count = 0;
  sparkleInst.frustumCulled = false;
  scene.add(sparkleInst);
  const sparkles: SparkleParticle[] = [];
  const sparkleDummy = new THREE.Object3D();

  const spawnSparkle = (worldPos: THREE.Vector3, colorHex = 0xffe49c, count = 14) => {
    const baseCol = new THREE.Color(colorHex);
    for (let i = 0; i < count; i++) {
      if (sparkles.length >= MAX_SPARKLES) sparkles.shift();
      const angle = (i / Math.max(1, count)) * Math.PI * 2 + Math.random() * 0.5;
      const rad = 0.25 + Math.random() * 0.45;
      const outSpd = 0.45 + Math.random() * 1.15;
      sparkles.push({
        pos: worldPos.clone().add(
          new THREE.Vector3(Math.cos(angle) * rad, (Math.random() - 0.35) * 0.5, Math.sin(angle) * rad),
        ),
        vel: new THREE.Vector3(Math.cos(angle) * outSpd, 0.95 + Math.random() * 1.45, Math.sin(angle) * outSpd),
        phase: Math.random() * Math.PI * 2,
        color: baseCol.clone().offsetHSL((Math.random() - 0.5) * 0.05, 0, Math.random() * 0.14),
        life: 1,
        maxLife: 0.52 + Math.random() * 0.36,
        curScale: 0.8,
      });
    }
  };

  const MOTE_COUNT = 40;
  const moteBase = new Float32Array(MOTE_COUNT * 3);
  const motePos = new Float32Array(MOTE_COUNT * 3);
  const motePhase = new Float32Array(MOTE_COUNT);
  for (let i = 0; i < MOTE_COUNT; i++) {
    const bx = (Math.random() - 0.5) * 14;
    const by = -0.5 + Math.random() * 9.5;
    const bz = (Math.random() - 0.5) * 14;
    moteBase[i * 3] = motePos[i * 3] = bx;
    moteBase[i * 3 + 1] = motePos[i * 3 + 1] = by;
    moteBase[i * 3 + 2] = motePos[i * 3 + 2] = bz;
    motePhase[i] = Math.random() * Math.PI * 2;
  }
  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
  const moteMat = new THREE.PointsMaterial({
    color: 0xffffff,
    size: 2.2,
    sizeAttenuation: false,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
  });
  const dustMotes = new THREE.Points(moteGeo, moteMat);
  scene.add(dustMotes);

  const initW = container.clientWidth || 1133;
  const initH = container.clientHeight || 712;
  const initZoom = computeDefaultZoom(initW, initH);
  const initTarget = computeTargetForViewport(initW, initH);

  const view: CameraGoal = {
    theta: START_THETA,
    phi: START_PHI,
    zoom: initZoom,
    target: initTarget.clone(),
  };
  const goal: CameraGoal = {
    theta: START_THETA,
    phi: START_PHI,
    zoom: initZoom,
    target: initTarget.clone(),
  };

  let cssW = 0;
  let cssH = 0;
  let lastDpr = 1;
  let zeroSizeWaits = 0;
  let framesDrawn = 0;
  let fps = 0;
  let fpsFrames = 0;
  let fpsStamp = performance.now();
  let pixelChecks = 0;
  let pixelVerified = false;
  let uniqueColors = 0;
  let lumaSpread = 0;
  let nextVerifyAt = 2;
  let lastHealthPush = 0;
  let contextLostFlag = false;
  const pixelBuf = new Uint8Array(4);
  const softSparkleBuf: RenderSparkleItem[] = [];
  const softCloudBuf: RenderCloudItem[] = [];

  const activeCanvas = (): HTMLCanvasElement =>
    renderer ? renderer.domElement : softRenderer!.domElement;

  const applyCamera = () => {
    if (!Number.isFinite(view.theta)) view.theta = START_THETA;
    if (!Number.isFinite(view.phi)) view.phi = START_PHI;
    if (!Number.isFinite(view.zoom) || view.zoom < MIN_ZOOM) view.zoom = MIN_ZOOM;
    if (view.zoom > MAX_ZOOM) view.zoom = MAX_ZOOM;
    if (!Number.isFinite(view.target.x) || !Number.isFinite(view.target.y) || !Number.isFinite(view.target.z)) {
      view.target.copy(START_TARGET);
    }
    camera.position.set(
      view.target.x + CAMERA_RADIUS * Math.sin(view.phi) * Math.sin(view.theta),
      view.target.y + CAMERA_RADIUS * Math.cos(view.phi),
      view.target.z + CAMERA_RADIUS * Math.sin(view.phi) * Math.cos(view.theta),
    );
    camera.zoom = view.zoom;
    camera.updateProjectionMatrix();
    camera.lookAt(view.target);
    camera.updateMatrixWorld(true);
    skyDome.position.copy(view.target);
  };

  const setTheme = (theme: AtmosphereTheme) => {
    currentTheme = theme;
    goalPreset = THEME_LIGHT_PRESETS[theme] ?? THEME_LIGHT_PRESETS.morning;
    goalSkyTopCol.setHex(goalPreset.skyTop);
    goalHorizonCol.setHex(goalPreset.skyHorizon);
    goalHemiSkyCol.setHex(goalPreset.hemiSky);
    goalHemiGroundCol.setHex(goalPreset.hemiGround);
    goalSunCol.setHex(goalPreset.sunColor);
    goalSunPos.set(...goalPreset.sunPos);
    goalRimCol.setHex(goalPreset.rimColor);
    goalCloudCol.setHex(goalPreset.cloudColor);
    if (renderer) renderer.shadowMap.needsUpdate = true;
    diagnostics.add(
      'info',
      `תאורת העולם הוחלפה ל«${theme === 'morning' ? 'בוקר טבעי' : theme === 'workshop' ? 'סדנת עץ חמה' : 'אובסידיאן שקט'}»`,
    );
  };

  const verifyPixels = () => {
    if (softRenderer) {
      const res = softRenderer.verifyPixels();
      if (res.pxW <= 0 || res.pxH <= 0) return;
      pixelChecks++;
      uniqueColors = res.uniqueColors;
      lumaSpread = res.lumaSpread;
      const ok = uniqueColors >= 6 && lumaSpread >= 12;
      if (ok && !pixelVerified) {
        diagnostics.add(
          'info',
          `אימות פיקסלים חי עבר: ${uniqueColors} גוונים · פיזור בהירות ${lumaSpread} (\u2066${res.pxW}×${res.pxH}\u2069)`,
        );
      }
      pixelVerified = ok;
      return;
    }

    if (!renderer) return;
    const gl = renderer.getContext();
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    if (w <= 0 || h <= 0) return;
    const seen = new Set<number>();
    let minL = 255;
    let maxL = 0;
    try {
      for (let gx = 0; gx < 7; gx++) {
        for (let gy = 0; gy < 7; gy++) {
          const x = Math.min(w - 1, Math.floor(((gx + 0.5) / 7) * w));
          const y = Math.min(h - 1, Math.floor(((gy + 0.5) / 7) * h));
          gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixelBuf);
          seen.add(((pixelBuf[0] >> 4) << 8) | ((pixelBuf[1] >> 4) << 4) | (pixelBuf[2] >> 4));
          const l = 0.299 * pixelBuf[0] + 0.587 * pixelBuf[1] + 0.114 * pixelBuf[2];
          if (l < minL) minL = l;
          if (l > maxL) maxL = l;
        }
      }
    } catch {
      return;
    }
    pixelChecks++;
    uniqueColors = seen.size;
    lumaSpread = Math.round(maxL - minL);
    const ok = uniqueColors >= 6 && lumaSpread >= 12;
    if (ok && !pixelVerified) {
      diagnostics.add(
        'info',
        `אימות פיקסלים חי עבר: ${uniqueColors} גוונים · פיזור בהירות ${lumaSpread} (\u2066${w}×${h}\u2069)`,
      );
    }
    pixelVerified = ok;
  };

  const pushHealth = (force = false) => {
    const now = performance.now();
    if (!force && now - lastHealthPush < 380) return;
    lastHealthPush = now;
    const pxW = renderer
      ? renderer.getContext().drawingBufferWidth
      : softRenderer?.domElement.width || 0;
    const pxH = renderer
      ? renderer.getContext().drawingBufferHeight
      : softRenderer?.domElement.height || 0;
    diagnostics.reportStage({
      sceneLabel: 'מיני-מיינקראפט עברי',
      mode: backend,
      tier: tier.name,
      cssW,
      cssH,
      pxW,
      pxH,
      dpr: lastDpr,
      fps,
      framesDrawn,
      pixelChecks,
      pixelVerified,
      uniqueColors,
      lumaSpread,
      zeroSizeWaits,
      blockReason: '',
      contextLost: contextLostFlag,
      shadows: tier.shadows,
      shadowMapSize: tier.shadowSize,
      antialias: tier.antialias,
      updatedAt: Date.now(),
    });
  };

  const resize = (width: number, height: number, autoFitZoom = false): boolean => {
    if (width < 8 || height < 8) {
      zeroSizeWaits++;
      return false;
    }
    const w = Math.floor(width);
    const h = Math.floor(height);
    const pr = Math.min(window.devicePixelRatio || 1, tier.dprCap);
    cssW = w;
    cssH = h;
    lastDpr = pr;
    if (renderer) {
      renderer.setPixelRatio(pr);
      renderer.setSize(w, h, false);
      skyMat.uniforms.uScreenH.value = renderer.getContext().drawingBufferHeight || h * pr;
    } else if (softRenderer) {
      softRenderer.setPixelRatio(pr);
      softRenderer.setSize(w, h);
    }
    camera.left = -w / 2;
    camera.right = w / 2;
    camera.top = h / 2;
    camera.bottom = -h / 2;
    if (autoFitZoom) {
      const nextZoom = computeDefaultZoom(w, h);
      const nextTarget = computeTargetForViewport(w, h);
      view.zoom = nextZoom;
      goal.zoom = nextZoom;
      view.target.copy(nextTarget);
      goal.target.copy(nextTarget);
    } else {
      goal.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number.isFinite(goal.zoom) ? goal.zoom : MIN_ZOOM));
      view.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number.isFinite(view.zoom) ? view.zoom : goal.zoom));
    }
    applyCamera();
    return true;
  };

  const updateAtmosphere = (timeSec: number, dt: number) => {
    const lk = Math.min(1, dt * 4.2);
    skyTopColor.lerp(goalSkyTopCol, lk);
    horizonColor.lerp(goalHorizonCol, lk);
    fog.color.copy(horizonColor);
    hemiLight.color.lerp(goalHemiSkyCol, lk);
    hemiLight.groundColor.lerp(goalHemiGroundCol, lk);
    sunLight.color.lerp(goalSunCol, lk);
    sunLight.position.lerp(goalSunPos, lk);
    rimLight.color.lerp(goalRimCol, lk);
    cloudMat.color.lerp(goalCloudCol, lk);
    cloudMat.opacity += (goalPreset.cloudOpacity - cloudMat.opacity) * lk;
    curHemiInt += (goalPreset.hemiInt - curHemiInt) * lk;
    curSunInt += (goalPreset.sunInt - curSunInt) * lk;
    curRimInt += (goalPreset.rimInt - curRimInt) * lk;
    curLanternBoost += (goalPreset.lanternBoost - curLanternBoost) * lk;

    hemiLight.intensity = curHemiInt;
    sunLight.intensity = curSunInt;
    rimLight.intensity = curRimInt;
    tmpSunDir.copy(sunLight.position).normalize();

    for (let i = 0; i < cloudItems.length; i++) {
      const ci = cloudItems[i];
      const ang = ci.baseAngle + timeSec * ci.speed;
      const y = ci.baseY + Math.sin(timeSec * 0.45 + ci.bobPhase) * 0.18;
      ci.curAng = ang;
      ci.curY = y;
      ci.puff.position.set(Math.sin(ang) * ci.radius, y, Math.cos(ang) * ci.radius);
      ci.puff.rotation.y = ang;
      const cosDelta = Math.cos(ang - view.theta);
      const rearVis = THREE.MathUtils.smoothstep(-cosDelta, 0.05, 0.42);
      ci.curOpacity = cloudMat.opacity * rearVis;
      ci.mat.color.copy(cloudMat.color);
      ci.mat.opacity = ci.curOpacity;
      ci.puff.visible = ci.curOpacity > 0.02;
    }

    for (let i = sparkles.length - 1; i >= 0; i--) {
      const sp = sparkles[i];
      sp.life -= dt / sp.maxLife;
      if (sp.life <= 0) {
        sparkles.splice(i, 1);
        continue;
      }
      sp.vel.multiplyScalar(1 - Math.min(0.4, dt * 1.8));
      sp.pos.addScaledVector(sp.vel, dt);
    }
    sparkleInst.count = sparkles.length;
    for (let i = 0; i < sparkles.length; i++) {
      const sp = sparkles[i];
      const pulse = Math.sin(Math.PI * Math.max(0.02, Math.min(0.99, sp.life)));
      const sc = Math.max(0.02, pulse * (0.85 + 0.25 * Math.sin(timeSec * 14 + sp.phase)));
      sp.curScale = sc;
      sparkleDummy.position.copy(sp.pos);
      sparkleDummy.rotation.set(timeSec * 2.4 + sp.phase, timeSec * 3.1 + sp.phase, 0);
      sparkleDummy.scale.set(sc, sc * 1.3, sc);
      sparkleDummy.updateMatrix();
      sparkleInst.setMatrixAt(i, sparkleDummy.matrix);
      sparkleInst.setColorAt(i, sp.color);
    }
    if (sparkles.length > 0) {
      sparkleInst.instanceMatrix.needsUpdate = true;
      if (sparkleInst.instanceColor) sparkleInst.instanceColor.needsUpdate = true;
    }
  };

  const stepCamera = (dt: number) => {
    if (!Number.isFinite(goal.theta)) goal.theta = view.theta;
    if (!Number.isFinite(goal.phi)) goal.phi = START_PHI;
    if (!Number.isFinite(goal.zoom)) goal.zoom = view.zoom;
    if (!Number.isFinite(goal.target.x) || !Number.isFinite(goal.target.z)) {
      goal.target.copy(START_TARGET);
    }
    const k = 1 - Math.pow(0.0001, dt);
    view.theta += (goal.theta - view.theta) * k;
    view.phi += (goal.phi - view.phi) * k;
    view.zoom += (goal.zoom - view.zoom) * k;
    view.target.lerp(goal.target, k);
    applyCamera();
  };

  const resetView = (width: number, height: number) => {
    goal.theta = START_THETA;
    goal.phi = START_PHI;
    goal.zoom = computeDefaultZoom(width, height);
    goal.target.copy(computeTargetForViewport(width, height));
  };

  const updateDust = (timeSec: number) => {
    const attr = moteGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < MOTE_COUNT; i++) {
      const p = motePhase[i];
      attr.setXYZ(
        i,
        moteBase[i * 3] + Math.sin(timeSec * 0.25 + p) * 0.45,
        moteBase[i * 3 + 1] + Math.cos(timeSec * 0.32 + p * 1.4) * 0.35,
        moteBase[i * 3 + 2] + Math.sin(timeSec * 0.2 + p * 0.8) * 0.45,
      );
    }
    attr.needsUpdate = true;
  };

  const updateLights = (positions: Array<[number, number, number]>, timeSec: number) => {
    for (let i = 0; i < pointLights.length; i++) {
      const pl = pointLights[i];
      if (i < positions.length) {
        const [x, y, z] = positions[i];
        pl.visible = true;
        pl.position.set(x, y + 0.22, z);
        const flicker = 1 + Math.sin(timeSec * 6.5 + i * 2.1) * 0.08 + Math.cos(timeSec * 11.3 + i) * 0.05;
        pl.intensity = 2.6 * flicker * curLanternBoost;
      } else {
        pl.visible = false;
        pl.intensity = 0;
      }
    }
  };

  const renderSoftwareFrame = (frameInput: FrameRenderInput) => {
    if (!softRenderer) return;
    softSparkleBuf.length = 0;
    for (let i = 0; i < sparkles.length; i++) {
      const sp = sparkles[i];
      softSparkleBuf.push({
        x: sp.pos.x,
        y: sp.pos.y,
        z: sp.pos.z,
        scale: sp.curScale,
        color: sp.color,
      });
    }
    softCloudBuf.length = 0;
    for (let i = 0; i < cloudItems.length; i++) {
      const ci = cloudItems[i];
      if (ci.curOpacity <= 0.02) continue;
      softCloudBuf.push({
        ang: ci.curAng,
        radius: ci.radius,
        y: ci.curY,
        scale: ci.scale,
        opacity: ci.curOpacity,
      });
    }
    softRenderer.render(camera, view.target, {
      ...frameInput,
      sparkles: softSparkleBuf,
      dustPositions: motePos,
      skyTopColor,
      horizonColor,
      sunDir: tmpSunDir,
      hemiInt: curHemiInt,
      sunInt: curSunInt,
      rimInt: curRimInt,
      lanternBoost: curLanternBoost,
      cloudColor: cloudMat.color,
      clouds: softCloudBuf,
    });
  };

  const renderScene = (frameInput?: FrameRenderInput) => {
    if (renderer) {
      renderer.render(scene, camera);
    } else if (softRenderer && frameInput) {
      renderSoftwareFrame(frameInput);
    }
    framesDrawn++;
    fpsFrames++;
    if (framesDrawn >= nextVerifyAt) {
      verifyPixels();
      nextVerifyAt = framesDrawn + (pixelVerified ? 240 : 12);
    }
    const now = performance.now();
    if (now - fpsStamp >= 900) {
      fps = Math.round((fpsFrames * 1000) / (now - fpsStamp));
      fpsFrames = 0;
      fpsStamp = now;
    }
    pushHealth();
  };

  const sampleColors = (frameInput?: FrameRenderInput) => {
    if (!contextLostFlag && cssW >= 8 && cssH >= 8) {
      if (renderer) renderer.render(scene, camera);
      else if (softRenderer && frameInput) renderSoftwareFrame(frameInput);
      verifyPixels();
      pushHealth(true);
    }
    const c = activeCanvas();
    if (!c || c.width === 0 || c.height === 0) return { colors: 0, lumaSpread: 0, w: 0, h: 0 };
    const t = document.createElement('canvas');
    t.width = 96;
    t.height = 96;
    const g = t.getContext('2d');
    if (!g) return { colors: uniqueColors, lumaSpread, w: c.width, h: c.height };
    g.drawImage(c, 0, 0, 96, 96);
    const data = g.getImageData(0, 0, 96, 96).data;
    const buckets = new Set<string>();
    let minL = 255;
    let maxL = 0;
    for (let i = 0; i < data.length; i += 4) {
      buckets.add(`${data[i] >> 3},${data[i + 1] >> 3},${data[i + 2] >> 3}`);
      const l = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      if (l < minL) minL = l;
      if (l > maxL) maxL = l;
    }
    return { colors: buckets.size, lumaSpread: Math.round(maxL - minL), w: c.width, h: c.height };
  };

  const releaseContext = () => {
    if (!renderer) return;
    try {
      renderer.getContext()?.getExtension?.('WEBGL_lose_context')?.loseContext();
    } catch {
      // Ignore
    }
  };

  const dispose = () => {
    skyGeo.dispose();
    skyMat.dispose();
    cloudGeo.dispose();
    cloudMat.dispose();
    cloudItems.forEach((ci) => ci.mat.dispose());
    sparkleGeo.dispose();
    sparkleMat.dispose();
    sparkleInst.dispose();
    moteGeo.dispose();
    moteMat.dispose();
    renderer?.dispose();
    softRenderer?.dispose();
    diagnostics.reportStage(null);
  };

  resize(initW, initH, true);
  if (renderer) renderer.shadowMap.needsUpdate = true;
  pushHealth(true);

  return {
    get backend() {
      return backend;
    },
    get canvas() {
      return activeCanvas();
    },
    renderer,
    scene,
    camera,
    sunLight,
    view,
    goal,
    pointLights,
    dustMotes,
    getTheme: () => currentTheme,
    setTheme,
    getLanternBoost: () => curLanternBoost,
    getGpuConfig: () => ({
      pixelRatio: renderer ? renderer.getPixelRatio() : softRenderer!.getPixelRatio(),
      preserveDrawingBuffer: renderer
        ? Boolean(renderer.getContext()?.getContextAttributes()?.preserveDrawingBuffer)
        : false,
      shadowMapSize: [sunLight.shadow.mapSize.x, sunLight.shadow.mapSize.y],
      shadows: tier.shadows,
      tier: tier.name,
    }),
    spawnSparkle,
    updateAtmosphere,
    updateDust,
    updateLights,
    resetView,
    stepCamera,
    resize,
    renderScene,
    sampleColors,
    markTexturesNeedsUpdate: () => {
      if (renderer) renderer.shadowMap.needsUpdate = true;
    },
    markShadowsDirty: () => {
      if (renderer) renderer.shadowMap.needsUpdate = true;
    },
    setContextLostFlag: (lost: boolean) => {
      contextLostFlag = lost;
      pushHealth(true);
    },
    releaseContext,
    dispose,
  };
}
