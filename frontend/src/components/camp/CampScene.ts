import * as THREE from 'three';
import {
  INK,
  PALETTE,
  makeCloudTexture,
  makeGasGiantTexture,
  makeGlowTexture,
  makeNebulaTexture,
  makePlanetGroundTexture,
  makeRingTexture,
  makeScreenTexture,
  makeStarTexture,
  makeTerminalScreenTexture,
  toonRamp,
  withSmoothNormals,
} from './campTextures';

/**
 * 星球露营页（/camp）的 Three.js 场景。
 *
 * 画面设定：黄昏的小星球上扎了营 —— 抬头是星空和一颗带环的气态巨行星，
 * 地平线能看见星球弧度；营地中间一堆篝火，四周是帐篷、露营车、幕布、望远镜。
 * 渲染风格是二次元 NPR（赛璐璐）：
 *   · 着色 —— MeshToonMaterial + 三阶硬边色阶（toonRamp）
 *   · 描边 —— 反向外壳（BackSide + 沿平滑法线外扩），墨色偏紫
 *   · 发光体（篝火/车窗/幕布/掌机屏）—— 不受光照的 MeshBasicMaterial + 光晕 Sprite
 *
 * 入口即物件：每个物件对应博客的一个模块（见 SPOTS），点物件 → 镜头推近 → HUD 弹面板。
 *
 * 约束：
 *   · 只在 /camp 懒加载，不影响导航站和现有星系首页；
 *   · 零外部资源（贴图全程序化、模型全 primitive 拼装）；
 *   · 不依赖后端（数据由 HUD 层拉，场景只管画）。
 */

// ———————————————————————————— 类型 ————————————————————————————

export type CampSpot =
  | 'tent'
  | 'fire'
  | 'telescope'
  | 'van'
  | 'screen'
  | 'console'
  | 'dog'
  | 'cat'
  | 'camper'
  | 'crate';

export interface CampMarker {
  key: CampSpot;
  /** 视口坐标（px，相对 canvas 左上角） */
  x: number;
  y: number;
  visible: boolean;
}

export interface CampCallbacks {
  /** 点中某个物件（null = 点到空地） */
  onPick?: (spot: CampSpot | null) => void;
  /** 每帧回传各物件的屏幕坐标，HUD 用 ref 直改 DOM 画跟随标签 */
  onMarkers?: (list: CampMarker[]) => void;
  /** 悬停状态变化（用来换鼠标指针） */
  onHover?: (spot: CampSpot | null) => void;
}

interface SpotDef {
  key: CampSpot;
  /** 营地切平面坐标（x 右 / z 朝向默认相机），单位：世界单位 */
  x: number;
  z: number;
  /** 物件自身朝向（绕地表法线，弧度） */
  yaw: number;
  /** 标签锚点离地高度 */
  labelH: number;
  /** 拾取球半径 */
  hitR: number;
  /** 聚焦时的相机距离 */
  dist: number;
}

/** 营地布局：围着篝火一圈。默认相机在 +z 方向往 -z 看。 */
const SPOTS: SpotDef[] = [
  { key: 'fire', x: 0, z: 0, yaw: 0, labelH: 1.5, hitR: 1.1, dist: 3.4 },
  { key: 'camper', x: -1.55, z: 1.25, yaw: 0.9, labelH: 1.5, hitR: 0.85, dist: 3.0 },
  { key: 'dog', x: 1.25, z: 1.55, yaw: -0.7, labelH: 1.0, hitR: 0.75, dist: 2.4 },
  { key: 'cat', x: -2.95, z: 0.35, yaw: 1.2, labelH: 0.95, hitR: 0.7, dist: 2.3 },
  { key: 'tent', x: -4.5, z: -1.7, yaw: 0.75, labelH: 2.1, hitR: 1.5, dist: 4.6 },
  { key: 'van', x: 4.7, z: -2.5, yaw: -0.55, labelH: 2.3, hitR: 1.8, dist: 5.2 },
  { key: 'screen', x: 0.5, z: -5.7, yaw: 0, labelH: 2.3, hitR: 1.6, dist: 5.0 },
  { key: 'telescope', x: -3.5, z: 3.5, yaw: 2.4, labelH: 1.6, hitR: 0.9, dist: 3.2 },
  { key: 'console', x: 2.5, z: 2.9, yaw: -0.45, labelH: 1.0, hitR: 0.75, dist: 2.2 },
  { key: 'crate', x: 3.5, z: 0.9, yaw: -0.3, labelH: 1.25, hitR: 0.9, dist: 2.8 },
];

// ———————————————————————————— 常量 ————————————————————————————

/** 星球半径。故意做小 —— 地平线要能看出弧度，才像「在一颗星球上」。 */
const PLANET_R = 22;
const UP = new THREE.Vector3(0, 1, 0);
/** 黄昏的太阳：低角度、偏暖。 */
const SUN_DIR = new THREE.Vector3(-0.72, 0.34, 0.6).normalize();

const BASE_DIST = 9;
/**
 * ⚠️ 俯角是算出来的，不是调出来的（2026-12-09 构图验算）：
 * 相机离地 h 时地平线俯角 = acos(R/(R+h))。R=22、dist=9、pitch=0.40 → h≈6.1、
 * 地平线俯角 38.5°、fov=60（半角 30°）→ 地平线落在画面 76% 处，上方 76% 是天空。
 * 早先 fov=44/dist=12/pitch=0.20 的组合算出来地平线在画面**下方之外**（pos=1.15），
 * 整个画面全是地面，星空和带环行星完全看不到 —— 那种机位必须避免。
 */
const BASE_PITCH = 0.4;
/** 聚焦时的俯角：比全景略平，让物件占画面中部、背景留出天空。 */
const FOCUS_PITCH = 0.34;
const MIN_DIST = 3.4;
/**
 * 缩放上限。R=22 时 dist≥20 地平线就掉出画面（只剩地面），所以上限压到 16。
 */
const MAX_DIST = 16;

// ———————————————————————————— 主题外观 ————————————————————————————

type CampStyle = 'classic' | 'cozy' | 'rhine' | 'aqua' | 'lumen' | 'crisp';

interface CampLook {
  style: CampStyle;
  ink: number;
  skyTop: number;
  skyMid: number;
  skyLow: number;
  skyGlow: number;
  groundVariant: 'default' | 'rhine' | 'cozy' | 'aqua' | 'lumen' | 'crisp';
  giantStops: string[];
  ringVariant: 'default' | 'rhine' | 'cozy' | 'aqua' | 'lumen' | 'crisp';
  moon: number;
  ambientColor: number;
  ambientInt: number;
  hemiSky: number;
  hemiGround: number;
  hemiInt: number;
  sunColor: number;
  sunInt: number;
  starColors: number[];
  fireBase: number;
  ember: number;
  camperBreath: number;
}

const LOOKS: Record<CampStyle, CampLook> = {
  classic: {
    style: 'classic',
    ink: INK,
    skyTop: PALETTE.skyTop,
    skyMid: PALETTE.skyMid,
    skyLow: PALETTE.skyLow,
    skyGlow: PALETTE.skyGlow,
    groundVariant: 'default',
    giantStops: ['#ffd9a8', '#ff9f7a', '#e8789a', '#8d5bb5'],
    ringVariant: 'default',
    moon: 0xf4ecd8,
    ambientColor: 0x9f8fe0,
    ambientInt: 1.15,
    hemiSky: 0xc9a8ff,
    hemiGround: 0x2c2a6b,
    hemiInt: 1.25,
    sunColor: 0xffc59a,
    sunInt: 2.6,
    starColors: [0xffffff, 0xd8e8ff, 0xffe8c8],
    fireBase: 9,
    ember: 0xffc46b,
    camperBreath: 0.38,
  },
  rhine: {
    style: 'rhine',
    ink: 0x070b07,
    skyTop: 0x060c08,
    skyMid: 0x111d13,
    skyLow: 0x2e3a1f,
    skyGlow: 0xff7a24,
    groundVariant: 'rhine',
    giantStops: ['#3c4836', '#56634a', '#2d3a2e', '#1b2620'],
    ringVariant: 'rhine',
    moon: 0xe8e2cf,
    ambientColor: 0x9fb08c,
    ambientInt: 0.92,
    hemiSky: 0xc7d6a8,
    hemiGround: 0x141c14,
    hemiInt: 1.1,
    sunColor: 0xffb066,
    sunInt: 2.25,
    starColors: [0xf2efe6, 0xc7f266, 0xffd4a8],
    fireBase: 6.2,
    ember: 0xc7f266,
    camperBreath: 0,
  },
  cozy: {
    style: 'cozy',
    ink: 0x5a4038,
    skyTop: 0x605aa8,
    skyMid: 0xd98bb8,
    skyLow: 0xffc9a8,
    skyGlow: 0xffe9c0,
    groundVariant: 'cozy',
    giantStops: ['#fff0cf', '#ffd3a8', '#f3a9bf', '#9a8fd8'],
    ringVariant: 'cozy',
    moon: 0xfff5e2,
    ambientColor: 0xffe0d0,
    ambientInt: 1.45,
    hemiSky: 0xffe8e8,
    hemiGround: 0x88b08c,
    hemiInt: 1.35,
    sunColor: 0xffd3a6,
    sunInt: 2.35,
    starColors: [0xfff6e4, 0xffe6c8, 0xffd6e0],
    fireBase: 6.2,
    ember: 0xffe1a1,
    camperBreath: 0.38,
  },
  aqua: {
    style: 'aqua',
    ink: 0x27637a,
    skyTop: 0x1d6ec9,
    skyMid: 0x4fb2ea,
    skyLow: 0xc6f0ff,
    skyGlow: 0xfff8df,
    groundVariant: 'aqua',
    giantStops: ['#f0fcff', '#a8e9f7', '#5cc4e8', '#3488cf'],
    ringVariant: 'aqua',
    moon: 0xffffff,
    ambientColor: 0xd6f4ff,
    ambientInt: 1.55,
    hemiSky: 0xffffff,
    hemiGround: 0x3aa3bb,
    hemiInt: 1.4,
    sunColor: 0xfff6e2,
    sunInt: 2.5,
    starColors: [0xffffff, 0xd9f7ff, 0xfff4d6],
    fireBase: 6.0,
    ember: 0xd6f8ff,
    camperBreath: 0,
  },
  lumen: {
    style: 'lumen',
    ink: 0x221740,
    skyTop: 0x24114f,
    skyMid: 0x6d2bc9,
    skyLow: 0xd66fc0,
    skyGlow: 0xffe07a,
    groundVariant: 'lumen',
    giantStops: ['#fde68a', '#f9a8d4', '#c4b5fd', '#818cf8'],
    ringVariant: 'lumen',
    moon: 0xfff1c2,
    ambientColor: 0xd9c8ff,
    ambientInt: 1.25,
    hemiSky: 0xf0dcff,
    hemiGround: 0x3b2a78,
    hemiInt: 1.3,
    sunColor: 0xffdcc2,
    sunInt: 2.45,
    starColors: [0xfff1c2, 0xf9a8d4, 0xc4b5fd],
    fireBase: 6.8,
    ember: 0xfde047,
    camperBreath: 0,
  },
  crisp: {
    style: 'crisp',
    ink: 0x0a1420,
    skyTop: 0x0b1a2e,
    skyMid: 0x1e3a5f,
    skyLow: 0x7ea8c9,
    skyGlow: 0xdbeafe,
    groundVariant: 'crisp',
    giantStops: ['#e6f0ff', '#93c5fd', '#3b82f6', '#1e3a8a'],
    ringVariant: 'crisp',
    moon: 0xf4f8ff,
    ambientColor: 0xc8d6ea,
    ambientInt: 1.05,
    hemiSky: 0xdbeafe,
    hemiGround: 0x1e293b,
    hemiInt: 1.18,
    sunColor: 0xe6f0ff,
    sunInt: 2.55,
    starColors: [0xffffff, 0xdbeafe, 0x93c5fd],
    fireBase: 5.8,
    ember: 0xdbeafe,
    camperBreath: 0,
  },
};

/** 清透：白 / 浅青 / 水蓝 / 珊瑚粉，苹果式玻璃质感。 */
const AQ = {
  white: 0xf8fcff,
  foam: 0xdff6ff,
  ice: 0xc4effc,
  aqua: 0x7fd8f2,
  cyan: 0x39c6e8,
  blue: 0x2f9fe0,
  deep: 0x1f7fa8,
  mint: 0xb9f2e6,
  leaf: 0x66c9a3,
  sand: 0xf3e6c8,
  coral: 0xff9e8a,
  coralDark: 0xe97f6f,
  pink: 0xffc4d6,
  glowWarm: 0xfff0c2,
  glowCyan: 0xb8f4ff,
  stone: 0x9fb8c4,
  dark: 0x35566b,
} as const;

/** 明快：Material 3 紫调 + 活泼色块。 */
const LU = {
  ink: 0x221740,
  deep: 0x2d1b59,
  violet: 0x7c3aed,
  purple: 0x9b6cf5,
  lavender: 0xc4b5fd,
  lilac: 0xe9d5ff,
  blue: 0x60a5fa,
  sky: 0x93c5fd,
  teal: 0x2dd4bf,
  mint: 0x99f6e4,
  peach: 0xfdba74,
  coral: 0xfb7185,
  pink: 0xf9a8d4,
  yellow: 0xfde047,
  cream: 0xfef3c7,
  white: 0xf6f0ff,
  skin: 0xffd9bd,
} as const;

/** 利落：冷石墨蓝 / 钢灰 / 纸白 / 强调蓝。 */
const CR = {
  ink: 0x0a1420,
  navy: 0x172a41,
  slate: 0x33475e,
  steel: 0x64748b,
  light: 0x94a3b8,
  silver: 0xcbd5e1,
  paper: 0xe6edf5,
  white: 0xf4f8fc,
  blue: 0x3b82f6,
  blueDark: 0x1d4ed8,
  sky: 0x93c5fd,
  ice: 0xdbeafe,
  glass: 0x60a5fa,
  warm: 0xfff1c9,
  amber: 0xfbbf24,
  red: 0xf87171,
  green: 0x64748b,
  dark: 0x0f1e33,
} as const;

/** 莱茵：墨绿 / 纸白 / 信号橙 / 酸橙绿。 */
const RH = {
  paper: 0xf2efe6,
  bone: 0xd2cbbb,
  inkGreen: 0x0d120c,
  panel: 0x172117,
  panel2: 0x223022,
  panel3: 0x2f3f2c,
  steel: 0x5b665c,
  steelLight: 0x8e998d,
  steelDark: 0x2f3a32,
  lime: 0xc7f266,
  limeDim: 0x8eaa4a,
  orange: 0xec5810,
  orangeDim: 0xb3440d,
  glowWarm: 0xffb066,
  glowLime: 0xd6ff86,
  rock: 0x232e26,
  rockDark: 0x161f19,
  glass: 0x9fe0b2,
} as const;

/** 奶油手账：奶油 / 珊瑚 / 薄荷绿 / 暖棕。 */
const CO = {
  cream: 0xfff4df,
  cream2: 0xf6e6c8,
  paper: 0xfffaf0,
  coral: 0xf5a48f,
  coralDark: 0xd97868,
  rose: 0xf3b6c8,
  pink: 0xf7b3c2,
  teal: 0x7ec8b8,
  tealDark: 0x4e9d94,
  mint: 0xbfe3d5,
  sage: 0x8fbfa1,
  wood: 0x9a6a4e,
  woodLight: 0xc9946c,
  woodDark: 0x7a503c,
  brown: 0x6b4a3f,
  skin: 0xffe4cf,
  hair: 0x6b4a3f,
  cloth: 0x7ec8b8,
  dog: 0xe8b27a,
  dogCream: 0xfff0da,
  cat: 0xfdf8ef,
  catPatch: 0xf0b68f,
  fire: 0xffb347,
  core: 0xfff6d6,
  gold: 0xf6c97a,
  stone: 0xc9c4cf,
  stoneLight: 0xe2dfe8,
} as const;

// ———————————————————————————— 小工具 ————————————————————————————

/** 确定性随机：同一 seed 每次打开布局一致。 */
function makeRng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

type V3 = [number, number, number];

interface Part {
  geo: THREE.BufferGeometry;
  color: number;
  matrix: THREE.Matrix4;
}

const _e = new THREE.Euler();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();

/** 声明一个零件：几何体 + 颜色 + 位置/旋转/缩放。 */
function part(
  geo: THREE.BufferGeometry,
  color: number,
  pos: V3 = [0, 0, 0],
  rot: V3 = [0, 0, 0],
  scl: V3 | number = 1
): Part {
  _p.set(pos[0], pos[1], pos[2]);
  _q.setFromEuler(_e.set(rot[0], rot[1], rot[2]));
  if (typeof scl === 'number') _s.setScalar(scl);
  else _s.set(scl[0], scl[1], scl[2]);
  const matrix = new THREE.Matrix4().compose(_p, _q, _s);
  return { geo, color, matrix };
}

/**
 * 把一堆零件焊成一个带顶点色的几何体。
 * 一个物件 = 一次 toon draw call + 一次描边 draw call，而不是每个零件两次。
 */
function mergeColored(parts: Part[]): THREE.BufferGeometry {
  const geos = parts.map((p) => {
    const g = p.geo.index ? p.geo.toNonIndexed() : p.geo.clone();
    g.applyMatrix4(p.matrix);
    return g;
  });
  let count = 0;
  geos.forEach((g) => (count += g.getAttribute('position').count));

  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const col = new Float32Array(count * 3);
  const c = new THREE.Color();
  let o = 0;
  geos.forEach((g, i) => {
    const P = g.getAttribute('position') as THREE.BufferAttribute;
    const N = g.getAttribute('normal') as THREE.BufferAttribute | undefined;
    const U = g.getAttribute('uv') as THREE.BufferAttribute | undefined;
    pos.set(P.array as Float32Array, o * 3);
    if (N) nor.set(N.array as Float32Array, o * 3);
    if (U) uv.set(U.array as Float32Array, o * 2);
    // setHex 会按 sRGB → 线性转换；顶点色按线性工作空间存
    c.setHex(parts[i].color);
    for (let k = 0; k < P.count; k++) {
      col[(o + k) * 3] = c.r;
      col[(o + k) * 3 + 1] = c.g;
      col[(o + k) * 3 + 2] = c.b;
    }
    o += P.count;
    g.dispose();
  });

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}

/** WebGL 可用性探测：不可用时 HUD 直接走 2D 降级视图。 */
export function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch {
    return false;
  }
}

// ———————————————————————————— 场景 ————————————————————————————

