import * as THREE from 'three';
import type { AssetBank } from './textures.ts';
import type { UnderCluster } from '../game/worldGen.ts';
import { CanvasVoxelRenderer, type CanvasRenderState } from './canvas3d.ts';

export type RenderBackend = 'webgl' | 'canvas2d';

export interface CameraGoal {
  theta: number;
  phi: number;
  zoom: number;
  target: THREE.Vector3;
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

export function computeDefaultZoom(width: number, height: number): number {
  // Blender-format zoom capped at 48 with vertical fit so rocky peak & underside never clip
  const barReserve = width >= 960 ? 74 : 122;
  const usableH = Math.max(260, height - barReserve - 24);
  const fit = Math.min(width / 17.5, usableH / 16.0);
  return Math.max(MIN_ZOOM, Math.min(48, fit));
}

function createSkyGradientTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 4;
  c.height = 512;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0.0, '#6cb6ea');
  grad.addColorStop(0.55, '#bce4fa');
  grad.addColorStop(1.0, '#e2f3fc');
  g.fillStyle = grad;
  g.fillRect(0, 0, 4, 512);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

interface WebGLRung {
  name: 'webgl2' | 'webgl' | 'experimental-webgl';
  attrs?: WebGLContextAttributes;
}

const WEBGL_LADDER: readonly WebGLRung[] = [
  {
    name: 'webgl2',
    attrs: {
      antialias: true,
      alpha: false,
      depth: true,
      stencil: false,
      powerPreference: 'default',
      preserveDrawingBuffer: false,
    },
  },
  {
    name: 'webgl2',
    attrs: {
      antialias: false,
      alpha: false,
      depth: true,
      stencil: false,
      powerPreference: 'low-power',
      preserveDrawingBuffer: false,
    },
  },
  { name: 'webgl2' },
  {
    name: 'webgl',
    attrs: {
      antialias: false,
      alpha: false,
      depth: true,
      stencil: false,
      powerPreference: 'low-power',
      preserveDrawingBuffer: false,
    },
  },
  { name: 'webgl' },
  { name: 'experimental-webgl' },
];

function tryCreateWebGLRenderer(container: HTMLElement): THREE.WebGLRenderer | null {
  for (let i = 0; i < WEBGL_LADDER.length; i++) {
    const rung = WEBGL_LADDER[i];
    const canvas = document.createElement('canvas');
    container.appendChild(canvas);
    let gl: RenderingContext | null = null;
    try {
      gl = rung.attrs ? canvas.getContext(rung.name, rung.attrs) : canvas.getContext(rung.name);
      if (gl && typeof (gl as WebGLRenderingContext).isContextLost === 'function' && (gl as WebGLRenderingContext).isContextLost()) {
        gl = null;
      }
      if (!gl) {
        canvas.remove();
        continue;
      }
      const renderer = new THREE.WebGLRenderer({
        canvas,
        context: gl as WebGLRenderingContext,
        antialias: Boolean(rung.attrs?.antialias),
        alpha: false,
        preserveDrawingBuffer: false,
      });
      return renderer;
    } catch {
      try {
        canvas.remove();
      } catch {
        // Ignore cleanup failure
      }
    }
  }
  return null;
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
  getDustPositions: () => Float32Array;
  getPixelRatio: () => number;
  getGpuConfig: () => { pixelRatio: number; preserveDrawingBuffer: boolean; shadowMapSize: [number, number] };
  updateDust: (timeSec: number) => void;
  updateLights: (positions: Array<[number, number, number]>, timeSec: number) => void;
  resetView: (width: number, height: number) => void;
  stepCamera: (dt: number) => void;
  resize: (width: number, height: number, autoFitZoom?: boolean) => boolean;
  renderFrame: (state: CanvasRenderState) => void;
  markTexturesNeedsUpdate: () => void;
  markShadowsDirty: () => void;
  switchToCanvas2D: () => HTMLCanvasElement | null;
  releaseContext: () => void;
  dispose: () => void;
}

export const MAX_PIXEL_RATIO = 1.5;