export class CampScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private clock = new THREE.Clock();
  private raf = 0;
  private disposed = false;
  private paused = false;
  private cb: CampCallbacks;
  private reducedMotion: boolean;
  private quality: 'high' | 'low';
  private canvas: HTMLCanvasElement;
  private ro: ResizeObserver | null = null;
  private style: CampStyle = 'classic';
  private look: CampLook = LOOKS.classic;
  private cloudGroup: THREE.Group | null = null;
  private heroCore: THREE.Mesh | null = null;
  private heroRing: THREE.Mesh | null = null;

  // —— 天空 ——
  private stars!: THREE.Points;
  private giant = new THREE.Group();
  private shooting!: THREE.Mesh;
  private shootT = 0;

  // —— 营地 ——
  private groups = new Map<CampSpot, THREE.Group>();
  private anchors = new Map<CampSpot, THREE.Vector3>();
  private normals = new Map<CampSpot, THREE.Vector3>();
  private hits: THREE.Mesh[] = [];
  private hitKeys: CampSpot[] = [];
  private fireLight!: THREE.PointLight;
  private flames: THREE.Mesh[] = [];
  private embers!: THREE.Points;
  private emberData: Array<{ x: number; z: number; y: number; v: number; ph: number }> = [];
  private glows: THREE.Sprite[] = [];
  private screenMat: THREE.MeshBasicMaterial | null = null;

  // —— 会动的部件 ——
  private camperHead: THREE.Group | null = null;
  private camperBody: THREE.Group | null = null;
  private dogTail: THREE.Group | null = null;
  private catTail: THREE.Group | null = null;
  private camperBaseY = 0.38;

  // —— 机位 ——
  private orbit = { yaw: 0, pitch: BASE_PITCH, dist: BASE_DIST };
  private baseYaw = 0;
  private baseDist = BASE_DIST;
  private autoDrift = true;
  private focus: CampSpot | null = null;
  private lookNow = new THREE.Vector3();
  private lookWant = new THREE.Vector3();
  private camWant = new THREE.Vector3();
  private campCenter = new THREE.Vector3(0, PLANET_R + 1.0, 0);

  // —— 指针 ——
  private dragging = false;
  private dragMoved = 0;
  private lastPointer = { x: 0, y: 0 };
  private pointerLook = { x: 0, y: 0 };
  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2();
  private hovered: CampSpot | null = null;
  private tmpA = new THREE.Vector3();
  private tmpB = new THREE.Vector3();
  private inkCache = new Map<number, THREE.ShaderMaterial>();

  constructor(
    canvas: HTMLCanvasElement,
    cb: CampCallbacks,
    opts: { reducedMotion?: boolean; quality?: 'high' | 'low'; theme?: string } = {}
  ) {
    this.canvas = canvas;
    this.cb = cb;
    this.reducedMotion = !!opts.reducedMotion;
    this.quality = opts.quality ?? 'high';
    const THEME_STYLES: CampStyle[] = ['rhine', 'cozy', 'aqua', 'lumen', 'crisp'];
    this.style = THEME_STYLES.includes(opts.theme as CampStyle) ? (opts.theme as CampStyle) : 'classic';
    this.look = LOOKS[this.style];
    this.camperBaseY = this.look.camperBreath;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: this.quality === 'high',
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(
      Math.min(window.devicePixelRatio || 1, this.quality === 'high' ? 2 : 1.25)
    );
    this.renderer.setClearColor(this.look.skyTop, 1);
    // 卡通渲染要「平」：不开色调映射，否则色阶会被压成灰蒙蒙的一片
    this.renderer.toneMapping = THREE.NoToneMapping;
    if (this.quality === 'high') {
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }

    this.camera = new THREE.PerspectiveCamera(60, 1, 0.1, 3000);

    this.buildSky();
    this.buildStars();
    this.buildGiant();
    this.buildLights();
    this.buildPlanet();
    if (this.style === 'cozy' || this.style === 'aqua') this.buildClouds();
    this.buildCamp();
    this.buildDecor();

    this.scene.updateMatrixWorld(true);
    this.bindEvents();
    this.resize();
    this.updateCamera(0, 0);
    this.camera.position.copy(this.camWant);
    this.lookNow.copy(this.lookWant);
    this.camera.lookAt(this.lookNow);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas.parentElement || canvas);

    this.loop();
  }

  // ==================== 材质 ====================

  /** 描边材质：BackSide + 沿平滑法线在视图空间外扩，厚度随距离放大（屏幕粗细基本恒定）。 */
  private ink(thick = 1): THREE.ShaderMaterial {
    const cached = this.inkCache.get(thick);
    if (cached) return cached;
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(this.look.ink) },
        uThick: { value: thick },
      },
      vertexShader: `
        attribute vec3 smoothNormal;
        uniform float uThick;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vec3 n = normalize(normalMatrix * smoothNormal);
          float d = clamp(-mv.z, 2.0, 60.0);
          mv.xyz += n * uThick * d * 0.0052;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        void main() {
          gl_FragColor = vec4(uColor, 1.0);
          // ⚠️ 自定义 ShaderMaterial 不会自动做输出色彩空间转换，必须自己加，
          // 否则写出去的是线性值被当 sRGB 显示 → 描边颜色整体偏暗。
          #include <colorspace_fragment>
        }
      `,
      side: THREE.BackSide,
      fog: false,
    });
    this.inkCache.set(thick, mat);
    return mat;
  }

  /** 卡通网格：顶点色 toon + 一层描边壳。 */
  private toon(
    geo: THREE.BufferGeometry,
    opts: { thick?: number; outline?: boolean; map?: THREE.Texture; castShadow?: boolean } = {}
  ): THREE.Mesh {
    withSmoothNormals(geo);
    const mat = new THREE.MeshToonMaterial({
      vertexColors: true,
      gradientMap: toonRamp(),
      map: opts.map ?? null,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = opts.castShadow !== false;
    mesh.receiveShadow = true;
    if (opts.outline !== false) {
      const shell = new THREE.Mesh(geo, this.ink(opts.thick ?? 1));
      shell.name = 'ink';
      mesh.add(shell);
    }
    return mesh;
  }

  /** 发光体：不受光照的纯色面（窗、火、屏）。 */
  private glowMat(color: number, opacity = 1): THREE.MeshBasicMaterial {
    return new THREE.MeshBasicMaterial({
      color,
      transparent: opacity < 1,
      opacity,
      fog: false,
    });
  }

  /** 玻璃材质：透明高光面（清透主题的穹顶、水幕、气泡，不参与描边）。 */
  private glassPhong(color: number, opacity = 0.34): THREE.MeshPhongMaterial {
    return new THREE.MeshPhongMaterial({
      color,
      transparent: true,
      opacity,
      shininess: 110,
      specular: 0xffffff,
      depthWrite: false,
    });
  }

  private glowSprite(color: number, size: number, opacity = 0.5): THREE.Sprite {
    const s = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: makeGlowTexture(),
        color,
        transparent: true,
        opacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      })
    );
    s.scale.setScalar(size);
    this.glows.push(s);
    return s;
  }

  // ==================== 天空 ====================

  private buildSky() {
    const geo = new THREE.SphereGeometry(1500, 32, 24);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTop: { value: new THREE.Color(this.look.skyTop) },
        uMid: { value: new THREE.Color(this.look.skyMid) },
        uLow: { value: new THREE.Color(this.look.skyLow) },
        uGlow: { value: new THREE.Color(this.look.skyGlow) },
        uSun: { value: SUN_DIR.clone() },
      },
      vertexShader: `
        varying vec3 vWorld;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorld = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uTop;
        uniform vec3 uMid;
        uniform vec3 uLow;
        uniform vec3 uGlow;
        uniform vec3 uSun;
        varying vec3 vWorld;
        void main() {
          vec3 d = normalize(vWorld - cameraPosition);
          // 天空球以相机为中心，方向即仰角；地平线在 d.y = 0
          float h = clamp(d.y, -0.35, 1.0);
          // 三段：地平线暖橙 → 中段紫 → 天顶深靛
          vec3 col = mix(uLow, uMid, smoothstep(0.0, 0.28, h));
          col = mix(col, uTop, smoothstep(0.22, 0.72, h));
          // 星球背面（d.y < 0）继续往深色收，别在地平线下留一条亮带
          col = mix(col, uTop * 0.75, smoothstep(0.0, -0.3, h));
          // 落日方向的一团暖光
          float sunAmt = max(dot(normalize(vec3(d.x, 0.0, d.z)), normalize(vec3(uSun.x, 0.0, uSun.z))), 0.0);
          float band = exp(-abs(h) * 7.0);
          col += uGlow * pow(sunAmt, 5.0) * band * 0.85;
          // 赛璐璐天空：轻微色阶化，避免大面积平滑渐变显得「写实」
          float q = floor(h * 26.0) / 26.0;
          col = mix(col, col * (0.94 + 0.12 * fract(q * 7.0)), 0.25);
          gl_FragColor = vec4(col, 1.0);
          #include <colorspace_fragment>
        }
      `,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    const dome = new THREE.Mesh(geo, mat);
    dome.renderOrder = -10;
    this.scene.add(dome);
  }

  private buildStars() {
    const count = this.quality === 'high' ? 1700 : 800;
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const rand = makeRng(20261112);
    for (let i = 0; i < count; i++) {
      const r = 700 + rand() * 520;
      const th = rand() * Math.PI * 2;
      // 整个球面都铺：我们站在小星球上，脚下方向也能看到天
      const ph = Math.acos(2 * rand() - 1);
      pos[i * 3] = r * Math.sin(ph) * Math.cos(th);
      pos[i * 3 + 1] = r * Math.cos(ph);
      pos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
      const palette = this.look.starColors;
      const warm = rand() < (this.style === 'rhine' ? 0.26 : 0.2);
      const c = new THREE.Color(
        palette[warm ? palette.length - 1 : Math.floor(rand() * Math.max(1, palette.length - 1))]
      ).multiplyScalar(0.45 + rand() * 0.55);
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.stars = new THREE.Points(
      g,
      new THREE.PointsMaterial({
        size: 6,
        map: makeStarTexture(),
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        sizeAttenuation: true,
        blending: THREE.AdditiveBlending,
        fog: false,
      })
    );
    this.stars.frustumCulled = false;
    this.stars.renderOrder = -5;
    this.scene.add(this.stars);

    const items: Array<[string, THREE.Vector3, number, number]> =
      this.style === 'rhine'
        ? [
            ['#3f6b2f', new THREE.Vector3(-420, 300, -900), 1100, 0.3],
            ['#ec5810', new THREE.Vector3(520, 210, -820), 900, 0.22],
            ['#c7f266', new THREE.Vector3(120, 620, 380), 1000, 0.16],
          ]
        : this.style === 'cozy'
          ? [
              ['#ffd7e6', new THREE.Vector3(-420, 300, -900), 1100, 0.34],
              ['#ffb9a0', new THREE.Vector3(520, 210, -820), 900, 0.26],
              ['#b8d8ff', new THREE.Vector3(120, 620, 380), 1000, 0.2],
            ]
          : [
              ['#7a4dff', new THREE.Vector3(-420, 300, -900), 1100, 0.42],
              ['#ff6fa8', new THREE.Vector3(520, 210, -820), 900, 0.3],
              ['#3fd0ff', new THREE.Vector3(120, 620, 380), 1000, 0.26],
            ];
    items.forEach(([color, p, size, op], i) => {
      const s = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: makeNebulaTexture(color, 512, 11 + i * 23),
          transparent: true,
          opacity: op,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          fog: false,
        })
      );
      s.position.copy(p);
      s.scale.setScalar(size);
      s.renderOrder = -6;
      this.scene.add(s);
    });

    // 流星：一条细长的加色面片，隔一阵划过一次
    const sg = new THREE.PlaneGeometry(46, 0.7);
    this.shooting = new THREE.Mesh(
      sg,
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        fog: false,
      })
    );
    this.shooting.renderOrder = -4;
    this.scene.add(this.shooting);
  }

  /** 天上那颗带环的气态巨行星 —— 「我们在别的星球上」最直接的视觉锚点。 */
  private buildGiant() {
    const R = 74;
    const tex = makeGasGiantTexture(
      this.quality === 'high' ? 1024 : 512,
      this.quality === 'high' ? 512 : 256,
      7,
      this.look.giantStops
    );
    const ball = new THREE.Mesh(
      new THREE.SphereGeometry(R, 48, 32),
      new THREE.MeshToonMaterial({ map: tex, gradientMap: toonRamp(), fog: false })
    );
    ball.name = 'ball';
    this.giant.add(ball);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(R * 1.32, R * 2.25, 96, 1),
      new THREE.MeshBasicMaterial({
        map: makeRingTexture(64, 512, this.look.ringVariant),
        transparent: true,
        side: THREE.DoubleSide,
        depthWrite: false,
        fog: false,
      })
    );
    // RingGeometry 的 UV 默认是「平面投影」，这里改成按半径展开才能用 1D 条带贴图
    const pos = ring.geometry.getAttribute('position');
    const uv = ring.geometry.getAttribute('uv');
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const r = Math.hypot(x, y);
      uv.setXY(i, 0.5, (r - R * 1.32) / (R * 2.25 - R * 1.32));
    }
    uv.needsUpdate = true;
    ring.rotation.x = Math.PI / 2 - 0.36;
    ring.rotation.y = 0.18;
    this.giant.add(ring);

    this.giant.position.set(-230, 210, -470);
    this.scene.add(this.giant);

    // 一颗小卫星
    const moon = new THREE.Mesh(
      new THREE.SphereGeometry(11, 24, 18),
      new THREE.MeshToonMaterial({ color: this.look.moon, gradientMap: toonRamp(), fog: false })
    );
    moon.position.set(260, 300, -520);
    this.scene.add(moon);
  }

  private buildLights() {
    // ⚠️ three r155+ 是物理光照单位：定向光实际贡献 ≈ intensity × N·L / π。
    // 黄昏场景要「暗但有颜色」，环境光给足、太阳给暖色斜射。
    this.scene.add(new THREE.AmbientLight(this.look.ambientColor, this.look.ambientInt));
    this.scene.add(new THREE.HemisphereLight(this.look.hemiSky, this.look.hemiGround, this.look.hemiInt));
    const sun = new THREE.DirectionalLight(this.look.sunColor, this.look.sunInt);
    sun.position.copy(this.campCenter).addScaledVector(SUN_DIR, 60);
    sun.target.position.copy(this.campCenter);
    this.scene.add(sun.target);
    if (this.quality === 'high') {
      sun.castShadow = true;
      sun.shadow.mapSize.set(2048, 2048);
      const cam = sun.shadow.camera;
      cam.left = -14;
      cam.right = 14;
      cam.top = 14;
      cam.bottom = -14;
      cam.near = 10;
      cam.far = 110;
      sun.shadow.bias = -0.0006;
      sun.shadow.normalBias = 0.03;
    }
    this.scene.add(sun);
  }

  // ==================== 星球 ====================

  private buildPlanet() {
    const geo = new THREE.SphereGeometry(PLANET_R, this.quality === 'high' ? 128 : 72, 64);
    const tex = makePlanetGroundTexture(
      this.quality === 'high' ? 1024 : 512,
      41,
      this.look.groundVariant
    );
    // 奶油手账：降低纵向重复，让营地落在纹理顶部的纯色区，避免球面极点把图案拉成放射条纹
    if (this.style === 'cozy' || this.style === 'aqua' || this.style === 'lumen') tex.repeat.set(4, 1);
    else tex.repeat.set(9, 5);
    const mat = new THREE.MeshToonMaterial({
      map: tex,
      gradientMap: toonRamp(),
      fog: false,
    });
    const planet = new THREE.Mesh(geo, mat);
    planet.receiveShadow = true;
    planet.name = 'planet';
    this.scene.add(planet);
  }

  /** 奶油手账：天空里飘几团柔边云朵，和淡彩天空拼成绘本感。 */
  private buildClouds() {
    const group = new THREE.Group();
    const map = makeCloudTexture();
    const defs: Array<[number, number, number, number, number, number]> = [
      [-360, 150, -620, 300, 150, 0.62],
      [220, 230, -680, 340, 170, 0.55],
      [560, 120, -420, 250, 125, 0.48],
      [-640, 120, -160, 270, 135, 0.46],
      [420, 280, 320, 300, 150, 0.42],
      [-140, 330, 520, 260, 130, 0.36],
    ];
    for (const [x, y, z, w, h, op] of defs) {
      const s = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map,
          transparent: true,
          opacity: op,
          depthWrite: false,
          fog: false,
        })
      );
      s.position.set(x, y, z);
      s.scale.set(w, h, 1);
      s.renderOrder = -7;
      group.add(s);
    }
    this.cloudGroup = group;
    this.scene.add(group);
  }

  /**
   * 把物件摆到星球表面：位置落在球面上，自身 +Y 对齐该点的地表法线。
   * 营地范围（半径 ~7）相对 PLANET_R=22 已经能明显感受到地面下弯。
   */
  private placeOnPlanet(obj: THREE.Object3D, x: number, z: number, yaw = 0, lift = 0) {
    const y = this.groundY(x, z);
    const n = new THREE.Vector3(x, y, z).normalize();
    obj.position.set(x, y, z).addScaledVector(n, lift);
    obj.quaternion.setFromUnitVectors(UP, n);
    obj.rotateY(yaw);
  }

  private groundY(x: number, z: number): number {
    return Math.sqrt(Math.max(0.0001, PLANET_R * PLANET_R - x * x - z * z));
  }

  // ==================== 营地 ====================

  private buildCamp() {
    if (this.style === 'rhine') {
      this.buildCampRhine();
      return;
    }
    if (this.style === 'cozy') {
      this.buildCampCozy();
      return;
    }
    if (this.style === 'aqua') {
      this.buildCampAqua();
      return;
    }
    if (this.style === 'lumen') {
      this.buildCampLumen();
      return;
    }
    if (this.style === 'crisp') {
      this.buildCampCrisp();
      return;
    }
    const rand = makeRng(77);

    // —— 篝火 ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [];
      // 石头圈
      for (let i = 0; i < 9; i++) {
        const a = (i / 9) * Math.PI * 2;
        parts.push(
          part(
            new THREE.DodecahedronGeometry(0.13 + rand() * 0.05, 0),
            i % 2 ? 0x8b8fc4 : 0x6f74ad,
            [Math.cos(a) * 0.42, 0.05, Math.sin(a) * 0.42],
            [rand() * 3, rand() * 3, 0],
            [1, 0.8, 1]
          )
        );
      }
      // 柴火：几根交叉的圆柱
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI + 0.3;
        parts.push(
          part(
            new THREE.CylinderGeometry(0.05, 0.06, 0.62, 7),
            PALETTE.wood,
            [Math.cos(a) * 0.08, 0.12 + i * 0.03, Math.sin(a) * 0.08],
            [Math.PI / 2 - 0.35, a, 0]
          )
        );
      }
      g.add(this.toon(mergeColored(parts), { thick: 0.9 }));

      // 火焰：三层纯色锥（外橙 / 中黄 / 内白），赛璐璐火 = 平涂色块
      const flameDefs: Array<[number, number, number, number]> = [
        [PALETTE.fire, 0.3, 0.78, 0.85],
        [0xffd45e, 0.22, 0.6, 0.8],
        [PALETTE.fireCore, 0.13, 0.4, 0.75],
      ];
      flameDefs.forEach(([color, r, h, op]) => {
        const cone = new THREE.Mesh(
          new THREE.ConeGeometry(r, h, 10, 1, true),
          this.glowMat(color, op)
        );
        cone.position.y = 0.16 + h / 2;
        cone.userData.baseH = h;
        cone.userData.baseY = cone.position.y;
        this.flames.push(cone);
        g.add(cone);
      });
      g.add(this.glowSprite(PALETTE.fire, 3.4, 0.42));

      // 火星
      const n = this.quality === 'high' ? 34 : 16;
      const pos = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        this.emberData.push({
          x: (rand() - 0.5) * 0.35,
          z: (rand() - 0.5) * 0.35,
          y: rand() * 1.6,
          v: 0.35 + rand() * 0.5,
          ph: rand() * 6.28,
        });
      }
      const eg = new THREE.BufferGeometry();
      eg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      this.embers = new THREE.Points(
        eg,
        new THREE.PointsMaterial({
          size: 0.09,
          map: makeStarTexture(32),
          color: 0xffc46b,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          fog: false,
        })
      );
      this.embers.frustumCulled = false;
      g.add(this.embers);

      this.fireLight = new THREE.PointLight(0xff9a4a, 9, 16, 1.6);
      this.fireLight.position.set(0, 0.75, 0);
      g.add(this.fireLight);

      this.finishSpot('fire', g);
    }

    // —— 露营角色（坐在原木上烤火） ——
    {
      const g = new THREE.Group();
      // 原木
      g.add(
        this.toon(
          mergeColored([
            part(new THREE.CylinderGeometry(0.2, 0.2, 1.1, 10), PALETTE.wood, [0, 0.2, 0], [0, 0, Math.PI / 2]),
            part(new THREE.CylinderGeometry(0.17, 0.17, 0.04, 10), 0xd9b48f, [0.55, 0.2, 0], [0, 0, Math.PI / 2]),
            part(new THREE.CylinderGeometry(0.17, 0.17, 0.04, 10), 0xd9b48f, [-0.55, 0.2, 0], [0, 0, Math.PI / 2]),
          ]),
          { thick: 0.9 }
        )
      );
      const body = new THREE.Group();
      body.position.set(0, 0.38, 0);
      const bodyParts: Part[] = [
        // 躯干（外套）
        part(new THREE.CapsuleGeometry(0.19, 0.24, 4, 12), PALETTE.cloth, [0, 0.28, 0]),
        // 腿：坐着前伸
        part(new THREE.CapsuleGeometry(0.075, 0.26, 4, 8), 0x3b3f7a, [0.1, 0.06, 0.2], [Math.PI / 2 - 0.2, 0, 0]),
        part(new THREE.CapsuleGeometry(0.075, 0.26, 4, 8), 0x3b3f7a, [-0.1, 0.06, 0.2], [Math.PI / 2 - 0.2, 0, 0]),
        // 靴子
        part(new THREE.SphereGeometry(0.09, 10, 8), 0xff7a59, [0.1, 0.02, 0.4], [0, 0, 0], [1, 0.8, 1.3]),
        part(new THREE.SphereGeometry(0.09, 10, 8), 0xff7a59, [-0.1, 0.02, 0.4], [0, 0, 0], [1, 0.8, 1.3]),
        // 手臂：伸向篝火
        part(new THREE.CapsuleGeometry(0.055, 0.22, 4, 8), PALETTE.cloth, [0.22, 0.32, 0.14], [1.1, 0, -0.25]),
        part(new THREE.CapsuleGeometry(0.055, 0.22, 4, 8), PALETTE.cloth, [-0.22, 0.32, 0.14], [1.1, 0, 0.25]),
        part(new THREE.SphereGeometry(0.06, 8, 8), PALETTE.skin, [0.27, 0.26, 0.32]),
        part(new THREE.SphereGeometry(0.06, 8, 8), PALETTE.skin, [-0.27, 0.26, 0.32]),
        // 围巾
        part(new THREE.TorusGeometry(0.15, 0.055, 8, 16), 0xff7a59, [0, 0.5, 0], [Math.PI / 2, 0, 0]),
      ];
      body.add(this.toon(mergeColored(bodyParts)));
      this.camperBody = body;
      g.add(body);

      // 头：二次元比例 —— 头大身小
      const head = new THREE.Group();
      head.position.set(0, 0.68, 0);
      const headParts: Part[] = [
        part(new THREE.SphereGeometry(0.26, 20, 16), PALETTE.skin, [0, 0.26, 0]),
        // 头发：后脑一大团 + 刘海 + 两侧发束 + 呆毛
        part(new THREE.SphereGeometry(0.285, 20, 16), PALETTE.hair, [0, 0.29, -0.04], [0, 0, 0], [1, 0.98, 1]),
        part(new THREE.SphereGeometry(0.2, 14, 10), PALETTE.hair, [0.08, 0.44, 0.17], [0.5, 0, 0.2], [1.25, 0.5, 0.8]),
        part(new THREE.SphereGeometry(0.18, 14, 10), PALETTE.hair, [-0.1, 0.43, 0.17], [0.5, 0, -0.25], [1.2, 0.5, 0.8]),
        part(new THREE.CapsuleGeometry(0.07, 0.2, 4, 8), PALETTE.hair, [0.24, 0.2, 0.04], [0, 0, -0.12]),
        part(new THREE.CapsuleGeometry(0.07, 0.2, 4, 8), PALETTE.hair, [-0.24, 0.2, 0.04], [0, 0, 0.12]),
        part(new THREE.ConeGeometry(0.04, 0.2, 6), PALETTE.hair, [0.03, 0.62, 0.02], [0.25, 0, -0.3]),
        // 眼睛：两枚压扁的深色椭圆 + 高光
        part(new THREE.SphereGeometry(0.05, 10, 8), 0x2b1f4a, [0.1, 0.25, 0.235], [0, 0, 0], [1, 1.35, 0.45]),
        part(new THREE.SphereGeometry(0.05, 10, 8), 0x2b1f4a, [-0.1, 0.25, 0.235], [0, 0, 0], [1, 1.35, 0.45]),
        part(new THREE.SphereGeometry(0.018, 6, 6), 0xffffff, [0.115, 0.285, 0.255]),
        part(new THREE.SphereGeometry(0.018, 6, 6), 0xffffff, [-0.085, 0.285, 0.255]),
        // 腮红
        part(new THREE.SphereGeometry(0.04, 8, 6), 0xff9db0, [0.17, 0.18, 0.2], [0, 0, 0], [1, 0.6, 0.4]),
        part(new THREE.SphereGeometry(0.04, 8, 6), 0xff9db0, [-0.17, 0.18, 0.2], [0, 0, 0], [1, 0.6, 0.4]),
      ];
      head.add(this.toon(mergeColored(headParts), { thick: 0.85 }));
      this.camperHead = head;
      body.add(head);

      this.finishSpot('camper', g);
    }

    // —— 柴犬 ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [
        part(new THREE.CapsuleGeometry(0.17, 0.26, 4, 12), PALETTE.dog, [0, 0.22, 0], [Math.PI / 2, 0, 0]),
        part(new THREE.SphereGeometry(0.17, 14, 12), PALETTE.dog, [0, 0.42, 0.24]),
        // 白脸 / 胸口
        part(new THREE.SphereGeometry(0.12, 12, 10), 0xfff6ea, [0, 0.38, 0.33], [0, 0, 0], [1, 0.85, 0.8]),
        part(new THREE.SphereGeometry(0.13, 12, 10), 0xfff6ea, [0, 0.2, 0.14], [0, 0, 0], [0.9, 1, 0.7]),
        // 鼻子 / 眼睛
        part(new THREE.SphereGeometry(0.03, 8, 6), 0x2b1f4a, [0, 0.41, 0.44]),
        part(new THREE.SphereGeometry(0.024, 8, 6), 0x2b1f4a, [0.075, 0.47, 0.37]),
        part(new THREE.SphereGeometry(0.024, 8, 6), 0x2b1f4a, [-0.075, 0.47, 0.37]),
        // 耳朵
        part(new THREE.ConeGeometry(0.065, 0.13, 4), PALETTE.dog, [0.09, 0.58, 0.2], [0.2, 0, -0.25]),
        part(new THREE.ConeGeometry(0.065, 0.13, 4), PALETTE.dog, [-0.09, 0.58, 0.2], [0.2, 0, 0.25]),
        // 四条小短腿
        part(new THREE.CapsuleGeometry(0.05, 0.1, 4, 8), PALETTE.dog, [0.1, 0.08, 0.18]),
        part(new THREE.CapsuleGeometry(0.05, 0.1, 4, 8), PALETTE.dog, [-0.1, 0.08, 0.18]),
        part(new THREE.CapsuleGeometry(0.05, 0.1, 4, 8), PALETTE.dog, [0.1, 0.08, -0.18]),
        part(new THREE.CapsuleGeometry(0.05, 0.1, 4, 8), PALETTE.dog, [-0.1, 0.08, -0.18]),
      ];
      g.add(this.toon(mergeColored(parts)));
      // 尾巴：单独一组，摇起来
      const tail = new THREE.Group();
      tail.position.set(0, 0.32, -0.26);
      tail.add(
        this.toon(
          mergeColored([
            part(new THREE.TorusGeometry(0.08, 0.035, 6, 12, Math.PI * 1.4), PALETTE.dog, [0, 0.06, 0], [0, Math.PI / 2, 0]),
            part(new THREE.SphereGeometry(0.05, 8, 6), 0xfff6ea, [0, 0.12, 0.06]),
          ]),
          { thick: 0.8 }
        )
      );
      this.dogTail = tail;
      g.add(tail);
      this.finishSpot('dog', g);
    }

    // —— 猫（趴着） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [
        part(new THREE.SphereGeometry(0.19, 14, 12), PALETTE.cat, [0, 0.17, 0], [0, 0, 0], [1, 0.82, 1.25]),
        part(new THREE.SphereGeometry(0.15, 14, 12), PALETTE.cat, [0, 0.33, 0.2]),
        part(new THREE.ConeGeometry(0.055, 0.11, 4), PALETTE.cat, [0.075, 0.47, 0.18], [0.15, 0, -0.2]),
        part(new THREE.ConeGeometry(0.055, 0.11, 4), PALETTE.cat, [-0.075, 0.47, 0.18], [0.15, 0, 0.2]),
        part(new THREE.ConeGeometry(0.03, 0.06, 4), 0xffb3c0, [0.075, 0.46, 0.2], [0.15, 0, -0.2]),
        part(new THREE.ConeGeometry(0.03, 0.06, 4), 0xffb3c0, [-0.075, 0.46, 0.2], [0.15, 0, 0.2]),
        part(new THREE.SphereGeometry(0.02, 8, 6), 0x2b1f4a, [0.06, 0.34, 0.34]),
        part(new THREE.SphereGeometry(0.02, 8, 6), 0x2b1f4a, [-0.06, 0.34, 0.34]),
        part(new THREE.SphereGeometry(0.016, 6, 6), 0xff9db0, [0, 0.31, 0.35]),
        // 前爪
        part(new THREE.SphereGeometry(0.055, 8, 6), PALETTE.cat, [0.09, 0.05, 0.22], [0, 0, 0], [1, 0.7, 1.4]),
        part(new THREE.SphereGeometry(0.055, 8, 6), PALETTE.cat, [-0.09, 0.05, 0.22], [0, 0, 0], [1, 0.7, 1.4]),
        // 背上一块橘色斑
        part(new THREE.SphereGeometry(0.11, 10, 8), 0xf0a868, [0.03, 0.26, -0.05], [0, 0, 0], [1.1, 0.5, 1.1]),
      ];
      g.add(this.toon(mergeColored(parts)));
      const tail = new THREE.Group();
      tail.position.set(0, 0.12, -0.22);
      tail.add(
        this.toon(
          mergeColored([
            part(new THREE.CapsuleGeometry(0.032, 0.3, 4, 8), PALETTE.cat, [0, 0.04, -0.12], [1.2, 0, 0]),
            part(new THREE.SphereGeometry(0.04, 8, 6), 0xf0a868, [0, 0.12, -0.3]),
          ]),
          { thick: 0.8 }
        )
      );
      this.catTail = tail;
      g.add(tail);
      this.finishSpot('cat', g);
    }

    // —— 帐篷 ——
    {
      const g = new THREE.Group();
      const shape = new THREE.Shape();
      shape.moveTo(-1.05, 0);
      shape.lineTo(1.05, 0);
      shape.lineTo(0, 1.35);
      shape.closePath();
      const prism = new THREE.ExtrudeGeometry(shape, { depth: 2.3, bevelEnabled: false });
      prism.translate(0, 0, -1.15);
      const parts: Part[] = [
        part(prism, PALETTE.tent),
        // 顶上一条压边
        part(new THREE.BoxGeometry(0.08, 0.06, 2.34), PALETTE.tentDark, [0, 1.36, 0]),
        // 地钉拉绳
        part(new THREE.CylinderGeometry(0.012, 0.012, 1.2, 4), 0xfff3d6, [1.25, 0.42, 0.9], [0, 0, 0.62]),
        part(new THREE.CylinderGeometry(0.012, 0.012, 1.2, 4), 0xfff3d6, [-1.25, 0.42, 0.9], [0, 0, -0.62]),
        part(new THREE.CylinderGeometry(0.012, 0.012, 1.2, 4), 0xfff3d6, [1.25, 0.42, -0.9], [0, 0, 0.62]),
        part(new THREE.CylinderGeometry(0.012, 0.012, 1.2, 4), 0xfff3d6, [-1.25, 0.42, -0.9], [0, 0, -0.62]),
        // 门口地垫
        part(new THREE.BoxGeometry(0.9, 0.03, 0.7), 0xffd9a0, [0, 0.015, 1.45]),
      ];
      g.add(this.toon(mergeColored(parts), { thick: 1.1 }));

      // 门洞：帐篷里透出的暖光（发光体，不受光）
      const door = new THREE.Shape();
      door.moveTo(-0.5, 0);
      door.lineTo(0.5, 0);
      door.lineTo(0, 0.82);
      door.closePath();
      const doorMesh = new THREE.Mesh(new THREE.ShapeGeometry(door), this.glowMat(0xffd98a));
      doorMesh.position.set(0, 0.01, 1.16);
      g.add(doorMesh);
      const halo = this.glowSprite(0xffc46b, 2.6, 0.3);
      halo.position.set(0, 0.5, 1.3);
      g.add(halo);

      this.finishSpot('tent', g);
    }

    // —— 露营车 ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [
        // 下半车身（强调色）+ 上半（奶油色）
        part(new THREE.BoxGeometry(2.9, 0.62, 1.32), PALETTE.vanAccent, [0, 0.62, 0]),
        part(new THREE.BoxGeometry(2.86, 0.72, 1.28), PALETTE.van, [0, 1.28, 0]),
        // 车顶圆角
        part(new THREE.CylinderGeometry(0.64, 0.64, 2.86, 16, 1, false, 0, Math.PI), PALETTE.van, [0, 1.64, 0], [0, 0, Math.PI / 2], [1, 1, 0.42]),
        // 车头
        part(new THREE.BoxGeometry(0.5, 0.5, 1.26), PALETTE.vanAccent, [1.66, 0.6, 0]),
        // 保险杠
        part(new THREE.BoxGeometry(0.14, 0.12, 1.36), 0xd8d2c4, [1.92, 0.4, 0]),
        part(new THREE.BoxGeometry(0.14, 0.12, 1.36), 0xd8d2c4, [-1.48, 0.4, 0]),
        // 轮子
        part(new THREE.CylinderGeometry(0.27, 0.27, 0.22, 16), 0x2b2540, [1.0, 0.27, 0.66], [Math.PI / 2, 0, 0]),
        part(new THREE.CylinderGeometry(0.27, 0.27, 0.22, 16), 0x2b2540, [1.0, 0.27, -0.66], [Math.PI / 2, 0, 0]),
        part(new THREE.CylinderGeometry(0.27, 0.27, 0.22, 16), 0x2b2540, [-0.85, 0.27, 0.66], [Math.PI / 2, 0, 0]),
        part(new THREE.CylinderGeometry(0.27, 0.27, 0.22, 16), 0x2b2540, [-0.85, 0.27, -0.66], [Math.PI / 2, 0, 0]),
        part(new THREE.CylinderGeometry(0.12, 0.12, 0.24, 10), 0xd8d2c4, [1.0, 0.27, 0.66], [Math.PI / 2, 0, 0]),
        part(new THREE.CylinderGeometry(0.12, 0.12, 0.24, 10), 0xd8d2c4, [-0.85, 0.27, 0.66], [Math.PI / 2, 0, 0]),
        // 车顶行李架 + 行李
        part(new THREE.BoxGeometry(1.9, 0.05, 1.0), 0x8b8fc4, [-0.2, 1.98, 0]),
        part(new THREE.BoxGeometry(0.6, 0.26, 0.5), 0xff7a59, [-0.6, 2.14, 0.15]),
        part(new THREE.BoxGeometry(0.5, 0.2, 0.42), 0x5ec8c0, [0.2, 2.11, -0.2]),
        part(new THREE.CylinderGeometry(0.13, 0.13, 0.6, 10), 0xffd98a, [0.5, 2.12, 0.3], [0, 0, Math.PI / 2]),
        // 遮阳棚杆
        part(new THREE.CylinderGeometry(0.025, 0.025, 1.5, 6), 0xd8d2c4, [-1.3, 0.75, 1.5]),
        part(new THREE.CylinderGeometry(0.025, 0.025, 1.5, 6), 0xd8d2c4, [0.9, 0.75, 1.5]),
      ];
      g.add(this.toon(mergeColored(parts), { thick: 1.15 }));

      // 车窗 / 车灯：发光体
      const win = this.glowMat(PALETTE.vanWindow);
      const w1 = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 0.4), win);
      w1.position.set(0.75, 1.34, 0.655);
      g.add(w1);
      const w2 = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 0.4), win);
      w2.position.set(-0.2, 1.34, 0.655);
      g.add(w2);
      const w3 = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 0.4), win);
      w3.position.set(-1.05, 1.34, 0.655);
      g.add(w3);
      const w4 = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 0.4), win);
      w4.position.set(0.75, 1.34, -0.655);
      w4.rotation.y = Math.PI;
      g.add(w4);
      const w5 = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 0.4), win);
      w5.position.set(-0.2, 1.34, -0.655);
      w5.rotation.y = Math.PI;
      g.add(w5);
      // 挡风玻璃
      const ws = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.42), win);
      ws.position.set(1.44, 1.34, 0);
      ws.rotation.y = Math.PI / 2;
      g.add(ws);
      // 大灯
      const lamp = this.glowMat(0xfff4c2);
      const l1 = new THREE.Mesh(new THREE.CircleGeometry(0.11, 14), lamp);
      l1.position.set(1.92, 0.68, 0.42);
      l1.rotation.y = Math.PI / 2;
      g.add(l1);
      const l2 = new THREE.Mesh(new THREE.CircleGeometry(0.11, 14), lamp);
      l2.position.set(1.92, 0.68, -0.42);
      l2.rotation.y = Math.PI / 2;
      g.add(l2);
      // 遮阳棚布
      const awning = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.1), this.glowMat(0xff8f6b, 0.92));
      awning.rotation.x = -Math.PI / 2 + 0.16;
      awning.position.set(-0.2, 1.5, 1.05);
      g.add(awning);
      const halo = this.glowSprite(PALETTE.vanWindow, 3.2, 0.24);
      halo.position.set(0, 1.3, 0.9);
      g.add(halo);

      this.finishSpot('van', g);
    }

    // —— 幕布（露天电影） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [
        part(new THREE.CylinderGeometry(0.04, 0.04, 2.3, 8), 0xd8d2c4, [-1.35, 1.15, 0]),
        part(new THREE.CylinderGeometry(0.04, 0.04, 2.3, 8), 0xd8d2c4, [1.35, 1.15, 0]),
        part(new THREE.CylinderGeometry(0.03, 0.03, 2.8, 8), 0xd8d2c4, [0, 2.26, 0], [0, 0, Math.PI / 2]),
        // 投影仪 + 小箱子
        part(new THREE.BoxGeometry(0.36, 0.2, 0.3), 0x8b8fc4, [0, 0.5, 2.3]),
        part(new THREE.BoxGeometry(0.5, 0.4, 0.4), 0x7a4a3a, [0, 0.2, 2.3]),
        part(new THREE.CylinderGeometry(0.06, 0.07, 0.1, 10), 0x2b2540, [0, 0.5, 2.13], [Math.PI / 2, 0, 0]),
      ];
      g.add(this.toon(mergeColored(parts), { thick: 1.0 }));
      this.screenMat = new THREE.MeshBasicMaterial({
        map: makeScreenTexture(),
        fog: false,
      });
      const cloth = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.6), this.screenMat);
      cloth.position.set(0, 1.4, 0.02);
      g.add(cloth);
      const halo = this.glowSprite(0x9fe8ff, 3.4, 0.22);
      halo.position.set(0, 1.4, 0.3);
      g.add(halo);
      this.finishSpot('screen', g);
    }

    // —— 望远镜 ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [
        part(new THREE.CylinderGeometry(0.025, 0.025, 1.1, 6), 0x8b8fc4, [0.25, 0.5, 0.1], [0.3, 0, -0.42]),
        part(new THREE.CylinderGeometry(0.025, 0.025, 1.1, 6), 0x8b8fc4, [-0.25, 0.5, 0.1], [0.3, 0, 0.42]),
        part(new THREE.CylinderGeometry(0.025, 0.025, 1.1, 6), 0x8b8fc4, [0, 0.5, -0.28], [-0.5, 0, 0]),
        part(new THREE.SphereGeometry(0.09, 10, 8), 0x2b2540, [0, 0.98, 0]),
        // 镜筒：斜指向天空
        part(new THREE.CylinderGeometry(0.13, 0.1, 0.95, 12), PALETTE.van, [0, 1.2, 0.1], [-0.85, 0, 0]),
        part(new THREE.CylinderGeometry(0.15, 0.15, 0.14, 12), 0xff7a59, [0, 1.52, -0.26], [-0.85, 0, 0]),
        part(new THREE.CylinderGeometry(0.05, 0.05, 0.2, 8), 0x2b2540, [0, 0.92, 0.42], [-0.85, 0, 0]),
      ];
      g.add(this.toon(mergeColored(parts), { thick: 0.95 }));
      const lens = new THREE.Mesh(new THREE.CircleGeometry(0.12, 14), this.glowMat(0x9fe8ff));
      lens.position.set(0, 1.585, -0.315);
      lens.rotation.x = -Math.PI / 2 - 0.85;
      g.add(lens);
      this.finishSpot('telescope', g);
    }

    // —— 掌机 ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [
        // 小木箱当桌子
        part(new THREE.BoxGeometry(0.62, 0.36, 0.44), 0x7a4a3a, [0, 0.18, 0]),
        part(new THREE.BoxGeometry(0.66, 0.05, 0.48), 0x9a6248, [0, 0.38, 0]),
        // 掌机机身 + 两侧手柄
        part(new THREE.BoxGeometry(0.46, 0.05, 0.24), 0x2b2540, [0, 0.44, 0.02], [-0.5, 0, 0]),
        part(new THREE.BoxGeometry(0.12, 0.06, 0.24), 0xff7a59, [-0.29, 0.44, 0.02], [-0.5, 0, 0]),
        part(new THREE.BoxGeometry(0.12, 0.06, 0.24), 0x5ec8c0, [0.29, 0.44, 0.02], [-0.5, 0, 0]),
      ];
      g.add(this.toon(mergeColored(parts), { thick: 0.85 }));
      const scr = new THREE.Mesh(
        new THREE.PlaneGeometry(0.36, 0.2),
        new THREE.MeshBasicMaterial({ map: makeScreenTexture(256, 144), fog: false })
      );
      scr.rotation.x = -Math.PI / 2 - 0.5;
      scr.position.set(0, 0.475, 0.045);
      g.add(scr);
      const halo = this.glowSprite(0x9fe8ff, 1.2, 0.28);
      halo.position.set(0, 0.55, 0.1);
      g.add(halo);
      this.finishSpot('console', g);
    }

    // —— 补给箱（商品） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [
        part(new THREE.BoxGeometry(0.9, 0.5, 0.6), 0xffd98a, [0, 0.25, 0]),
        part(new THREE.BoxGeometry(0.94, 0.08, 0.64), 0xff7a59, [0, 0.54, 0]),
        part(new THREE.BoxGeometry(0.1, 0.54, 0.64), 0xff7a59, [-0.3, 0.27, 0]),
        part(new THREE.BoxGeometry(0.1, 0.54, 0.64), 0xff7a59, [0.3, 0.27, 0]),
        // 箱上摆的东西：罐头 + 提灯
        part(new THREE.CylinderGeometry(0.08, 0.08, 0.18, 10), 0x5ec8c0, [-0.2, 0.67, 0.05]),
        part(new THREE.CylinderGeometry(0.08, 0.08, 0.18, 10), 0xff7a59, [-0.02, 0.67, -0.08]),
        part(new THREE.CylinderGeometry(0.1, 0.12, 0.14, 10), 0x2b2540, [0.24, 0.65, 0]),
        part(new THREE.ConeGeometry(0.13, 0.12, 10), 0x2b2540, [0.24, 0.86, 0]),
        part(new THREE.TorusGeometry(0.09, 0.012, 6, 14, Math.PI), 0x2b2540, [0.24, 0.9, 0]),
        // 旁边的小袋子
        part(new THREE.SphereGeometry(0.24, 12, 10), 0x8b8fc4, [0.72, 0.2, 0.1], [0, 0, 0], [1, 0.85, 0.9]),
      ];
      g.add(this.toon(mergeColored(parts), { thick: 0.95 }));
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.08, 10, 8), this.glowMat(0xfff0b0));
      lamp.position.set(0.24, 0.74, 0);
      g.add(lamp);
      const halo = this.glowSprite(0xffc46b, 1.5, 0.34);
      halo.position.set(0.24, 0.76, 0);
      g.add(halo);
      this.finishSpot('crate', g);
    }
  }

  /** 摆放 + 记录锚点/法线 + 生成拾取球。 */
  private finishSpot(key: CampSpot, group: THREE.Group) {
    const def = SPOTS.find((s) => s.key === key)!;
    this.placeOnPlanet(group, def.x, def.z, def.yaw);
    this.scene.add(group);
    this.groups.set(key, group);

    const n = new THREE.Vector3(group.position.x, group.position.y, group.position.z).normalize();
    this.normals.set(key, n);
    const anchor = group.position.clone().addScaledVector(n, def.labelH);
    this.anchors.set(key, anchor);

    const hit = new THREE.Mesh(
      new THREE.SphereGeometry(def.hitR, 12, 10),
      new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0,
        depthWrite: false,
        fog: false,
      })
    );
    hit.position.copy(group.position).addScaledVector(n, def.hitR * 0.6);
    hit.userData.spot = key;
    this.hits.push(hit);
    this.hitKeys.push(key);
    this.scene.add(hit);
  }

// ==================== 主题场景：莱茵（工业档案终端营地） ====================

  /**
   * 莱茵 3D 场景：
   * 墨绿/纸白/信号橙/酸橙绿；工业档案与实验终端的硬边设计语言。
   * 所有模块都按同一批 SPOTS 坐标重做，保留拾取点与镜头机位。
   */
  private buildCampRhine() {
    const C = RH;
    const rand = makeRng(7913);

    // —— 1. 中央热能信标（原篝火位） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [];
      // 八边形基座 + 危险环
      parts.push(part(new THREE.CylinderGeometry(0.82, 0.9, 0.13, 8), C.steelDark, [0, 0.065, 0]));
      parts.push(part(new THREE.CylinderGeometry(0.64, 0.7, 0.08, 8), C.steel, [0, 0.17, 0]));
      parts.push(part(new THREE.TorusGeometry(0.72, 0.035, 4, 8), C.orange, [0, 0.135, 0], [Math.PI / 2, 0, 0]));
      // 四根斜撑塔柱
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        const px = Math.cos(a) * 0.45;
        const pz = Math.sin(a) * 0.45;
        parts.push(part(new THREE.BoxGeometry(0.1, 0.56, 0.1), C.panel2, [px, 0.45, pz], [0, -a, 0.16]));
        parts.push(part(new THREE.BoxGeometry(0.14, 0.08, 0.14), C.orange, [px * 1.05, 0.76, pz * 1.05]));
        parts.push(part(new THREE.BoxGeometry(0.16, 0.05, 0.16), C.steelLight, [px * 1.05, 0.02, pz * 1.05]));
      }
      // 中心反应台
      parts.push(part(new THREE.CylinderGeometry(0.16, 0.25, 0.36, 10), C.steelDark, [0, 0.36, 0]));
      parts.push(part(new THREE.CylinderGeometry(0.26, 0.17, 0.1, 10), C.steelLight, [0, 0.58, 0]));
      parts.push(part(new THREE.TorusGeometry(0.3, 0.025, 4, 16), C.lime, [0, 0.64, 0], [Math.PI / 2, 0, 0]));
      parts.push(part(new THREE.BoxGeometry(0.9, 0.03, 0.08), C.steel, [0, 0.03, 0.55], [0, 0, 0]));
      g.add(this.toon(mergeColored(parts), { thick: 1.05 }));

      // 悬浮能量核心 + 双层旋转环
      const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.24, 0), this.glowMat(C.lime, 0.95));
      core.position.y = 0.95;
      g.add(core);
      this.heroCore = core;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.022, 4, 24), this.glowMat(C.orange, 0.85));
      ring.position.y = 0.95;
      ring.rotation.x = Math.PI / 2;
      g.add(ring);
      this.heroRing = ring;

      // 能量柱火焰（复用篝火数组：橙 / 酸橙 / 亮芯）
      const defs: Array<[number, number, number, number, number]> = [
        [C.orange, 0.26, 0.95, 0.62, 0.8],
        [C.lime, 0.19, 0.72, 0.66, 0.86],
        [0xfff6c8, 0.1, 0.42, 0.7, 0.9],
      ];
      defs.forEach(([color, r, h, y, op], i) => {
        const geo = new THREE.ConeGeometry(r, h, 4);
        geo.translate(0, h * 0.5, 0);
        const f = new THREE.Mesh(geo, this.glowMat(color, op));
        f.position.y = y;
        f.rotation.y = i * 0.7;
        f.userData.baseH = h;
        f.userData.baseY = y;
        g.add(f);
        this.flames.push(f);
      });

      g.add(this.glowSprite(C.lime, 3.2, 0.36));
      const warm = this.glowSprite(C.orange, 2.4, 0.34);
      warm.position.y = 0.45;
      g.add(warm);

      // 浮动火星：酸橙 + 橙
      const n = 28;
      const pos = new Float32Array(n * 3);
      const data: typeof this.emberData = [];
      for (let i = 0; i < n; i++) {
        const a = rand() * Math.PI * 2;
        const rr = 0.18 + rand() * 0.5;
        const e = { x: Math.cos(a) * rr, z: Math.sin(a) * rr, y: 0.3 + rand() * 1.3, v: 0.12 + rand() * 0.18, ph: rand() * 6 };
        data.push(e);
        pos[i * 3] = e.x;
        pos[i * 3 + 1] = e.y;
        pos[i * 3 + 2] = e.z;
      }
      const eg = new THREE.BufferGeometry();
      eg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      this.embers = new THREE.Points(
        eg,
        new THREE.PointsMaterial({
          color: C.lime,
          size: 0.08,
          map: makeStarTexture(),
          transparent: true,
          opacity: 0.9,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          fog: false,
        })
      );
      g.add(this.embers);
      this.emberData = data;

      this.fireLight = new THREE.PointLight(0xd8ff96, this.look.fireBase, 14, 1.8);
      this.fireLight.position.set(0, 1.05, 0);
      g.add(this.fireLight);
      this.finishSpot('fire', g);
    }

    // —— 2. 值班工程师（原露营者） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [];
      // 靴子 + 工装裤
      for (const sx of [-0.14, 0.14]) {
        parts.push(part(new THREE.BoxGeometry(0.17, 0.13, 0.28), C.steelDark, [sx, 0.07, 0.05]));
        parts.push(part(new THREE.BoxGeometry(0.15, 0.42, 0.17), C.panel2, [sx, 0.32, 0]));
        parts.push(part(new THREE.BoxGeometry(0.17, 0.08, 0.19), C.orange, [sx, 0.48, 0]));
      }
      // 工装上身 + 反光条 + 胸挂终端
      parts.push(part(new THREE.BoxGeometry(0.56, 0.54, 0.36), C.panel2, [0, 0.8, 0]));
      parts.push(part(new THREE.BoxGeometry(0.6, 0.09, 0.39), C.orange, [0, 0.63, 0]));
      parts.push(part(new THREE.BoxGeometry(0.3, 0.08, 0.4), C.paper, [0, 0.98, 0]));
      parts.push(part(new THREE.BoxGeometry(0.24, 0.16, 0.04), C.steelDark, [0.1, 0.8, 0.2]));
      // 肩甲与手臂（前伸拿平板）
      parts.push(part(new THREE.BoxGeometry(0.16, 0.2, 0.28), C.steel, [-0.36, 0.99, 0]));
      parts.push(part(new THREE.BoxGeometry(0.16, 0.2, 0.28), C.steel, [0.36, 0.99, 0]));
      parts.push(part(new THREE.CapsuleGeometry(0.085, 0.3, 4, 8), C.panel3, [-0.4, 0.76, 0.14], [0.75, 0, 0.2]));
      parts.push(part(new THREE.CapsuleGeometry(0.085, 0.3, 4, 8), C.panel3, [0.4, 0.76, 0.14], [0.75, 0, -0.2]));
      parts.push(part(new THREE.SphereGeometry(0.095, 10, 8), C.steelLight, [-0.4, 0.68, 0.34]));
      parts.push(part(new THREE.SphereGeometry(0.095, 10, 8), C.steelLight, [0.4, 0.68, 0.34]));
      // 手持平板
      parts.push(part(new THREE.BoxGeometry(0.42, 0.3, 0.045), C.steelDark, [0, 0.7, 0.42], [-0.35, 0, 0]));
      parts.push(part(new THREE.BoxGeometry(0.34, 0.22, 0.052), C.limeDim, [0, 0.7, 0.435], [-0.35, 0, 0]));
      g.add(this.toon(mergeColored(parts), { thick: 1.0 }));

      const body = new THREE.Group();
      body.add(g);
      // 工程头盔（深绿盔体 + 橙色顶脊 + 酸橙面罩）
      const head = new THREE.Group();
      head.position.set(0, 1.12, 0);
      const hp: Part[] = [
        part(new THREE.BoxGeometry(0.42, 0.36, 0.4), C.steelDark, [0, 0.14, 0]),
        part(new THREE.BoxGeometry(0.46, 0.1, 0.44), C.panel2, [0, 0.3, 0]),
        part(new THREE.BoxGeometry(0.08, 0.08, 0.46), C.orange, [0, 0.36, 0]),
        part(new THREE.BoxGeometry(0.1, 0.16, 0.12), C.orange, [-0.25, 0.14, 0]),
        part(new THREE.BoxGeometry(0.1, 0.16, 0.12), C.orange, [0.25, 0.14, 0]),
        part(new THREE.CylinderGeometry(0.015, 0.015, 0.34, 6), C.steelLight, [0.18, 0.52, -0.05]),
      ];
      head.add(this.toon(mergeColored(hp), { thick: 0.95 }));
      const visor = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.095, 0.04), this.glowMat(C.lime, 0.96));
      visor.position.set(0, 0.16, 0.21);
      head.add(visor);
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), this.glowMat(C.orange, 0.95));
      beacon.position.set(0.18, 0.7, -0.05);
      head.add(beacon);
      body.add(head);
      this.camperBody = body;
      this.camperHead = head;
      g.add(body);
      this.finishSpot('camper', g);
    }

    // —— 3. 四足巡检机（原柴犬） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [];
      parts.push(part(new THREE.BoxGeometry(0.56, 0.22, 0.34), C.panel2, [0, 0.38, 0]));
      parts.push(part(new THREE.BoxGeometry(0.58, 0.07, 0.36), C.orange, [0, 0.42, 0]));
      parts.push(part(new THREE.BoxGeometry(0.2, 0.05, 0.26), C.steelDark, [-0.1, 0.51, 0]));
      // 四条机械腿
      for (const sx of [-0.19, 0.19]) {
        for (const sz of [-0.14, 0.16]) {
          parts.push(part(new THREE.CylinderGeometry(0.03, 0.035, 0.27, 6), C.steelDark, [sx, 0.22, sz], [sz > 0 ? 0.22 : -0.22, 0, 0]));
          parts.push(part(new THREE.BoxGeometry(0.1, 0.06, 0.14), C.steelLight, [sx, 0.06, sz + (sz > 0 ? 0.05 : -0.03)]));
          parts.push(part(new THREE.SphereGeometry(0.045, 8, 6), C.orange, [sx, 0.3, sz]));
        }
      }
      // 头部传感器 + 耳状天线
      parts.push(part(new THREE.BoxGeometry(0.3, 0.22, 0.24), C.steelDark, [0, 0.46, 0.25]));
      parts.push(part(new THREE.BoxGeometry(0.32, 0.06, 0.25), C.limeDim, [0, 0.55, 0.25]));
      parts.push(part(new THREE.ConeGeometry(0.05, 0.16, 4), C.orange, [-0.12, 0.62, 0.2], [0, 0, 0.2]));
      parts.push(part(new THREE.ConeGeometry(0.05, 0.16, 4), C.orange, [0.12, 0.62, 0.2], [0, 0, -0.2]));
      g.add(this.toon(mergeColored(parts), { thick: 0.95 }));
      // 酸橙电子眼
      for (const sx of [-0.075, 0.075]) {
        const eye = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.045, 0.02), this.glowMat(C.lime));
        eye.position.set(sx, 0.47, 0.375);
        g.add(eye);
      }
      // 尾部天线（复用狗尾摆动）
      const tail = new THREE.Group();
      tail.position.set(0, 0.44, -0.18);
      const tp: Part[] = [
        part(new THREE.CylinderGeometry(0.018, 0.024, 0.36, 6), C.steelLight, [0, 0.17, -0.04], [-0.35, 0, 0]),
        part(new THREE.SphereGeometry(0.05, 8, 6), C.orange, [0, 0.34, -0.1]),
      ];
      tail.add(this.toon(mergeColored(tp), { thick: 0.8 }));
      g.add(tail);
      this.dogTail = tail;
      this.finishSpot('dog', g);
    }

    // —— 4. 传感器猫单元（原猫） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [];
      parts.push(part(new THREE.BoxGeometry(0.34, 0.2, 0.42), C.panel2, [0, 0.16, 0]));
      parts.push(part(new THREE.BoxGeometry(0.36, 0.05, 0.44), C.limeDim, [0, 0.24, 0]));
      parts.push(part(new THREE.BoxGeometry(0.3, 0.22, 0.26), C.steelDark, [0, 0.38, 0.16]));
      // 三角耳
      parts.push(part(new THREE.ConeGeometry(0.085, 0.17, 4), C.steelDark, [-0.1, 0.54, 0.14], [0, 0.78, 0]));
      parts.push(part(new THREE.ConeGeometry(0.085, 0.17, 4), C.steelDark, [0.1, 0.54, 0.14], [0, 0.78, 0]));
      parts.push(part(new THREE.ConeGeometry(0.045, 0.1, 4), C.orange, [-0.1, 0.54, 0.165], [0, 0.78, 0]));
      parts.push(part(new THREE.ConeGeometry(0.045, 0.1, 4), C.orange, [0.1, 0.54, 0.165], [0, 0.78, 0]));
      // 前爪
      parts.push(part(new THREE.BoxGeometry(0.1, 0.08, 0.16), C.steelLight, [-0.1, 0.04, 0.2]));
      parts.push(part(new THREE.BoxGeometry(0.1, 0.08, 0.16), C.steelLight, [0.1, 0.04, 0.2]));
      g.add(this.toon(mergeColored(parts), { thick: 0.95 }));
      // 酸橙电子眼
      for (const sx of [-0.07, 0.07]) {
        const eye = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.055, 0.02), this.glowMat(C.lime));
        eye.position.set(sx, 0.4, 0.295);
        g.add(eye);
      }
      const tail = new THREE.Group();
      tail.position.set(0, 0.18, -0.2);
      const tp: Part[] = [
        part(new THREE.CylinderGeometry(0.022, 0.028, 0.34, 6), C.steelLight, [0.08, 0.1, -0.1], [0.35, 0, -0.5]),
        part(new THREE.SphereGeometry(0.045, 8, 6), C.orange, [0.16, 0.24, -0.16]),
      ];
      tail.add(this.toon(mergeColored(tp), { thick: 0.8 }));
      g.add(tail);
      this.catTail = tail;
      this.finishSpot('cat', g);
    }

    // —— 5. 档案终端舱（原帐篷） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [];
      // 基座 + 主体
      parts.push(part(new THREE.BoxGeometry(2.18, 0.18, 2.46), C.steelDark, [0, 0.09, 0]));
      parts.push(part(new THREE.BoxGeometry(1.96, 0.88, 2.24), C.panel2, [0, 0.62, 0]));
      parts.push(part(new THREE.BoxGeometry(2.0, 0.1, 2.28), C.orangeDim, [0, 1.02, 0]));
      // 四角立柱 + 屋顶板
      for (const sx of [-0.95, 0.95]) {
        for (const sz of [-1.1, 1.1]) {
          parts.push(part(new THREE.BoxGeometry(0.1, 1.05, 0.1), C.steel, [sx, 0.75, sz]));
        }
      }
      parts.push(part(new THREE.BoxGeometry(2.25, 0.1, 2.56), C.steelDark, [0, 1.28, 0], [0.06, 0, 0]));
      parts.push(part(new THREE.BoxGeometry(1.92, 0.06, 2.24), C.panel3, [0, 1.34, 0], [0.06, 0, 0]));
      // 屋顶设备箱 + 通风扇
      parts.push(part(new THREE.BoxGeometry(0.7, 0.22, 0.55), C.panel2, [-0.42, 1.5, -0.35]));
      parts.push(part(new THREE.BoxGeometry(0.74, 0.04, 0.6), C.limeDim, [-0.42, 1.63, -0.35]));
      parts.push(part(new THREE.CylinderGeometry(0.17, 0.2, 0.22, 8), C.steelDark, [0.48, 1.48, -0.45]));
      // 门框 + 舱门
      parts.push(part(new THREE.BoxGeometry(0.78, 0.96, 0.1), C.steelDark, [0, 0.64, 1.14]));
      parts.push(part(new THREE.BoxGeometry(0.62, 0.82, 0.06), C.panel, [0, 0.62, 1.18]));
      // 侧面管线 / 格栅
      for (let i = 0; i < 3; i++) {
        parts.push(part(new THREE.BoxGeometry(0.06, 0.05, 0.9), C.steelLight, [-1.01, 0.42 + i * 0.16, -0.1]));
      }
      parts.push(part(new THREE.CylinderGeometry(0.045, 0.045, 1.7, 6), C.steel, [0.99, 0.55, 0.3], [Math.PI / 2, 0, 0]));
      // 底部危险警示条
      for (const sx of [-0.7, 0, 0.7]) {
        parts.push(part(new THREE.BoxGeometry(0.26, 0.08, 0.03), C.orange, [sx, 0.13, 1.23]));
      }
      // 屋顶天线杆 + 横臂
      parts.push(part(new THREE.CylinderGeometry(0.022, 0.028, 1.15, 6), C.steelLight, [0.72, 1.85, -0.55]));
      parts.push(part(new THREE.BoxGeometry(0.38, 0.04, 0.04), C.steelLight, [0.72, 2.2, -0.55]));
      parts.push(part(new THREE.BoxGeometry(0.28, 0.04, 0.04), C.steelLight, [0.72, 2.05, -0.55]));
      g.add(this.toon(mergeColored(parts), { thick: 1.08 }));

      // 舱门发光窗 + 门楣灯条
      const hatch = new THREE.Mesh(new THREE.PlaneGeometry(0.44, 0.56), this.glowMat(C.glowWarm, 0.95));
      hatch.position.set(0, 0.63, 1.215);
      g.add(hatch);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.045, 0.03), this.glowMat(C.lime));
      bar.position.set(0, 1.065, 1.16);
      g.add(bar);
      const sideWin = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.26), this.glowMat(C.glowLime, 0.9));
      sideWin.position.set(-1.006, 0.78, -0.35);
      sideWin.rotation.y = -Math.PI / 2;
      g.add(sideWin);
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), this.glowMat(C.orange));
      beacon.position.set(0.72, 2.45, -0.55);
      g.add(beacon);
      const halo = this.glowSprite(C.orange, 2.2, 0.28);
      halo.position.set(0.72, 2.45, -0.55);
      g.add(halo);
      const doorHalo = this.glowSprite(C.glowWarm, 2.0, 0.24);
      doorHalo.position.set(0, 0.75, 1.2);
      g.add(doorHalo);
      this.finishSpot('tent', g);
    }

    // —— 6. 履带工程车（原露营车） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [];
      // 两侧履带
      for (const sz of [-0.64, 0.64]) {
        parts.push(part(new THREE.BoxGeometry(2.55, 0.32, 0.3), C.steelDark, [0, 0.25, sz]));
        for (const sx of [-1.05, 1.08]) {
          parts.push(part(new THREE.CylinderGeometry(0.19, 0.19, 0.32, 10), C.steel, [sx, 0.25, sz], [Math.PI / 2, 0, 0]));
          parts.push(part(new THREE.CylinderGeometry(0.07, 0.07, 0.34, 8), C.orange, [sx, 0.25, sz], [Math.PI / 2, 0, 0]));
        }
        for (let k = 0; k < 4; k++) {
          parts.push(part(new THREE.CylinderGeometry(0.11, 0.11, 0.33, 8), C.steelDark, [-0.62 + k * 0.42, 0.2, sz], [Math.PI / 2, 0, 0]));
        }
      }
      // 车体 + 橙色腰线
      parts.push(part(new THREE.BoxGeometry(2.9, 0.56, 1.32), C.panel2, [0, 0.82, 0]));
      parts.push(part(new THREE.BoxGeometry(2.94, 0.1, 1.35), C.orange, [-0.02, 0.62, 0]));
      // 驾驶舱 + 前引擎舱
      parts.push(part(new THREE.BoxGeometry(1.15, 0.62, 1.22), C.panel3, [-0.68, 1.36, 0]));
      parts.push(part(new THREE.BoxGeometry(0.92, 0.4, 1.12), C.steelDark, [1.02, 1.12, 0]));
      parts.push(part(new THREE.BoxGeometry(0.7, 0.06, 1.18), C.limeDim, [-0.68, 1.69, 0]));
      // 前保险杠 + 危险条 + 车灯
      parts.push(part(new THREE.BoxGeometry(0.18, 0.26, 1.42), C.steel, [1.62, 0.72, 0]));
      for (const sz of [-0.42, 0.42]) {
        parts.push(part(new THREE.BoxGeometry(0.04, 0.1, 0.3), C.orange, [1.72, 0.72, sz]));
      }
      // 车顶货架 + 货箱 + 管线
      parts.push(part(new THREE.BoxGeometry(1.7, 0.07, 0.9), C.steelDark, [-0.3, 1.78, 0]));
      parts.push(part(new THREE.BoxGeometry(0.5, 0.34, 0.62), C.panel2, [-0.7, 1.98, 0]));
      parts.push(part(new THREE.BoxGeometry(0.54, 0.05, 0.66), C.lime, [-0.7, 2.16, 0]));
      parts.push(part(new THREE.CylinderGeometry(0.08, 0.08, 0.9, 8), C.orange, [0.05, 1.94, 0], [0, 0, Math.PI / 2]));
      parts.push(part(new THREE.CylinderGeometry(0.028, 0.03, 0.75, 6), C.steelLight, [0.1, 2.15, -0.32]));
      // 侧面展开的太阳能/信号板
      parts.push(part(new THREE.BoxGeometry(1.8, 0.05, 0.86), C.steelDark, [-0.3, 1.5, 1.26], [0.95, 0, 0]));
      for (let k = 0; k < 4; k++) {
        parts.push(part(new THREE.BoxGeometry(0.36, 0.03, 0.7), C.panel3, [-0.9 + k * 0.4, 1.53, 1.26], [0.95, 0, 0]));
      }
      parts.push(part(new THREE.CylinderGeometry(0.025, 0.025, 0.78, 6), C.steelLight, [-1.1, 1.16, 1.22], [0.25, 0, 0]));
      parts.push(part(new THREE.CylinderGeometry(0.025, 0.025, 0.78, 6), C.steelLight, [0.5, 1.16, 1.22], [0.25, 0, 0]));
      g.add(this.toon(mergeColored(parts), { thick: 1.08 }));

      // 车窗发光（暖琥珀 + 酸橙仪表）
      const win1 = new THREE.Mesh(new THREE.PlaneGeometry(0.78, 0.3), this.glowMat(C.glowLime, 0.9));
      win1.position.set(-0.68, 1.42, 0.615);
      g.add(win1);
      const win2 = win1.clone();
      win2.position.z = -0.615;
      win2.rotation.y = Math.PI;
      g.add(win2);
      const wind = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 0.3), this.glowMat(C.glowWarm, 0.92));
      wind.position.set(-0.095, 1.44, 0);
      wind.rotation.y = Math.PI / 2;
      g.add(wind);
      // 前灯
      for (const sz of [-0.42, 0.42]) {
        const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.16, 0.2), this.glowMat(C.glowWarm));
        lamp.position.set(1.73, 1.02, sz);
        g.add(lamp);
      }
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), this.glowMat(C.orange));
      beacon.position.set(0.1, 2.56, -0.32);
      g.add(beacon);
      const halo = this.glowSprite(C.glowLime, 2.6, 0.22);
      halo.position.set(-0.4, 1.5, 0.6);
      g.add(halo);
      this.finishSpot('van', g);
    }

    // —— 7. 中继通讯塔 / 数据大幕（原幕布） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [];
      // 两侧桁架塔腿 + 横撑
      for (const sx of [-1.35, 1.35]) {
        parts.push(part(new THREE.BoxGeometry(0.14, 2.5, 0.14), C.steel, [sx, 1.25, 0]));
        parts.push(part(new THREE.BoxGeometry(0.42, 0.16, 0.56), C.steelDark, [sx, 0.08, 0]));
        for (const y of [0.55, 1.15, 1.75]) {
          parts.push(part(new THREE.BoxGeometry(0.3, 0.05, 0.06), C.steelLight, [sx, y, 0]));
        }
        parts.push(part(new THREE.BoxGeometry(0.08, 2.1, 0.08), C.steelDark, [sx, 1.2, -0.25], [0.22, 0, 0]));
      }
      // 顶部横梁 + 桁架斜撑
      parts.push(part(new THREE.BoxGeometry(3.05, 0.14, 0.16), C.steelDark, [0, 2.46, 0]));
      parts.push(part(new THREE.BoxGeometry(2.6, 0.08, 0.1), C.steelLight, [0, 2.32, 0]));
      for (const sx of [-0.66, 0.66]) {
        parts.push(part(new THREE.BoxGeometry(0.08, 0.9, 0.08), C.steel, [sx, 2.2, -0.22], [0, 0, sx > 0 ? 0.55 : -0.55]));
      }
      // 屏幕边框
      parts.push(part(new THREE.BoxGeometry(2.78, 1.78, 0.1), C.steelDark, [0, 1.42, 0.02]));
      parts.push(part(new THREE.BoxGeometry(2.86, 0.1, 0.14), C.orange, [0, 2.26, 0.02]));
      // 底部设备箱 + 电缆
      parts.push(part(new THREE.BoxGeometry(0.8, 0.36, 0.46), C.panel2, [-0.65, 0.2, 0.1]));
      parts.push(part(new THREE.BoxGeometry(0.84, 0.08, 0.5), C.limeDim, [-0.65, 0.37, 0.1]));
      parts.push(part(new THREE.BoxGeometry(0.46, 0.24, 0.38), C.steel, [0.75, 0.14, 0.08]));
      parts.push(part(new THREE.TorusGeometry(0.34, 0.028, 4, 12, Math.PI), C.steelDark, [1.35, 2.15, 0.1], [0, Math.PI / 2, 0]));
      // 天线 + 警示灯座
      parts.push(part(new THREE.CylinderGeometry(0.02, 0.028, 0.55, 6), C.steelLight, [-0.98, 2.72, 0]));
      parts.push(part(new THREE.BoxGeometry(0.07, 0.2, 0.07), C.orange, [1.08, 2.56, 0]));
      parts.push(part(new THREE.BoxGeometry(0.07, 0.2, 0.07), C.orange, [-1.08, 2.56, 0]));
      g.add(this.toon(mergeColored(parts), { thick: 1.05 }));

      const tex = makeTerminalScreenTexture(512, 288, 'rhine');
      tex.wrapS = THREE.RepeatWrapping;
      this.screenMat = new THREE.MeshBasicMaterial({ map: tex, fog: false });
      const scr = new THREE.Mesh(new THREE.PlaneGeometry(2.58, 1.58), this.screenMat);
      scr.position.set(0, 1.42, 0.085);
      g.add(scr);
      // 顶部警示灯
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), this.glowMat(C.orange));
      beacon.position.set(-0.98, 3.02, 0);
      g.add(beacon);
      const beacon2 = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), this.glowMat(C.lime));
      beacon2.position.set(0, 2.58, 0.12);
      g.add(beacon2);
      const halo = this.glowSprite(C.glowLime, 3.4, 0.22);
      halo.position.set(0, 1.42, 0.3);
      g.add(halo);
      this.finishSpot('screen', g);
    }

    // —— 8. 光学观测阵（原望远镜） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [];
      // 重型三脚架
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + Math.PI / 6;
        parts.push(
          part(
            new THREE.CylinderGeometry(0.045, 0.055, 1.05, 6),
            C.steelDark,
            [Math.cos(a) * 0.25, 0.48, Math.sin(a) * 0.25],
            [Math.sin(a) * 0.36, 0, -Math.cos(a) * 0.36]
          )
        );
        parts.push(part(new THREE.BoxGeometry(0.14, 0.06, 0.14), C.steelLight, [Math.cos(a) * 0.4, 0.03, Math.sin(a) * 0.4]));
      }
      parts.push(part(new THREE.CylinderGeometry(0.14, 0.17, 0.2, 10), C.steel, [0, 0.98, 0]));
      parts.push(part(new THREE.BoxGeometry(0.34, 0.26, 0.32), C.panel2, [0, 1.15, 0]));
      parts.push(part(new THREE.BoxGeometry(0.38, 0.06, 0.36), C.orange, [0, 1.31, 0]));
      // 抛物面天线（大碗）+ 馈源杆
      parts.push(
        part(
          new THREE.CylinderGeometry(0.56, 0.12, 0.52, 18, 1, true),
          C.panel2,
          [0, 1.68, -0.05],
          [-0.95, 0, 0]
        )
      );
      parts.push(
        part(
          new THREE.TorusGeometry(0.56, 0.035, 6, 20),
          C.orange,
          [0, 1.86, 0.16],
          [-0.95 + Math.PI / 2, 0, 0]
        )
      );
      parts.push(
        part(new THREE.CylinderGeometry(0.03, 0.03, 0.55, 6), C.steelLight, [0, 2.05, 0.42], [-0.95, 0, 0])
      );
      parts.push(part(new THREE.BoxGeometry(0.32, 0.06, 0.34), C.steelDark, [0.24, 1.5, 0.05], [0, 0, -0.3]));
      // 侧边数据盒 + 线缆
      parts.push(part(new THREE.BoxGeometry(0.24, 0.18, 0.16), C.steel, [-0.28, 1.05, 0.12]));
      parts.push(part(new THREE.CylinderGeometry(0.02, 0.02, 0.8, 6), C.orange, [0.24, 0.7, 0.15], [0.2, 0, 0.3]));
      g.add(this.toon(mergeColored(parts), { thick: 1.0 }));

      // 馈源接收器发光
      const lens = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 10), this.glowMat(C.glowLime, 0.95));
      lens.position.set(0, 2.12, 0.48);
      g.add(lens);
      const halo = this.glowSprite(C.lime, 2.0, 0.26);
      halo.position.set(0, 2.12, 0.48);
      g.add(halo);
      this.finishSpot('telescope', g);
    }

    // —— 9. 控制台终端（原掌机） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [];
      parts.push(part(new THREE.BoxGeometry(0.98, 0.6, 0.58), C.steelDark, [0, 0.3, 0]));
      parts.push(part(new THREE.BoxGeometry(1.04, 0.1, 0.64), C.panel2, [0, 0.65, 0], [0.12, 0, 0]));
      parts.push(part(new THREE.BoxGeometry(0.92, 0.06, 0.05), C.orange, [0, 0.46, 0.29]));
      parts.push(part(new THREE.BoxGeometry(0.92, 0.04, 0.05), C.limeDim, [0, 0.36, 0.29]));
      // 竖立显示器边框 + 支架
      parts.push(part(new THREE.BoxGeometry(0.88, 0.56, 0.06), C.panel3, [0, 1.05, -0.12], [-0.1, 0, 0]));
      parts.push(part(new THREE.BoxGeometry(0.14, 0.3, 0.14), C.steel, [0, 0.78, -0.12]));
      // 键盘区按键
      for (let r = 0; r < 2; r++) {
        for (let c = 0; c < 6; c++) {
          parts.push(
            part(
              new THREE.BoxGeometry(0.1, 0.035, 0.08),
              (r + c) % 4 === 0 ? C.orange : (r + c) % 4 === 1 ? C.lime : C.steelLight,
              [-0.35 + c * 0.14, 0.73 - r * 0.02, 0.14 + r * 0.13],
              [0.12, 0, 0]
            )
          );
        }
      }
      // 侧边天线 / 线缆 / 磁盘盒
      parts.push(part(new THREE.CylinderGeometry(0.018, 0.022, 0.55, 6), C.steelLight, [-0.44, 0.9, -0.2]));
      parts.push(part(new THREE.CylinderGeometry(0.02, 0.02, 0.6, 6), C.orange, [0.45, 0.38, 0.16], [0.4, 0, 0.3]));
      parts.push(part(new THREE.BoxGeometry(0.2, 0.08, 0.15), C.steel, [0.38, 0.05, 0.28]));
      g.add(this.toon(mergeColored(parts), { thick: 1.0 }));

      const tex = makeTerminalScreenTexture(256, 160, 'rhine');
      const scr = new THREE.Mesh(
        new THREE.PlaneGeometry(0.74, 0.42),
        new THREE.MeshBasicMaterial({ map: tex, fog: false })
      );
      scr.position.set(0, 1.05, -0.075);
      scr.rotation.x = -0.1;
      g.add(scr);
      const halo = this.glowSprite(C.glowLime, 1.8, 0.28);
      halo.position.set(0, 1.05, 0.02);
      g.add(halo);
      this.finishSpot('console', g);
    }

    // —— 10. 样本补给箱堆（原补给箱） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [];
      // 主箱
      parts.push(part(new THREE.BoxGeometry(1.05, 0.58, 0.7), C.panel2, [0, 0.29, 0]));
      parts.push(part(new THREE.BoxGeometry(1.09, 0.1, 0.74), C.steelDark, [0, 0.6, 0]));
      parts.push(part(new THREE.BoxGeometry(0.34, 0.2, 0.025), C.paper, [0, 0.35, 0.36]));
      parts.push(part(new THREE.BoxGeometry(0.06, 0.58, 0.72), C.orange, [-0.42, 0.29, 0]));
      parts.push(part(new THREE.BoxGeometry(0.06, 0.58, 0.72), C.steel, [0.42, 0.29, 0]));
      // 小箱（叠放）
      parts.push(part(new THREE.BoxGeometry(0.56, 0.34, 0.48), C.steelDark, [-0.14, 0.84, -0.02], [0, 0.18, 0]));
      parts.push(part(new THREE.BoxGeometry(0.6, 0.07, 0.52), C.limeDim, [-0.14, 1.03, -0.02], [0, 0.18, 0]));
      parts.push(part(new THREE.BoxGeometry(0.22, 0.1, 0.025), C.orange, [-0.14, 0.83, 0.24], [0, 0.18, 0]));
      // 样本罐 / 燃料桶
      parts.push(part(new THREE.CylinderGeometry(0.17, 0.17, 0.52, 12), C.steel, [0.64, 0.3, 0.1]));
      parts.push(part(new THREE.CylinderGeometry(0.18, 0.18, 0.07, 12), C.orange, [0.64, 0.56, 0.1]));
      parts.push(part(new THREE.CylinderGeometry(0.19, 0.19, 0.03, 12), C.steelDark, [0.64, 0.3, 0.1]));
      parts.push(part(new THREE.CylinderGeometry(0.1, 0.1, 0.44, 10), C.paper, [-0.7, 0.23, 0.14]));
      parts.push(part(new THREE.CylinderGeometry(0.105, 0.105, 0.06, 10), C.orange, [-0.7, 0.33, 0.14]));
      parts.push(part(new THREE.CylinderGeometry(0.105, 0.105, 0.06, 10), C.orange, [-0.7, 0.14, 0.14]));
      // 取样管架
      parts.push(part(new THREE.BoxGeometry(0.42, 0.05, 0.2), C.steelDark, [0.26, 0.04, 0.36]));
      for (let i = 0; i < 3; i++) {
        parts.push(part(new THREE.CylinderGeometry(0.035, 0.035, 0.3, 6), C.glass, [0.14 + i * 0.12, 0.19, 0.36]));
      }
      g.add(this.toon(mergeColored(parts), { thick: 1.0 }));

      const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.12, 8), this.glowMat(C.orange));
      lamp.position.set(0.64, 0.63, 0.1);
      g.add(lamp);
      const tubeGlow = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.04, 0.04), this.glowMat(C.lime, 0.9));
      tubeGlow.position.set(0.26, 0.25, 0.36);
      g.add(tubeGlow);
      const halo = this.glowSprite(C.orange, 1.5, 0.3);
      halo.position.set(0.64, 0.68, 0.1);
      g.add(halo);
      this.finishSpot('crate', g);
    }
  }