export function createSceneRig(
  container: HTMLElement,
  assets: AssetBank,
  underClusters: UnderCluster[],
): SceneRig {
  let backend: RenderBackend = 'canvas2d';
  let renderer: THREE.WebGLRenderer | null = null;
  let canvasRenderer: CanvasVoxelRenderer | null = null;
  let activeCanvas: HTMLCanvasElement;

  const configureWebGL = (r: THREE.WebGLRenderer) => {
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.08;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.shadowMap.autoUpdate = false;
  };

  renderer = tryCreateWebGLRenderer(container);
  if (renderer) {
    backend = 'webgl';
    configureWebGL(renderer);
    activeCanvas = renderer.domElement;
  } else {
    const fallbackCanvas = document.createElement('canvas');
    container.appendChild(fallbackCanvas);
    try {
      canvasRenderer = new CanvasVoxelRenderer(assets, underClusters, fallbackCanvas);
      canvasRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO));
      backend = 'canvas2d';
      activeCanvas = canvasRenderer.domElement;
    } catch (err) {
      fallbackCanvas.remove();
      throw err;
    }
  }

  const scene = new THREE.Scene();
  const skyTex = createSkyGradientTexture();
  scene.background = skyTex;

  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);

  // 3-Point Studio Lighting (1024x1024 shadow map for smooth iPad mini GPU memory budget)
  const sunLight = new THREE.DirectionalLight(0xfff3d6, 2.35);
  sunLight.position.set(15, 24, 10);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.bias = -0.0006;
  sunLight.shadow.normalBias = 0.02;
  sunLight.shadow.radius = 3.5;
  sunLight.shadow.camera.left = -11.5;
  sunLight.shadow.camera.right = 11.5;
  sunLight.shadow.camera.top = 11.5;
  sunLight.shadow.camera.bottom = -11.5;
  sunLight.shadow.camera.near = 2;
  sunLight.shadow.camera.far = 64;
  scene.add(sunLight);

  const hemiLight = new THREE.HemisphereLight(0xc8ecff, 0x5c9c2e, 1.05);
  scene.add(hemiLight);

  const rimLight = new THREE.DirectionalLight(0xcfe0ff, 0.65);
  rimLight.position.set(-14, 11, -15);
  scene.add(rimLight);

  // Pool of up to 8 dynamic warm PointLights for lanterns and lit furnaces
  const pointLights: THREE.PointLight[] = [];
  for (let i = 0; i < 8; i++) {
    const pl = new THREE.PointLight(0xffa838, 0, 7.5, 1.6);
    pl.castShadow = false;
    pl.visible = false;
    scene.add(pl);
    pointLights.push(pl);
  }

  // Subtle ambient floating dust motes (~45 particles)
  const MOTE_COUNT = 45;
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
    size: 0.14,
    sizeAttenuation: false,
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
  });
  const dustMotes = new THREE.Points(moteGeo, moteMat);
  scene.add(dustMotes);

  const initW = container.clientWidth || 1133;
  const initH = container.clientHeight || 712;
  const initZoom = computeDefaultZoom(initW, initH);

  const view: CameraGoal = {
    theta: START_THETA,
    phi: START_PHI,
    zoom: initZoom,
    target: START_TARGET.clone(),
  };
  const goal: CameraGoal = {
    theta: START_THETA,
    phi: START_PHI,
    zoom: initZoom,
    target: START_TARGET.clone(),
  };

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
  };

  const resize = (width: number, height: number, autoFitZoom = false): boolean => {
    if (width < 8 || height < 8) {
      return false;
    }
    const w = Math.floor(width);
    const h = Math.floor(height);
    const pr = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
    if (renderer) {
      renderer.setPixelRatio(pr);
      renderer.setSize(w, h, false);
    } else if (canvasRenderer) {
      canvasRenderer.setPixelRatio(pr);
      canvasRenderer.setSize(w, h);
    }
    camera.left = -w / 2;
    camera.right = w / 2;
    camera.top = h / 2;
    camera.bottom = -h / 2;
    if (autoFitZoom) {
      const nextZoom = computeDefaultZoom(w, h);
      view.zoom = nextZoom;
      goal.zoom = nextZoom;
    } else {
      goal.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number.isFinite(goal.zoom) ? goal.zoom : MIN_ZOOM));
      view.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number.isFinite(view.zoom) ? view.zoom : goal.zoom));
    }
    applyCamera();
    return true;
  };

  const markTexturesNeedsUpdate = () => {
    skyTex.needsUpdate = true;
    if (renderer) renderer.shadowMap.needsUpdate = true;
  };

  const markShadowsDirty = () => {
    if (renderer) renderer.shadowMap.needsUpdate = true;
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
    goal.target.copy(START_TARGET);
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
        pl.position.set(x, y + 0.15, z);
        const flicker = 1 + Math.sin(timeSec * 6.5 + i * 2.1) * 0.08 + Math.cos(timeSec * 11.3 + i) * 0.05;
        pl.intensity = 2.6 * flicker;
      } else {
        pl.visible = false;
        pl.intensity = 0;
      }
    }
  };

  const renderFrame = (state: CanvasRenderState) => {
    if (renderer) {
      renderer.render(scene, camera);
    } else if (canvasRenderer) {
      canvasRenderer.render(camera, view.target, state);
    }
  };

  const getPixelRatio = () => {
    if (renderer) return renderer.getPixelRatio();
    if (canvasRenderer) return canvasRenderer.getPixelRatio();
    return 1;
  };

  const getGpuConfig = () => {
    let preserveDrawingBuffer = false;
    if (renderer) {
      const attrs = renderer.getContext()?.getContextAttributes();
      preserveDrawingBuffer = Boolean(attrs?.preserveDrawingBuffer);
    }
    return {
      pixelRatio: getPixelRatio(),
      preserveDrawingBuffer,
      shadowMapSize: [sunLight.shadow.mapSize.x, sunLight.shadow.mapSize.y] as [number, number],
    };
  };

  const switchToCanvas2D = (): HTMLCanvasElement | null => {
    if (backend === 'canvas2d') return null;
    try {
      const oldCanvas = activeCanvas;
      const oldRenderer = renderer;
      renderer = null;
      if (oldRenderer) {
        try {
          oldRenderer.dispose();
        } catch {
          // Ignore dispose errors on lost context
        }
      }
      oldCanvas.remove();

      const freshCanvas = document.createElement('canvas');
      container.appendChild(freshCanvas);
      const nextCanvasRenderer = new CanvasVoxelRenderer(assets, underClusters, freshCanvas);
      nextCanvasRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO));
      canvasRenderer = nextCanvasRenderer;
      activeCanvas = nextCanvasRenderer.domElement;
      backend = 'canvas2d';

      const w = container.clientWidth || initW;
      const h = container.clientHeight || initH;
      resize(w, h, false);
      return activeCanvas;
    } catch {
      return null;
    }
  };

  const releaseContext = () => {
    if (!renderer) return;
    try {
      const gl = renderer.getContext();
      const loseExt = gl?.getExtension?.('WEBGL_lose_context');
      loseExt?.loseContext();
    } catch {
      // Ignore context release failures on pagehide
    }
  };

  const dispose = () => {
    skyTex.dispose();
    moteGeo.dispose();
    moteMat.dispose();
    renderer?.dispose();
    canvasRenderer?.dispose();
  };

  resize(initW, initH, true);

  return {
    get backend() {
      return backend;
    },
    get canvas() {
      return activeCanvas;
    },
    get renderer() {
      return renderer;
    },
    scene,
    camera,
    sunLight,
    view,
    goal,
    pointLights,
    dustMotes,
    getDustPositions: () => motePos,
    getPixelRatio,
    getGpuConfig,
    updateDust,
    updateLights,
    resetView,
    stepCamera,
    resize,
    renderFrame,
    markTexturesNeedsUpdate,
    markShadowsDirty,
    switchToCanvas2D,
    releaseContext,
    dispose,
  };
}