/** 莱茵装饰：玄武岩、钢架灌木、酸橙/橙数据晶体、环形中继桩与远处塔架。 */
  private buildDecorRhine() {
    const C = RH;
    const rand = makeRng(9271);
    const parts: Part[] = [];
    const crystals: Part[] = [];
    const surf = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const n = new THREE.Vector3();
    const pos = new THREE.Vector3();
    const one = new THREE.Vector3(1, 1, 1);

    const onSurface = (p: Part, x: number, z: number, yaw: number) => {
      const y = this.groundY(x, z);
      n.set(x, y, z).normalize();
      pos.set(x, y, z);
      q.setFromUnitVectors(UP, n).multiply(new THREE.Quaternion().setFromAxisAngle(UP, yaw));
      surf.compose(pos, q, one);
      p.matrix.premultiply(surf);
      return p;
    };
    const surfPoint = (x: number, z: number, h: number) => {
      const y = this.groundY(x, z);
      const nn = new THREE.Vector3(x, y, z).normalize();
      return new THREE.Vector3(x, y, z).addScaledVector(nn, h);
    };

    // 周围散落：玄武岩 / 钢架草 / 发光数据晶
    for (let i = 0; i < 54; i++) {
      const a = rand() * Math.PI * 2;
      const r = 7.8 + rand() * 8.5;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const kind = rand();
      const yaw = rand() * Math.PI * 2;
      if (kind < 0.36) {
        const s = 0.25 + rand() * 0.55;
        parts.push(
          onSurface(
            part(
              new THREE.DodecahedronGeometry(s, 0),
              rand() < 0.5 ? C.rock : rand() < 0.5 ? C.rockDark : C.steelDark,
              [0, s * 0.32, 0],
              [rand() * 3, rand() * 3, rand() * 3],
              [1, 0.68, 1]
            ),
            x,
            z,
            yaw
          )
        );
      } else if (kind < 0.68) {
        // 硬边工业灌木：几根直立细棱柱
        for (let k = 0; k < 3; k++) {
          parts.push(
            onSurface(
              part(
                new THREE.BoxGeometry(0.05, 0.3 + rand() * 0.26, 0.05),
                rand() < 0.5 ? C.limeDim : C.panel3,
                [(rand() - 0.5) * 0.28, 0.18, (rand() - 0.5) * 0.28],
                [(rand() - 0.5) * 0.45, yaw, (rand() - 0.5) * 0.45]
              ),
              x,
              z,
              yaw
            )
          );
        }
      } else {
        const h = 0.45 + rand() * 0.65;
        crystals.push(
          onSurface(
            part(
              new THREE.OctahedronGeometry(0.15, 0),
              rand() < 0.45 ? C.lime : rand() < 0.5 ? C.orange : C.glowWarm,
              [0, h * 0.5, 0],
              [0, rand() * 3, 0],
              [0.75, h / 0.3, 0.75]
            ),
            x,
            z,
            yaw
          )
        );
      }
    }

    // 中央营地外圈：低矮管线
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + 0.22;
      const r = 5.6 + (i % 2) * 0.22;
      parts.push(
        onSurface(
          part(
            new THREE.BoxGeometry(1.0, 0.06, 0.08),
            i % 2 ? C.steelDark : C.steel,
            [0, 0.04, 0],
            [0, 0, 0]
          ),
          Math.cos(a) * r,
          Math.sin(a) * r,
          -a + Math.PI / 2
        )
      );
    }

    // 8 根环形中继桩（带警示顶灯）
    const lampColors = [C.orange, C.lime];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.15;
      const r = 7.25;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      parts.push(
        onSurface(
          part(new THREE.BoxGeometry(0.11, 1.25, 0.11), C.steelDark, [0, 0.62, 0]),
          x,
          z,
          a
        )
      );
      parts.push(
        onSurface(
          part(new THREE.BoxGeometry(0.24, 0.08, 0.24), C.steel, [0, 1.27, 0]),
          x,
          z,
          a
        )
      );
      parts.push(
        onSurface(
          part(new THREE.BoxGeometry(0.05, 0.34, 0.34), C.orange, [0, 0.98, 0.1], [0, 0, 0.5]),
          x,
          z,
          a
        )
      );
      const lp = surfPoint(x, z, 1.36);
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.12), this.glowMat(lampColors[i % 2]));
      lamp.position.copy(lp);
      lamp.lookAt(lamp.position.clone().add(new THREE.Vector3(x, this.groundY(x, z), z).normalize()));
      this.scene.add(lamp);
      if (i % 2 === 0) {
        const halo = this.glowSprite(lampColors[i % 2], 1.3, 0.26);
        halo.position.copy(lp);
        this.scene.add(halo);
      }
    }

    // 远处工业塔架 / 储罐剪影
    const farDefs: Array<[number, number, number, number]> = [
      [9.2, 0.55, 3.4, C.steelDark],
      [10.4, 2.25, 2.9, C.panel2],
      [9.6, 3.75, 3.8, C.steelDark],
      [10.8, 5.15, 3.1, C.panel3],
    ];
    farDefs.forEach(([r, a, h, col], idx) => {
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      parts.push(onSurface(part(new THREE.CylinderGeometry(0.1, 0.24, h, 6), col, [0, h / 2, 0]), x, z, a));
      parts.push(onSurface(part(new THREE.BoxGeometry(0.9, 0.08, 0.1), col, [0, h * 0.78, 0], [0, 0, 0.16]), x, z, a));
      parts.push(onSurface(part(new THREE.BoxGeometry(0.6, 0.08, 0.1), col, [0, h * 0.62, 0], [0, 0, -0.18]), x, z, a));
      if (idx % 2 === 0) {
        parts.push(onSurface(part(new THREE.CylinderGeometry(0.35, 0.35, h * 0.45, 10), C.steel, [0.55, h * 0.22, 0.2]), x, z, a));
      }
      const lp = surfPoint(x, z, h + 0.08);
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), this.glowMat(idx % 2 ? C.lime : C.orange));
      beacon.position.copy(lp);
      this.scene.add(beacon);
      if (idx < 2) {
        const halo = this.glowSprite(idx % 2 ? C.lime : C.orange, 1.8, 0.22);
        halo.position.copy(lp);
        this.scene.add(halo);
      }
    });

    const deco = new THREE.Group();
    if (parts.length) deco.add(this.toon(mergeColored(parts), { thick: 0.9, castShadow: false }));
    if (crystals.length) {
      const mesh = new THREE.Mesh(
        mergeColored(crystals),
        new THREE.MeshBasicMaterial({ vertexColors: true, fog: false })
      );
      deco.add(mesh);
      for (let i = 0; i < crystals.length; i += 2) {
        const m = crystals[i].matrix.elements;
        const halo = this.glowSprite(i % 4 < 2 ? C.lime : C.orange, 1.4, 0.24);
        halo.position.set(m[12], m[13], m[14]);
        deco.add(halo);
      }
    }
    this.scene.add(deco);
  }
// ==================== 主题场景：奶油手账（软胶玩具风绘本营地） ====================

  /**
   * 奶油手账 3D 场景：
   * 奶油/珊瑚/薄荷绿/暖棕；所有建筑改成圆润绘本造型（钟形帐篷、面包车、布艺幕布、野餐篮），
   * 描边换成暖棕而非紫墨，光照更亮更柔，天空有柔边云朵。
   */
  private buildCampCozy() {
    const C = CO;
    const rand = makeRng(5213);

    // —— 1. 暖色篝火 + 棉花糖 + 搪瓷壶（原篝火位） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [];
      // 圆润鹅卵石圈
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        const r = 0.45 + rand() * 0.05;
        parts.push(
          part(
            new THREE.SphereGeometry(0.14 + rand() * 0.035, 10, 7),
            i % 2 ? C.stone : C.stoneLight,
            [Math.cos(a) * r, 0.075, Math.sin(a) * r],
            [0, rand() * 3, 0],
            [1, 0.72, 1]
          )
        );
      }
      // 圆木柴
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI;
        parts.push(
          part(new THREE.CylinderGeometry(0.07, 0.08, 0.6, 8), C.wood, [0, 0.12, 0], [Math.PI / 2, 0, a])
        );
      }
      // 两根烤棉花糖的小树枝
      for (const [sx, c1] of [
        [-0.36, C.paper],
        [0.34, C.pink],
      ] as Array<[number, number]>) {
        parts.push(part(new THREE.CylinderGeometry(0.014, 0.018, 0.72, 6), C.woodDark, [sx * 0.6, 0.36, 0.14], [0.3, 0, sx > 0 ? -0.75 : 0.75]));
        parts.push(part(new THREE.CylinderGeometry(0.07, 0.075, 0.12, 8), c1, [sx * 0.42, 0.54, 0.34], [0.3, 0, sx > 0 ? -0.75 : 0.75]));
      }
      // 搪瓷水壶（薄荷绿 + 奶油盖）
      parts.push(part(new THREE.CylinderGeometry(0.15, 0.17, 0.18, 12), C.teal, [-0.35, 0.2, -0.18]));
      parts.push(part(new THREE.CylinderGeometry(0.12, 0.12, 0.035, 12), C.cream, [-0.35, 0.3, -0.18]));
      parts.push(part(new THREE.CylinderGeometry(0.03, 0.035, 0.16, 6), C.tealDark, [-0.22, 0.26, -0.18], [0, 0, -0.9]));
      parts.push(part(new THREE.SphereGeometry(0.035, 8, 6), C.gold, [-0.35, 0.34, -0.18]));
      parts.push(part(new THREE.TorusGeometry(0.1, 0.018, 5, 12, Math.PI), C.woodDark, [-0.35, 0.31, -0.18], [0, 0, 0]));
      g.add(this.toon(mergeColored(parts), { thick: 1.05 }));

      // 火焰
      const defs: Array<[number, number, number, number, number]> = [
        [C.coral, 0.3, 0.78, 0.2, 0.92],
        [C.fire, 0.22, 0.62, 0.22, 0.96],
        [C.core, 0.12, 0.4, 0.24, 1],
      ];
      defs.forEach(([color, r, h, y, op], i) => {
        const geo = new THREE.ConeGeometry(r, h, 10);
        geo.translate(0, h * 0.5, 0);
        const f = new THREE.Mesh(geo, this.glowMat(color, op));
        f.position.y = y;
        f.rotation.y = i;
        f.userData.baseH = h;
        f.userData.baseY = y;
        g.add(f);
        this.flames.push(f);
      });
      g.add(this.glowSprite(C.fire, 1.5, 0.12));

      const n = 24;
      const pos = new Float32Array(n * 3);
      const data: typeof this.emberData = [];
      for (let i = 0; i < n; i++) {
        const a = rand() * Math.PI * 2;
        const rr = 0.12 + rand() * 0.35;
        const e = { x: Math.cos(a) * rr, z: Math.sin(a) * rr, y: 0.3 + rand() * 1.2, v: 0.1 + rand() * 0.15, ph: rand() * 6 };
        data.push(e);
        pos[i * 3] = e.x;
        pos[i * 3 + 1] = e.y;
        pos[i * 3 + 2] = e.z;
      }
      const eg = new THREE.BufferGeometry();
      eg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      this.embers = new THREE.Points(
        eg,
        new THREE.PointsMaterial({
          color: this.look.ember,
          size: 0.075,
          map: makeStarTexture(),
          transparent: true,
          opacity: 0.9,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          fog: false,
        })
      );
      g.add(this.embers);
      this.emberData = data;

      this.fireLight = new THREE.PointLight(0xffb060, this.look.fireBase, 14, 1.8);
      this.fireLight.position.set(0, 0.8, 0);
      g.add(this.fireLight);
      this.finishSpot('fire', g);
    }

    // —— 2. 篝火旁看手账的女孩（原露营者） ——
    {
      const g = new THREE.Group();
      // 坐着的圆木
      const logParts: Part[] = [
        part(new THREE.CylinderGeometry(0.22, 0.24, 1.25, 12), C.wood, [0, 0.2, -0.06], [0, 0, Math.PI / 2]),
        part(new THREE.CylinderGeometry(0.225, 0.225, 0.04, 12), C.cream2, [-0.63, 0.2, -0.06], [0, 0, Math.PI / 2]),
        part(new THREE.CylinderGeometry(0.225, 0.225, 0.04, 12), C.cream2, [0.63, 0.2, -0.06], [0, 0, Math.PI / 2]),
      ];
      g.add(this.toon(mergeColored(logParts), { thick: 1.05 }));

      const body = new THREE.Group();
      const parts: Part[] = [];
      // 坐姿腿 + 小鞋
      for (const sx of [-0.15, 0.15]) {
        parts.push(part(new THREE.CapsuleGeometry(0.1, 0.26, 4, 8), C.tealDark, [sx, 0.12, 0.3], [1.2, 0, 0]));
        parts.push(part(new THREE.SphereGeometry(0.105, 10, 8), C.brown, [sx, 0.08, 0.52], [0, 0, 0], [1, 0.8, 1.25]));
      }
      // 薄荷背带裤 + 奶油上衣
      parts.push(part(new THREE.CapsuleGeometry(0.27, 0.32, 6, 12), C.cloth, [0, 0.48, 0]));
      parts.push(part(new THREE.BoxGeometry(0.34, 0.3, 0.06), C.cream, [0, 0.46, 0.255]));
      parts.push(part(new THREE.BoxGeometry(0.07, 0.3, 0.05), C.teal, [-0.13, 0.62, 0.24], [0, 0, -0.12]));
      parts.push(part(new THREE.BoxGeometry(0.07, 0.3, 0.05), C.teal, [0.13, 0.62, 0.24], [0, 0, 0.12]));
      parts.push(part(new THREE.SphereGeometry(0.03, 6, 5), C.gold, [-0.1, 0.55, 0.29]));
      parts.push(part(new THREE.SphereGeometry(0.03, 6, 5), C.gold, [0.1, 0.55, 0.29]));
      // 珊瑚围巾
      parts.push(part(new THREE.TorusGeometry(0.21, 0.055, 8, 16), C.coral, [0, 0.76, 0], [Math.PI / 2, 0, 0]));
      parts.push(part(new THREE.BoxGeometry(0.11, 0.26, 0.05), C.coral, [0.16, 0.64, 0.22], [0.15, 0, -0.2]));
      // 手臂
      parts.push(part(new THREE.CapsuleGeometry(0.085, 0.26, 4, 8), C.cloth, [-0.33, 0.5, 0.12], [0.5, 0, 0.22]));
      parts.push(part(new THREE.CapsuleGeometry(0.085, 0.26, 4, 8), C.cloth, [0.33, 0.5, 0.12], [0.5, 0, -0.22]));
      parts.push(part(new THREE.SphereGeometry(0.085, 10, 8), C.skin, [-0.34, 0.42, 0.3]));
      parts.push(part(new THREE.SphereGeometry(0.085, 10, 8), C.skin, [0.34, 0.42, 0.3]));
      // 手里的奶油杯
      parts.push(part(new THREE.CylinderGeometry(0.07, 0.06, 0.11, 10), C.paper, [0.38, 0.48, 0.36]));
      parts.push(part(new THREE.TorusGeometry(0.055, 0.018, 5, 10), C.paper, [0.46, 0.48, 0.36], [0, Math.PI / 2, 0]));
      body.add(this.toon(mergeColored(parts), { thick: 1.0 }));

      // 头 + 贝雷帽
      const head = new THREE.Group();
      head.position.set(0, 0.82, 0.02);
      const hp: Part[] = [
        part(new THREE.SphereGeometry(0.31, 20, 16), C.skin, [0, 0.18, 0]),
        // 头发：后脑勺 + 刘海 + 两侧低丸子
        part(new THREE.SphereGeometry(0.325, 20, 16), C.hair, [0, 0.22, -0.07], [0, 0, 0], [1, 0.95, 0.9]),
        part(new THREE.SphereGeometry(0.29, 16, 12), C.hair, [0, 0.12, 0.11], [0, 0, 0], [1, 0.6, 0.72]),
        part(new THREE.SphereGeometry(0.14, 12, 10), C.hair, [-0.28, 0.1, -0.05]),
        part(new THREE.SphereGeometry(0.14, 12, 10), C.hair, [0.28, 0.1, -0.05]),
        // 刘海发梢
        part(new THREE.SphereGeometry(0.15, 12, 10), C.hair, [-0.16, 0.26, 0.22], [0, 0, 0], [1, 0.75, 0.7]),
        part(new THREE.SphereGeometry(0.16, 12, 10), C.hair, [0.04, 0.29, 0.24], [0, 0, 0], [1, 0.7, 0.65]),
        part(new THREE.SphereGeometry(0.14, 12, 10), C.hair, [0.21, 0.25, 0.2], [0, 0, 0], [1, 0.72, 0.65]),
        // 眼睛与腮红
        part(new THREE.SphereGeometry(0.038, 8, 6), C.brown, [-0.105, 0.17, 0.288]),
        part(new THREE.SphereGeometry(0.038, 8, 6), C.brown, [0.105, 0.17, 0.288]),
        part(new THREE.SphereGeometry(0.014, 6, 5), C.paper, [-0.092, 0.185, 0.32]),
        part(new THREE.SphereGeometry(0.014, 6, 5), C.paper, [0.118, 0.185, 0.32]),
        part(new THREE.SphereGeometry(0.055, 8, 6), C.pink, [-0.19, 0.09, 0.25], [0, 0, 0], [1, 0.6, 0.35]),
        part(new THREE.SphereGeometry(0.055, 8, 6), C.pink, [0.19, 0.09, 0.25], [0, 0, 0], [1, 0.6, 0.35]),
        // 贝雷帽
        part(new THREE.CylinderGeometry(0.27, 0.33, 0.12, 16), C.coralDark, [0.02, 0.42, -0.02], [0.08, 0, -0.14]),
        part(new THREE.CylinderGeometry(0.045, 0.055, 0.08, 8), C.coralDark, [0.08, 0.49, -0.02], [0.08, 0, -0.14]),
        part(new THREE.SphereGeometry(0.035, 8, 6), C.cream, [0.09, 0.54, -0.02]),
      ];
      head.add(this.toon(mergeColored(hp), { thick: 1.0 }));
      // 小微笑
      const mouth = new THREE.Mesh(new THREE.TorusGeometry(0.035, 0.011, 5, 10, Math.PI), this.glowMat(C.coralDark));
      mouth.position.set(0, 0.09, 0.305);
      mouth.rotation.z = Math.PI;
      head.add(mouth);
      body.add(head);
      this.camperBody = body;
      this.camperHead = head;
      g.add(body);
      this.finishSpot('camper', g);
    }

    // —— 3. 戴头巾的柴犬（原柴犬） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [];
      // 坐着的身体 + 奶油胸毛
      parts.push(part(new THREE.CapsuleGeometry(0.23, 0.26, 6, 12), C.dog, [0, 0.3, 0]));
      parts.push(part(new THREE.SphereGeometry(0.2, 12, 10), C.dogCream, [0, 0.34, 0.14], [0, 0, 0], [0.95, 1.1, 0.7]));
      // 前腿与爪
      for (const sx of [-0.14, 0.14]) {
        parts.push(part(new THREE.CapsuleGeometry(0.065, 0.24, 4, 8), C.dog, [sx, 0.13, 0.15], [0.1, 0, 0]));
        parts.push(part(new THREE.SphereGeometry(0.08, 8, 6), C.dogCream, [sx, 0.03, 0.21], [0, 0, 0], [1, 0.6, 1.15]));
      }
      // 大头
      parts.push(part(new THREE.SphereGeometry(0.26, 16, 12), C.dog, [0, 0.64, 0.08]));
      parts.push(part(new THREE.SphereGeometry(0.14, 12, 10), C.dogCream, [0, 0.57, 0.26], [0, 0, 0], [1, 0.85, 0.8]));
      parts.push(part(new THREE.SphereGeometry(0.042, 8, 6), C.brown, [0, 0.62, 0.37]));
      // 眼睛 + 腮红
      for (const sx of [-0.11, 0.11]) {
        parts.push(part(new THREE.SphereGeometry(0.03, 8, 6), C.brown, [sx, 0.69, 0.3]));
      }
      parts.push(part(new THREE.SphereGeometry(0.06, 8, 6), C.pink, [-0.19, 0.6, 0.2], [0, 0, 0], [1, 0.55, 0.35]));
      parts.push(part(new THREE.SphereGeometry(0.06, 8, 6), C.pink, [0.19, 0.6, 0.2], [0, 0, 0], [1, 0.55, 0.35]));
      // 立耳
      parts.push(part(new THREE.ConeGeometry(0.105, 0.24, 8), C.dog, [-0.15, 0.86, 0.02], [0, 0, 0.18]));
      parts.push(part(new THREE.ConeGeometry(0.105, 0.24, 8), C.dog, [0.15, 0.86, 0.02], [0, 0, -0.18]));
      parts.push(part(new THREE.ConeGeometry(0.06, 0.15, 8), C.dogCream, [-0.14, 0.86, 0.07], [0, 0, 0.18]));
      parts.push(part(new THREE.ConeGeometry(0.06, 0.15, 8), C.dogCream, [0.14, 0.86, 0.07], [0, 0, -0.18]));
      // 薄荷绿小头巾（三角巾）
      parts.push(part(new THREE.ConeGeometry(0.26, 0.28, 3), C.teal, [0, 0.43, 0.15], [Math.PI, 0, 0]));
      parts.push(part(new THREE.TorusGeometry(0.21, 0.045, 6, 12), C.teal, [0, 0.47, 0.02], [Math.PI / 2, 0, 0]));
      g.add(this.toon(mergeColored(parts), { thick: 1.05 }));

      // 卷卷尾巴
      const tail = new THREE.Group();
      tail.position.set(0, 0.32, -0.2);
      const tp: Part[] = [
        part(new THREE.TorusGeometry(0.12, 0.055, 8, 14, Math.PI * 1.5), C.dog, [0, 0.12, -0.02], [0, 0, 0.6]),
        part(new THREE.SphereGeometry(0.065, 8, 6), C.dogCream, [-0.04, 0.24, -0.02]),
      ];
      tail.add(this.toon(mergeColored(tp), { thick: 0.95 }));
      g.add(tail);
      this.dogTail = tail;
      this.finishSpot('dog', g);
    }

    // —— 4. 三花猫（原猫） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [];
      // 趴着的身体 + 花色补丁
      parts.push(part(new THREE.SphereGeometry(0.24, 14, 10), C.cat, [0, 0.16, -0.02], [0, 0, 0], [1.1, 0.72, 1.25]));
      parts.push(part(new THREE.SphereGeometry(0.15, 10, 8), C.catPatch, [-0.1, 0.22, 0.02], [0, 0, 0], [1, 0.5, 1]));
      parts.push(part(new THREE.SphereGeometry(0.11, 10, 8), C.rose, [0.14, 0.21, -0.08], [0, 0, 0], [1, 0.5, 0.9]));
      // 前爪（奶茶色）
      parts.push(part(new THREE.SphereGeometry(0.085, 10, 8), C.cat, [-0.13, 0.05, 0.2], [0, 0, 0], [1, 0.6, 1.25]));
      parts.push(part(new THREE.SphereGeometry(0.085, 10, 8), C.cat, [0.13, 0.05, 0.2], [0, 0, 0], [1, 0.6, 1.25]));
      // 头
      parts.push(part(new THREE.SphereGeometry(0.185, 16, 12), C.cat, [0, 0.3, 0.19]));
      parts.push(part(new THREE.ConeGeometry(0.085, 0.17, 8), C.cat, [-0.11, 0.44, 0.18], [0, 0, 0.22]));
      parts.push(part(new THREE.ConeGeometry(0.085, 0.17, 8), C.cat, [0.11, 0.44, 0.18], [0, 0, -0.22]));
      parts.push(part(new THREE.ConeGeometry(0.05, 0.11, 8), C.pink, [-0.11, 0.44, 0.215], [0, 0, 0.22]));
      parts.push(part(new THREE.ConeGeometry(0.05, 0.11, 8), C.pink, [0.11, 0.44, 0.215], [0, 0, -0.22]));
      // 额头花斑 + 眼睛 + 鼻子
      parts.push(part(new THREE.SphereGeometry(0.08, 10, 8), C.catPatch, [-0.06, 0.37, 0.28], [0, 0, 0], [1, 0.7, 0.5]));
      for (const sx of [-0.075, 0.075]) {
        parts.push(part(new THREE.SphereGeometry(0.026, 8, 6), C.brown, [sx, 0.32, 0.36]));
      }
      parts.push(part(new THREE.SphereGeometry(0.025, 8, 6), C.pink, [0, 0.27, 0.385]));
      // 头顶小蝴蝶结
      parts.push(part(new THREE.SphereGeometry(0.055, 8, 6), C.coral, [0.14, 0.47, 0.16], [0, 0, 0], [1, 0.75, 0.6]));
      parts.push(part(new THREE.SphereGeometry(0.055, 8, 6), C.coral, [0.22, 0.47, 0.16], [0, 0, 0], [1, 0.75, 0.6]));
      parts.push(part(new THREE.SphereGeometry(0.03, 8, 6), C.gold, [0.18, 0.47, 0.17]));
      g.add(this.toon(mergeColored(parts), { thick: 1.0 }));

      // 尾巴（白底橘尾尖）
      const tail = new THREE.Group();
      tail.position.set(0, 0.16, -0.22);
      const tp: Part[] = [
        part(new THREE.CapsuleGeometry(0.055, 0.3, 4, 8), C.cat, [0.12, 0.1, -0.04], [0.4, 0, -0.9]),
        part(new THREE.SphereGeometry(0.065, 8, 6), C.catPatch, [0.27, 0.2, -0.09]),
      ];
      tail.add(this.toon(mergeColored(tp), { thick: 0.95 }));
      g.add(tail);
      this.catTail = tail;
      this.finishSpot('cat', g);
    }

    // —— 5. 绘本钟形帐篷（原帐篷） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [];
      // 圆润帆布墙 + 珊瑚尖顶 + 奶油滚边
      parts.push(part(new THREE.CylinderGeometry(1.12, 1.26, 0.82, 24), C.cream, [0, 0.41, 0]));
      parts.push(part(new THREE.ConeGeometry(1.48, 1.04, 24), C.coral, [0, 1.34, 0]));
      parts.push(part(new THREE.TorusGeometry(1.16, 0.07, 8, 26), C.cream2, [0, 0.83, 0], [Math.PI / 2, 0, 0]));
      parts.push(part(new THREE.TorusGeometry(0.58, 0.045, 8, 20), C.cream2, [0, 1.38, 0], [Math.PI / 2, 0, 0]));
      parts.push(part(new THREE.SphereGeometry(0.085, 10, 8), C.gold, [0, 1.9, 0]));
      parts.push(part(new THREE.CylinderGeometry(0.02, 0.02, 0.14, 6), C.gold, [0, 1.98, 0]));
      // 布面补丁贴布
      const patches: Array<[number, number, number, number, number, number]> = [
        [0.97, 0.52, 0.55, C.teal, 0, 0.52],
        [-1.04, 0.46, -0.34, C.rose, 0, -1.88],
        [0.62, 0.56, -1.0, C.gold, 0, -0.95],
      ];
      for (const [px, py, pz, col, , ry] of patches) {
        parts.push(part(new THREE.BoxGeometry(0.32, 0.3, 0.05), col, [px, py, pz], [0, ry, 0.1]));
      }
      // 屋顶小绒球 & 侧边撑杆
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + 0.5;
        parts.push(
          part(
            new THREE.CylinderGeometry(0.025, 0.03, 0.9, 6),
            C.woodLight,
            [Math.cos(a) * 1.45, 0.36, Math.sin(a) * 1.45],
            [Math.sin(a) * 0.75, 0, -Math.cos(a) * 0.75]
          )
        );
        parts.push(part(new THREE.SphereGeometry(0.05, 8, 6), C.cream2, [Math.cos(a) * 1.78, 0.03, Math.sin(a) * 1.78]));
      }
      // 门口小地垫
      parts.push(part(new THREE.CylinderGeometry(0.55, 0.6, 0.06, 14), C.rose, [0, 0.03, 1.38]));
      parts.push(part(new THREE.CylinderGeometry(0.42, 0.46, 0.065, 14), C.cream2, [0, 0.032, 1.38]));
      g.add(this.toon(mergeColored(parts), { thick: 1.08 }));

      // 拱形门洞暖光
      const door = new THREE.Shape();
      door.moveTo(-0.27, 0.02);
      door.lineTo(0.27, 0.02);
      door.lineTo(0.27, 0.44);
      door.absarc(0, 0.44, 0.27, 0, Math.PI, false);
      door.lineTo(-0.27, 0.02);
      const doorMesh = new THREE.Mesh(new THREE.ShapeGeometry(door, 16), this.glowMat(0xffe3a3));
      doorMesh.position.set(0, 0.06, 1.19);
      g.add(doorMesh);
      // 两侧掀开的门帘（toon 网格保持描边统一）
      const flapGeo = new THREE.PlaneGeometry(0.3, 0.74);
      const leftFlap = this.toon(
        mergeColored([part(flapGeo, C.coralDark, [0, 0, 0])]),
        { thick: 0.9 }
      );
      leftFlap.position.set(-0.36, 0.45, 1.2);
      leftFlap.rotation.y = 0.45;
      g.add(leftFlap);
      const rightFlap = leftFlap.clone();
      rightFlap.position.x = 0.36;
      rightFlap.rotation.y = -0.45;
      g.add(rightFlap);
      // 小窗灯
      const halo = this.glowSprite(0xffd28a, 2.8, 0.3);
      halo.position.set(0, 0.55, 1.32);
      g.add(halo);
      this.finishSpot('tent', g);
    }

    // —— 6. 圆润面包露营车（原露营车） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [];
      // 圆滚滚车身：薄荷下车体 + 奶油上车体 + 圆顶
      parts.push(part(new THREE.BoxGeometry(2.42, 0.66, 1.32), C.teal, [0, 0.74, 0]));
      parts.push(part(new THREE.BoxGeometry(2.38, 0.5, 1.28), C.cream, [0, 1.2, 0]));
      parts.push(part(new THREE.CylinderGeometry(0.64, 0.64, 2.1, 18), C.cream, [-0.1, 1.38, 0], [0, 0, Math.PI / 2], [1, 1, 0.96]));
      parts.push(part(new THREE.BoxGeometry(2.46, 0.12, 1.36), C.cream2, [0, 0.98, 0]));
      // 圆润车头 + 车尾
      parts.push(part(new THREE.SphereGeometry(0.58, 16, 12), C.cream, [1.24, 0.92, 0], [0, 0, 0], [0.8, 0.85, 1.12]));
      parts.push(part(new THREE.BoxGeometry(0.28, 0.26, 1.3), C.tealDark, [1.52, 0.58, 0]));
      parts.push(part(new THREE.SphereGeometry(0.42, 14, 10), C.cream, [-1.22, 0.96, 0], [0, 0, 0], [0.55, 0.9, 1.2]));
      // 四只圆轮 + 奶油轮毂
      for (const sx of [-0.82, 0.86]) {
        for (const sz of [-0.68, 0.68]) {
          parts.push(part(new THREE.CylinderGeometry(0.3, 0.3, 0.22, 16), C.brown, [sx, 0.34, sz], [Math.PI / 2, 0, 0]));
          parts.push(part(new THREE.CylinderGeometry(0.14, 0.14, 0.235, 12), C.cream, [sx, 0.34, sz], [Math.PI / 2, 0, 0]));
          parts.push(part(new THREE.SphereGeometry(0.055, 8, 6), C.coral, [sx, 0.34, sz + Math.sign(sz) * 0.125]));
        }
      }
      // 车身花朵贴饰
      const flower = (fx: number, fy: number, fz: number, col: number) => {
        for (let k = 0; k < 5; k++) {
          const a = (k / 5) * Math.PI * 2;
          parts.push(part(new THREE.SphereGeometry(0.075, 8, 6), col, [fx + Math.cos(a) * 0.085, fy + Math.sin(a) * 0.085, fz], [0, 0, 0], [1, 1, 0.45]));
        }
        parts.push(part(new THREE.SphereGeometry(0.055, 8, 6), C.gold, [fx, fy, fz + 0.02]));
      };
      flower(-0.55, 1.12, 0.655, C.coral);
      flower(0.22, 1.22, 0.655, C.rose);
      flower(-1.0, 1.16, 0.62, C.gold);
      // 车顶行李架：小箱子 + 卷起来的毯子 + 小花盆
      parts.push(part(new THREE.CylinderGeometry(0.055, 0.055, 1.25, 8), C.woodLight, [-0.35, 2.03, 0.26], [0, 0, Math.PI / 2]));
      parts.push(part(new THREE.CylinderGeometry(0.055, 0.055, 1.25, 8), C.woodLight, [-0.35, 2.03, -0.26], [0, 0, Math.PI / 2]));
      parts.push(part(new THREE.BoxGeometry(0.62, 0.32, 0.52), C.coral, [-0.38, 2.24, 0]));
      parts.push(part(new THREE.BoxGeometry(0.66, 0.07, 0.56), C.cream2, [-0.38, 2.42, 0]));
      parts.push(part(new THREE.CylinderGeometry(0.13, 0.13, 0.8, 10), C.pink, [0.42, 2.14, 0], [0, 0, Math.PI / 2]));
      parts.push(part(new THREE.CylinderGeometry(0.135, 0.135, 0.08, 10), C.cream, [0.04, 2.14, 0], [0, 0, Math.PI / 2]));
      parts.push(part(new THREE.CylinderGeometry(0.135, 0.135, 0.08, 10), C.cream, [0.8, 2.14, 0], [0, 0, Math.PI / 2]));
      // 条纹遮阳棚（珊瑚 / 奶油交替，向前伸出）
      for (let i = 0; i < 6; i++) {
        parts.push(
          part(
            new THREE.BoxGeometry(0.32, 0.05, 0.92),
            i % 2 ? C.cream : C.coral,
            [-0.95 + i * 0.32, 1.64, 0.95],
            [0.42, 0, 0]
          )
        );
      }
      // 棚边波浪垂边
      for (let i = 0; i < 6; i++) {
        parts.push(
          part(
            new THREE.SphereGeometry(0.14, 10, 8),
            i % 2 ? C.cream : C.coral,
            [-0.95 + i * 0.32, 1.42, 1.38],
            [0, 0, 0],
            [1, 0.55, 0.55]
          )
        );
      }
      // 支杆
      for (const sx of [-1.22, 0.62]) {
        parts.push(part(new THREE.CylinderGeometry(0.025, 0.03, 1.45, 6), C.woodLight, [sx, 0.76, 1.36], [0.12, 0, 0]));
      }
      g.add(this.toon(mergeColored(parts), { thick: 1.08 }));

      // 车窗暖光（侧面两扇 + 前挡风）
      const winMat = this.glowMat(0xffe6a8, 0.95);
      const w1 = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 0.34), winMat);
      w1.position.set(-0.3, 1.34, 0.66);
      g.add(w1);
      const w2 = w1.clone();
      w2.position.z = -0.66;
      w2.rotation.y = Math.PI;
      g.add(w2);
      const wind = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.32), winMat);
      wind.position.set(1.55, 1.05, 0);
      wind.rotation.y = Math.PI / 2;
      g.add(wind);
      // 圆车灯
      for (const sz of [-0.4, 0.4]) {
        const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8), this.glowMat(0xfff2c4));
        lamp.position.set(1.62, 0.86, sz);
        g.add(lamp);
      }
      // 车窗小窗帘
      for (const sz of [-0.675, 0.675]) {
        const curt = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.32, 0.025), this.glowMat(C.cream));
        curt.position.set(-0.64, 1.34, sz);
        g.add(curt);
        const curt2 = curt.clone();
        curt2.position.x = 0.04;
        g.add(curt2);
      }
      const halo = this.glowSprite(0xffd38a, 3.0, 0.24);
      halo.position.set(-0.3, 1.34, 0.72);
      g.add(halo);
      this.finishSpot('van', g);
    }

    // —— 7. 布艺投影幕 + 小串灯（原幕布） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [];
      // 圆木支架
      for (const sx of [-1.35, 1.35]) {
        parts.push(part(new THREE.CylinderGeometry(0.075, 0.09, 2.35, 10), C.woodLight, [sx, 1.18, 0]));
        parts.push(part(new THREE.SphereGeometry(0.1, 10, 8), C.cream2, [sx, 2.38, 0]));
        parts.push(part(new THREE.BoxGeometry(0.42, 0.08, 0.42), C.wood, [sx, 0.04, 0]));
        // 斜撑
        parts.push(part(new THREE.CylinderGeometry(0.04, 0.045, 0.85, 6), C.wood, [sx, 0.38, 0.28], [0.65, 0, 0]));
      }
      parts.push(part(new THREE.CylinderGeometry(0.065, 0.065, 2.86, 10), C.wood, [0, 2.3, 0], [0, 0, Math.PI / 2]));
      // 幕布边框 + 顶部条纹帘头
      parts.push(part(new THREE.BoxGeometry(2.68, 1.66, 0.06), C.cream, [0, 1.4, -0.02]));
      for (let i = 0; i < 6; i++) {
        parts.push(part(new THREE.BoxGeometry(0.42, 0.18, 0.07), i % 2 ? C.cream : C.coral, [-1.05 + i * 0.42, 2.3, 0.02]));
      }
      // 底部波浪垂边
      for (let i = 0; i < 6; i++) {
        parts.push(part(new THREE.SphereGeometry(0.16, 10, 8), i % 2 ? C.cream : C.coral, [-1.05 + i * 0.42, 2.2, 0.02], [0, 0, 0], [1, 0.55, 0.4]));
      }
      // 投影仪做成奶油色复古小盒子，放在野餐木箱上
      parts.push(part(new THREE.BoxGeometry(0.76, 0.34, 0.5), C.cream, [0.15, 0.17, 1.55]));
      parts.push(part(new THREE.BoxGeometry(0.8, 0.06, 0.54), C.woodLight, [0.15, 0.37, 1.55]));
      parts.push(part(new THREE.BoxGeometry(0.44, 0.26, 0.28), C.mint, [0.15, 0.53, 1.6]));
      parts.push(part(new THREE.CylinderGeometry(0.09, 0.11, 0.16, 12), C.teal, [0.15, 0.54, 1.38], [Math.PI / 2, 0, 0]));
      // 小盆栽
      parts.push(part(new THREE.CylinderGeometry(0.14, 0.11, 0.22, 10), C.coral, [-1.05, 0.15, 1.1]));
      parts.push(part(new THREE.SphereGeometry(0.18, 10, 8), C.sage, [-1.05, 0.36, 1.1]));
    // eslint-disable-next-line no-empty
      g.add(this.toon(mergeColored(parts), { thick: 1.02 }));

      // 布艺屏幕画面
      const tex = makeTerminalScreenTexture(512, 288, 'cozy');
      tex.wrapS = THREE.RepeatWrapping;
      this.screenMat = new THREE.MeshBasicMaterial({ map: tex, fog: false });
      const scr = new THREE.Mesh(new THREE.PlaneGeometry(2.46, 1.42), this.screenMat);
      scr.position.set(0, 1.4, 0.03);
      g.add(scr);

      // 点亮的复古镜头 + 顶部串灯
      const lens = new THREE.Mesh(new THREE.CircleGeometry(0.075, 14), this.glowMat(0xfff3c8));
      lens.position.set(0.15, 0.54, 1.295);
      g.add(lens);
      for (let i = 0; i < 5; i++) {
        const bulb = new THREE.Mesh(
          new THREE.SphereGeometry(0.055, 8, 6),
          this.glowMat(i % 2 ? 0xfff0b8 : 0xffc1cc)
        );
        bulb.position.set(-1.0 + i * 0.5, 2.14, 0.12);
        g.add(bulb);
      }
      const halo = this.glowSprite(0xffd6a0, 3.2, 0.22);
      halo.position.set(0, 1.4, 0.2);
      g.add(halo);
      this.finishSpot('screen', g);
    }

    // —— 8. 粉彩望远镜（原望远镜） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [];
      // 浅木三脚架 + 金色关节
      const legs: Array<[number, number]> = [
        [0.28, 0.12],
        [-0.28, 0.12],
        [0, -0.3],
      ];
      for (const [lx, lz] of legs) {
        parts.push(
          part(
            new THREE.CylinderGeometry(0.035, 0.045, 1.12, 8),
            C.woodLight,
            [lx, 0.52, lz],
            [lz * 1.05, 0, -lx * 1.05]
          )
        );
        parts.push(part(new THREE.SphereGeometry(0.065, 8, 6), C.gold, [lx * 0.42, 0.98, lz * 0.42]));
        parts.push(part(new THREE.SphereGeometry(0.045, 8, 6), C.cream2, [lx * 1.55, 0.04, lz * 1.55]));
      }
      parts.push(part(new THREE.SphereGeometry(0.13, 12, 10), C.teal, [0, 1.02, 0]));
      // 薄荷色镜筒 + 珊瑚前环 + 奶油尾环
      parts.push(part(new THREE.CylinderGeometry(0.17, 0.13, 1.0, 16), C.cream, [0, 1.25, 0.04], [-0.85, 0, 0]));
      parts.push(part(new THREE.CylinderGeometry(0.2, 0.2, 0.15, 16), C.coral, [0, 1.61, -0.32], [-0.85, 0, 0]));
      parts.push(part(new THREE.CylinderGeometry(0.16, 0.16, 0.1, 16), C.teal, [0, 0.94, 0.36], [-0.85, 0, 0]));
      parts.push(part(new THREE.CylinderGeometry(0.08, 0.08, 0.2, 10), C.wood, [0, 0.9, 0.42], [-0.85, 0, 0]));
      // 小星形挂饰（五角星 approximated by two tetra? use cones/spheres）
      parts.push(part(new THREE.SphereGeometry(0.07, 8, 6), C.gold, [0.38, 1.0, 0.18]));
      parts.push(part(new THREE.CylinderGeometry(0.008, 0.008, 0.32, 5), C.gold, [0.38, 1.18, 0.18]));
      parts.push(part(new THREE.SphereGeometry(0.07, 8, 6), C.coral, [-0.36, 0.9, -0.1]));
      parts.push(part(new THREE.CylinderGeometry(0.008, 0.008, 0.26, 5), C.gold, [-0.36, 1.04, -0.1]));
      g.add(this.toon(mergeColored(parts), { thick: 1.0 }));

      const lens = new THREE.Mesh(new THREE.CircleGeometry(0.17, 18), this.glowMat(0xcff4ff));
      lens.position.set(0, 1.67, -0.4);
      lens.rotation.x = -Math.PI / 2 - 0.85;
      g.add(lens);
      const halo = this.glowSprite(0xbfefff, 1.8, 0.24);
      halo.position.set(0, 1.67, -0.4);
      g.add(halo);
      this.finishSpot('telescope', g);
    }

    // —— 9. 小树桩 + 掌机（原掌机） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [];
      // 树桩小桌 + 年轮
      parts.push(part(new THREE.CylinderGeometry(0.38, 0.44, 0.38, 16), C.wood, [0, 0.19, 0]));
      parts.push(part(new THREE.CylinderGeometry(0.4, 0.4, 0.05, 16), C.woodLight, [0, 0.4, 0]));
      parts.push(part(new THREE.TorusGeometry(0.25, 0.015, 5, 16), C.cream2, [0, 0.43, 0], [Math.PI / 2, 0, 0]));
      parts.push(part(new THREE.TorusGeometry(0.15, 0.012, 5, 16), C.cream2, [0, 0.43, 0], [Math.PI / 2, 0, 0]));
      // 掌机：奶油主机 + 珊瑚/薄荷手柄
      parts.push(part(new THREE.BoxGeometry(0.48, 0.055, 0.26), C.cream, [0, 0.47, 0.02], [-0.42, 0, 0]));
      parts.push(part(new THREE.CapsuleGeometry(0.075, 0.18, 4, 8), C.coral, [-0.32, 0.47, 0.02], [Math.PI / 2 - 0.42, 0, 0]));
      parts.push(part(new THREE.CapsuleGeometry(0.075, 0.18, 4, 8), C.teal, [0.32, 0.47, 0.02], [Math.PI / 2 - 0.42, 0, 0]));
      // 小圆按钮
      parts.push(part(new THREE.SphereGeometry(0.025, 8, 6), C.gold, [-0.175, 0.48, 0.1]));
      parts.push(part(new THREE.SphereGeometry(0.025, 8, 6), C.rose, [-0.175, 0.47, 0.0]));
      parts.push(part(new THREE.SphereGeometry(0.025, 8, 6), C.teal, [0.175, 0.475, 0.05]));
      // 旁边的小饼干盘
      parts.push(part(new THREE.CylinderGeometry(0.14, 0.14, 0.03, 12), C.paper, [0.44, 0.44, 0.22]));
      parts.push(part(new THREE.CylinderGeometry(0.06, 0.06, 0.035, 10), C.gold, [0.42, 0.47, 0.2]));
      parts.push(part(new THREE.CylinderGeometry(0.05, 0.05, 0.035, 10), C.cream2, [0.5, 0.47, 0.26]));
      g.add(this.toon(mergeColored(parts), { thick: 0.95 }));

      const scr = new THREE.Mesh(
        new THREE.PlaneGeometry(0.36, 0.19),
        new THREE.MeshBasicMaterial({ map: makeTerminalScreenTexture(256, 144, 'cozy'), fog: false })
      );
      scr.position.set(0, 0.49, 0.03);
      scr.rotation.x = -Math.PI / 2 - 0.42;
      g.add(scr);
      const halo = this.glowSprite(0xffd6e0, 1.3, 0.24);
      halo.position.set(0, 0.62, 0.05);
      g.add(halo);
      this.finishSpot('console', g);
    }

    // —— 10. 野餐藤篮 + 格子毯（原补给箱） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [];
      // 藤篮主体 + 编织横竖条
      parts.push(part(new THREE.BoxGeometry(0.98, 0.44, 0.66), C.woodLight, [0, 0.24, 0]));
      for (let i = 0; i < 3; i++) {
        parts.push(part(new THREE.BoxGeometry(1.02, 0.055, 0.7), C.wood, [0, 0.12 + i * 0.12, 0]));
      }
      for (let i = 0; i < 7; i++) {
        parts.push(part(new THREE.BoxGeometry(0.055, 0.46, 0.68), C.woodDark, [-0.42 + i * 0.14, 0.24, 0]));
      }
      // 提手（半圆藤条）
      parts.push(part(new THREE.TorusGeometry(0.44, 0.04, 8, 18, Math.PI), C.wood, [0, 0.46, 0.02], [0, 0, 0]));
      // 篮口奶油布 + 格子毯垂边
      parts.push(part(new THREE.BoxGeometry(1.04, 0.07, 0.72), C.cream, [0, 0.47, 0]));
      parts.push(part(new THREE.BoxGeometry(0.52, 0.05, 0.72), C.teal, [0.42, 0.2, 0.42], [0, 0, 0.25]));
      for (let i = 0; i < 3; i++) {
        parts.push(part(new THREE.BoxGeometry(0.08, 0.055, 0.74), C.cream, [0.27 + i * 0.15, 0.2, 0.42], [0, 0, 0.25]));
      }
      // 篮里的法棍 + 果酱罐 + 小苹果
      parts.push(part(new THREE.CapsuleGeometry(0.09, 0.42, 4, 8), C.gold, [-0.22, 0.62, 0.02], [0, 0, 1.15]));
      parts.push(part(new THREE.CylinderGeometry(0.085, 0.085, 0.24, 10), C.rose, [0.12, 0.62, 0.08]));
      parts.push(part(new THREE.CylinderGeometry(0.095, 0.095, 0.045, 10), C.cream, [0.12, 0.75, 0.08]));
      parts.push(part(new THREE.SphereGeometry(0.1, 10, 8), C.coral, [0.4, 0.6, 0.04]));
      parts.push(part(new THREE.CylinderGeometry(0.012, 0.016, 0.1, 5), C.woodDark, [0.4, 0.71, 0.04]));
      // 篮边小雏菊
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        parts.push(part(new THREE.SphereGeometry(0.045, 8, 6), C.paper, [0.55 + Math.cos(a) * 0.09, 0.56 + Math.sin(a) * 0.09, 0.18], [0, 0, 0], [1, 1, 0.5]));
      }
      parts.push(part(new THREE.SphereGeometry(0.05, 8, 6), C.gold, [0.55, 0.56, 0.21]));
      g.add(this.toon(mergeColored(parts), { thick: 1.0 }));

      // 篮里的小暖灯
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), this.glowMat(0xfff0b8));
      lamp.position.set(-0.22, 0.58, 0.26);
      g.add(lamp);
      const halo = this.glowSprite(0xffd28a, 1.6, 0.32);
      halo.position.set(-0.22, 0.62, 0.26);
      g.add(halo);
      this.finishSpot('crate', g);
    }
  }

/** 奶油手账装饰：软糖石头、成片小雏菊、蘑菇、木牌与萤火虫。 */
  private buildDecorCozy() {
    const C = CO;
    const rand = makeRng(5288);
    const parts: Part[] = [];
    const surf = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const n = new THREE.Vector3();
    const pos = new THREE.Vector3();
    const one = new THREE.Vector3(1, 1, 1);

    const onSurface = (p: Part, x: number, z: number, yaw: number) => {
      const y = this.groundY(x, z);
      n.set(x, y, z).normalize();
      pos.set(x, y, z);
      q.setFromUnitVectors(UP, n).multiply(new THREE.Quaternion().setFromAxisAngle(UP, yaw));
      surf.compose(pos, q, one);
      p.matrix.premultiply(surf);
      return p;
    };
    const surfPoint = (x: number, z: number, h: number) => {
      const y = this.groundY(x, z);
      const nn = new THREE.Vector3(x, y, z).normalize();
      return new THREE.Vector3(x, y, z).addScaledVector(nn, h);
    };

    const flowerCols = [C.paper, C.pink, C.rose, C.gold];
    const flySpots: Array<[number, number, number]> = [];

    for (let i = 0; i < 64; i++) {
      const a = rand() * Math.PI * 2;
      const r = 7.8 + rand() * 8.5;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const kind = rand();
      const yaw = rand() * Math.PI * 2;
      if (kind < 0.3) {
        // 圆润软糖石
        const s = 0.22 + rand() * 0.4;
        parts.push(
          onSurface(
            part(
              new THREE.SphereGeometry(s, 10, 8),
              rand() < 0.5 ? C.stone : C.stoneLight,
              [0, s * 0.32, 0],
              [0, rand() * 3, 0],
              [1.15, 0.62, 1]
            ),
            x,
            z,
            yaw
          )
        );
      } else if (kind < 0.76) {
        // 小雏菊：细茎 + 花瓣 + 花心
        const h = 0.22 + rand() * 0.2;
        const col = flowerCols[Math.floor(rand() * flowerCols.length)];
        parts.push(
          onSurface(part(new THREE.CylinderGeometry(0.018, 0.024, h, 5), C.sage, [0, h / 2, 0]), x, z, yaw)
        );
        const petals = 5;
        for (let k = 0; k < petals; k++) {
          const pa = (k / petals) * Math.PI * 2;
          parts.push(
            onSurface(
              part(
                new THREE.SphereGeometry(0.06, 8, 6),
                col,
                [Math.cos(pa) * 0.07, h + 0.03, Math.sin(pa) * 0.07],
                [0, 0, 0],
                [1, 0.55, 1]
              ),
              x,
              z,
              yaw
            )
          );
        }
        parts.push(onSurface(part(new THREE.SphereGeometry(0.045, 8, 6), C.gold, [0, h + 0.055, 0]), x, z, yaw));
        if (rand() < 0.35) flySpots.push([x, z, h + 0.35]);
      } else if (kind < 0.92) {
        // 小蘑菇
        const h = 0.15 + rand() * 0.12;
        parts.push(
          onSurface(
            part(new THREE.CylinderGeometry(0.06, 0.075, h, 8), C.cream, [0, h / 2, 0]),
            x,
            z,
            yaw
          )
        );
        parts.push(
          onSurface(
            part(
              new THREE.SphereGeometry(0.14, 10, 7),
              rand() < 0.5 ? C.coral : C.rose,
              [0, h, 0],
              [0, 0, 0],
              [1, 0.62, 1]
            ),
            x,
            z,
            yaw
          )
        );
        for (let k = 0; k < 3; k++) {
          const pa = (k / 3) * Math.PI * 2 + yaw;
          parts.push(
            onSurface(
              part(
                new THREE.SphereGeometry(0.028, 6, 5),
                C.paper,
                [Math.cos(pa) * 0.07, h + 0.06, Math.sin(pa) * 0.07]
              ),
              x,
              z,
              yaw
            )
          );
        }
      } else {
        // 小草丛（三根圆头草叶）
        for (let k = 0; k < 3; k++) {
          parts.push(
            onSurface(
              part(
                new THREE.CapsuleGeometry(0.035, 0.16, 3, 6),
                rand() < 0.5 ? C.sage : C.teal,
                [(rand() - 0.5) * 0.2, 0.12, (rand() - 0.5) * 0.2],
                [(rand() - 0.5) * 0.6, 0, (rand() - 0.5) * 0.6]
              ),
              x,
              z,
              yaw
            )
          );
        }
      }
    }

    // 四块手账风木牌（围着营地外圈）
    const signs: Array<[number, number, number]> = [
      [7.0, 0.4, C.coral],
      [5.2, 2.0, C.teal],
      [4.0, 3.7, C.rose],
      [5.9, 5.3, C.gold],
    ];
    for (const [r, a, col] of signs) {
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      parts.push(onSurface(part(new THREE.CylinderGeometry(0.06, 0.075, 0.95, 8), C.woodLight, [0, 0.47, 0]), x, z, -a + Math.PI / 2));
      parts.push(onSurface(part(new THREE.BoxGeometry(0.56, 0.36, 0.07), C.cream, [0, 0.86, 0.04]), x, z, -a + Math.PI / 2));
      parts.push(onSurface(part(new THREE.BoxGeometry(0.34, 0.08, 0.075), col, [0, 0.9, 0.085]), x, z, -a + Math.PI / 2));
      parts.push(onSurface(part(new THREE.BoxGeometry(0.2, 0.06, 0.075), C.brown, [0, 0.79, 0.085]), x, z, -a + Math.PI / 2));
    }

    const deco = new THREE.Group();
    deco.add(this.toon(mergeColored(parts), { thick: 0.92, castShadow: false }));
    this.scene.add(deco);

    // 萤火虫 / 小暖灯
    const used: Array<[number, number, number]> = flySpots.slice(0, 10);
    while (used.length < 10) {
      const a = rand() * Math.PI * 2;
      const r = 6.5 + rand() * 5;
      used.push([Math.cos(a) * r, Math.sin(a) * r, 0.3 + rand() * 0.3]);
    }
    for (const [x, z, h] of used) {
      const p = surfPoint(x, z, h);
      const s = this.glowSprite(Math.random() < 0.5 ? 0xfff0b0 : 0xffc9d6, 0.85, 0.32);
      s.position.copy(p);
      this.scene.add(s);
    }
  }
  /**
   * 装饰：石头、草丛、发光水晶（让「外星球」更可信）。
   *
   * ⚠️ 装饰物必须和营地物件一样**贴着球面摆并对齐地表法线**：
   * 半径 16 处法线已经倾斜 ~47°，按世界坐标平铺的话石头会「插」在地里、草会横着长。
   * 做法：先在局部坐标里造零件，再用「球面位置 + 法线朝向」的矩阵整体变换。
   */
  // ==================== 主题场景：清透（玻璃水面小岛） ====================

  /**
   * 清透 3D 场景：
   * 苹果 HIG 式通透感：白瓷 + 浅青玻璃 + 水蓝/珊瑚点缀，水光穹顶与气泡环绕。
   */
  private buildCampAqua() {
    const C = AQ;
    const rand = makeRng(5151);
    const box = (w: number, h: number, d: number, color: number, pos: V3, rot: V3 = [0, 0, 0]) =>
      part(new THREE.BoxGeometry(w, h, d), color, pos, rot);
    const cyl = (rt: number, rb: number, h: number, seg: number, color: number, pos: V3, rot: V3 = [0, 0, 0]) =>
      part(new THREE.CylinderGeometry(rt, rb, h, seg), color, pos, rot);
    const sph = (r: number, color: number, pos: V3, scl: V3 | number = 1) =>
      part(new THREE.SphereGeometry(r, 14, 10), color, pos, [0, 0, 0], scl);
    const cap = (r: number, len: number, color: number, pos: V3, rot: V3 = [0, 0, 0]) =>
      part(new THREE.CapsuleGeometry(r, len, 6, 12), color, pos, rot);
    const addGlass = (
      target: THREE.Group,
      geo: THREE.BufferGeometry,
      color: number,
      pos: V3,
      opacity = 0.32,
      rot: V3 = [0, 0, 0]
    ) => {
      const m = new THREE.Mesh(geo, this.glassPhong(color, opacity));
      m.position.set(pos[0], pos[1], pos[2]);
      m.rotation.set(rot[0], rot[1], rot[2]);
      target.add(m);
      return m;
    };

    // —— 1. 玻璃水光喷泉（原篝火位） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [
        cyl(0.88, 0.94, 0.12, 22, C.foam, [0, 0.06, 0]),
        part(new THREE.TorusGeometry(0.82, 0.07, 8, 28), C.white, [0, 0.14, 0], [Math.PI / 2, 0, 0]),
        cyl(0.2, 0.32, 0.46, 14, C.white, [0, 0.36, 0]),
        part(new THREE.TorusGeometry(0.28, 0.045, 8, 20), C.aqua, [0, 0.5, 0], [Math.PI / 2, 0, 0]),
        cyl(0.52, 0.56, 0.07, 18, C.ice, [0, 0.2, 0]),
      ];
      // 三片水晶水翼
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + 0.4;
        parts.push(
          part(new THREE.ConeGeometry(0.15, 0.56, 5), C.aqua, [Math.cos(a) * 0.56, 0.42, Math.sin(a) * 0.56], [0.2 * Math.sin(a), a, -0.2 * Math.cos(a)])
        );
      }
      g.add(this.toon(mergeColored(parts), { thick: 0.8 }));

      // 玻璃罩 + 旋转光核
      addGlass(g, new THREE.SphereGeometry(0.44, 20, 14), C.ice, [0, 0.98, 0], 0.28);
      const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.19, 0), this.glowMat(C.glowCyan, 0.95));
      core.position.y = 0.95;
      g.add(core);
      this.heroCore = core;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.022, 6, 28), this.glowMat(C.white, 0.88));
      ring.position.y = 0.95;
      ring.rotation.x = Math.PI / 2;
      g.add(ring);
      this.heroRing = ring;

      // 水花喷流（复用篝火数组）
      const defs: Array<[number, number, number, number, number]> = [
        [C.cyan, 0.24, 0.62, 0.54, 0.72],
        [C.aqua, 0.17, 0.5, 0.58, 0.78],
        [0xffffff, 0.09, 0.34, 0.62, 0.85],
      ];
      defs.forEach(([color, r, h, y, op], i) => {
        const geo = new THREE.ConeGeometry(r, h, 8);
        geo.translate(0, h * 0.5, 0);
        const f = new THREE.Mesh(geo, this.glowMat(color, op));
        f.position.y = y;
        f.rotation.y = i * 0.6;
        f.userData.baseH = h;
        f.userData.baseY = y;
        g.add(f);
        this.flames.push(f);
      });

      g.add(this.glowSprite(C.glowCyan, 3.0, 0.32));
      const warm = this.glowSprite(C.glowWarm, 2.0, 0.2);
      warm.position.y = 0.5;
      g.add(warm);

      // 上升气泡
      const n = 24;
      const pos = new Float32Array(n * 3);
      const data: typeof this.emberData = [];
      for (let i = 0; i < n; i++) {
        const a = rand() * Math.PI * 2;
        const rr = 0.14 + rand() * 0.6;
        const e = { x: Math.cos(a) * rr, z: Math.sin(a) * rr, y: 0.25 + rand() * 1.4, v: 0.08 + rand() * 0.14, ph: rand() * 6 };
        data.push(e);
        pos[i * 3] = e.x;
        pos[i * 3 + 1] = e.y;
        pos[i * 3 + 2] = e.z;
      }
      const eg = new THREE.BufferGeometry();
      eg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      this.embers = new THREE.Points(
        eg,
        new THREE.PointsMaterial({
          color: C.white,
          size: 0.085,
          map: makeStarTexture(),
          transparent: true,
          opacity: 0.85,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          fog: false,
        })
      );
      g.add(this.embers);
      this.emberData = data;

      this.fireLight = new THREE.PointLight(0xaeeeff, this.look.fireBase, 14, 1.8);
      this.fireLight.position.set(0, 1.05, 0);
      g.add(this.fireLight);
      this.finishSpot('fire', g);
    }

    // —— 2. 玻璃头盔探险者（原露营者） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [];
      for (const sx of [-0.14, 0.14]) {
        parts.push(box(0.18, 0.12, 0.3, C.cyan, [sx, 0.07, 0.05]));
        parts.push(cap(0.1, 0.26, C.white, [sx, 0.34, 0]));
        parts.push(box(0.17, 0.06, 0.19, C.aqua, [sx, 0.5, 0]));
      }
      // 白色圆润宇航服 + 蓝色腰带
      parts.push(cap(0.27, 0.3, C.white, [0, 0.78, 0]));
      parts.push(part(new THREE.TorusGeometry(0.27, 0.045, 8, 20), C.cyan, [0, 0.66, 0], [Math.PI / 2, 0, 0]));
      parts.push(box(0.16, 0.12, 0.05, C.aqua, [0, 0.86, 0.25]));
      // 手臂前伸
      parts.push(cap(0.085, 0.26, C.white, [-0.36, 0.82, 0.12], [0.7, 0, 0.3]));
      parts.push(cap(0.085, 0.26, C.white, [0.36, 0.82, 0.12], [0.7, 0, -0.3]));
      parts.push(sph(0.09, C.foam, [-0.39, 0.72, 0.3]));
      parts.push(sph(0.09, C.foam, [0.39, 0.72, 0.3]));
      // 氧气罐背包
      parts.push(cyl(0.11, 0.11, 0.44, 10, C.aqua, [0, 0.82, -0.3]));
      parts.push(sph(0.11, C.foam, [0, 1.04, -0.3]));
      parts.push(box(0.05, 0.16, 0.05, C.cyan, [0.19, 0.9, -0.28]));
      g.add(this.toon(mergeColored(parts), { thick: 0.85 }));

      const body = new THREE.Group();
      body.add(g);
      const head = new THREE.Group();
      head.position.set(0, 1.3, 0);
      const hp: Part[] = [
        sph(0.23, C.foam, [0, 0.02, 0]),
        box(0.22, 0.08, 0.06, C.white, [0, 0.14, 0.19]),
        sph(0.045, C.dark, [-0.085, 0.04, 0.2]),
        sph(0.045, C.dark, [0.085, 0.04, 0.2]),
        part(new THREE.TorusGeometry(0.2, 0.04, 8, 20), C.white, [0, -0.1, 0], [Math.PI / 2, 0, 0]),
      ];
      head.add(this.toon(mergeColored(hp), { thick: 0.75 }));
      // 圆形玻璃头盔
      addGlass(head, new THREE.SphereGeometry(0.36, 20, 14), C.ice, [0, 0.04, 0], 0.24);
      const glassRim = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.02, 6, 24), this.glowMat(C.white, 0.7));
      glassRim.position.set(0, 0.04, 0);
      head.add(glassRim);
      body.add(head);
      this.camperBody = body;
      this.camperHead = head;
      g.add(body);
      this.finishSpot('camper', g);
    }

    // —— 3. 泳圈小狗（原柴犬） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [];
      parts.push(cap(0.22, 0.38, C.white, [0, 0.42, 0], [0, 0, Math.PI / 2]));
      parts.push(cap(0.12, 0.12, C.foam, [0.22, 0.52, 0.12], [0.5, 0, 0]));
      parts.push(sph(0.21, C.white, [0, 0.56, 0.26]));
      parts.push(sph(0.1, C.foam, [0, 0.5, 0.42], [1, 0.8, 1]));
      parts.push(sph(0.065, C.dark, [0, 0.53, 0.51]));
      for (const sx of [-0.14, 0.14]) {
        parts.push(part(new THREE.ConeGeometry(0.07, 0.18, 6), C.aqua, [sx, 0.72, 0.22], [0.15, 0, sx > 0 ? -0.25 : 0.25]));
        parts.push(cap(0.065, 0.16, C.foam, [sx * 1.2, 0.22, 0.16]));
        parts.push(cap(0.065, 0.14, C.foam, [sx * 1.1, 0.22, -0.18]));
      }
      // 水蓝泳圈
      parts.push(part(new THREE.TorusGeometry(0.34, 0.1, 10, 24), C.coral, [0, 0.38, 0], [Math.PI / 2, 0, 0]));
      parts.push(part(new THREE.TorusGeometry(0.34, 0.035, 8, 24), C.white, [0, 0.44, 0], [Math.PI / 2, 0, 0]));
      g.add(this.toon(mergeColored(parts), { thick: 0.8 }));
      const tail = new THREE.Group();
      tail.position.set(0, 0.5, -0.26);
      const tp: Part[] = [cap(0.055, 0.22, C.white, [0, 0.12, -0.08], [-0.7, 0, 0]), sph(0.08, C.foam, [0, 0.22, -0.18])];
      tail.add(this.toon(mergeColored(tp), { thick: 0.75 }));
      g.add(tail);
      this.dogTail = tail;
      g.add(this.glowSprite(C.glowCyan, 1.6, 0.18));
      this.finishSpot('dog', g);
    }

    // —— 4. 玻璃气泡猫（原三花猫） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [];
      parts.push(cap(0.2, 0.3, C.white, [0, 0.3, -0.04], [0, 0, Math.PI / 2]));
      parts.push(sph(0.2, C.white, [0.2, 0.46, 0.12]));
      parts.push(sph(0.1, C.foam, [0.2, 0.4, 0.27], [1, 0.8, 1]));
      for (const sx of [-0.07, 0.07]) {
        parts.push(part(new THREE.ConeGeometry(0.065, 0.17, 6), C.aqua, [0.2 + sx, 0.62, 0.1], [0, 0, sx > 0 ? -0.22 : 0.22]));
      }
      parts.push(part(new THREE.TorusGeometry(0.17, 0.055, 8, 20), C.aqua, [0.2, 0.36, 0.12], [0, Math.PI / 2, 0]));
      // 玻璃气泡罩
      addGlass(g, new THREE.SphereGeometry(0.31, 18, 12), C.ice, [0.2, 0.5, 0.12], 0.26);
      for (const sx of [-0.06, 0.06]) {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.025, 8, 6), this.glowMat(C.cyan));
        eye.position.set(0.2 + sx, 0.49, 0.3);
        g.add(eye);
      }
      g.add(this.toon(mergeColored(parts), { thick: 0.8 }));
      const tail = new THREE.Group();
      tail.position.set(-0.2, 0.34, -0.06);
      const tp: Part[] = [cap(0.05, 0.24, C.aqua, [-0.1, 0.14, -0.1], [0.4, 0, 0.9]), sph(0.075, C.foam, [-0.22, 0.28, -0.14])];
      tail.add(this.toon(mergeColored(tp), { thick: 0.75 }));
      g.add(tail);
      this.catTail = tail;
      g.add(this.glowSprite(C.mint, 1.4, 0.16));
      this.finishSpot('cat', g);
    }

    // —— 5. 玻璃穹顶馆（原帐篷） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [
        cyl(1.22, 1.32, 0.18, 24, C.foam, [0, 0.09, 0]),
        part(new THREE.TorusGeometry(1.2, 0.09, 8, 30), C.white, [0, 0.2, 0], [Math.PI / 2, 0, 0]),
        cyl(0.5, 0.62, 0.14, 16, C.white, [0, 0.24, 0]),
        // 内部暖光小桌
        cyl(0.22, 0.26, 0.3, 12, C.sand, [0, 0.42, 0]),
        sph(0.16, C.coral, [0.15, 0.47, 0.2]),
        cyl(0.05, 0.05, 0.5, 6, C.white, [0.42, 0.52, -0.12]),
        sph(0.15, C.leaf, [0.42, 0.82, -0.12]),
      ];
      // 门框
      parts.push(box(0.16, 0.78, 0.16, C.white, [-0.36, 0.5, 1.1]));
      parts.push(box(0.16, 0.78, 0.16, C.white, [0.36, 0.5, 1.1]));
      parts.push(box(0.88, 0.14, 0.18, C.white, [0, 0.94, 1.1]));
      g.add(this.toon(mergeColored(parts), { thick: 0.82 }));

      // 半球玻璃穹顶 + 白色肋环
      addGlass(g, new THREE.SphereGeometry(1.34, 28, 18, 0, Math.PI * 2, 0, Math.PI / 2), C.aqua, [0, 0.2, 0], 0.30);
      for (const [r, y] of [[1.2, 0.24], [1.02, 0.68], [0.68, 1.08]] as Array<[number, number]>) {
        const rib = new THREE.Mesh(
          new THREE.TorusGeometry(r, 0.035, 6, 30),
          new THREE.MeshBasicMaterial({ color: C.white, fog: false })
        );
        rib.position.y = y;
        rib.rotation.x = Math.PI / 2;
        g.add(rib);
      }
      // 顶部水晶顶饰
      const fin = new THREE.Mesh(new THREE.OctahedronGeometry(0.15, 0), this.glowMat(C.glowWarm, 0.95));
      fin.position.y = 1.62;
      g.add(fin);
      // 玻璃门扇
      const door = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.66, 0.04), this.glassPhong(C.ice, 0.4));
      door.position.set(0, 0.53, 1.12);
      g.add(door);
      g.add(this.glowSprite(C.glowWarm, 3.2, 0.34));
      this.finishSpot('tent', g);
    }

    // —— 6. 水滴玻璃露营舱（原面包车） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [
        cap(0.56, 1.72, C.white, [0, 0.88, 0], [0, 0, Math.PI / 2]),
        box(2.9, 0.12, 1.0, C.foam, [0, 0.5, 0]),
        // 悬浮滑橇
        box(0.7, 0.16, 0.36, C.aqua, [-0.75, 0.22, 0.42]),
        box(0.7, 0.16, 0.36, C.aqua, [0.75, 0.22, 0.42]),
        box(0.7, 0.16, 0.36, C.aqua, [-0.75, 0.22, -0.42]),
        box(0.7, 0.16, 0.36, C.aqua, [0.75, 0.22, -0.42]),
        // 车顶冲浪板
        cap(0.14, 1.3, C.coral, [0.05, 1.56, -0.18], [0, 0, Math.PI / 2]),
        box(0.5, 0.1, 0.72, C.aqua, [0.1, 1.47, -0.18]),
      ];
      g.add(this.toon(mergeColored(parts), { thick: 0.84 }));
      // 玻璃座舱罩
      addGlass(g, new THREE.SphereGeometry(0.5, 20, 14), C.ice, [0.72, 1.02, 0], 0.34).scale.set(1.15, 0.9, 0.88);
      // 侧窗玻璃带
      addGlass(g, new THREE.BoxGeometry(1.5, 0.3, 0.86), C.aqua, [-0.25, 1.1, 0], 0.28);
      // 蓝色灯带 + 尾灯
      const strip = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.055, 0.04), this.glowMat(C.glowCyan, 0.9));
      strip.position.set(0, 0.62, 0.57);
      g.add(strip);
      const tail = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), this.glowMat(C.coral));
      tail.position.set(-1.5, 0.82, 0.28);
      g.add(tail);
      // 浮空气泡
      for (let i = 0; i < 3; i++) {
        addGlass(g, new THREE.SphereGeometry(0.09 + i * 0.03, 12, 10), C.white, [1.2, 1.35 + i * 0.22, -0.3 + i * 0.25], 0.3);
      }
      g.add(this.glowSprite(C.glowCyan, 2.4, 0.22));
      this.finishSpot('van', g);
    }

    // —— 7. 水幕玻璃屏（原幕布） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [
        cyl(0.86, 0.94, 0.12, 20, C.foam, [0, 0.06, 0]),
        box(0.18, 2.0, 0.2, C.white, [-1.25, 0.98, 0]),
        box(0.18, 2.0, 0.2, C.white, [1.25, 0.98, 0]),
        box(2.7, 0.16, 0.22, C.white, [0, 1.98, 0]),
        box(2.2, 0.1, 0.16, C.aqua, [0, 1.05, -0.05]),
        // 珊瑚色小浮标
        sph(0.16, C.coral, [-0.98, 0.28, 0.46]),
        sph(0.12, C.pink, [1.0, 0.26, 0.42]),
      ];
      g.add(this.toon(mergeColored(parts), { thick: 0.82 }));
      const tex = makeTerminalScreenTexture(512, 320, 'aqua');
      const screen = new THREE.Mesh(new THREE.PlaneGeometry(2.26, 1.3), new THREE.MeshBasicMaterial({ map: tex, fog: false }));
      screen.position.set(0, 1.55, 0.02);
      g.add(screen);
      addGlass(g, new THREE.BoxGeometry(2.42, 1.46, 0.05), C.ice, [0, 1.55, 0.0], 0.22);
      // 水幕流线
      for (let i = 0; i < 3; i++) {
        const drop = new THREE.Mesh(new THREE.CapsuleGeometry(0.03, 0.16, 4, 6), this.glowMat(C.glowCyan, 0.7));
        drop.position.set(-0.7 + i * 0.7, 0.65 + i * 0.12, 0.25);
        g.add(drop);
      }
      g.add(this.glowSprite(C.cyan, 2.8, 0.28));
      this.finishSpot('screen', g);
    }

    // —— 8. 玻璃折射望远镜（原望远镜） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [
        cyl(0.46, 0.54, 0.1, 16, C.foam, [0, 0.05, 0]),
        cyl(0.06, 0.07, 1.06, 8, C.white, [0, 0.56, 0]),
        part(new THREE.TorusGeometry(0.3, 0.04, 6, 18), C.aqua, [0, 0.3, 0], [Math.PI / 2, 0, 0]),
        // 主镜筒
        cyl(0.2, 0.25, 1.15, 16, C.white, [0, 1.32, 0.06], [1.02, 0, 0]),
        part(new THREE.TorusGeometry(0.24, 0.05, 8, 20), C.aqua, [0, 1.16, -0.14], [1.02, 0, 0]),
        part(new THREE.TorusGeometry(0.2, 0.045, 8, 20), C.coral, [0, 1.45, 0.27], [1.02, 0, 0]),
        // 寻星镜
        cyl(0.06, 0.07, 0.42, 10, C.aqua, [0.22, 1.52, 0.08], [1.02, 0, 0]),
      ];
      g.add(this.toon(mergeColored(parts), { thick: 0.82 }));
      addGlass(g, new THREE.CylinderGeometry(0.17, 0.17, 0.3, 14), C.ice, [0, 1.88, 0.52], 0.28, [1.02, 0, 0]);
      addGlass(g, new THREE.SphereGeometry(0.3, 16, 12), C.ice, [0, 1.34, 0.06], 0.2);
      const lens = new THREE.Mesh(new THREE.CircleGeometry(0.19, 18), this.glowMat(C.glowCyan, 0.95));
      lens.position.set(0, 1.82, 0.5);
      lens.rotation.x = -1.02 + Math.PI / 2;
      lens.lookAt(new THREE.Vector3(0, 2.2, 1.7));
      g.add(lens);
      // 星点光晕
      g.add(this.glowSprite(C.glowCyan, 2.0, 0.28));
      this.finishSpot('telescope', g);
    }

    // —— 9. 水光浮台掌机（原掌机） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [
        cyl(0.58, 0.68, 0.14, 20, C.foam, [0, 0.07, 0]),
        part(new THREE.TorusGeometry(0.55, 0.06, 8, 24), C.white, [0, 0.14, 0], [Math.PI / 2, 0, 0]),
        cyl(0.14, 0.18, 0.48, 12, C.white, [0, 0.38, 0]),
        box(0.72, 0.14, 0.5, C.white, [0, 0.66, 0.04]),
        // 两侧浮水叶片
        cyl(0.26, 0.26, 0.04, 14, C.leaf, [-0.72, 0.08, 0.28]),
        cyl(0.2, 0.2, 0.04, 14, C.leaf, [0.76, 0.08, -0.18]),
        sph(0.09, C.pink, [-0.72, 0.14, 0.28]),
      ];
      g.add(this.toon(mergeColored(parts), { thick: 0.82 }));
      // 可倾斜的玻璃掌机
      const panel = new THREE.Group();
      panel.position.set(0, 0.92, 0.06);
      panel.rotation.x = -0.42;
      const pp: Part[] = [
        box(0.66, 0.44, 0.08, C.white, [0, 0, 0]),
        box(0.42, 0.05, 0.06, C.coral, [-0.1, -0.14, 0.06]),
        sph(0.045, C.aqua, [0.25, -0.14, 0.06]),
        sph(0.045, C.aqua, [0.14, -0.14, 0.06]),
      ];
      panel.add(this.toon(mergeColored(pp), { thick: 0.76 }));
      addGlass(panel, new THREE.BoxGeometry(0.5, 0.32, 0.03), C.ice, [0, 0.03, 0.055], 0.25);
      const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.48, 0.3), this.glowMat(C.aqua, 0.95));
      scr.position.set(0, 0.03, 0.071);
      panel.add(scr);
      const scr2 = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.035), this.glowMat(C.white, 0.9));
      scr2.position.set(-0.04, 0.09, 0.074);
      panel.add(scr2);
      g.add(panel);
      g.add(this.glowSprite(C.cyan, 2.0, 0.22));
      this.finishSpot('console', g);
    }

    // —— 10. 玻璃标本罐与贝壳箱（原补给箱） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [
        box(1.35, 0.14, 1.0, C.foam, [0, 0.07, 0]),
        box(1.2, 0.46, 0.86, C.white, [0, 0.36, 0]),
        box(1.26, 0.08, 0.92, C.aqua, [0, 0.62, 0]),
        // 珊瑚与贝壳
        cyl(0.04, 0.06, 0.46, 6, C.coral, [-0.48, 0.85, 0.18], [0.2, 0, 0.25]),
        cyl(0.035, 0.05, 0.34, 6, C.pink, [-0.3, 0.8, 0.2], [-0.2, 0, -0.35]),
        sph(0.16, C.white, [0.46, 0.76, 0.2], [1, 0.6, 1]),
        sph(0.1, C.glowWarm, [-0.12, 0.72, 0.25]),
      ];
      g.add(this.toon(mergeColored(parts), { thick: 0.82 }));
      // 三只玻璃标本罐
      const jarPos: V3[] = [[-0.34, 0.95, -0.16], [0.08, 1.05, -0.2], [0.44, 0.9, -0.1]];
      jarPos.forEach((p, i) => {
        const jar = addGlass(g, new THREE.CylinderGeometry(0.17, 0.17, 0.42 + i * 0.06, 14), C.ice, [p[0], p[1], p[2]], 0.34);
        const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.06, 14), new THREE.MeshBasicMaterial({ color: C.aqua, fog: false }));
        lid.position.set(p[0], p[1] + 0.23 + i * 0.03, p[2]);
        g.add(lid);
        const specimen = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), this.glowMat(i === 1 ? C.coral : C.glowCyan, 0.9));
        specimen.position.set(p[0], p[1] - 0.04, p[2]);
        g.add(specimen);
        jar.renderOrder = 1;
      });
      g.add(this.glowSprite(C.glowCyan, 2.2, 0.24));
      this.finishSpot('crate', g);
    }
  }

  /** 清透装饰：浅水池、涟漪环、珊瑚、水草、睡莲、漂浮玻璃气泡。 */
  private buildDecorAqua() {
    const C = AQ;
    const rand = makeRng(8821);
    const parts: Part[] = [];
    const bubbles = new THREE.Group();
    const surf = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const n = new THREE.Vector3();
    const pos = new THREE.Vector3();
    const one = new THREE.Vector3(1, 1, 1);
    const onSurface = (p: Part, x: number, z: number, yaw: number) => {
      const y = this.groundY(x, z);
      n.set(x, y, z).normalize();
      pos.set(x, y, z);
      q.setFromUnitVectors(UP, n).multiply(new THREE.Quaternion().setFromAxisAngle(UP, yaw));
      surf.compose(pos, q, one);
      p.matrix.premultiply(surf);
      return p;
    };
    const worldAt = (x: number, z: number, up: number) => {
      const y = this.groundY(x, z);
      return new THREE.Vector3(x, y, z).addScaledVector(new THREE.Vector3(x, y, z).normalize(), up);
    };

    // 四片浅水玻璃池 + 涟漪
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + 0.5;
      const r = 9 + rand() * 3.4;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const rad = 0.9 + rand() * 0.7;
      const pool = new THREE.Mesh(new THREE.CylinderGeometry(rad, rad, 0.035, 22), this.glassPhong(C.aqua, 0.42));
      const wp = worldAt(x, z, 0.06);
      pool.position.copy(wp);
      pool.quaternion.setFromUnitVectors(UP, n.set(x, this.groundY(x, z), z).normalize());
      bubbles.add(pool);
      parts.push(onSurface(part(new THREE.TorusGeometry(rad, 0.045, 6, 26), C.white, [0, 0.075, 0], [Math.PI / 2, 0, 0]), x, z, rand() * 6));
    }

    // 营地近景的水面涟漪环与睡莲，让浅色地表有玻璃水面的细节
    for (let i = 0; i < 8; i++) {
      const a = i * 0.86 + 0.25;
      const r = 3.6 + (i % 3) * 1.35;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const rr = 0.42 + (i % 4) * 0.17;
      parts.push(
        onSurface(
          part(new THREE.TorusGeometry(rr, 0.032, 6, 26), i % 2 ? C.white : C.aqua, [0, 0.045, 0], [Math.PI / 2, 0, 0]),
          x,
          z,
          a
        )
      );
      if (i % 3 === 0) {
        parts.push(onSurface(part(new THREE.CylinderGeometry(rr * 0.5, rr * 0.5, 0.04, 14), C.leaf, [0.12, 0.06, -0.06]), x, z, a));
        parts.push(onSurface(part(new THREE.SphereGeometry(0.075, 8, 6), C.pink, [0.16, 0.13, -0.04]), x, z, a));
      }
    }

    for (let i = 0; i < 54; i++) {
      const a = rand() * Math.PI * 2;
      const r = 7.8 + rand() * 8.6;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const yaw = rand() * Math.PI * 2;
      const kind = rand();
      if (kind < 0.26) {
        // 珊瑚枝
        const col = rand() < 0.5 ? C.coral : rand() < 0.5 ? C.pink : C.glowWarm;
        for (let k = 0; k < 3; k++) {
          parts.push(
            onSurface(
              part(
                new THREE.CylinderGeometry(0.045, 0.075, 0.42 + rand() * 0.32, 6),
                col,
                [(rand() - 0.5) * 0.3, 0.24, (rand() - 0.5) * 0.3],
                [(rand() - 0.5) * 0.7, 0, (rand() - 0.5) * 0.7]
              ),
              x,
              z,
              yaw
            )
          );
        }
        parts.push(onSurface(part(new THREE.SphereGeometry(0.2, 10, 8), col, [0, 0.08, 0], [0, 0, 0], [1, 0.6, 1]), x, z, yaw));
      } else if (kind < 0.5) {
        // 水草/叶片
        const col = rand() < 0.5 ? C.leaf : C.mint;
        for (let k = 0; k < 3; k++) {
          parts.push(
            onSurface(
              part(
                new THREE.CapsuleGeometry(0.07, 0.38 + rand() * 0.34, 4, 8),
                col,
                [(rand() - 0.5) * 0.36, 0.28, (rand() - 0.5) * 0.36],
                [(rand() - 0.5) * 0.5, 0, (rand() - 0.5) * 0.5]
              ),
              x,
              z,
              yaw
            )
          );
        }
      } else if (kind < 0.72) {
        // 睡莲叶 + 小花
        const s = 0.28 + rand() * 0.34;
        parts.push(onSurface(part(new THREE.CylinderGeometry(s, s, 0.04, 14), C.leaf, [0, 0.04, 0]), x, z, yaw));
        if (rand() < 0.5) {
          parts.push(onSurface(part(new THREE.SphereGeometry(0.08, 8, 6), C.pink, [0.06, 0.11, 0.02]), x, z, yaw));
        }
      } else if (kind < 0.9) {
        // 贝壳/卵石
        const s = 0.16 + rand() * 0.24;
        parts.push(
          onSurface(
            part(new THREE.SphereGeometry(s, 10, 8), rand() < 0.5 ? C.white : C.foam, [0, s * 0.3, 0], [0, 0, 0], [1, 0.55, 1]),
            x,
            z,
            yaw
          )
        );
      } else {
        // 小水晶水滴
        parts.push(
          onSurface(
            part(new THREE.OctahedronGeometry(0.14 + rand() * 0.1, 0), C.glowCyan, [0, 0.18, 0], [0, rand() * 3, 0]),
            x,
            z,
            yaw
          )
        );
      }
    }
    this.scene.add(this.toon(mergeColored(parts), { thick: 0.72 }));

    // 漂浮的透明玻璃气泡
    const bubbleGeo = new THREE.SphereGeometry(1, 14, 10);
    for (let i = 0; i < 22; i++) {
      const a = rand() * Math.PI * 2;
      const r = 8 + rand() * 7.5;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const s = 0.16 + rand() * 0.26;
      const mat = this.glassPhong(i % 3 === 0 ? C.glowWarm : C.ice, 0.3);
      const m = new THREE.Mesh(bubbleGeo, mat);
      m.position.copy(worldAt(x, z, 0.8 + rand() * 2.4));
      m.scale.setScalar(s);
      bubbles.add(m);
    }
    this.scene.add(bubbles);
    // 几处柔光
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + 1.1;
      const r = 9.6 + rand() * 4;
      const sp = this.glowSprite(i % 2 ? C.glowCyan : C.glowWarm, 2.6 + rand(), 0.26);
      sp.position.copy(worldAt(Math.cos(a) * r, Math.sin(a) * r, 0.9));
      this.scene.add(sp);
    }
  }

  // ==================== 主题场景：明快（几何积木世界） ====================

  /**
   * 明快 3D 场景：
   * Material 3 式明快几何：方块、锥体、圆柱与圆角大色块，紫调暮色 + 糖果色积木。
   */
  private buildCampLumen() {
    const C = LU;
    const rand = makeRng(6262);
    const box = (w: number, h: number, d: number, color: number, pos: V3, rot: V3 = [0, 0, 0]) =>
      part(new THREE.BoxGeometry(w, h, d), color, pos, rot);
    const cyl = (rt: number, rb: number, h: number, seg: number, color: number, pos: V3, rot: V3 = [0, 0, 0]) =>
      part(new THREE.CylinderGeometry(rt, rb, h, seg), color, pos, rot);
    const sph = (r: number, color: number, pos: V3, scl: V3 | number = 1) =>
      part(new THREE.SphereGeometry(r, 14, 10), color, pos, [0, 0, 0], scl);
    const cone = (r: number, h: number, seg: number, color: number, pos: V3, rot: V3 = [0, 0, 0]) =>
      part(new THREE.ConeGeometry(r, h, seg), color, pos, rot);

    // —— 1. 几何积木火塔（原篝火位） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [];
      const ringCols = [C.yellow, C.teal, C.pink, C.blue, C.lavender, C.peach];
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        parts.push(
          box(0.26, 0.2, 0.26, ringCols[i % ringCols.length], [Math.cos(a) * 0.62, 0.1, Math.sin(a) * 0.62], [0, a + 0.4, 0])
        );
      }
      parts.push(box(0.76, 0.14, 0.76, C.deep, [0, 0.07, 0], [0, Math.PI / 4, 0]));
      parts.push(box(0.5, 0.26, 0.5, C.violet, [0, 0.27, 0], [0, 0.2, 0]));
      parts.push(box(0.4, 0.26, 0.4, C.purple, [0, 0.53, 0], [0, 0.75, 0]));
      g.add(this.toon(mergeColored(parts), { thick: 0.95 }));

      // 旋转发光几何核心 + 环
      const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.21, 0), this.glowMat(C.yellow, 0.96));
      core.position.y = 0.95;
      g.add(core);
      this.heroCore = core;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.028, 4, 20), this.glowMat(C.pink, 0.9));
      ring.position.y = 0.95;
      ring.rotation.x = Math.PI / 2;
      g.add(ring);
      this.heroRing = ring;

      // 三角火苗（黄 / 粉 / 橙）
      const defs: Array<[number, number, number, number, number]> = [
        [C.pink, 0.25, 0.72, 0.62, 0.86],
        [C.yellow, 0.18, 0.54, 0.68, 0.9],
        [0xfff7d6, 0.09, 0.32, 0.72, 0.92],
      ];
      defs.forEach(([color, r, h, y, op], i) => {
        const geo = new THREE.ConeGeometry(r, h, 4);
        geo.translate(0, h * 0.5, 0);
        const f = new THREE.Mesh(geo, this.glowMat(color, op));
        f.position.y = y;
        f.rotation.y = i * 0.7;
        f.userData.baseH = h;
        f.userData.baseY = y;
        g.add(f);
        this.flames.push(f);
      });
      g.add(this.glowSprite(C.yellow, 3.1, 0.34));
      const pinkGlow = this.glowSprite(C.pink, 2.2, 0.24);
      pinkGlow.position.y = 0.5;
      g.add(pinkGlow);

      // 方形纸屑上升粒子
      const n = 26;
      const pos = new Float32Array(n * 3);
      const data: typeof this.emberData = [];
      for (let i = 0; i < n; i++) {
        const a = rand() * Math.PI * 2;
        const rr = 0.18 + rand() * 0.55;
        const e = { x: Math.cos(a) * rr, z: Math.sin(a) * rr, y: 0.3 + rand() * 1.35, v: 0.1 + rand() * 0.16, ph: rand() * 6 };
        data.push(e);
        pos[i * 3] = e.x;
        pos[i * 3 + 1] = e.y;
        pos[i * 3 + 2] = e.z;
      }
      const eg = new THREE.BufferGeometry();
      eg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      this.embers = new THREE.Points(
        eg,
        new THREE.PointsMaterial({
          color: C.yellow,
          size: 0.095,
          map: makeStarTexture(),
          transparent: true,
          opacity: 0.92,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          fog: false,
        })
      );
      g.add(this.embers);
      this.emberData = data;

      this.fireLight = new THREE.PointLight(0xffd9a0, this.look.fireBase, 14, 1.8);
      this.fireLight.position.set(0, 1.05, 0);
      g.add(this.fireLight);
      this.finishSpot('fire', g);
    }

    // —— 2. 积木宇航员（原露营者） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [];
      for (const sx of [-0.14, 0.14]) {
        parts.push(box(0.18, 0.3, 0.2, C.violet, [sx, 0.2, 0]));
        parts.push(box(0.22, 0.12, 0.3, C.teal, [sx, 0.06, 0.04]));
      }
      // 方块躯干 + 胸前色块
      parts.push(box(0.58, 0.5, 0.38, C.lavender, [0, 0.74, 0]));
      parts.push(box(0.28, 0.2, 0.04, C.teal, [0, 0.8, 0.2]));
      parts.push(box(0.14, 0.06, 0.05, C.yellow, [0.02, 0.82, 0.225]));
      parts.push(box(0.6, 0.08, 0.4, C.violet, [0, 0.52, 0]));
      // 方块手臂
      parts.push(box(0.16, 0.4, 0.2, C.purple, [-0.38, 0.8, 0.06], [0.5, 0, 0.1]));
      parts.push(box(0.16, 0.4, 0.2, C.purple, [0.38, 0.8, 0.06], [0.5, 0, -0.1]));
      parts.push(box(0.16, 0.16, 0.16, C.yellow, [-0.4, 0.76, 0.28]));
      parts.push(box(0.16, 0.16, 0.16, C.pink, [0.4, 0.76, 0.28]));
      // 背包方块
      parts.push(box(0.44, 0.42, 0.2, C.blue, [0, 0.8, -0.3]));
      parts.push(box(0.2, 0.12, 0.08, C.yellow, [0, 0.9, -0.42]));
      parts.push(cyl(0.025, 0.025, 0.26, 6, C.teal, [0.16, 1.18, -0.28]));
      g.add(this.toon(mergeColored(parts), { thick: 0.98 }));

      const body = new THREE.Group();
      body.add(g);
      const head = new THREE.Group();
      head.position.set(0, 1.25, 0);
      const hp: Part[] = [
        box(0.46, 0.4, 0.42, C.skin, [0, 0.1, 0]),
        box(0.5, 0.14, 0.46, C.violet, [0, 0.32, 0]),
        box(0.2, 0.12, 0.16, C.yellow, [0, 0.42, 0]),
        box(0.2, 0.12, 0.06, C.lavender, [-0.28, 0.16, 0]),
        box(0.2, 0.12, 0.06, C.lavender, [0.28, 0.16, 0]),
      ];
      head.add(this.toon(mergeColored(hp), { thick: 0.92 }));
      const visor = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.14, 0.04), this.glowMat(C.mint, 0.96));
      visor.position.set(0, 0.13, 0.215);
      head.add(visor);
      const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.03), this.glowMat(C.yellow));
      eyeL.position.set(-0.09, 0.13, 0.24);
      const eyeR = eyeL.clone();
      eyeR.position.x = 0.09;
      head.add(eyeL, eyeR);
      body.add(head);
      this.camperBody = body;
      this.camperHead = head;
      g.add(body);
      this.finishSpot('camper', g);
    }

    // —— 3. 方块柯基（原柴犬） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [];
      parts.push(box(0.64, 0.26, 0.36, C.peach, [0, 0.4, 0]));
      parts.push(box(0.3, 0.28, 0.38, C.cream, [0.24, 0.39, 0]));
      for (const sx of [-0.22, 0.22]) {
        for (const sz of [-0.12, 0.14]) {
          parts.push(box(0.14, 0.24, 0.14, sz > 0 ? C.cream : C.peach, [sx, 0.19, sz]));
          parts.push(box(0.16, 0.07, 0.16, C.deep, [sx, 0.04, sz + 0.02]));
        }
      }
      parts.push(box(0.38, 0.32, 0.32, C.peach, [0, 0.62, 0.24]));
      parts.push(box(0.2, 0.14, 0.12, C.cream, [0, 0.52, 0.42]));
      parts.push(box(0.07, 0.05, 0.04, C.ink, [0, 0.54, 0.49]));
      for (const sx of [-0.13, 0.13]) {
        parts.push(cone(0.1, 0.24, 4, C.peach, [sx, 0.86, 0.22], [0, Math.PI / 4, sx > 0 ? -0.15 : 0.15]));
      }
      parts.push(box(0.66, 0.08, 0.38, C.teal, [0, 0.55, 0]));
      parts.push(box(0.14, 0.08, 0.06, C.yellow, [0, 0.55, 0.21]));
      g.add(this.toon(mergeColored(parts), { thick: 0.92 }));
      for (const sx of [-0.09, 0.09]) {
        const eye = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.07, 0.03), this.glowMat(C.ink));
        eye.position.set(sx, 0.66, 0.405);
        g.add(eye);
      }
      const tail = new THREE.Group();
      tail.position.set(0, 0.52, -0.18);
      const tp: Part[] = [
        box(0.12, 0.12, 0.26, C.peach, [0, 0.1, -0.1], [-0.5, 0, 0]),
        box(0.14, 0.14, 0.14, C.cream, [0, 0.2, -0.24], [-0.5, 0, 0]),
      ];
      tail.add(this.toon(mergeColored(tp), { thick: 0.86 }));
      g.add(tail);
      this.dogTail = tail;
      g.add(this.glowSprite(C.yellow, 1.5, 0.16));
      this.finishSpot('dog', g);
    }

    // —— 4. 方块猫（原三花猫） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [];
      parts.push(box(0.36, 0.24, 0.48, C.lavender, [0, 0.26, -0.04]));
      parts.push(box(0.4, 0.08, 0.52, C.blue, [0, 0.4, -0.04]));
      for (const sx of [-0.12, 0.12]) {
        for (const sz of [-0.2, 0.12]) parts.push(box(0.11, 0.16, 0.12, C.lilac, [sx, 0.08, sz]));
      }
      parts.push(box(0.34, 0.28, 0.3, C.lilac, [0, 0.48, 0.22]));
      for (const sx of [-0.11, 0.11]) {
        parts.push(cone(0.085, 0.2, 4, C.pink, [sx, 0.69, 0.22], [0, Math.PI / 4, sx > 0 ? -0.12 : 0.12]));
      }
      parts.push(box(0.12, 0.06, 0.04, C.pink, [0, 0.4, 0.38]));
      parts.push(box(0.36, 0.07, 0.12, C.teal, [0, 0.36, 0.18]));
      g.add(this.toon(mergeColored(parts), { thick: 0.92 }));
      for (const sx of [-0.08, 0.08]) {
        const eye = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.055, 0.03), this.glowMat(C.teal));
        eye.position.set(sx, 0.52, 0.38);
        g.add(eye);
      }
      const tail = new THREE.Group();
      tail.position.set(-0.03, 0.32, -0.26);
      const tp: Part[] = [
        box(0.12, 0.12, 0.24, C.blue, [0, 0.16, -0.08], [0.5, 0, 0]),
        box(0.14, 0.14, 0.14, C.pink, [0, 0.32, -0.16], [0.5, 0, 0]),
      ];
      tail.add(this.toon(mergeColored(tp), { thick: 0.86 }));
      g.add(tail);
      this.catTail = tail;
      g.add(this.glowSprite(C.pink, 1.4, 0.16));
      this.finishSpot('cat', g);
    }

    // —— 5. 阶梯积木帐篷（原帐篷） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [
        box(2.44, 0.32, 2.44, C.violet, [0, 0.16, 0]),
        box(1.86, 0.46, 1.86, C.purple, [0, 0.55, 0], [0, 0.06, 0]),
        box(1.28, 0.56, 1.28, C.lavender, [0, 1.06, 0], [0, -0.04, 0]),
        cone(1.12, 0.86, 4, C.pink, [0, 1.77, 0], [0, Math.PI / 4, 0]),
        // 门洞框 + 阶梯
        box(0.7, 0.82, 0.1, C.deep, [0, 0.52, 1.22]),
        box(0.5, 0.64, 0.06, C.peach, [0, 0.48, 1.28]),
        box(0.7, 0.14, 0.34, C.yellow, [0, 0.07, 1.42]),
        box(0.5, 0.14, 0.26, C.teal, [0, 0.21, 1.4]),
        // 两侧积木垛
        box(0.36, 0.36, 0.36, C.teal, [-1.2, 0.18, 0.72], [0, 0.4, 0]),
        box(0.3, 0.3, 0.3, C.yellow, [-1.16, 0.5, 0.68], [0, 0.8, 0]),
        box(0.34, 0.34, 0.34, C.blue, [1.2, 0.17, 0.7], [0, 0.2, 0]),
        box(0.28, 0.28, 0.28, C.pink, [1.18, 0.48, 0.66], [0, 0.6, 0]),
        // 顶部旗杆 + 三角旗
        cyl(0.03, 0.035, 0.6, 6, C.cream, [0, 2.44, 0]),
        box(0.34, 0.2, 0.04, C.yellow, [0.19, 2.6, 0]),
        cyl(0.5, 0.5, 0.03, 18, C.lilac, [0, 0.02, 0]),
      ];
      g.add(this.toon(mergeColored(parts), { thick: 0.96 }));
      const door = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.42, 0.03), this.glowMat(C.yellow, 0.92));
      door.position.set(0, 0.52, 1.32);
      g.add(door);
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.08, 10, 8), this.glowMat(C.yellow, 0.95));
      tip.position.set(0, 2.78, 0);
      g.add(tip);
      const halo = this.glowSprite(C.pink, 3.0, 0.26);
      halo.position.y = 1.1;
      g.add(halo);
      this.finishSpot('tent', g);
    }

    // —— 6. 积木小卡车（原面包车） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [
        box(2.9, 0.22, 1.1, C.deep, [0, 0.5, 0]),
        box(2.5, 0.42, 1.26, C.violet, [-0.1, 0.78, 0]),
        // 驾驶室（后）+ 车头（前）
        box(1.12, 0.68, 1.22, C.lavender, [-0.62, 1.22, 0], [0, 0, 0.03]),
        box(0.86, 0.36, 1.18, C.teal, [0.98, 1.02, 0]),
        box(1.16, 0.1, 1.26, C.yellow, [-0.62, 1.6, 0]),
        // 车顶货箱
        box(0.42, 0.36, 0.72, C.pink, [-0.82, 1.84, 0], [0, 0.12, 0]),
        box(0.36, 0.32, 0.6, C.teal, [-0.3, 1.82, 0], [0, -0.1, 0]),
        box(0.28, 0.28, 0.48, C.yellow, [-0.58, 2.12, 0], [0, 0.2, 0]),
        // 保险杠/灯具
        box(0.14, 0.18, 1.1, C.violet, [1.42, 0.6, 0]),
        box(0.1, 0.14, 0.3, C.yellow, [-1.4, 0.86, 0.42]),
        box(0.1, 0.14, 0.3, C.yellow, [-1.4, 0.86, -0.42]),
        // 遮阳棚三角立柱
        cyl(0.03, 0.03, 0.9, 6, C.cream, [0.9, 1.5, 0.0]),
      ];
      for (const sx of [-0.85, 0.88]) {
        for (const sz of [-0.64, 0.64]) {
          parts.push(cyl(0.26, 0.26, 0.2, 14, C.deep, [sx, 0.3, sz], [Math.PI / 2, 0, 0]));
          parts.push(cyl(0.12, 0.12, 0.22, 10, C.yellow, [sx, 0.3, sz], [Math.PI / 2, 0, 0]));
        }
      }
      g.add(this.toon(mergeColored(parts), { thick: 0.96 }));
      // 车窗发光块
      const win = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.32, 1.16), this.glowMat(C.mint, 0.86));
      win.position.set(-0.16, 1.28, 0);
      g.add(win);
      const front = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.28, 0.96), this.glowMat(C.mint, 0.86));
      front.position.set(-0.04, 1.3, 0);
      const cabwin = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.28, 0.06), this.glowMat(C.pink, 0.86));
      cabwin.position.set(-0.62, 1.3, 0.62);
      g.add(cabwin);
      const cabwin2 = cabwin.clone();
      cabwin2.position.z = -0.62;
      g.add(cabwin2);
      const strip = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.07, 0.04), this.glowMat(C.pink, 0.9));
      strip.position.set(-0.1, 0.82, 0.645);
      g.add(strip);
      g.add(this.glowSprite(C.pink, 2.5, 0.22));
      this.finishSpot('van', g);
    }

    // —— 7. 几何拼贴大屏（原幕布） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [
        box(2.5, 0.22, 0.7, C.violet, [0, 0.11, 0]),
        box(0.52, 1.1, 0.42, C.purple, [-1.06, 0.72, 0]),
        box(0.52, 0.5, 0.42, C.blue, [-1.06, 1.52, 0], [0, 0, 0.08]),
        box(0.5, 1.0, 0.42, C.lavender, [1.06, 0.68, 0]),
        box(0.5, 0.5, 0.42, C.pink, [1.06, 1.44, 0], [0, 0, -0.08]),
        box(2.7, 0.24, 0.34, C.teal, [0, 2.1, 0]),
        box(0.9, 0.24, 0.34, C.yellow, [-0.2, 2.36, 0]),
        // 旁边漂浮积木
        box(0.3, 0.3, 0.3, C.yellow, [-1.55, 1.8, 0.2], [0.4, 0.5, 0.2]),
        box(0.24, 0.24, 0.24, C.teal, [1.52, 2.0, 0.16], [0.3, 0.6, 0.3]),
        sph(0.17, C.pink, [1.42, 1.12, 0.25]),
        cone(0.16, 0.34, 4, C.yellow, [-1.42, 1.2, 0.22], [0, 0.6, 0.2]),
      ];
      g.add(this.toon(mergeColored(parts), { thick: 0.96 }));
      const tex = makeTerminalScreenTexture(512, 320, 'lumen');
      const screen = new THREE.Mesh(new THREE.PlaneGeometry(2.04, 1.28), new THREE.MeshBasicMaterial({ map: tex, fog: false }));
      screen.position.set(0, 1.46, 0.24);
      g.add(screen);
      const frame = new THREE.Mesh(new THREE.BoxGeometry(2.26, 1.48, 0.16), new THREE.MeshBasicMaterial({ color: C.deep, fog: false }));
      frame.position.set(0, 1.46, 0.14);
      g.add(frame);
      // 屏幕底边的小立方体按钮
      for (let i = 0; i < 3; i++) {
        const cube = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.14), this.glowMat([C.pink, C.yellow, C.teal][i]));
        cube.position.set(-0.4 + i * 0.4, 0.38, 0.3);
        g.add(cube);
      }
      g.add(this.glowSprite(C.pink, 3.0, 0.28));
      this.finishSpot('screen', g);
    }

    // —— 8. 积木折射望远镜（原望远镜） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [
        box(0.86, 0.18, 0.86, C.violet, [0, 0.09, 0]),
        box(0.5, 0.16, 0.5, C.teal, [0, 0.26, 0], [0, 0.5, 0]),
        // 三脚架方块腿
        box(0.14, 0.86, 0.14, C.lavender, [-0.26, 0.62, 0.16], [0.22, 0, 0.26]),
        box(0.14, 0.86, 0.14, C.lavender, [0.26, 0.62, 0.16], [0.22, 0, -0.26]),
        box(0.14, 0.86, 0.14, C.purple, [0, 0.62, -0.26], [-0.3, 0, 0]),
        // 镜筒（方块 + 圆柱组合）
        box(0.36, 0.36, 1.0, C.blue, [0, 1.3, 0.12], [0.92, 0, 0]),
        box(0.44, 0.44, 0.22, C.pink, [0, 1.63, 0.62], [0.92, 0, 0]),
        box(0.42, 0.42, 0.16, C.yellow, [0, 1.18, -0.16], [0.92, 0, 0]),
        cyl(0.14, 0.16, 0.44, 12, C.teal, [0.28, 1.4, 0.06], [0.92, 0, 0]),
        sph(0.16, C.purple, [-0.26, 1.05, -0.2]),
        cone(0.18, 0.34, 6, C.yellow, [0, 2.14, 0.9], [0.92, 0, 0]),
      ];
      g.add(this.toon(mergeColored(parts), { thick: 0.96 }));
      const lens = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.28, 0.04), this.glowMat(C.mint, 0.95));
      lens.position.set(0, 1.64, 0.74);
      lens.rotation.x = 0.92;
      g.add(lens);
      g.add(this.glowSprite(C.yellow, 2.0, 0.28));
      this.finishSpot('telescope', g);
    }

    // —— 9. 积木掌机台（原掌机） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [
        box(1.18, 0.2, 0.72, C.violet, [0, 0.1, 0]),
        box(0.82, 0.34, 0.5, C.purple, [0, 0.36, 0]),
        box(1.1, 0.16, 0.74, C.lavender, [0, 0.62, 0]),
        // 侧面堆叠积木
        box(0.3, 0.3, 0.3, C.teal, [-0.78, 0.25, 0.2], [0, 0.4, 0]),
        box(0.26, 0.26, 0.26, C.yellow, [-0.78, 0.52, 0.18], [0, 0.7, 0]),
        box(0.28, 0.28, 0.28, C.pink, [0.8, 0.22, -0.14], [0, 0.3, 0]),
        // 竖琴式天线
        cyl(0.025, 0.025, 0.5, 6, C.cream, [0.42, 0.94, -0.22]),
        sph(0.07, C.yellow, [0.42, 1.2, -0.22]),
      ];
      g.add(this.toon(mergeColored(parts), { thick: 0.96 }));
      // 倾斜屏幕
      const panel = new THREE.Group();
      panel.position.set(0, 0.92, -0.04);
      panel.rotation.x = -0.36;
      const pp: Part[] = [
        box(0.84, 0.5, 0.1, C.deep, [0, 0, 0]),
        box(0.76, 0.09, 0.12, C.pink, [0, -0.2, 0]),
      ];
      panel.add(this.toon(mergeColored(pp), { thick: 0.86 }));
      const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.64, 0.38), this.glowMat(C.purple, 0.95));
      scr.position.set(0, 0.03, 0.056);
      panel.add(scr);
      const bar1 = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.07, 0.02), this.glowMat(C.yellow));
      bar1.position.set(-0.04, 0.12, 0.064);
      panel.add(bar1);
      const bar2 = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.06, 0.02), this.glowMat(C.mint));
      bar2.position.set(-0.1, -0.02, 0.064);
      panel.add(bar2);
      g.add(panel);
      // 桌面彩色按钮
      const btnCols = [C.yellow, C.pink, C.teal, C.blue];
      btnCols.forEach((col, i) => {
        const b = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.06, 0.1), this.glowMat(col, 0.95));
        b.position.set(-0.3 + i * 0.2, 0.72, 0.28);
        g.add(b);
      });
      g.add(this.glowSprite(C.purple, 2.2, 0.26));
      this.finishSpot('console', g);
    }

    // —— 10. 礼物积木箱（原补给箱） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [
        box(0.72, 0.64, 0.72, C.pink, [-0.18, 0.32, 0.06], [0, 0.2, 0]),
        box(0.16, 0.66, 0.16, C.cream, [-0.18, 0.32, 0.06], [0, 0.2, 0]),
        box(0.7, 0.1, 0.16, C.yellow, [-0.18, 0.32, 0.06], [0, 0.2, 0]),
        box(0.56, 0.5, 0.56, C.teal, [0.34, 0.26, -0.12], [0, -0.3, 0]),
        box(0.14, 0.52, 0.14, C.yellow, [0.34, 0.26, -0.12], [0, -0.3, 0]),
        box(0.48, 0.44, 0.48, C.yellow, [-0.06, 0.78, -0.02], [0, 0.5, 0]),
        box(0.12, 0.46, 0.12, C.pink, [-0.06, 0.78, -0.02], [0, 0.5, 0]),
        box(0.28, 0.28, 0.28, C.blue, [-0.1, 1.12, 0], [0, 0.8, 0]),
        box(0.1, 0.3, 0.1, C.cream, [-0.1, 1.12, 0], [0, 0.8, 0]),
        // 小旗帜
        cyl(0.025, 0.03, 0.42, 6, C.cream, [0.44, 0.78, 0.28]),
        box(0.24, 0.16, 0.04, C.coral, [0.57, 0.9, 0.28]),
        // 散落小方块
        box(0.18, 0.18, 0.18, C.lavender, [0.56, 0.09, 0.34], [0, 0.5, 0]),
        box(0.14, 0.14, 0.14, C.teal, [-0.62, 0.07, -0.3], [0, 0.2, 0]),
      ];
      g.add(this.toon(mergeColored(parts), { thick: 0.96 }));
      const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.13, 0), this.glowMat(C.yellow, 0.95));
      gem.position.set(0.34, 0.62, -0.12);
      g.add(gem);
      g.add(this.glowSprite(C.yellow, 2.3, 0.26));
      this.finishSpot('crate', g);
    }
  }

  /** 明快装饰：彩色踏步方砖、积木塔、圆球/锥体/八面体与漂浮几何体。 */
  private buildDecorLumen() {
    const C = LU;
    const rand = makeRng(3131);
    const parts: Part[] = [];
    const floats = new THREE.Group();
    const surf = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const n = new THREE.Vector3();
    const pos = new THREE.Vector3();
    const one = new THREE.Vector3(1, 1, 1);
    const onSurface = (p: Part, x: number, z: number, yaw: number) => {
      const y = this.groundY(x, z);
      n.set(x, y, z).normalize();
      pos.set(x, y, z);
      q.setFromUnitVectors(UP, n).multiply(new THREE.Quaternion().setFromAxisAngle(UP, yaw));
      surf.compose(pos, q, one);
      p.matrix.premultiply(surf);
      return p;
    };
    const worldAt = (x: number, z: number, up: number) => {
      const y = this.groundY(x, z);
      return new THREE.Vector3(x, y, z).addScaledVector(new THREE.Vector3(x, y, z).normalize(), up);
    };
    const cols = [C.violet, C.purple, C.lavender, C.blue, C.teal, C.mint, C.peach, C.coral, C.pink, C.yellow];

    // 外圈彩色踏步方砖
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2 + 0.1;
      const r = 8.2 + (i % 2 ? 0.36 : 0);
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      parts.push(
        onSurface(
          part(new THREE.BoxGeometry(0.85, 0.07, 0.85), cols[i % cols.length], [0, 0.035, 0], [0, a + 0.3, 0]),
          x,
          z,
          a
        )
      );
    }

    for (let i = 0; i < 62; i++) {
      const a = rand() * Math.PI * 2;
      const r = 8.8 + rand() * 7.2;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const yaw = rand() * Math.PI * 2;
      const kind = rand();
      const col = cols[Math.floor(rand() * cols.length)];
      const col2 = cols[Math.floor(rand() * cols.length)];
      if (kind < 0.3) {
        // 积木塔：2–3 层方块
        const s = 0.32 + rand() * 0.26;
        parts.push(onSurface(part(new THREE.BoxGeometry(s, s, s), col, [0, s * 0.5, 0], [0, yaw, 0]), x, z, yaw));
        if (rand() < 0.8) {
          parts.push(onSurface(part(new THREE.BoxGeometry(s * 0.78, s * 0.78, s * 0.78), col2, [0.04, s * 1.34, 0], [0, yaw + 0.5, 0]), x, z, yaw));
        }
        if (rand() < 0.45) {
          parts.push(onSurface(part(new THREE.BoxGeometry(s * 0.5, s * 0.5, s * 0.5), C.yellow, [-0.02, s * 1.95, 0], [0, yaw + 0.9, 0]), x, z, yaw));
        }
      } else if (kind < 0.52) {
        // 圆球 / 半球
        const s = 0.24 + rand() * 0.32;
        parts.push(onSurface(part(new THREE.SphereGeometry(s, 14, 10), col, [0, s * 0.75, 0]), x, z, yaw));
      } else if (kind < 0.72) {
        // 圆锥 / 棱锥
        const rr = 0.26 + rand() * 0.28;
        parts.push(onSurface(part(new THREE.ConeGeometry(rr, rr * 2, rand() < 0.5 ? 4 : 12), col, [0, rr, 0], [0, yaw, 0]), x, z, yaw));
      } else if (kind < 0.88) {
        // 圆柱 / 拱门柱
        const rr = 0.14 + rand() * 0.14;
        const hh = 0.5 + rand() * 0.7;
        parts.push(onSurface(part(new THREE.CylinderGeometry(rr, rr, hh, 12), col, [0, hh * 0.5, 0]), x, z, yaw));
        parts.push(onSurface(part(new THREE.SphereGeometry(rr * 1.1, 10, 8), col2, [0, hh + rr * 0.4, 0]), x, z, yaw));
      } else {
        // 发光的八面体宝石
        parts.push(onSurface(part(new THREE.OctahedronGeometry(0.22 + rand() * 0.12, 0), C.yellow, [0, 0.28, 0], [0, yaw, 0]), x, z, yaw));
      }
    }
    this.scene.add(this.toon(mergeColored(parts), { thick: 0.88 }));

    // 漂浮的几何积木与小宝石
    for (let i = 0; i < 18; i++) {
      const a = rand() * Math.PI * 2;
      const r = 9 + rand() * 6.4;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const col = cols[Math.floor(rand() * cols.length)];
      const s = 0.18 + rand() * 0.22;
      const kind = rand();
      let mesh: THREE.Mesh;
      if (kind < 0.4) mesh = new THREE.Mesh(new THREE.BoxGeometry(s, s, s), new THREE.MeshBasicMaterial({ color: col, fog: false }));
      else if (kind < 0.7) mesh = new THREE.Mesh(new THREE.OctahedronGeometry(s, 0), new THREE.MeshBasicMaterial({ color: C.yellow, fog: false }));
      else mesh = new THREE.Mesh(new THREE.SphereGeometry(s * 0.8, 10, 8), new THREE.MeshBasicMaterial({ color: C.mint, fog: false }));
      mesh.position.copy(worldAt(x, z, 1.2 + rand() * 2.2));
      mesh.rotation.set(rand() * 3, rand() * 3, rand() * 3);
      floats.add(mesh);
    }
    this.scene.add(floats);
    // 彩色柔光
    const glows = [C.pink, C.yellow, C.teal, C.blue, C.lavender];
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + 0.8;
      const r = 10 + rand() * 3.8;
      const sp = this.glowSprite(glows[i], 2.8 + rand(), 0.24);
      sp.position.copy(worldAt(Math.cos(a) * r, Math.sin(a) * r, 1.0));
      this.scene.add(sp);
    }
  }

  // ==================== 主题场景：利落（冷色建筑沙盘） ====================

  /**
   * 利落 3D 场景：
   * Fluent 2 式冷峻建筑沙盘：石墨蓝暮色、纸白体块、钢构细框、蓝图网格与强调蓝。
   */
  private buildCampCrisp() {
    const C = CR;
    const rand = makeRng(7373);
    const box = (w: number, h: number, d: number, color: number, pos: V3, rot: V3 = [0, 0, 0]) =>
      part(new THREE.BoxGeometry(w, h, d), color, pos, rot);
    const cyl = (rt: number, rb: number, h: number, seg: number, color: number, pos: V3, rot: V3 = [0, 0, 0]) =>
      part(new THREE.CylinderGeometry(rt, rb, h, seg), color, pos, rot);
    const sph = (r: number, color: number, pos: V3, scl: V3 | number = 1) =>
      part(new THREE.SphereGeometry(r, 14, 10), color, pos, [0, 0, 0], scl);
    const addGlass = (
      target: THREE.Group,
      geo: THREE.BufferGeometry,
      color: number,
      pos: V3,
      opacity = 0.3,
      rot: V3 = [0, 0, 0]
    ) => {
      const m = new THREE.Mesh(geo, this.glassPhong(color, opacity));
      m.position.set(pos[0], pos[1], pos[2]);
      m.rotation.set(rot[0], rot[1], rot[2]);
      target.add(m);
      return m;
    };

    // —— 1. 广场采光亭（原篝火位） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [
        cyl(0.96, 1.02, 0.12, 8, C.paper, [0, 0.06, 0], [0, Math.PI / 8, 0]),
        cyl(0.84, 0.88, 0.06, 8, C.white, [0, 0.14, 0], [0, Math.PI / 8, 0]),
        // 四根钢柱
        box(0.08, 0.86, 0.08, C.steel, [-0.5, 0.6, -0.5]),
        box(0.08, 0.86, 0.08, C.steel, [0.5, 0.6, -0.5]),
        box(0.08, 0.86, 0.08, C.steel, [-0.5, 0.6, 0.5]),
        box(0.08, 0.86, 0.08, C.steel, [0.5, 0.6, 0.5]),
        // 屋顶双层板 + 檐口
        box(1.34, 0.08, 1.34, C.white, [0, 1.42, 0]),
        box(0.94, 0.09, 0.94, C.paper, [0, 1.53, 0]),
        box(1.42, 0.04, 0.12, C.blue, [0, 1.36, 0.66]),
        box(0.12, 0.04, 1.42, C.blue, [0.66, 1.36, 0]),
        // 基座长凳
        box(0.9, 0.1, 0.2, C.silver, [0, 0.22, -0.55]),
        box(0.9, 0.1, 0.2, C.silver, [0, 0.22, 0.55]),
      ];
      g.add(this.toon(mergeColored(parts), { thick: 0.92 }));
      // 玻璃灯室 + 暖白核心
      addGlass(g, new THREE.BoxGeometry(0.9, 0.8, 0.9), C.glass, [0, 0.98, 0], 0.28);
      const core = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.28, 0.28), this.glowMat(C.warm, 0.96));
      core.position.y = 0.95;
      core.rotation.y = Math.PI / 4;
      g.add(core);
      this.heroCore = core;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.024, 4, 24), this.glowMat(C.blue, 0.9));
      ring.position.y = 0.95;
      ring.rotation.x = Math.PI / 2;
      g.add(ring);
      this.heroRing = ring;
      // 灯芯光锥
      const defs: Array<[number, number, number, number, number]> = [
        [C.ice, 0.2, 0.56, 0.58, 0.7],
        [C.warm, 0.14, 0.42, 0.64, 0.82],
        [0xffffff, 0.08, 0.3, 0.7, 0.9],
      ];
      defs.forEach(([color, r, h, y, op], i) => {
        const geo = new THREE.ConeGeometry(r, h, 4);
        geo.translate(0, h * 0.5, 0);
        const f = new THREE.Mesh(geo, this.glowMat(color, op));
        f.position.y = y;
        f.rotation.y = i * 0.7;
        f.userData.baseH = h;
        f.userData.baseY = y;
        g.add(f);
        this.flames.push(f);
      });
      const beacon = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.14), this.glowMat(C.blue, 0.95));
      beacon.position.y = 1.66;
      g.add(beacon);
      g.add(this.glowSprite(C.warm, 2.8, 0.32));
      const blueGlow = this.glowSprite(C.blue, 2.2, 0.22);
      blueGlow.position.y = 0.4;
      g.add(blueGlow);

      const n = 22;
      const pos = new Float32Array(n * 3);
      const data: typeof this.emberData = [];
      for (let i = 0; i < n; i++) {
        const a = rand() * Math.PI * 2;
        const rr = 0.2 + rand() * 0.52;
        const e = { x: Math.cos(a) * rr, z: Math.sin(a) * rr, y: 0.3 + rand() * 1.3, v: 0.1 + rand() * 0.14, ph: rand() * 6 };
        data.push(e);
        pos[i * 3] = e.x;
        pos[i * 3 + 1] = e.y;
        pos[i * 3 + 2] = e.z;
      }
      const eg = new THREE.BufferGeometry();
      eg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      this.embers = new THREE.Points(
        eg,
        new THREE.PointsMaterial({
          color: C.sky,
          size: 0.075,
          map: makeStarTexture(),
          transparent: true,
          opacity: 0.88,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          fog: false,
        })
      );
      g.add(this.embers);
      this.emberData = data;

      this.fireLight = new THREE.PointLight(0xffe8c4, this.look.fireBase, 14, 1.8);
      this.fireLight.position.set(0, 1.05, 0);
      g.add(this.fireLight);
      this.finishSpot('fire', g);
    }

    // —— 2. 建筑师（原露营者） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [];
      // 直筒裤 + 皮鞋
      for (const sx of [-0.13, 0.13]) {
        parts.push(box(0.16, 0.54, 0.18, C.slate, [sx, 0.32, 0]));
        parts.push(box(0.18, 0.1, 0.28, C.navy, [sx, 0.05, 0.04]));
      }
      // 白衬衫 + 蓝马甲 + 工牌
      parts.push(box(0.54, 0.52, 0.34, C.white, [0, 0.82, 0]));
      parts.push(box(0.58, 0.4, 0.37, C.navy, [0, 0.78, 0]));
      parts.push(box(0.16, 0.4, 0.035, C.white, [0, 0.84, 0.195]));
      parts.push(box(0.07, 0.09, 0.04, C.blue, [0.14, 0.88, 0.2]));
      parts.push(box(0.6, 0.06, 0.385, C.blue, [0, 0.61, 0]));
      // 手臂：一侧夹图纸，一侧持平板
      parts.push(box(0.16, 0.46, 0.2, C.white, [-0.36, 0.84, 0.02], [0.1, 0, 0.08]));
      parts.push(box(0.16, 0.46, 0.2, C.white, [0.36, 0.84, 0.06], [0.55, 0, -0.08]));
      parts.push(cyl(0.075, 0.075, 0.66, 10, C.ice, [-0.43, 0.86, -0.12], [0.1, 0, 0.16]));
      parts.push(box(0.06, 0.07, 0.06, C.blue, [-0.43, 1.18, -0.13]));
      parts.push(box(0.34, 0.24, 0.04, C.navy, [0.38, 0.68, 0.36], [-0.4, 0.15, 0]));
      parts.push(box(0.28, 0.18, 0.045, C.sky, [0.38, 0.68, 0.375], [-0.4, 0.15, 0]));
      g.add(this.toon(mergeColored(parts), { thick: 0.95 }));

      const body = new THREE.Group();
      body.add(g);
      const head = new THREE.Group();
      head.position.set(0, 1.24, 0);
      const hp: Part[] = [
        box(0.4, 0.36, 0.38, C.paper, [0, 0.12, 0]),
        // 安全帽
        box(0.48, 0.12, 0.46, C.white, [0, 0.32, 0]),
        box(0.38, 0.14, 0.36, C.white, [0, 0.4, 0]),
        box(0.08, 0.08, 0.48, C.blue, [0, 0.4, 0]),
        box(0.42, 0.05, 0.06, C.navy, [0, 0.13, 0.2]),
      ];
      head.add(this.toon(mergeColored(hp), { thick: 0.9 }));
      // 方框眼镜
      for (const sx of [-0.09, 0.09]) {
        const lens = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.06, 0.03), this.glowMat(C.blue, 0.82));
        lens.position.set(sx, 0.16, 0.21);
        head.add(lens);
      }
      body.add(head);
      this.camperBody = body;
      this.camperHead = head;
      g.add(body);
      this.finishSpot('camper', g);
    }

    // —— 3. 建筑模型犬（原柴犬） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [];
      parts.push(box(0.58, 0.22, 0.32, C.paper, [0, 0.4, 0]));
      parts.push(box(0.6, 0.06, 0.34, C.blue, [0, 0.34, 0]));
      for (const sx of [-0.2, 0.2]) {
        for (const sz of [-0.12, 0.14]) {
          parts.push(box(0.1, 0.28, 0.1, sz > 0 ? C.white : C.silver, [sx, 0.2, sz]));
        }
      }
      parts.push(box(0.3, 0.26, 0.26, C.white, [0, 0.6, 0.24]));
      parts.push(box(0.18, 0.12, 0.12, C.silver, [0, 0.54, 0.4]));
      parts.push(box(0.07, 0.06, 0.04, C.navy, [0, 0.57, 0.47]));
      for (const sx of [-0.11, 0.11]) {
        parts.push(part(new THREE.ConeGeometry(0.075, 0.2, 4), C.paper, [sx, 0.8, 0.22], [0, Math.PI / 4, 0]));
      }
      parts.push(box(0.5, 0.07, 0.36, C.navy, [0, 0.5, 0.02]));
      parts.push(box(0.12, 0.1, 0.05, C.blue, [0, 0.44, 0.36]));
      g.add(this.toon(mergeColored(parts), { thick: 0.94 }));
      for (const sx of [-0.075, 0.075]) {
        const eye = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.045, 0.03), this.glowMat(C.blue));
        eye.position.set(sx, 0.63, 0.375);
        g.add(eye);
      }
      const tail = new THREE.Group();
      tail.position.set(0, 0.46, -0.16);
      const tp: Part[] = [
        box(0.08, 0.3, 0.08, C.silver, [0, 0.14, -0.06], [-0.35, 0, 0]),
        box(0.12, 0.1, 0.12, C.blue, [0, 0.32, -0.12]),
      ];
      tail.add(this.toon(mergeColored(tp), { thick: 0.84 }));
      g.add(tail);
      this.dogTail = tail;
      g.add(this.glowSprite(C.blue, 1.5, 0.16));
      this.finishSpot('dog', g);
    }

    // —— 4. 建筑模型猫（原三花猫） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [];
      parts.push(box(0.32, 0.22, 0.44, C.navy, [0, 0.26, -0.04]));
      parts.push(box(0.36, 0.08, 0.48, C.slate, [0, 0.18, -0.04]));
      parts.push(box(0.28, 0.24, 0.26, C.paper, [0, 0.46, 0.2]));
      parts.push(box(0.32, 0.07, 0.28, C.steel, [0, 0.6, 0.2]));
      for (const sx of [-0.09, 0.09]) {
        parts.push(part(new THREE.ConeGeometry(0.07, 0.18, 4), C.slate, [sx, 0.68, 0.18], [0, Math.PI / 4, 0]));
        parts.push(box(0.1, 0.14, 0.12, C.paper, [sx * 1.2, 0.07, 0.1]));
      }
      parts.push(box(0.1, 0.06, 0.04, C.blue, [0, 0.42, 0.35]));
      parts.push(box(0.3, 0.06, 0.1, C.blue, [0, 0.34, 0.14]));
      g.add(this.toon(mergeColored(parts), { thick: 0.94 }));
      for (const sx of [-0.07, 0.07]) {
        const eye = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.04, 0.03), this.glowMat(C.sky));
        eye.position.set(sx, 0.49, 0.34);
        g.add(eye);
      }
      const tail = new THREE.Group();
      tail.position.set(0, 0.28, -0.24);
      const tp: Part[] = [
        box(0.07, 0.32, 0.07, C.slate, [0, 0.16, -0.04], [0.2, 0, 0]),
        box(0.09, 0.09, 0.09, C.blue, [0, 0.34, -0.08]),
      ];
      tail.add(this.toon(mergeColored(tp), { thick: 0.84 }));
      g.add(tail);
      this.catTail = tail;
      g.add(this.glowSprite(C.sky, 1.4, 0.15));
      this.finishSpot('cat', g);
    }

    // —— 5. 现代主义展亭（原帐篷） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [
        box(2.6, 0.18, 2.4, C.paper, [0, 0.09, 0]),
        box(2.0, 0.9, 1.86, C.white, [0, 0.63, 0]),
        // 上层退台体块
        box(1.52, 0.42, 1.44, C.paper, [-0.16, 1.3, -0.04]),
        // 两层悬挑平屋顶
        box(2.36, 0.09, 2.16, C.white, [-0.08, 1.56, 0]),
        box(1.0, 0.07, 1.86, C.navy, [0.7, 1.63, 0]),
        // 侧墙蓝色强调板
        box(0.07, 0.66, 1.3, C.blue, [1.02, 0.64, -0.12]),
        box(0.07, 0.46, 0.8, C.navy, [-1.02, 0.64, 0.26]),
        // 入口台阶
        box(1.2, 0.12, 0.34, C.paper, [0, 0.08, 1.32]),
        box(0.96, 0.12, 0.26, C.white, [0, 0.2, 1.28]),
        box(0.76, 0.1, 0.2, C.silver, [0, 0.32, 1.25]),
        // 前檐细柱
        box(0.06, 1.3, 0.06, C.steel, [1.08, 0.78, 1.02]),
        box(0.06, 1.3, 0.06, C.steel, [-1.0, 0.78, 1.02]),
        // 屋顶设备
        box(0.42, 0.18, 0.34, C.silver, [-0.55, 1.68, -0.3]),
        cyl(0.025, 0.025, 0.5, 6, C.steel, [-0.55, 1.92, -0.3]),
      ];
      g.add(this.toon(mergeColored(parts), { thick: 0.94 }));
      // 正立面玻璃幕墙 + 竖梃
      addGlass(g, new THREE.BoxGeometry(1.46, 0.62, 0.05), C.glass, [0.12, 0.64, 0.94], 0.3);
      const warm = new THREE.Mesh(new THREE.PlaneGeometry(1.32, 0.5), this.glowMat(C.warm, 0.86));
      warm.position.set(0.12, 0.64, 0.975);
      g.add(warm);
      for (let i = 0; i < 4; i++) {
        const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.66, 0.07), new THREE.MeshBasicMaterial({ color: C.navy, fog: false }));
        mullion.position.set(-0.52 + i * 0.42, 0.64, 0.985);
        g.add(mullion);
      }
      // 上层条形窗
      const strip = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.16, 0.04), this.glowMat(C.sky, 0.86));
      strip.position.set(-0.16, 1.32, 0.685);
      g.add(strip);
      const beacon = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.07), this.glowMat(C.red, 0.95));
      beacon.position.set(-0.55, 2.2, -0.3);
      g.add(beacon);
      const halo = this.glowSprite(C.sky, 3.0, 0.24);
      halo.position.set(0, 0.9, 0.4);
      g.add(halo);
      this.finishSpot('tent', g);
    }

    // —— 6. 蓝色测量车（原面包车） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [
        // 底盘与车身
        box(2.9, 0.2, 1.08, C.navy, [0, 0.48, 0]),
        box(2.52, 0.52, 1.24, C.white, [-0.14, 0.8, 0]),
        // 驾驶舱
        box(1.3, 0.64, 1.2, C.white, [-0.42, 1.3, 0]),
        box(1.36, 0.1, 1.26, C.navy, [-0.42, 1.65, 0]),
        // 车头机盖
        box(0.72, 0.32, 1.18, C.paper, [0.96, 1.0, 0]),
        box(0.1, 0.3, 1.1, C.navy, [1.36, 0.68, 0]),
        // 蓝色腰线
        box(2.1, 0.12, 1.27, C.blue, [-0.1, 0.86, 0]),
        box(0.12, 0.5, 1.26, C.blue, [-1.36, 0.92, 0]),
        // 车顶行李架 + 测量箱
        box(1.5, 0.06, 0.9, C.steel, [-0.42, 1.74, 0]),
        box(0.5, 0.26, 0.72, C.paper, [-0.72, 1.9, 0]),
        box(0.36, 0.24, 0.6, C.blue, [-0.18, 1.89, 0]),
        box(0.08, 0.24, 0.66, C.navy, [-0.6, 1.9, 0]),
        // 侧踏板
        box(1.7, 0.06, 0.12, C.silver, [-0.1, 0.42, 0.67]),
        // 后视镜
        box(0.1, 0.1, 0.16, C.navy, [0.3, 1.34, 0.72]),
        box(0.1, 0.1, 0.16, C.navy, [0.3, 1.34, -0.72]),
      ];
      for (const sx of [-0.88, 0.94]) {
        for (const sz of [-0.64, 0.64]) {
          parts.push(cyl(0.27, 0.27, 0.2, 16, C.navy, [sx, 0.3, sz], [Math.PI / 2, 0, 0]));
          parts.push(cyl(0.13, 0.13, 0.22, 12, C.silver, [sx, 0.3, sz], [Math.PI / 2, 0, 0]));
        }
      }
      g.add(this.toon(mergeColored(parts), { thick: 0.95 }));
      // 车窗（冷蓝玻璃发光）
      const windshield = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.46, 1.06), this.glowMat(C.glass, 0.86));
      windshield.position.set(0.24, 1.34, 0);
      windshield.rotation.z = -0.18;
      g.add(windshield);
      for (const sz of [-0.615, 0.615]) {
        const win = new THREE.Mesh(new THREE.BoxGeometry(1.04, 0.4, 0.04), this.glowMat(C.sky, 0.82));
        win.position.set(-0.42, 1.36, sz);
        g.add(win);
        const frame = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.46, 0.06), new THREE.MeshBasicMaterial({ color: C.navy, fog: false }));
        frame.position.set(-0.42, 1.36, sz * 1.01);
        g.add(frame);
      }
      for (const sz of [-0.42, 0.42]) {
        const head = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.14, 0.26), this.glowMat(C.ice, 0.95));
        head.position.set(1.42, 0.95, sz);
        g.add(head);
      }
      const tail = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.16, 0.24), this.glowMat(C.red, 0.9));
      tail.position.set(-1.42, 0.96, 0.4);
      g.add(tail);
      const tail2 = tail.clone();
      tail2.position.z = -0.4;
      g.add(tail2);
      const roof = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.04, 0.06), this.glowMat(C.blue, 0.9));
      roof.position.set(-0.42, 1.78, 0.44);
      g.add(roof);
      g.add(this.glowSprite(C.blue, 2.5, 0.22));
      this.finishSpot('van', g);
    }

    // —— 7. 蓝图展示屏（原幕布） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [
        box(2.6, 0.16, 0.84, C.navy, [0, 0.08, 0]),
        box(2.3, 0.08, 0.7, C.paper, [0, 0.2, 0]),
        // 钢构立柱与横梁
        box(0.14, 2.0, 0.2, C.steel, [-1.12, 1.16, 0]),
        box(0.14, 2.0, 0.2, C.steel, [1.12, 1.16, 0]),
        box(2.42, 0.14, 0.22, C.white, [0, 2.2, 0]),
        box(2.2, 0.08, 0.16, C.blue, [0, 2.1, 0.06]),
        // 斜撑
        box(0.07, 0.94, 0.09, C.silver, [-0.85, 1.44, -0.1], [0, 0, -0.5]),
        box(0.07, 0.94, 0.09, C.silver, [0.85, 1.44, -0.1], [0, 0, 0.5]),
        // 底部沙盘模型台
        box(1.5, 0.3, 0.5, C.white, [0, 0.36, 0.34]),
        box(0.36, 0.3, 0.26, C.paper, [-0.38, 0.68, 0.34]),
        box(0.3, 0.44, 0.22, C.blue, [0.02, 0.74, 0.32]),
        box(0.26, 0.22, 0.2, C.navy, [0.36, 0.62, 0.34]),
        box(0.16, 0.66, 0.16, C.silver, [0.56, 0.58, 0.32]),
      ];
      g.add(this.toon(mergeColored(parts), { thick: 0.94 }));
      const back = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.38, 0.1), new THREE.MeshBasicMaterial({ color: C.navy, fog: false }));
      back.position.set(0, 1.46, 0.02);
      g.add(back);
      const tex = makeTerminalScreenTexture(512, 320, 'crisp');
      const screen = new THREE.Mesh(new THREE.PlaneGeometry(2.06, 1.26), new THREE.MeshBasicMaterial({ map: tex, fog: false }));
      screen.position.set(0, 1.46, 0.075);
      g.add(screen);
      // 屏幕标题灯条
      const topLight = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.05, 0.04), this.glowMat(C.sky, 0.9));
      topLight.position.set(0, 2.04, 0.115);
      g.add(topLight);
      g.add(this.glowSprite(C.blue, 3.0, 0.28));
      this.finishSpot('screen', g);
    }

    // —— 8. 全站仪（原望远镜） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [
        box(0.78, 0.12, 0.78, C.navy, [0, 0.06, 0]),
        box(0.54, 0.08, 0.54, C.paper, [0, 0.16, 0]),
        // 三脚架
        box(0.07, 1.02, 0.07, C.silver, [-0.26, 0.62, 0.16], [0.18, 0, 0.26]),
        box(0.07, 1.02, 0.07, C.silver, [0.26, 0.62, 0.16], [0.18, 0, -0.26]),
        box(0.07, 1.02, 0.07, C.silver, [0, 0.62, -0.28], [-0.28, 0, 0]),
        box(0.3, 0.08, 0.3, C.navy, [0, 1.12, 0]),
        // 仪器底座 + 机身
        box(0.36, 0.14, 0.36, C.white, [0, 1.22, 0]),
        box(0.42, 0.36, 0.42, C.paper, [0, 1.44, 0]),
        box(0.46, 0.08, 0.46, C.blue, [0, 1.42, 0]),
        box(0.16, 0.2, 0.16, C.navy, [-0.28, 1.48, 0]),
        box(0.16, 0.2, 0.16, C.navy, [0.28, 1.48, 0]),
        // 物镜筒
        cyl(0.14, 0.16, 0.54, 16, C.white, [0, 1.52, 0.34], [Math.PI / 2, 0, 0]),
        cyl(0.18, 0.18, 0.07, 16, C.navy, [0, 1.52, 0.62], [Math.PI / 2, 0, 0]),
        cyl(0.17, 0.17, 0.07, 16, C.blue, [0, 1.52, 0.26], [Math.PI / 2, 0, 0]),
        // 提手与天线
        box(0.2, 0.05, 0.3, C.navy, [0, 1.7, -0.02]),
        cyl(0.018, 0.018, 0.34, 6, C.steel, [0.18, 1.82, -0.1]),
      ];
      g.add(this.toon(mergeColored(parts), { thick: 0.92 }));
      const lens = new THREE.Mesh(new THREE.CircleGeometry(0.13, 18), this.glowMat(C.sky, 0.95));
      lens.position.set(0, 1.52, 0.665);
      g.add(lens);
      const display = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.14), this.glowMat(C.sky, 0.9));
      display.position.set(0, 1.43, -0.215);
      display.rotation.y = Math.PI;
      g.add(display);
      const pr = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.12), this.glowMat(C.blue, 0.9));
      pr.position.set(-0.28, 1.62, 0);
      g.add(pr);
      g.add(this.glowSprite(C.blue, 2.0, 0.26));
      this.finishSpot('telescope', g);
    }

    // —— 9. CAD 工作站（原掌机） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [
        box(1.36, 0.1, 0.8, C.white, [0, 0.74, 0]),
        box(1.4, 0.05, 0.84, C.steel, [0, 0.68, 0]),
        // 桌腿
        box(0.08, 0.68, 0.08, C.slate, [-0.58, 0.34, -0.32]),
        box(0.08, 0.68, 0.08, C.slate, [0.58, 0.34, -0.32]),
        box(0.08, 0.68, 0.08, C.slate, [-0.58, 0.34, 0.32]),
        box(0.08, 0.68, 0.08, C.slate, [0.58, 0.34, 0.32]),
        // 主机与抽屉柜
        box(0.42, 0.5, 0.44, C.navy, [0.46, 0.32, -0.12]),
        box(0.38, 0.06, 0.46, C.blue, [0.46, 0.56, -0.12]),
        box(0.06, 0.06, 0.02, C.sky, [0.46, 0.38, 0.115]),
        // 键盘手托 + 键盘
        box(0.84, 0.05, 0.4, C.paper, [0, 0.815, 0.2]),
        box(0.76, 0.035, 0.3, C.navy, [0, 0.85, 0.2]),
        // 主显示器支架
        box(0.16, 0.14, 0.16, C.steel, [0, 0.86, -0.2]),
        box(0.06, 0.34, 0.06, C.steel, [0, 1.02, -0.2]),
        // 副显示器支架
        box(0.1, 0.1, 0.1, C.steel, [-0.46, 0.86, -0.12]),
        box(0.05, 0.26, 0.05, C.steel, [-0.46, 1.0, -0.12]),
        // 台灯
        cyl(0.06, 0.08, 0.03, 10, C.navy, [0.55, 0.8, -0.28]),
        cyl(0.02, 0.02, 0.5, 6, C.steel, [0.55, 1.06, -0.28]),
        box(0.26, 0.04, 0.08, C.white, [0.44, 1.3, -0.26], [0, 0, -0.12]),
        // 图纸卷
        cyl(0.07, 0.07, 0.74, 10, C.ice, [-0.26, 0.86, 0.22], [0, 0, Math.PI / 2]),
        cyl(0.07, 0.07, 0.74, 10, C.blue, [-0.26, 0.94, 0.12], [0, 0, Math.PI / 2]),
      ];
      g.add(this.toon(mergeColored(parts), { thick: 0.94 }));
      // 主显示器（倾斜）
      const mon = new THREE.Group();
      mon.position.set(0.08, 1.18, -0.14);
      mon.rotation.x = -0.14;
      const mp: Part[] = [
        box(0.94, 0.58, 0.08, C.navy, [0, 0, 0]),
        box(0.98, 0.05, 0.1, C.blue, [0, -0.32, 0.02]),
      ];
      mon.add(this.toon(mergeColored(mp), { thick: 0.86 }));
      const tex = makeTerminalScreenTexture(512, 320, 'crisp');
      const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.84, 0.48), new THREE.MeshBasicMaterial({ map: tex, fog: false }));
      scr.position.set(0, 0.01, 0.046);
      mon.add(scr);
      g.add(mon);
      // 副屏（竖屏代码/数据）
      const aux = new THREE.Group();
      aux.position.set(-0.48, 1.16, -0.06);
      aux.rotation.y = 0.26;
      aux.rotation.x = -0.1;
      const ap: Part[] = [box(0.4, 0.58, 0.07, C.navy, [0, 0, 0])];
      aux.add(this.toon(mergeColored(ap), { thick: 0.84 }));
      const scr2 = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.48), this.glowMat(C.navy, 0.96));
      scr2.position.set(0, 0, 0.041);
      aux.add(scr2);
      for (let i = 0; i < 4; i++) {
        const line = new THREE.Mesh(new THREE.BoxGeometry(0.12 + (i % 2) * 0.08, 0.025, 0.01), this.glowMat(i === 0 ? C.blue : C.sky, 0.9));
        line.position.set(-0.05 + (i % 2) * 0.03, 0.16 - i * 0.08, 0.05);
        aux.add(line);
      }
      g.add(aux);
      // 台灯灯头
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.025, 0.06), this.glowMat(C.warm, 0.92));
      lamp.position.set(0.44, 1.27, -0.24);
      lamp.rotation.z = -0.12;
      g.add(lamp);
      g.add(this.glowSprite(C.blue, 2.2, 0.26));
      this.finishSpot('console', g);
    }

    // —— 10. 建筑模型材料箱（原补给箱） ——
    {
      const g = new THREE.Group();
      const parts: Part[] = [
        box(1.4, 0.12, 1.06, C.navy, [0, 0.06, 0]),
        box(1.26, 0.08, 0.94, C.paper, [0, 0.16, 0]),
        // 材料箱
        box(1.1, 0.46, 0.8, C.white, [0, 0.43, 0]),
        box(1.14, 0.07, 0.84, C.blue, [0, 0.53, 0], [0, Math.PI / 2, 0]),
        box(0.9, 0.05, 0.06, C.navy, [0, 0.4, 0.41]),
        box(0.08, 0.44, 0.06, C.navy, [0, 0.42, 0.41]),
        // 白色体块模型
        box(0.46, 0.34, 0.4, C.white, [-0.26, 0.82, 0.02]),
        box(0.34, 0.22, 0.3, C.paper, [-0.28, 1.1, -0.02]),
        box(0.2, 0.14, 0.2, C.navy, [-0.3, 1.28, -0.04]),
        box(0.3, 0.46, 0.28, C.blue, [0.24, 0.88, 0.04]),
        box(0.2, 0.24, 0.2, C.silver, [0.46, 0.72, 0.1]),
        // 斜放三角棱柱
        part(new THREE.ConeGeometry(0.22, 0.46, 3), C.ice, [0.06, 0.84, 0.26], [0.2, 0.5, 0.5]),
        // 图纸卷
        cyl(0.075, 0.075, 0.86, 12, C.ice, [-0.72, 0.32, 0.3], [0.1, 0, 0.32]),
        cyl(0.065, 0.065, 0.78, 12, C.blue, [-0.62, 0.3, 0.42], [0.1, 0, 0.25]),
        // 钢尺
        box(0.9, 0.03, 0.1, C.silver, [0.3, 0.66, 0.38], [0, 0.2, 0]),
        // 丁字尺
        box(0.08, 0.04, 0.8, C.steel, [-0.84, 0.62, 0], [0.3, 0, 0.35]),
        box(0.38, 0.04, 0.08, C.steel, [-0.92, 0.74, 0.36], [0.3, 0, 0.35]),
      ];
      g.add(this.toon(mergeColored(parts), { thick: 0.93 }));
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.12), this.glowMat(C.sky, 0.95));
      lamp.position.set(0.46, 1.05, 0.1);
      g.add(lamp);
      g.add(this.glowSprite(C.blue, 2.3, 0.26));
      this.finishSpot('crate', g);
    }
  }

  /** 利落装饰：模型树、蓝图条、钢构灯柱、材料方块与等高线环。 */
  private buildDecorCrisp() {
    const C = CR;
    const rand = makeRng(4747);
    const parts: Part[] = [];
    const lights = new THREE.Group();
    const surf = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const n = new THREE.Vector3();
    const pos = new THREE.Vector3();
    const one = new THREE.Vector3(1, 1, 1);
    const onSurface = (p: Part, x: number, z: number, yaw: number) => {
      const y = this.groundY(x, z);
      n.set(x, y, z).normalize();
      pos.set(x, y, z);
      q.setFromUnitVectors(UP, n).multiply(new THREE.Quaternion().setFromAxisAngle(UP, yaw));
      surf.compose(pos, q, one);
      p.matrix.premultiply(surf);
      return p;
    };
    const worldAt = (x: number, z: number, up: number) => {
      const y = this.groundY(x, z);
      return new THREE.Vector3(x, y, z).addScaledVector(new THREE.Vector3(x, y, z).normalize(), up);
    };

    // 营地外圈钢构灯柱（8 根）
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.35;
      const r = 8.6;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      parts.push(onSurface(part(new THREE.BoxGeometry(0.07, 1.5, 0.07), C.steel, [0, 0.75, 0]), x, z, a));
      parts.push(onSurface(part(new THREE.BoxGeometry(0.26, 0.06, 0.26), C.navy, [0, 1.53, 0]), x, z, a));
      parts.push(onSurface(part(new THREE.BoxGeometry(0.16, 0.05, 0.16), C.blue, [0, 1.47, 0]), x, z, a));
      const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, 0.14), this.glowMat(C.sky, 0.92));
      lamp.position.copy(worldAt(x, z, 1.45));
      lights.add(lamp);
      const sp = this.glowSprite(C.blue, 1.8, 0.24);
      sp.position.copy(worldAt(x, z, 1.46));
      lights.add(sp);
    }

    // 营地外圈蓝图基准线（白色细条 + 蓝色节点）
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const r = 7.2;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      parts.push(onSurface(part(new THREE.BoxGeometry(1.8, 0.03, 0.08), C.silver, [0, 0.03, 0], [0, a + Math.PI / 2, 0]), x, z, a));
    }

    for (let i = 0; i < 58; i++) {
      const a = rand() * Math.PI * 2;
      const r = 8.4 + rand() * 7.4;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const yaw = rand() * Math.PI * 2;
      const kind = rand();
      if (kind < 0.3) {
        // 模型树：细杆 + 圆锥/球体（钢灰 / 冷蓝 / 白）
        const h = 0.5 + rand() * 0.7;
        const col = rand() < 0.4 ? C.slate : rand() < 0.7 ? C.steel : C.sky;
        parts.push(onSurface(part(new THREE.CylinderGeometry(0.035, 0.05, h * 0.55, 6), C.steel, [0, h * 0.28, 0]), x, z, yaw));
        if (rand() < 0.55) {
          parts.push(onSurface(part(new THREE.ConeGeometry(0.24 + rand() * 0.12, h, 6), col, [0, h * 0.55 + h * 0.5, 0]), x, z, yaw));
        } else {
          parts.push(onSurface(part(new THREE.BoxGeometry(0.38, 0.38, 0.38), col, [0, h * 0.55 + 0.26, 0], [0, yaw, 0]), x, z, yaw));
          parts.push(onSurface(part(new THREE.BoxGeometry(0.24, 0.24, 0.24), C.paper, [0.04, h * 0.55 + 0.56, 0], [0, yaw + 0.5, 0]), x, z, yaw));
        }
      } else if (kind < 0.52) {
        // 材料方块堆
        const s = 0.3 + rand() * 0.26;
        const col = rand() < 0.4 ? C.white : rand() < 0.75 ? C.paper : C.blue;
        parts.push(onSurface(part(new THREE.BoxGeometry(s, s * 0.7, s), col, [0, s * 0.35, 0], [0, yaw, 0]), x, z, yaw));
        parts.push(onSurface(part(new THREE.BoxGeometry(s * 0.7, s * 0.5, s * 0.7), C.navy, [0.06, s * 0.95, 0], [0, yaw + 0.4, 0]), x, z, yaw));
      } else if (kind < 0.72) {
        // 玻璃/蓝图小板
        const w = 0.5 + rand() * 0.5;
        parts.push(onSurface(part(new THREE.BoxGeometry(w, 0.035, 0.34), rand() < 0.5 ? C.sky : C.paper, [0, 0.035, 0], [0, yaw, 0]), x, z, yaw));
        parts.push(onSurface(part(new THREE.BoxGeometry(w * 0.8, 0.04, 0.05), C.blue, [0, 0.05, 0.1], [0, yaw, 0]), x, z, yaw));
      } else if (kind < 0.88) {
        // 等高线环（白色/蓝色细环）
        const rr = 0.5 + rand() * 0.6;
        parts.push(onSurface(part(new THREE.TorusGeometry(rr, 0.022, 4, 24), rand() < 0.5 ? C.silver : C.blue, [0, 0.04, 0], [Math.PI / 2, 0, 0]), x, z, yaw));
      } else {
        // 小型白色构筑物
        parts.push(onSurface(part(new THREE.BoxGeometry(0.5, 0.34, 0.38), C.paper, [0, 0.17, 0], [0, yaw, 0]), x, z, yaw));
        parts.push(onSurface(part(new THREE.BoxGeometry(0.56, 0.05, 0.44), C.white, [0, 0.36, 0], [0, yaw, 0]), x, z, yaw));
        parts.push(onSurface(part(new THREE.BoxGeometry(0.26, 0.03, 0.04), C.blue, [0, 0.4, 0.1], [0, yaw, 0]), x, z, yaw));
      }
    }
    this.scene.add(this.toon(mergeColored(parts), { thick: 0.84 }));

    // 少量冷白/蓝柔光
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 1.3;
      const r = 10 + rand() * 3;
      const sp = this.glowSprite(i % 2 ? C.blue : C.sky, 2.6 + rand(), 0.22);
      sp.position.copy(worldAt(Math.cos(a) * r, Math.sin(a) * r, 0.8));
      this.scene.add(sp);
    }
    this.scene.add(lights);
  }

  private buildDecor() {
    if (this.style === 'rhine') {
      this.buildDecorRhine();
      return;
    }
    if (this.style === 'cozy') {
      this.buildDecorCozy();
      return;
    }
    if (this.style === 'aqua') {
      this.buildDecorAqua();
      return;
    }
    if (this.style === 'lumen') {
      this.buildDecorLumen();
      return;
    }
    if (this.style === 'crisp') {
      this.buildDecorCrisp();
      return;
    }
    const rand = makeRng(4242);
    const parts: Part[] = [];
    const crystals: Part[] = [];
    const surf = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const n = new THREE.Vector3();
    const pos = new THREE.Vector3();
    const one = new THREE.Vector3(1, 1, 1);

    const onSurface = (p: Part, x: number, z: number, yaw: number) => {
      const y = this.groundY(x, z);
      n.set(x, y, z).normalize();
      pos.set(x, y, z);
      q.setFromUnitVectors(UP, n).multiply(new THREE.Quaternion().setFromAxisAngle(UP, yaw));
      surf.compose(pos, q, one);
      p.matrix.premultiply(surf);
      return p;
    };

    for (let i = 0; i < 46; i++) {
      // 避开营地中心（营地物件都在半径 7 以内）
      const a = rand() * Math.PI * 2;
      const r = 7.8 + rand() * 8.5;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const kind = rand();
      const yaw = rand() * Math.PI * 2;
      if (kind < 0.4) {
        const s = 0.25 + rand() * 0.5;
        parts.push(
          onSurface(
            part(
              new THREE.DodecahedronGeometry(s, 0),
              rand() < 0.5 ? 0x6f74ad : 0x8b8fc4,
              [0, s * 0.35, 0],
              [rand() * 3, rand() * 3, rand() * 3],
              [1, 0.75, 1]
            ),
            x,
            z,
            yaw
          )
        );
      } else if (kind < 0.8) {
        // 草丛：三根小锥
        for (let k = 0; k < 3; k++) {
          parts.push(
            onSurface(
              part(
                new THREE.ConeGeometry(0.06, 0.34 + rand() * 0.2, 4),
                rand() < 0.5 ? 0x7fe0c8 : 0x9d8cff,
                [(rand() - 0.5) * 0.3, 0.16, (rand() - 0.5) * 0.3],
                [(rand() - 0.5) * 0.5, 0, (rand() - 0.5) * 0.5]
              ),
              x,
              z,
              yaw
            )
          );
        }
      } else {
        // 发光水晶簇
        const h = 0.5 + rand() * 0.6;
        crystals.push(
          onSurface(
            part(
              new THREE.OctahedronGeometry(0.18, 0),
              rand() < 0.5 ? 0x7fe7ff : 0xff9ec4,
              [0, h * 0.5, 0],
              [0, rand() * 3, 0],
              [0.8, h / 0.36, 0.8]
            ),
            x,
            z,
            yaw
          )
        );
      }
    }

    const deco = new THREE.Group();
    if (parts.length) deco.add(this.toon(mergeColored(parts), { thick: 0.9, castShadow: false }));
    if (crystals.length) {
      // 发光体：不受光照，但保留顶点色（每簇水晶颜色不同）
      const mesh = new THREE.Mesh(
        mergeColored(crystals),
        new THREE.MeshBasicMaterial({ vertexColors: true, fog: false })
      );
      deco.add(mesh);
      for (let i = 0; i < crystals.length; i += 2) {
        const m = crystals[i].matrix.elements;
        const halo = this.glowSprite(0x9fe8ff, 1.4, 0.26);
        halo.position.set(m[12], m[13], m[14]);
        deco.add(halo);
      }
    }
    this.scene.add(deco);
  }

  // ==================== 交互 ====================

  private bindEvents() {
    const el = this.canvas;
    el.addEventListener('pointerdown', this.onPointerDown);
    el.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointermove', this.onWindowPointerMove);
    el.addEventListener('wheel', this.onWheel, { passive: false });
  }

  private unbindEvents() {
    const el = this.canvas;
    el.removeEventListener('pointerdown', this.onPointerDown);
    el.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointermove', this.onWindowPointerMove);
    el.removeEventListener('wheel', this.onWheel);
  }

  private onPointerDown = (e: PointerEvent) => {
    this.dragging = true;
    this.dragMoved = 0;
    this.lastPointer = { x: e.clientX, y: e.clientY };
  };

  private onPointerMove = (e: PointerEvent) => {
    if (!this.dragging) return;
    const dx = e.clientX - this.lastPointer.x;
    const dy = e.clientY - this.lastPointer.y;
    this.lastPointer = { x: e.clientX, y: e.clientY };
    this.dragMoved += Math.abs(dx) + Math.abs(dy);
    if (this.dragMoved < 6) return;
    this.autoDrift = false;
    this.orbit.yaw -= dx * 0.0042;
    this.orbit.pitch = Math.min(0.75, Math.max(-0.12, this.orbit.pitch + dy * 0.003));
  };

  private onWindowPointerMove = (e: PointerEvent) => {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    this.pointerLook.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerLook.y = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    if (this.dragging) return;
    // 悬停检测：只查 10 个拾取球，开销可忽略
    const spot = this.raycastAt(e.clientX, e.clientY);
    if (spot !== this.hovered) {
      this.hovered = spot;
      this.canvas.style.cursor = spot ? 'pointer' : 'grab';
      this.cb.onHover?.(spot);
    }
  };

  private onPointerUp = (e: PointerEvent) => {
    if (!this.dragging) return;
    this.dragging = false;
    if (this.dragMoved >= 8) return;
    const spot = this.raycastAt(e.clientX, e.clientY);
    if (spot) {
      this.focusOn(spot);
      this.cb.onPick?.(spot);
    } else {
      // 点到空地 = 收起面板并把镜头拉回全景（否则镜头会一直卡在近景）
      this.clearFocus();
      this.cb.onPick?.(null);
    }
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    this.autoDrift = false;
    this.orbit.dist = Math.min(MAX_DIST, Math.max(MIN_DIST, this.orbit.dist + e.deltaY * 0.006));
  };

  private raycastAt(clientX: number, clientY: number): CampSpot | null {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    this.pointerNdc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.raycaster.intersectObjects(this.hits, false);
    if (!hits.length) return null;
    return (hits[0].object.userData.spot as CampSpot) ?? null;
  }

  // ==================== 机位 ====================

  /** 聚焦某个物件：镜头绕到「营地中心一侧」看过去，避免被别的物件挡住。 */
  focusOn(key: CampSpot) {
    this.focus = key;
    this.autoDrift = false;
    const def = SPOTS.find((s) => s.key === key)!;
    const group = this.groups.get(key);
    if (!group) return;
    if (key !== 'fire') {
      // 相机方向 = 从物件指向营地中心（水平）
      const want = Math.atan2(-group.position.x, -group.position.z);
      // 走最短角度，避免镜头绕远路
      let delta = want - this.orbit.yaw;
      delta = Math.atan2(Math.sin(delta), Math.cos(delta));
      this.orbit.yaw += delta;
    }
    this.orbit.dist = def.dist;
    this.orbit.pitch = FOCUS_PITCH;
  }

  /** 回到全景。 */
  clearFocus() {
    this.focus = null;
    this.autoDrift = true;
    this.orbit.dist = this.baseDist;
    this.orbit.pitch = BASE_PITCH;
    // 回到默认朝向（同样走最短角度）
    let delta = this.baseYaw - this.orbit.yaw;
    delta = Math.atan2(Math.sin(delta), Math.cos(delta));
    this.orbit.yaw += delta;
  }

  private updateCamera(dt: number, t: number) {
    if (this.autoDrift && !this.reducedMotion) {
      this.orbit.yaw = this.baseYaw + Math.sin(t * 0.09) * 0.07;
      this.orbit.pitch = BASE_PITCH + Math.sin(t * 0.07) * 0.014;
    }
    const { yaw, pitch, dist } = this.orbit;
    const cp = Math.cos(pitch);
    const dir = this.tmpA.set(Math.sin(yaw) * cp, Math.sin(pitch), Math.cos(yaw) * cp);

    if (this.focus) {
      const a = this.anchors.get(this.focus);
      const g = this.groups.get(this.focus);
      if (a && g) {
        // 注视点：物件与标签锚点之间
        this.lookWant.copy(g.position).lerp(a, 0.45);
        // ⚠️ 面板占右侧约 42% 画面，注视点要往「相机右方」挪，物件才会落在左半边。
        // 挪多少按距离折算成世界单位：视野半宽 ≈ dist × tan(半 fov) × aspect。
        const right = this.tmpB.set(Math.cos(yaw), 0, -Math.sin(yaw));
        const halfW = dist * Math.tan((this.camera.fov * Math.PI) / 360) * this.camera.aspect;
        this.lookWant.addScaledVector(right, halfW * 0.36);
      } else {
        this.lookWant.copy(this.campCenter);
      }
    } else {
      this.lookWant.copy(this.campCenter);
    }
    this.camWant.copy(this.lookWant).addScaledVector(dir, dist);

    // 防穿地：相机不能掉到星球表面以下
    const minY = this.groundY(this.camWant.x, this.camWant.z) + 0.5;
    if (this.camWant.y < minY) this.camWant.y = minY;

    const k = dt > 0 ? Math.min(1, dt * 4.2) : 1;
    this.camera.position.lerp(this.camWant, k);
    this.lookNow.lerp(this.lookWant, k);
    this.camera.lookAt(this.lookNow);
  }

  // ==================== 主循环 ====================

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, this.clock.getDelta());
    if (this.paused) return;
    const t = this.clock.elapsedTime;
    const motion = this.reducedMotion ? 0.25 : 1;

    // 星空 / 行星缓慢转动
    this.stars.rotation.y += dt * 0.0016 * motion;
    const ball = this.giant.getObjectByName('ball');
    if (ball) ball.rotation.y += dt * 0.012 * motion;

    // 流星：每 ~9 秒一次
    this.shootT += dt;
    const period = 9;
    const p = (this.shootT % period) / 1.1;
    const mat = this.shooting.material as THREE.MeshBasicMaterial;
    if (p <= 1 && !this.reducedMotion) {
      const s = p;
      this.shooting.position.set(340 - s * 420, 430 - s * 210, -640);
      // ⚠️ 不要先 rotation.set 再 lookAt —— lookAt 会整体覆盖 rotation。
      // 正确顺序：lookAt 让面片正对相机（+Z 朝相机），再绕自身 Z 轴滚一个角度，
      // 让细长面片的走向和「从右上往左下划」的轨迹一致。
      this.shooting.lookAt(this.camera.position);
      this.shooting.rotateZ(0.46);
      mat.opacity = Math.sin(s * Math.PI) * 0.85;
    } else {
      mat.opacity = 0;
    }

    // 篝火：火苗抖动 + 光强闪烁 + 火星上升
    this.flames.forEach((f, i) => {
      const h = f.userData.baseH as number;
      const y = f.userData.baseY as number;
      const wob = Math.sin(t * (9 + i * 3.1) + i) * 0.5 + Math.sin(t * (15 + i * 2.3)) * 0.5;
      f.scale.set(1 + wob * 0.12, 1 + wob * 0.22 * motion, 1 + wob * 0.12);
      f.position.y = y + (f.scale.y - 1) * h * 0.5;
      f.rotation.y += dt * (1.4 + i * 0.8) * motion;
    });
    this.fireLight.intensity =
      this.look.fireBase + Math.sin(t * 11) * 1.1 + Math.sin(t * 23.7) * 0.7;
    if (this.heroCore) {
      this.heroCore.rotation.y += dt * 0.7 * motion;
      this.heroCore.position.y = 0.95 + Math.sin(t * 1.8) * 0.04 * motion;
    }
    if (this.heroRing) {
      this.heroRing.rotation.z += dt * 0.5 * motion;
      this.heroRing.rotation.x = Math.PI / 2 + Math.sin(t * 1.2) * 0.16 * motion;
    }
    const pos = this.embers.geometry.getAttribute('position') as THREE.BufferAttribute;
    this.emberData.forEach((e, i) => {
      e.y += e.v * dt * motion;
      if (e.y > 1.9) e.y = 0.15;
      const sway = Math.sin(t * 2.2 + e.ph) * 0.08 * e.y;
      pos.setXYZ(i, e.x + sway, e.y, e.z + sway * 0.6);
    });
    pos.needsUpdate = true;

    // 光晕呼吸
    this.glows.forEach((g, i) => {
      const base = (g.material as THREE.SpriteMaterial).opacity;
      const m = g.userData.baseOp ?? base;
      g.userData.baseOp = m;
      (g.material as THREE.SpriteMaterial).opacity = m * (0.86 + 0.14 * Math.sin(t * 1.7 + i));
    });

    // 角色：呼吸 + 头跟着鼠标转
    if (this.camperBody) {
      this.camperBody.position.y = this.camperBaseY + Math.sin(t * 1.5) * 0.012 * motion;
    }
    if (this.camperHead) {
      const k = Math.min(1, dt * 5);
      // 身体朝向已由 yaw 决定，头只在原地做小幅偏转（跟着鼠标）
      this.camperHead.rotation.y += (this.pointerLook.x * 0.4 - this.camperHead.rotation.y) * k;
      this.camperHead.rotation.x += (-this.pointerLook.y * 0.14 - this.camperHead.rotation.x) * k;
    }
    if (this.dogTail) this.dogTail.rotation.y = Math.sin(t * 9) * 0.5 * motion;
    if (this.catTail) this.catTail.rotation.y = Math.sin(t * 1.6) * 0.45 * motion;

    // 幕布画面轻微流动
    if (this.screenMat?.map) {
      this.screenMat.map.offset.x = (t * 0.02) % 1;
    }

    this.updateCamera(dt, t);
    this.renderer.render(this.scene, this.camera);
    this.emitMarkers();
  };

  private emitMarkers() {
    if (!this.cb.onMarkers) return;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const list: CampMarker[] = [];
    for (const def of SPOTS) {
      const a = this.anchors.get(def.key);
      if (!a) continue;
      const v = this.tmpB.copy(a).project(this.camera);
      const visible = v.z < 1 && v.x > -1.15 && v.x < 1.15 && v.y > -1.15 && v.y < 1.15;
      list.push({
        key: def.key,
        x: (v.x * 0.5 + 0.5) * w,
        y: (-v.y * 0.5 + 0.5) * h,
        visible,
      });
    }
    this.cb.onMarkers(list);
  }

  // ==================== 生命周期 ====================

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth;
    const h = this.canvas.clientHeight || window.innerHeight;
    if (!w || !h) return;
    const aspect = w / h;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    // 竖屏 / 窄屏把机位往后拉，保证营地还在画面里
    const k = Math.min(1.9, Math.max(1, 1.55 / aspect));
    this.baseDist = BASE_DIST * k;
    if (!this.focus) this.orbit.dist = Math.min(MAX_DIST, Math.max(MIN_DIST, this.baseDist));
  }

  setPaused(p: boolean) {
    this.paused = p;
  }

  getFocus(): CampSpot | null {
    return this.focus;
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro?.disconnect();
    this.unbindEvents();
    this.scene.traverse((o) => {
      const any = o as THREE.Mesh;
      if (any.geometry) any.geometry.dispose();
      const mat = any.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((m) => this.disposeMaterial(m));
      else if (mat) this.disposeMaterial(mat);
    });
    this.inkCache.forEach((m) => m.dispose());
    this.inkCache.clear();
    this.renderer.dispose();
  }

  private disposeMaterial(m: THREE.Material) {
    const mm = m as THREE.MeshToonMaterial & { map?: THREE.Texture };
    ['map', 'emissiveMap', 'alphaMap', 'gradientMap'].forEach((k) => {
      const t = (mm as unknown as Record<string, THREE.Texture | undefined>)[k];
      if (t) t.dispose();
    });
    m.dispose();
  }
}

/** 供 HUD 使用：物件的展示名（跟随标签用）。 */
export const SPOT_LABELS: Record<CampSpot, { title: string; hint: string }> = {
  tent: { title: '帐篷', hint: '文章' },
  fire: { title: '篝火', hint: '日记' },
  telescope: { title: '望远镜', hint: '相册' },
  van: { title: '露营车', hint: '项目' },
  screen: { title: '幕布', hint: '影视' },
  console: { title: '掌机', hint: '游戏' },
  dog: { title: '柴犬', hint: '友链' },
  cat: { title: '猫', hint: '标签' },
  camper: { title: '露营者', hint: '关于' },
  crate: { title: '补给箱', hint: '商品' },
};




