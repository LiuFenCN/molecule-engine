import * as THREE from 'three';
import {
  groundHeight,
  groundTint,
  makeAlienPlanet,
  makeNebulaTexture,
  makePanelTexture,
  makeReefGround,
  makeStarTexture,
} from './textures';

/**
 * 博客首页场景（Three.js）。
 *
 * 2026-10-16 第三版：用户拿 Orbis 落地页（motionsions.ai orbis-nft-landing）原图
 * 指出「首页应该是这个样子」——第一版的「远处一圈围绕整颗星球」完全跑偏了。
 * 参考图的关键特征：
 *   ① 机位是**贴地近景**：角色站在前景中央，脚下是珊瑚礁地面，看不到地球的弧线；
 *   ② 角色周身环绕**成片珊瑚/水螅**，近景左右两侧有成簇彩色珊瑚当前景；
 *   ③ 天空**右上角悬着一颗巨型粉红行星**，被画幅上/右边缘裁切；
 *   ④ 顶部是极简导航条（品牌 + 菜单 + 白色胶囊 CTA）；
 *   ⑤ 左上角是 3 行大标题，中间压一行霓虹绿手写体。
 *
 * 交互（用户定稿）：
 *   🛰️ 通信卫星 —— 天上那颗，点击/导航条点「建立链路」**原地建链路**，不移动；
 *                   角色天线射出一道霓虹束，面板出来。全部内容模块从这里取。
 *   🛸 空间站   —— 天际线上那座，要**对接停靠**（飞船起飞 → 靠近 → 对接 → 商店面板）。
 *   🪐 巨行星 / 珊瑚 / 星空 —— 纯装饰。
 *
 * 约束：只在 blog.cathi.cn 懒加载；零外部资源（贴图程序化、模型 primitive 拼装）；
 *       角色是占位小人，用户给 GLB 后调 loadCharacter() 热替换。
 */

export type GalaxyTarget = 'satellite' | 'station';
export type GalaxyPhase = 'home' | 'flying' | 'arrived' | 'returning';

export interface MarkerInfo {
  key: GalaxyTarget;
  /** 视口坐标（px，相对 canvas 左上角） */
  x: number;
  y: number;
  visible: boolean;
}

export interface GalaxyCallbacks {
  onPhase?: (phase: GalaxyPhase, target: GalaxyTarget | null) => void;
  onProgress?: (progress: number, distanceKm: number) => void;
  onArrive?: (target: GalaxyTarget) => void;
  onPick?: (target: GalaxyTarget | null) => void;
  /** 真实角色 GLB 加载完成（成功绑入场景）后回调，便于 UI 提示。 */
  onCharacterReady?: () => void;
  /** 每帧回传两个天体的屏幕坐标，供 HUD 画跟随标签（用 ref 直改 DOM，不触发 React 重渲染）。 */
  onMarkers?: (list: MarkerInfo[]) => void;
}

// ——— 配色（Orbis 设计系统） ———
const C_NEON = 0x6fff00;
const SKY_ZENITH = 0x081a44;
const SKY_HORIZON = 0x3369ab;
const FOG_COLOR = 0x3369ab;

// ——— 天体位置（世界坐标，按参考图的构图反推） ———
const PLANET_POS = new THREE.Vector3(52, 34, -88);
const PLANET_R = 23;
// ⚠️ 卫星的屏幕位置会**直接决定 HUD 标签落在哪儿**。原值 (-30,12,-54) 投影到
// 屏幕 (240,286) —— 正好压在左上角大标题的第三行上，标签和标题糊在一起。
// 抬到 y=17 并收到中线附近后落在 (577,124)，是标题右侧那片空天。
// 顺带好处：链路光束从角色天线几乎垂直向上打，视觉上「对天通信」更明确。
const SAT_POS = new THREE.Vector3(-8, 17, -54);
const STATION_POS = new THREE.Vector3(24, 6.2, -56);
/** 飞船停在地面这个位置（角色左后方，藏在珊瑚里） */
const SHIP_PARK = new THREE.Vector2(-2.35, -1.15);

const GROUND_SIZE = 480;
const GROUND_SEG_HI = 240;
const GROUND_SEG_LO = 96;
const SUN_DIR = new THREE.Vector3(-0.45, 0.78, 0.46).normalize();

const UP = new THREE.Vector3(0, 1, 0);

function smoothstep(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** 确定性随机（同一 seed 每次刷新布局一致，不会「每次打开都不一样」）。 */
function makeRng(seed: number) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** 把若干 primitive 几何体焊成一个（避免为了一株珊瑚开五个 draw call）。 */
function mergeGeos(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const parts = list.map((g) => (g.index ? g.toNonIndexed() : g));
  let vcount = 0;
  parts.forEach((p) => (vcount += p.getAttribute('position').count));
  const pos = new Float32Array(vcount * 3);
  const nor = new Float32Array(vcount * 3);
  const uv = new Float32Array(vcount * 2);
  let o = 0;
  for (const p of parts) {
    const P = p.getAttribute('position') as THREE.BufferAttribute;
    const N = p.getAttribute('normal') as THREE.BufferAttribute;
    const U = p.getAttribute('uv') as THREE.BufferAttribute | undefined;
    pos.set(P.array as Float32Array, o * 3);
    nor.set(N.array as Float32Array, o * 3);
    if (U) uv.set(U.array as Float32Array, o * 2);
    o += P.count;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

/** 沿法线方向做噪声鼓包 —— 一块「疙瘩石头」。用 Icosahedron（非索引）避免接缝开裂。 */
function lumpy(geo: THREE.BufferGeometry, amp: number, seed: number): THREE.BufferGeometry {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.set(pos.getX(i), pos.getY(i), pos.getZ(i));
    const len = v.length() || 1;
    const nx = v.x / len;
    const ny = v.y / len;
    const nz = v.z / len;
    // 三个不共面的低频分量拼一个伪 3D 噪声（比真 3D 噪声便宜，视觉上够用）
    const a = Math.sin(nx * 3.1 + seed * 0.7) * Math.cos(ny * 2.7 - seed * 0.3);
    const b = Math.sin(ny * 4.3 - seed * 1.1) * Math.cos(nz * 3.6 + seed * 0.5);
    const c = Math.sin(nz * 5.2 + seed * 0.9) * Math.cos(nx * 4.1 + seed * 1.7);
    const k = 1 + ((a + b + c) / 3) * amp;
    pos.setXYZ(i, v.x * k, v.y * k, v.z * k);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

// ============================================================
//  珊瑚原型（每个都归一化到「高约 1、底在 y=0」）
// ============================================================

function protoBubble(): THREE.BufferGeometry {
  const rng = makeRng(101);
  const parts: THREE.BufferGeometry[] = [];
  const center = lumpy(new THREE.IcosahedronGeometry(0.3, 2), 0.24, 3);
  center.translate(0, 0.3, 0);
  parts.push(center);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + rng() * 0.6;
    const rr = 0.16 + rng() * 0.11;
    const d = 0.23 + rng() * 0.12;
    const g = lumpy(new THREE.IcosahedronGeometry(rr, 1), 0.26, 10 + i * 3);
    g.scale(1, 0.82, 1);
    g.translate(Math.cos(a) * d, rr * 0.8 + rng() * 0.08, Math.sin(a) * d);
    parts.push(g);
  }
  return mergeGeos(parts);
}

function protoTube(): THREE.BufferGeometry {
  const rng = makeRng(211);
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + rng() * 0.6;
    const hgt = 0.45 + rng() * 0.5;
    const r = 0.075 + rng() * 0.045;
    const body = new THREE.CylinderGeometry(r, r * 1.15, hgt, 10);
    body.translate(0, hgt / 2, 0);
    const tip = new THREE.SphereGeometry(r, 10, 8);
    tip.scale(1, 0.7, 1);
    tip.translate(0, hgt, 0);
    const one = mergeGeos([body, tip]);
    const d = 0.05 + rng() * 0.13;
    one.translate(Math.cos(a) * d, 0, Math.sin(a) * d);
    one.rotateZ(Math.cos(a) * 0.12);
    one.rotateX(-Math.sin(a) * 0.12);
    parts.push(one);
  }
  return mergeGeos(parts);
}

function protoFan(): THREE.BufferGeometry {
  const rng = makeRng(307);
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + rng() * 0.9;
    const hgt = 0.5 + rng() * 0.42;
    const f = new THREE.ConeGeometry(0.2 + rng() * 0.1, hgt, 12);
    f.scale(1, 1, 0.16);
    f.translate(0, hgt / 2, 0);
    f.rotateZ((rng() - 0.5) * 0.35);
    f.rotateY(a);
    f.translate(Math.cos(a) * 0.07, 0, Math.sin(a) * 0.07);
    parts.push(f);
  }
  return mergeGeos(parts);
}

function protoSpike(): THREE.BufferGeometry {
  const rng = makeRng(409);
  const parts: THREE.BufferGeometry[] = [];
  const base = lumpy(new THREE.IcosahedronGeometry(0.22, 1), 0.3, 61);
  base.scale(1, 0.6, 1);
  base.translate(0, 0.12, 0);
  parts.push(base);
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + rng() * 0.7;
    const hgt = 0.42 + rng() * 0.5;
    const c = new THREE.ConeGeometry(0.06 + rng() * 0.04, hgt, 8);
    c.translate(0, hgt / 2, 0);
    c.rotateZ((rng() - 0.5) * 0.9);
    c.rotateX((rng() - 0.5) * 0.9);
    c.translate(Math.cos(a) * 0.09, 0.1, Math.sin(a) * 0.09);
    parts.push(c);
  }
  return mergeGeos(parts);
}

function protoAnemone(): THREE.BufferGeometry {
  const rng = makeRng(503);
  const parts: THREE.BufferGeometry[] = [];
  const body = new THREE.SphereGeometry(0.2, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2);
  body.scale(1, 1.15, 1);
  parts.push(body);
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2 + rng() * 0.4;
    const len = 0.22 + rng() * 0.2;
    const t = new THREE.CylinderGeometry(0.022, 0.03, len, 6);
    t.translate(0, len / 2, 0);
    t.rotateZ(Math.cos(a) * 0.5);
    t.rotateX(-Math.sin(a) * 0.5);
    t.translate(Math.cos(a) * 0.13, 0.2, Math.sin(a) * 0.13);
    const tip = new THREE.SphereGeometry(0.036, 6, 5);
    tip.translate(
      Math.cos(a) * 0.13 + Math.cos(a) * 0.1,
      0.2 + len * 0.92,
      Math.sin(a) * 0.13 + Math.sin(a) * 0.1
    );
    parts.push(t, tip);
  }
  return mergeGeos(parts);
}

function protoBrain(): THREE.BufferGeometry {
  const g = lumpy(new THREE.IcosahedronGeometry(0.34, 3), 0.16, 907);
  g.scale(1.15, 0.8, 1.0);
  g.translate(0, 0.27, 0);
  return g;
}

function protoRock(): THREE.BufferGeometry {
  const g = lumpy(new THREE.IcosahedronGeometry(0.5, 2), 0.42, 1301);
  g.scale(1.25, 0.82, 1.1);
  g.translate(0, 0.34, 0);
  return g;
}

interface CoralKind {
  name: string;
  geo: () => THREE.BufferGeometry;
  count: number;
  scale: [number, number];
}

const CORAL_KINDS: CoralKind[] = [
  { name: 'bubble', geo: protoBubble, count: 34, scale: [0.55, 1.25] },
  { name: 'tube', geo: protoTube, count: 26, scale: [0.6, 1.4] },
  { name: 'fan', geo: protoFan, count: 20, scale: [0.7, 1.6] },
  { name: 'spike', geo: protoSpike, count: 30, scale: [0.6, 1.5] },
  { name: 'anemone', geo: protoAnemone, count: 28, scale: [0.6, 1.4] },
  { name: 'brain', geo: protoBrain, count: 24, scale: [0.6, 1.5] },
];

/** 左侧粉红系 / 右侧蓝紫系 —— 对齐参考图的左右色彩分区。 */
const PALETTE_PINK = [0xf05a86, 0xf9869f, 0xd93a68, 0xff9fb8, 0xe8648c, 0xf28a6a];
const PALETTE_BLUE = [0x7c8ce0, 0x9aa8f0, 0x5f70c8, 0xacb6f5, 0x6f80e2, 0x86bcec];
const PALETTE_ACCENT = [0xf0bc3c, 0xffd05a, 0x5fd8c8];

interface Placement {
  x: number;
  z: number;
  rot: number;
  scale: number;
  kind: number;
  tone: number;
}

export class GalaxyScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private clock = new THREE.Clock();
  private raf = 0;
  private disposed = false;
  private paused = false;
  private cb: GalaxyCallbacks;
  private reducedMotion: boolean;
  private quality: 'high' | 'low';

  // ——— 场景对象 ———
  private skyDome!: THREE.Mesh;
  private stars!: THREE.Points;
  private bigPlanet = new THREE.Group();
  private terrain!: THREE.Mesh;
  private coralMeshes: THREE.InstancedMesh[] = [];
  private rockMesh!: THREE.InstancedMesh;
  private character = new THREE.Group();
  private headSlot = new THREE.Group();
  private bodySlot = new THREE.Group();
  private hasRealCharacter = false;
  private ship = new THREE.Group();
  private satellite = new THREE.Group();
  private station = new THREE.Group();
  private satHit!: THREE.Mesh;
  private staHit!: THREE.Mesh;
  private uplink!: THREE.Mesh;
  private pulseRing!: THREE.Mesh;
  private dishPivot = new THREE.Group();
  private stationLights: THREE.Mesh[] = [];
  private warp!: THREE.LineSegments;
  private warpBase = new Float32Array(0);
  private nebulas: THREE.Sprite[] = [];

  // ——— 机位 ———
  private orbit = { yaw: 0, pitch: -0.07, dist: 5.4 };
  private baseYaw = 0;
  private basePitch = -0.07;
  private baseDist = 5.4;
  private autoDrift = true;
  private charLook = new THREE.Vector3(0, 1.62, 0);
  private camLook = new THREE.Vector3();
  private camWant = new THREE.Vector3();
  private lookWant = new THREE.Vector3();
  private lookNow = new THREE.Vector3(0.3, 1.62, 0);

  // ——— 交互 ———
  private phase: GalaxyPhase = 'home';
  private target: GalaxyTarget | null = null;
  private dragging = false;
  private dragMoved = 0;
  private lastPointer = { x: 0, y: 0 };
  private pointerLook = { x: 0, y: 0 };
  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2();
  private pickables: THREE.Object3D[] = [];
  private satAngle = 0;

  // ——— 飞行 ———
  private flightT = 0;
  private flightDur = 3.2;
  private shipCurve: THREE.QuadraticBezierCurve3 | null = null;
  private arrivalCam = new THREE.Vector3();
  private camStart = new THREE.Vector3();
  private shipBaseQ = new THREE.Quaternion();
  private rollQ = new THREE.Quaternion();
  private parkPos = new THREE.Vector3();
  private travelDir = new THREE.Vector3(0, 0, -1);
  private tmpA = new THREE.Vector3();
  private tmpB = new THREE.Vector3();

  private canvas: HTMLCanvasElement;
  private ro: ResizeObserver | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    cb: GalaxyCallbacks,
    opts: { reducedMotion?: boolean; quality?: 'high' | 'low' } = {}
  ) {
    this.canvas = canvas;
    this.cb = cb;
    this.reducedMotion = !!opts.reducedMotion;
    this.quality = opts.quality ?? 'high';

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: this.quality === 'high',
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.quality === 'high' ? 2 : 1.25));
    this.renderer.setClearColor(FOG_COLOR, 1);
    if (this.quality === 'high') {
      // 软阴影：参考图那种「黏土微缩景观」的立体感一半来自接触阴影，
      // 没有阴影的话珊瑚和角色都像贴在纸上的贴纸。
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }

    // fov 42 + dist 5.4 + look 点略高于相机 ≈ 参考图构图：
    // 地平线落在画面 58% 处，角色占画面高度约 47%、水平偏左。
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 3000);

    // ⚠️ 雾起得太近（26）会把中景整片珊瑚吃掉 —— 参考图里 20~80 单位这一段
    // 恰恰是色彩最丰富的珊瑚带。改成 46 起雾，只让天际线附近淡出。
    this.scene.fog = new THREE.Fog(FOG_COLOR, 46, 300);

    this.buildSky();
    this.buildStars();
    this.buildBigPlanet();
    this.buildLights();
    this.buildTerrain();
    this.buildCorals();
    this.buildCharacter();
    this.buildShip();
    this.buildSatellite();
    this.buildStation();
    this.buildUplink();
    this.buildWarp();

    this.scene.updateMatrixWorld(true);

    this.pickables = [this.satHit, this.staHit];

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

  // ==================== 天空 / 星空 ====================

  private buildSky() {
    const geo = new THREE.SphereGeometry(1400, 32, 24);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uZenith: { value: new THREE.Color(SKY_ZENITH) },
        uHorizon: { value: new THREE.Color(SKY_HORIZON) },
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
        uniform vec3 uZenith;
        uniform vec3 uHorizon;
        varying vec3 vWorld;
        void main() {
          vec3 d = normalize(vWorld - cameraPosition);
          float h = clamp(d.y * 1.55, 0.0, 1.0);
          vec3 col = mix(uHorizon, uZenith, pow(h, 0.6));
          gl_FragColor = vec4(col, 1.0);
          // ⚠️⚠️ 自定义 ShaderMaterial **不会**自动做输出色彩空间转换！
          // three 只在内置材质（meshbasic/standard/…）的 shader 里写了
          // \`#include <colorspace_fragment>\`，自定义 shader 得自己加这一行，
          // 否则写出去的是**线性值**，被当成 sRGB 直接显示 → 整体暗一大截。
          // （函数 linearToOutputTexel 是 three 注入在前缀里的，不用自己定义。）
          #include <colorspace_fragment>
        }
      `,
      side: THREE.BackSide,
      depthWrite: true,
      fog: false,
    });
    this.skyDome = new THREE.Mesh(geo, mat);
    this.skyDome.renderOrder = -10;
    this.scene.add(this.skyDome);
  }

  private buildStars() {
    const count = this.quality === 'high' ? 1500 : 700;
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const r = 620 + Math.random() * 520;
      const th = Math.random() * Math.PI * 2;
      // 只铺在上半球 + 地平线附近，地面以下的点永远看不到
      const ph = Math.acos(2 * Math.random() - 1);
      const y = r * Math.cos(ph);
      pos[i * 3] = r * Math.sin(ph) * Math.cos(th);
      pos[i * 3 + 1] = y * 0.7 + r * 0.25;
      pos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
      const warm = Math.random() < 0.1;
      const c = new THREE.Color(warm ? 0xffe6c0 : 0xdfe9ff);
      c.multiplyScalar(0.45 + Math.random() * 0.55);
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
        size: 5.5,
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

    // 远处星云（越靠地平线越淡，避免抢主体）
    const items: Array<[string, THREE.Vector3, number, number]> = [
      ['#1b4bff', new THREE.Vector3(-520, 260, -900), 1250, 0.5],
      ['#7a2bff', new THREE.Vector3(420, 380, -1000), 1150, 0.42],
      ['#00a9d3', new THREE.Vector3(880, 150, -700), 900, 0.3],
    ];
    items.forEach(([color, p, size, op], i) => {
      const s = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: makeNebulaTexture(color, 512, 17 + i * 31),
          transparent: true,
          opacity: op,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          fog: false,
        })
      );
      s.position.copy(p);
      s.scale.setScalar(size);
      this.nebulas.push(s);
      this.scene.add(s);
    });
  }

  /** 右上角那颗巨型粉红行星（参考图最抢眼的一笔）。 */
  private buildBigPlanet() {
    const tex = makeAlienPlanet(this.quality === 'high' ? 1024 : 512, this.quality === 'high' ? 512 : 256);
    const ball = new THREE.Mesh(
      new THREE.SphereGeometry(PLANET_R, this.quality === 'high' ? 96 : 48, this.quality === 'high' ? 64 : 32),
      new THREE.ShaderMaterial({
        uniforms: {
          uMap: { value: tex },
          uLight: { value: SUN_DIR.clone() },
          uAtmo: { value: new THREE.Color(0xd68fe4) },
        },
        vertexShader: `
          varying vec2 vUv;
          varying vec3 vN;
          varying vec3 vWorld;
          void main() {
            vUv = uv;
            vN = normalize(mat3(modelMatrix) * normal);
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vWorld = wp.xyz;
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: `
          uniform sampler2D uMap;
          uniform vec3 uLight;
          uniform vec3 uAtmo;
          varying vec2 vUv;
          varying vec3 vN;
          varying vec3 vWorld;
          void main() {
            vec3 N = normalize(vN);
            vec3 base = texture2D(uMap, vUv).rgb;
            float d = max(dot(N, normalize(uLight)), 0.0);
            // ⚠️ 暗部别留太低：这只是一颗**远景装饰天体**，不是用来表现体积的主角。
            // 留 0.55 时朝下的半个球面会压成暗酒红，看着像一颗烧焦的煤球。
            vec3 col = base * (0.62 + 0.5 * pow(d, 0.8));
            vec3 V = normalize(cameraPosition - vWorld);
            float rim = pow(1.0 - abs(dot(N, V)), 3.2);
            col += uAtmo * rim * 0.55;
            gl_FragColor = vec4(col, 1.0);
            #include <colorspace_fragment>
          }
        `,
        fog: false,
      })
    );

    // 外层大气晕：背面加色，让行星边缘有一圈粉紫辉光
    const halo = new THREE.Mesh(
      new THREE.SphereGeometry(PLANET_R * 1.09, 48, 32),
      new THREE.ShaderMaterial({
        uniforms: { uColor: { value: new THREE.Color(0xd8a6f0) } },
        vertexShader: `
          varying vec3 vN;
          varying vec3 vView;
          void main() {
            vN = normalize(normalMatrix * normal);
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vView = normalize(-mv.xyz);
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: `
          uniform vec3 uColor;
          varying vec3 vN;
          varying vec3 vView;
          void main() {
            float f = pow(1.0 - abs(dot(normalize(vN), normalize(vView))), 3.6);
            gl_FragColor = vec4(uColor, f * 0.3);
            #include <colorspace_fragment>
          }
        `,
        side: THREE.BackSide,
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthWrite: false,
        fog: false,
      })
    );

    ball.name = 'ball';
    this.bigPlanet.add(ball, halo);
    this.bigPlanet.position.copy(PLANET_POS);
    this.bigPlanet.rotation.z = 0.16;
    this.scene.add(this.bigPlanet);
  }

  private buildLights() {
    // ⚠️⚠️ 强度单位是**物理光照单位**（three r155+ 移除了 useLegacyLights，永远按物理算）。
    // 定向光的实际贡献 ≈ intensity × (N·L) / π，也就是**只有标称值的 32%**。
    // 按「1.2 看着挺亮」那种老习惯配光，渲出来整片地面只有 ~0.43 的照度 —— 一片深蓝黑。
    // 正确做法：先算需要的总照度，再乘 π 反推 intensity。
    //   朝上的地面总照度 = ambient/π + hemi/π + sun·(N·L)/π ≈ 0.27 + 0.33 + 0.75 ≈ 1.35
    // ⚠️ 这个数是拿 e2e/pngstat.cjs 采样截图量出来的，别凭感觉改。
    this.scene.add(new THREE.AmbientLight(0x8fb0ff, 0.85));
    this.scene.add(new THREE.HemisphereLight(0xa8ccff, 0x2b3a6e, 1.05));
    const sun = new THREE.DirectionalLight(0xfff3dc, 3.0);
    sun.position.copy(SUN_DIR).multiplyScalar(120);
    if (this.quality === 'high') {
      sun.castShadow = true;
      sun.shadow.mapSize.set(1024, 1024);
      // 阴影相机只覆盖角色周围 36×36 —— 既清晰又便宜
      sun.shadow.camera.left = -18;
      sun.shadow.camera.right = 18;
      sun.shadow.camera.top = 18;
      sun.shadow.camera.bottom = -18;
      sun.shadow.camera.near = 40;
      sun.shadow.camera.far = 220;
      sun.shadow.bias = -0.0006;
      sun.shadow.normalBias = 0.03;
    }
    this.scene.add(sun);
    const fill = new THREE.DirectionalLight(0x4f7dff, 0.5);
    fill.position.set(-60, 20, -40);
    this.scene.add(fill);
  }

  // ==================== 地面 ====================

  private buildTerrain() {
    const seg = this.quality === 'high' ? GROUND_SEG_HI : GROUND_SEG_LO;
    const geo = new THREE.PlaneGeometry(GROUND_SIZE, GROUND_SIZE, seg, seg);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      pos.setY(i, groundHeight(x, z));
      const [r, g, b] = groundTint(x, z);
      colors[i * 3] = r;
      colors[i * 3 + 1] = g;
      colors[i * 3 + 2] = b;
    }
    pos.needsUpdate = true;
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const maps = makeReefGround(this.quality === 'high' ? 1024 : 256);
    // 平铺密度：480 单位的地面铺 11 遍（一格 44 单位）。
    // ⚠️ 铺太密（16）会让人一眼看出瓷砖格子，太疏又糊 —— 11 是肉眼刚好不察觉的甜点。
    maps.map.repeat.set(11, 11);
    maps.bump.repeat.set(11, 11);

    this.terrain = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({
        map: maps.map,
        bumpMap: maps.bump,
        bumpScale: 1.6,
        vertexColors: true,
        roughness: 0.96,
        metalness: 0,
      })
    );
    this.terrain.frustumCulled = false;
    this.terrain.receiveShadow = true;
    this.scene.add(this.terrain);
  }

  // ==================== 珊瑚 ====================

  private buildCorals() {
    const q = this.quality === 'high' ? 1 : 0.5;
    const rng = makeRng(20261016);
    const planes: Placement[] = [];

    interface Ring {
      rMin: number;
      rMax: number;
      count: number;
      sMin: number;
      sMax: number;
      /** 画面正中要留的通道半宽（挡住主角就毁了构图） */
      corridor: number;
    }
    const rings: Ring[] = [
      // 前景：紧贴相机左右两侧的大丛珊瑚。参考图里画面左下、右下那两坨「珊瑚礁」就是这一层，
      // 没有它，角色就是站在一片空地上。
      // ⚠️ 第一版这一层 scale 只有 0.75~1.55（≈ 到角色膝盖），出来是一地彩色鹅卵石。
      // 参考图的近景珊瑚有半个角色高，必须把尺寸推到 1.0~2.1。
      { rMin: 3.2, rMax: 8.5, count: Math.round(54 * q), sMin: 0.95, sMax: 2.1, corridor: 2.4 },
      { rMin: 2.0, rMax: 7.0, count: Math.round(34 * q), sMin: 1.25, sMax: 2.6, corridor: 2.0 },
      { rMin: 7.0, rMax: 17, count: Math.round(104 * q), sMin: 0.85, sMax: 2.0, corridor: 2.0 },
      { rMin: 17, rMax: 42, count: Math.round(88 * q), sMin: 1.4, sMax: 3.0, corridor: 2.0 },
      { rMin: 42, rMax: 86, count: Math.round(54 * q), sMin: 2.2, sMax: 5.0, corridor: 2.0 },
    ];
    for (const ring of rings) {
      for (let i = 0; i < ring.count; i++) {
        const a = rng() * Math.PI * 2;
        const r = ring.rMin + Math.sqrt(rng()) * (ring.rMax - ring.rMin);
        const x = Math.cos(a) * r;
        const z = Math.sin(a) * r;
        // 默认机位在 +z 看向 -z：别把珊瑚摆在「相机与角色之间」挡住主角
        if (z > 0.4 && Math.abs(x) < ring.corridor) continue;
        // 也别压在停机坪上
        if (Math.hypot(x - SHIP_PARK.x, z - SHIP_PARK.y) < 1.5) continue;
        planes.push({
          x,
          z,
          rot: rng() * Math.PI * 2,
          scale: ring.sMin + rng() * (ring.sMax - ring.sMin),
          kind: Math.floor(rng() * CORAL_KINDS.length),
          tone: rng(),
        });
      }
    }

    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      // 略降粗糙度：珊瑚是「湿润的」，有一点点高光才不像橡皮泥。
      roughness: 0.58,
      metalness: 0.03,
      // ⚠️ 别开 flatShading —— 一开，每株珊瑚都变成一张折纸，远看像一地彩色纸片。
      // 参考图里是「黏土捏出来」的圆润感，必须保留平滑法线。
      flatShading: false,
      emissive: new THREE.Color(0x0d1430),
      emissiveIntensity: 0.22,
    });

    CORAL_KINDS.forEach((kind, ki) => {
      const list = planes.filter((p) => p.kind === ki);
      if (!list.length) return;
      const mesh = new THREE.InstancedMesh(kind.geo(), mat, list.length);
      const m = new THREE.Matrix4();
      const quat = new THREE.Quaternion();
      const scl = new THREE.Vector3();
      const posV = new THREE.Vector3();
      const color = new THREE.Color();
      list.forEach((p, i) => {
        posV.set(p.x, groundHeight(p.x, p.z) - 0.06 * p.scale, p.z);
        quat.setFromAxisAngle(UP, p.rot);
        scl.setScalar(p.scale);
        m.compose(posV, quat, scl);
        mesh.setMatrixAt(i, m);
        if (p.tone > 0.9) color.setHex(PALETTE_ACCENT[Math.floor(p.tone * 100) % PALETTE_ACCENT.length]);
        else if (p.x < 0) color.setHex(PALETTE_PINK[Math.floor(p.tone * 97) % PALETTE_PINK.length]);
        else color.setHex(PALETTE_BLUE[Math.floor(p.tone * 89) % PALETTE_BLUE.length]);
        // 左右色彩略微互相渗透，分区不至于硬邦邦
        if (p.tone > 0.82 && p.tone <= 0.9) color.setHex(p.x < 0 ? 0xb9c2f2 : 0xf39ab0);
        mesh.setColorAt(i, color);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.frustumCulled = false;
      mesh.castShadow = this.quality === 'high';
      mesh.receiveShadow = this.quality === 'high';
      this.coralMeshes.push(mesh);
      this.scene.add(mesh);
    });

    // 远景礁岩：撑起天际线，让地平线不是一条平直的切边
    const rockCount = Math.round(30 * q);
    const rockMat = new THREE.MeshStandardMaterial({
      color: 0xc6d2e8,
      roughness: 0.96,
      metalness: 0,
      flatShading: false,
    });
    const rock = new THREE.InstancedMesh(protoRock(), rockMat, rockCount);
    const m = new THREE.Matrix4();
    const quat = new THREE.Quaternion();
    const scl = new THREE.Vector3();
    const posV = new THREE.Vector3();
    const color = new THREE.Color();
    for (let i = 0; i < rockCount; i++) {
      const a = rng() * Math.PI * 2;
      const r = 20 + Math.sqrt(rng()) * 66;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const s = 2.4 + rng() * 6.5;
      posV.set(x, groundHeight(x, z) - s * 0.12, z);
      quat.setFromAxisAngle(UP, rng() * Math.PI * 2);
      scl.set(s, s * (0.6 + rng() * 0.5), s);
      m.compose(posV, quat, scl);
      rock.setMatrixAt(i, m);
      color.setHSL(0.6, 0.16, 0.62 + rng() * 0.2);
      rock.setColorAt(i, color);
    }
    rock.instanceMatrix.needsUpdate = true;
    if (rock.instanceColor) rock.instanceColor.needsUpdate = true;
    rock.frustumCulled = false;
    this.rockMesh = rock;
    this.scene.add(rock);

    // 碎石 / 贝壳：撒在近景地面上，给脚下一点尺度参照。
    // 没有它们，地面就是一张贴图；有了它们，才知道「这块地有多大」。
    const pebCount = Math.round(460 * q);
    const pebMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.9,
      metalness: 0,
      flatShading: false,
      emissive: new THREE.Color(0x0e1836),
      emissiveIntensity: 0.5,
    });
    const peb = new THREE.InstancedMesh(protoRock(), pebMat, pebCount);
    const pm = new THREE.Matrix4();
    const pq = new THREE.Quaternion();
    const ps = new THREE.Vector3();
    const pp = new THREE.Vector3();
    const pc = new THREE.Color();
    for (let i = 0; i < pebCount; i++) {
      const a = rng() * Math.PI * 2;
      const r = 1.6 + Math.sqrt(rng()) * 42;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (z > 0.5 && Math.abs(x) < 1.6) {
        i--;
        continue;
      }
      const s = 0.07 + rng() * 0.24;
      pp.set(x, groundHeight(x, z) + s * 0.16, z);
      pq.setFromEuler(new THREE.Euler(rng() * 0.6, rng() * Math.PI * 2, rng() * 0.6));
      ps.set(s, s * (0.55 + rng() * 0.4), s);
      pm.compose(pp, pq, ps);
      peb.setMatrixAt(i, pm);
      const t = rng();
      pc.setHex(t > 0.88 ? 0xd4879f : t < 0.16 ? 0x8fb6bd : 0xa9b8d4);
      peb.setColorAt(i, pc);
    }
    peb.instanceMatrix.needsUpdate = true;
    if (peb.instanceColor) peb.instanceColor.needsUpdate = true;
    peb.frustumCulled = false;
    this.scene.add(peb);
  }

  // ==================== 角色（占位宇航员） ====================

  private buildCharacter() {
    const suit = new THREE.MeshStandardMaterial({ color: 0xf4f7ff, roughness: 0.66, metalness: 0.02 });
    const suitDim = new THREE.MeshStandardMaterial({ color: 0xdbe4f6, roughness: 0.72, metalness: 0.02 });
    const skin = new THREE.MeshStandardMaterial({ color: 0xf6ac7d, roughness: 0.55 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x232c58, roughness: 0.45 });
    const glass = new THREE.MeshPhysicalMaterial({
      color: 0xcfe6ff,
      roughness: 0.06,
      metalness: 0,
      transparent: true,
      opacity: 0.13,
      clearcoat: 1,
      clearcoatRoughness: 0.04,
    });

    // —— 身体（会呼吸起伏，所以单独一层） ——
    const body = new THREE.Group();

    const torso = new THREE.Mesh(new THREE.SphereGeometry(0.44, 28, 20), suit);
    torso.scale.set(1, 1.02, 0.92);
    torso.position.y = 0.86;
    body.add(torso);

    // 胸前面板 + 霓虹灯
    const panel = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.15, 0.06), suitDim);
    panel.position.set(0, 0.97, 0.4);
    body.add(panel);
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.032, 8, 6), new THREE.MeshBasicMaterial({ color: C_NEON }));
    dot.position.set(0.055, 1.0, 0.44);
    body.add(dot);

    // 领圈
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.29, 0.075, 10, 26), suitDim);
    collar.rotation.x = Math.PI / 2;
    collar.position.y = 1.14;
    body.add(collar);

    [-1, 1].forEach((s) => {
      // 肩甲：一小块深色，让「白色软管人」有骨架
      const shoulder = new THREE.Mesh(new THREE.SphereGeometry(0.155, 16, 12), dark);
      shoulder.position.set(s * 0.38, 1.02, 0.02);
      body.add(shoulder);
      const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.135, 0.26, 6, 14), suit);
      arm.position.set(s * 0.45, 0.88, 0.02);
      arm.rotation.z = s * 0.68;
      arm.rotation.x = -0.22;
      body.add(arm);
      const glove = new THREE.Mesh(new THREE.SphereGeometry(0.17, 18, 14), suitDim);
      glove.position.set(s * 0.68, 0.66, 0.1);
      body.add(glove);
      const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.165, 0.22, 6, 14), suit);
      leg.position.set(s * 0.19, 0.31, 0);
      body.add(leg);
      const boot = new THREE.Mesh(new THREE.SphereGeometry(0.185, 18, 14), dark);
      boot.scale.set(1, 0.72, 1.15);
      boot.position.set(s * 0.19, 0.12, 0.03);
      body.add(boot);
    });

    // 背包
    const pack = new THREE.Mesh(new THREE.SphereGeometry(0.3, 20, 16), suitDim);
    pack.scale.set(0.95, 1.15, 0.62);
    pack.position.set(0, 0.92, -0.43);
    body.add(pack);
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.5, 12), suit);
    tank.position.set(0, 0.95, -0.56);
    body.add(tank);

    this.bodySlot.add(body);
    this.character.add(this.bodySlot);

    // —— 头（跟随鼠标转头，所以要单独一层） ——
    //
    // ⚠️ 第一版这里套了一个半径 0.46 的不透明白色头盔球，结果把里面的脑袋整个罩住，
    // 远看就是一颗「雪人头」，参考图里那张脸完全看不到。
    // 正解：头盔做成透明气泡 + 顶部白色盔盖 + 面前一圈舷窗框，脸露出来。
    const head = new THREE.Group();
    head.position.y = 1.42;

    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.335, 26, 20), skin);
    skull.position.z = 0.015;
    head.add(skull);
    [-1, 1].forEach((s) => {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.052, 10, 8), dark);
      eye.position.set(s * 0.125, 0.05, 0.295);
      eye.scale.set(1, 1.15, 0.7);
      head.add(eye);
      const blush = new THREE.Mesh(
        new THREE.SphereGeometry(0.062, 10, 8),
        new THREE.MeshStandardMaterial({ color: 0xef8f78, roughness: 0.7 })
      );
      blush.position.set(s * 0.23, -0.03, 0.24);
      blush.scale.set(1, 0.7, 0.3);
      head.add(blush);
    });
    // 嘴：一小段深色细弧
    const mouth = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.014, 6, 14, Math.PI), dark);
    mouth.position.set(0, -0.055, 0.315);
    mouth.rotation.z = Math.PI;
    head.add(mouth);

    // 白色盔盖（顶部 + 后脑），正面留空让脸露出来
    const crown = new THREE.Mesh(
      new THREE.SphereGeometry(0.455, 26, 16, 0, Math.PI * 2, 0, Math.PI * 0.36),
      suit
    );
    crown.rotation.x = -0.5;
    head.add(crown);

    // 透明气泡
    const bubble = new THREE.Mesh(new THREE.SphereGeometry(0.468, 30, 22), glass);
    head.add(bubble);

    // 舷窗框：面前一圈白色细环
    const porthole = new THREE.Mesh(new THREE.TorusGeometry(0.335, 0.026, 8, 30), suitDim);
    porthole.position.set(0, 0, 0.305);
    head.add(porthole);

    const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.3, 6), suitDim);
    ant.position.set(0.31, 0.4, 0);
    ant.rotation.z = -0.4;
    head.add(ant);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.052, 10, 8), new THREE.MeshBasicMaterial({ color: C_NEON }));
    bulb.position.set(0.37, 0.54, 0);
    head.add(bulb);

    this.headSlot.add(head);
    this.character.add(this.headSlot);

    this.character.position.set(0, groundHeight(0, 0), 0);
    this.character.traverse((o) => {
      o.castShadow = this.quality === 'high';
    });
    this.scene.add(this.character);

    // 通信束的起点跟着天线走
    this.headSlot.userData.tip = new THREE.Vector3(0.37, 1.92, 0);

    // 占位小人已就位；异步加载真实角色 GLB 热替换（失败则保留占位）。
    void this.loadCharacter('/assets/character.glb');
  }

  /**
   * 接入真实角色模型（用户提供的 GLB）：自动按包围盒归一化——
   * 缩放对齐占位小人身高、脚踩地面、水平居中，并重建被清掉的通信束起点。
   * 该 GLB 为静态网格（无骨骼/动画），idle 由整组时钟摆动 + bodySlot 呼吸提供。
   */
  async loadCharacter(url: string) {
    try {
      const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
      const gltf = await new GLTFLoader().loadAsync(url);
      const model = gltf.scene;

      // 包围盒归一化：缩放对齐占位小人身高、脚踩地面、水平居中
      const box = new THREE.Box3().setFromObject(model);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);
      const TARGET_H = 1.9; // 与占位小人等高
      const s = TARGET_H / (size.y || 1);
      model.scale.setScalar(s);
      model.position.set(-center.x * s, -box.min.y * s, -center.z * s);
      // 朝向：默认让模型正面朝镜头（+Z）。若渲染发现背对，改这里为 Math.PI。
      model.rotation.y = 0;

      model.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          o.castShadow = this.quality === 'high';
          o.receiveShadow = this.quality === 'high';
        }
      });

      this.bodySlot.clear();
      this.headSlot.clear();
      this.bodySlot.add(model);
      this.hasRealCharacter = true;

      // headSlot 被清空 → 通信束起点 tip 也丢了，必须补回，否则 uplink 崩溃
      this.headSlot.userData.tip = new THREE.Vector3(0.18, TARGET_H * 0.92, 0.18);

      (window as unknown as { __galaxyCharReady?: boolean }).__galaxyCharReady = true;
      this.cb.onCharacterReady?.();
    } catch (e) {
      // 加载失败（404/解析错误）则保留占位小人，不阻断场景
      console.error('[galaxy][char] ERR', (e as Error)?.message, (e as Error)?.stack);
    }
  }

  // ==================== 飞船 / 卫星 / 空间站 ====================

  private buildShip() {
    const hull = new THREE.MeshStandardMaterial({ color: 0xe9effb, roughness: 0.32, metalness: 0.65 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x111a31, roughness: 0.45, metalness: 0.6 });
    const glass = new THREE.MeshPhysicalMaterial({
      color: 0x0a1730,
      roughness: 0.07,
      metalness: 0.4,
      transparent: true,
      opacity: 0.9,
      clearcoat: 1,
    });

    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 1.4, 8, 18), hull);
    body.rotation.x = Math.PI / 2;
    this.ship.add(body);
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.9, 18), hull);
    nose.rotation.x = Math.PI / 2;
    nose.position.z = 1.45;
    this.ship.add(nose);
    const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.3, 18, 12), glass);
    canopy.scale.set(1, 0.6, 1.5);
    canopy.position.set(0, 0.26, 0.5);
    this.ship.add(canopy);
    [-1, 1].forEach((s) => {
      const wing = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.09, 0.62), hull);
      wing.position.set(s * 0.78, -0.07, -0.3);
      wing.rotation.z = s * -0.2;
      this.ship.add(wing);
    });
    const engine = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.36, 14), dark);
    engine.rotation.x = Math.PI / 2;
    engine.position.z = -1.0;
    this.ship.add(engine);
    const flame = new THREE.Mesh(
      new THREE.ConeGeometry(0.26, 1.5, 14),
      new THREE.MeshBasicMaterial({
        color: 0x9ffcff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    flame.rotation.x = -Math.PI / 2;
    flame.position.z = -1.9;
    flame.name = 'flame';
    this.ship.add(flame);

    // 起落架：三条细撑，别让飞船像一块贴在地上的铁饼
    const LEGS: Array<[number, number]> = [
      [-0.5, 0.4],
      [0.5, 0.4],
      [0, -0.68],
    ];
    LEGS.forEach(([lx, lz]) => {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.58, 6), dark);
      leg.position.set(lx, -0.55, lz);
      leg.rotation.z = lx * 0.35;
      leg.rotation.x = lz * 0.3;
      this.ship.add(leg);
    });

    this.ship.scale.setScalar(0.62);
    const sy = groundHeight(SHIP_PARK.x, SHIP_PARK.y);
    this.ship.position.set(SHIP_PARK.x, sy + 0.5, SHIP_PARK.y);
    this.ship.rotation.set(-0.06, 2.35, 0.04);
    this.ship.traverse((o) => {
      o.castShadow = this.quality === 'high';
    });
    this.scene.add(this.ship);
  }

  private buildSatellite() {
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xdfe7f5, roughness: 0.35, metalness: 0.65 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x16223f, roughness: 0.5, metalness: 0.4 });
    const neonMat = new THREE.MeshBasicMaterial({ color: C_NEON });

    this.satellite.add(new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.2, 1.2), bodyMat));

    const panelMat = new THREE.MeshStandardMaterial({
      map: makePanelTexture(),
      roughness: 0.25,
      metalness: 0.7,
      emissive: new THREE.Color(0x0a2a5c),
      emissiveIntensity: 1.1,
      side: THREE.DoubleSide,
    });
    [-1, 1].forEach((s) => {
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 1.1, 8), darkMat);
      arm.rotation.z = Math.PI / 2;
      arm.position.x = s * 1.05;
      this.satellite.add(arm);
      const panel = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.06, 1.5), panelMat);
      panel.position.x = s * 2.85;
      this.satellite.add(panel);
    });

    const dish = new THREE.Mesh(
      new THREE.SphereGeometry(0.85, 24, 16, 0, Math.PI * 2, 0, Math.PI / 2.6),
      new THREE.MeshStandardMaterial({
        color: 0xf2f6ff,
        roughness: 0.3,
        metalness: 0.5,
        side: THREE.DoubleSide,
      })
    );
    dish.rotation.x = -Math.PI / 2.2;
    this.dishPivot.add(dish);
    const feed = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.5, 8), darkMat);
    feed.rotation.x = -Math.PI / 2.2;
    feed.position.set(0, 0.18, 0.5);
    this.dishPivot.add(feed);
    this.dishPivot.position.set(0, -0.85, 0.2);
    this.satellite.add(this.dishPivot);

    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 8), neonMat);
    lamp.position.set(0, 0.75, 0.5);
    this.satellite.add(lamp);

    this.satellite.position.copy(SAT_POS);
    this.satellite.rotation.set(0.3, 0.5, 0.1);
    this.satellite.lookAt(0, 0, 0);
    this.satellite.scale.setScalar(0.9);
    this.scene.add(this.satellite);

    // 拾取代理：真身太小，直接点像素级命中率太低
    this.satHit = this.makeHitSphere(SAT_POS, 4.5);
  }

  private buildStation() {
    const hull = new THREE.MeshStandardMaterial({ color: 0xc9d6ea, roughness: 0.35, metalness: 0.75 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x131e36, roughness: 0.5, metalness: 0.5 });

    this.station.add(new THREE.Mesh(new THREE.TorusGeometry(7.5, 0.9, 14, 64), hull));
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 5.5, 20), hull);
    hub.rotation.x = Math.PI / 2;
    this.station.add(hub);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const spoke = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 6.8, 10), dark);
      spoke.position.set(Math.cos(a) * 3.9, Math.sin(a) * 3.9, 0);
      spoke.rotation.z = a - Math.PI / 2;
      this.station.add(spoke);
    }
    const port = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.3, 2.2, 16), hull);
    port.position.set(0, 0, 3.4);
    port.rotation.x = Math.PI / 2;
    this.station.add(port);

    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2;
      const l = new THREE.Mesh(new THREE.SphereGeometry(0.17, 8, 6), new THREE.MeshBasicMaterial({ color: C_NEON }));
      l.position.set(Math.cos(a) * 7.5, Math.sin(a) * 7.5, 0.95);
      this.station.add(l);
      this.stationLights.push(l);
    }

    const panelMat = new THREE.MeshStandardMaterial({
      map: makePanelTexture(),
      roughness: 0.25,
      metalness: 0.7,
      side: THREE.DoubleSide,
      emissive: new THREE.Color(0x0a2a5c),
      emissiveIntensity: 1,
    });
    [-1, 1].forEach((s) => {
      const p = new THREE.Mesh(new THREE.BoxGeometry(7.5, 0.12, 2.4), panelMat);
      p.position.set(s * 12.5, 0, 0);
      this.station.add(p);
    });

    this.station.position.copy(STATION_POS);
    this.station.rotation.y = -0.5;
    this.station.rotation.x = 0.2;
    this.station.scale.setScalar(0.55);
    this.scene.add(this.station);

    this.staHit = this.makeHitSphere(STATION_POS, 7);
  }

  /** 透明拾取球：不渲染内容，只负责接住鼠标。 */
  private makeHitSphere(at: THREE.Vector3, r: number) {
    const m = new THREE.Mesh(
      new THREE.SphereGeometry(r, 12, 10),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
    );
    m.position.copy(at);
    this.scene.add(m);
    return m;
  }

  /** 上行链路光束：角色天线 → 通信卫星。建立链路时亮起，是「正在通信」的唯一 3D 反馈。 */
  private buildUplink() {
    this.uplink = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.05, 1, 8),
      new THREE.MeshBasicMaterial({
        color: C_NEON,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      })
    );
    this.uplink.visible = false;
    this.uplink.frustumCulled = false;
    this.scene.add(this.uplink);

    this.pulseRing = new THREE.Mesh(
      new THREE.RingGeometry(0.9, 1.05, 48),
      new THREE.MeshBasicMaterial({
        color: C_NEON,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
      })
    );
    this.pulseRing.rotation.x = -Math.PI / 2;
    this.pulseRing.position.set(0, 0, 0);
    this.pulseRing.visible = false;
    this.scene.add(this.pulseRing);
  }

  /** 曲速拖影：飞行时把星点拉成线段，是「速度感」最便宜也最有效的做法。 */
  private buildWarp() {
    const count = this.quality === 'high' ? 600 : 260;
    const pos = new Float32Array(count * 6);
    this.warpBase = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const r = 90 + Math.random() * 380;
      const th = Math.random() * Math.PI * 2;
      const ph = Math.acos(2 * Math.random() - 1);
      const x = r * Math.sin(ph) * Math.cos(th);
      const y = r * Math.cos(ph);
      const z = r * Math.sin(ph) * Math.sin(th);
      this.warpBase[i * 3] = x;
      this.warpBase[i * 3 + 1] = y;
      this.warpBase[i * 3 + 2] = z;
      pos[i * 6] = x;
      pos[i * 6 + 1] = y;
      pos[i * 6 + 2] = z;
      pos[i * 6 + 3] = x;
      pos[i * 6 + 4] = y;
      pos[i * 6 + 5] = z;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.warp = new THREE.LineSegments(
      g,
      new THREE.LineBasicMaterial({
        color: 0xbfe4ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      })
    );
    this.warp.frustumCulled = false;
    this.warp.visible = false;
    this.scene.add(this.warp);
  }

  // ==================== 事件 ====================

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
    if (this.phase === 'home' || (this.phase === 'arrived' && this.target === 'satellite')) {
      this.autoDrift = false;
      this.orbit.yaw += dx * 0.0035;
      this.orbit.pitch = Math.min(0.34, Math.max(-0.42, this.orbit.pitch - dy * 0.0028));
    }
  };

  /** 角色「看着鼠标」——纯风味，但静态画面立刻活了。 */
  private onWindowPointerMove = (e: PointerEvent) => {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    this.pointerLook.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerLook.y = ((e.clientY - rect.top) / rect.height) * 2 - 1;
  };

  private onPointerUp = (e: PointerEvent) => {
    if (!this.dragging) return;
    this.dragging = false;
    if (this.dragMoved >= 8 || this.phase !== 'home') return;
    const rect = this.canvas.getBoundingClientRect();
    this.pointerNdc.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.raycaster.intersectObjects(this.pickables, false);
    if (hits.length) {
      const t: GalaxyTarget = hits[0].object === this.satHit ? 'satellite' : 'station';
      this.cb.onPick?.(t);
      return;
    }
    this.cb.onPick?.(null);
  };

  private onWheel = (e: WheelEvent) => {
    if (this.phase !== 'home' && !(this.phase === 'arrived' && this.target === 'satellite')) return;
    e.preventDefault();
    this.orbit.dist = Math.min(26, Math.max(2.6, this.orbit.dist + e.deltaY * 0.004));
  };

  // ==================== 机位 ====================

  private updateCamera(dt: number, t: number) {
    if (this.autoDrift && !this.reducedMotion) {
      this.orbit.yaw = this.baseYaw + Math.sin(t * 0.11) * 0.055;
      this.orbit.pitch = this.basePitch + Math.sin(t * 0.085) * 0.012;
    }
    const { yaw, pitch, dist } = this.orbit;
    const cp = Math.cos(pitch);
    // 从视点指向相机
    const dir = this.tmpA.set(Math.sin(yaw) * cp, Math.sin(pitch), Math.cos(yaw) * cp);
    // 相机的右向量（水平面）——把注视点右移，角色就落在画面偏左（对齐参考图构图）
    const right = this.tmpB.set(Math.cos(yaw), 0, -Math.sin(yaw));
    const lookOff = 0.3 * Math.min(1, 5.4 / dist);
    this.lookWant.copy(this.charLook).addScaledVector(right, lookOff);
    this.camWant.copy(this.lookWant).addScaledVector(dir, dist);
    // 防穿地
    const minY = groundHeight(this.camWant.x, this.camWant.z) + 0.35;
    if (this.camWant.y < minY) this.camWant.y = minY;
    // 别钻进角色体内
    if (this.camWant.distanceTo(this.character.position) < 1.4) {
      this.camWant.sub(this.character.position).setLength(1.4).add(this.character.position);
    }

    const k = dt > 0 ? Math.min(1, dt * 9) : 1;
    this.camera.position.lerp(this.camWant, k);
    this.lookNow.lerp(this.lookWant, k);
    this.camera.lookAt(this.lookNow);
  }

  // ==================== 交互动作 ====================

  /**
   * 通信卫星：**原地**建立链路，直接弹面板，飞船不动、镜头不动。
   * 用户明确要求「通信卫星不需要飞过去」——飞行只留给空间站对接。
   */
  linkSatellite() {
    if (this.phase === 'flying' || this.phase === 'returning') return;
    if (this.phase === 'arrived' && this.target === 'satellite') return;
    this.target = 'satellite';
    this.phase = 'arrived';
    this.cb.onPhase?.('arrived', 'satellite');
    this.cb.onArrive?.('satellite');
  }

  /** 断开卫星链路，回到自由视角。 */
  closeLink() {
    if (this.phase !== 'arrived' || this.target !== 'satellite') return;
    this.phase = 'home';
    this.target = null;
    this.cb.onPhase?.('home', null);
  }

  /** 空间站：飞船起飞 → 弧线接近 → 对接停靠。 */
  flyTo(target: GalaxyTarget) {
    if (this.phase === 'flying' || this.phase === 'returning') return;
    if (target !== 'station') return;
    this.target = target;
    this.phase = 'flying';
    this.flightT = 0;
    this.shipBaseQ.copy(this.ship.quaternion);

    const dest = STATION_POS.clone();
    // 停靠点：空间站外侧一点
    const port = dest.clone().add(new THREE.Vector3(0, -1.8, 5.6));
    const start = this.ship.position.clone();
    const mid = start.clone().lerp(port, 0.42);
    mid.y += Math.max(9, start.distanceTo(port) * 0.32);
    mid.x += 3;
    this.shipCurve = new THREE.QuadraticBezierCurve3(start, mid, port);
    this.parkPos.copy(port);

    const camDir = STATION_POS.clone().sub(start).setY(0).normalize();
    this.arrivalCam.copy(STATION_POS).addScaledVector(camDir, 26).add(new THREE.Vector3(0, 8, 6));
    this.camStart.copy(this.camera.position);
    this.travelDir.copy(port).sub(start).normalize();
    this.flightDur = this.reducedMotion ? 1.6 : 3.4;

    this.cb.onPhase?.('flying', target);
  }

  returnHome() {
    if (this.phase === 'flying' || this.phase === 'returning') return;
    if (this.phase === 'arrived' && this.target === 'satellite') {
      this.closeLink();
      return;
    }
    if (this.phase !== 'arrived') return;
    this.phase = 'returning';
    this.flightT = 0;
    const start = this.ship.position.clone();
    const home = new THREE.Vector3(
      SHIP_PARK.x,
      groundHeight(SHIP_PARK.x, SHIP_PARK.y) + 0.42,
      SHIP_PARK.y
    );
    const mid = start.clone().lerp(home, 0.5);
    mid.y += Math.max(7, start.distanceTo(home) * 0.25);
    this.shipCurve = new THREE.QuadraticBezierCurve3(start, mid, home);
    this.travelDir.copy(home).sub(start).normalize();
    this.flightDur = this.reducedMotion ? 1.4 : 2.8;
    this.camStart.copy(this.camera.position);
    // 归航终点 = 母星机位（与 updateCamera 用同一套公式，视角接得上）
    this.updateCamera(0, 0);
    this.arrivalCam.copy(this.camWant);
    this.cb.onPhase?.('returning', null);
  }

  skipFlight() {
    if (this.phase !== 'flying' && this.phase !== 'returning') return;
    this.flightT = 1;
  }

  private finishFlight() {
    const flame = this.ship.getObjectByName('flame') as THREE.Mesh | undefined;
    if (flame) (flame.material as THREE.MeshBasicMaterial).opacity = 0;
    this.warp.visible = false;
    (this.warp.material as THREE.LineBasicMaterial).opacity = 0;
    if (this.phase === 'returning') {
      this.phase = 'home';
      this.target = null;
      this.autoDrift = true;
      this.cb.onPhase?.('home', null);
    } else {
      this.parkPos.copy(this.ship.position);
      this.phase = 'arrived';
      this.cb.onPhase?.('arrived', this.target);
      this.cb.onArrive?.(this.target as GalaxyTarget);
    }
  }

  // ==================== 主循环 ====================

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, this.clock.getDelta());
    if (this.paused) return;
    const t = this.clock.elapsedTime;

    // 巨行星缓慢自转
    const ball = this.bigPlanet.getObjectByName('ball');
    if (ball) ball.rotation.y += dt * (this.reducedMotion ? 0.002 : 0.009);
    this.stars.rotation.y += dt * 0.0022;

    // 卫星：慢速横向漂移 + 抛物面天线自转
    this.satAngle += dt * 0.06;
    this.satellite.position.copy(SAT_POS).add(this.tmpA.set(Math.sin(this.satAngle) * 1.6, Math.sin(this.satAngle * 1.3) * 0.9, 0));
    this.satHit.position.copy(this.satellite.position);
    this.dishPivot.rotation.y += dt * 0.5;

    // 空间站：舷窗灯呼吸
    this.stationLights.forEach((l, i) => {
      const m = l.material as THREE.MeshBasicMaterial;
      const on = Math.sin(t * 2.1 + i * 0.7) > 0.3;
      m.color.setHex(on ? C_NEON : 0x2b3a5c);
    });

    // 角色：呼吸 + 转头看鼠标
    const breathe = Math.sin(t * 1.5) * 0.016;
    this.bodySlot.position.y = breathe;
    this.character.rotation.y = Math.sin(t * 0.42) * 0.05;
    // 转头看鼠标：仅占位小人（headSlot 有子节点）时生效；真实 GLB 是整身模型，跳过
    if (this.headSlot.children.length > 0) {
      const kLook = Math.min(1, dt * 5);
      this.headSlot.rotation.y += (this.pointerLook.x * 0.42 - this.headSlot.rotation.y) * kLook;
      this.headSlot.rotation.x += (-this.pointerLook.y * 0.16 - this.headSlot.rotation.x) * kLook;
    }

    this.updateUplink(t);

    if (this.phase === 'flying' || this.phase === 'returning') {
      this.stepFlight(dt, t);
    } else if (this.phase === 'arrived' && this.target === 'station') {
      this.stepDocked(dt, t);
    } else {
      this.updateCamera(dt, t);
    }

    this.renderer.render(this.scene, this.camera);
    this.emitMarkers();
  };

  private updateUplink(t: number) {
    const linked = this.phase === 'arrived' && this.target === 'satellite';
    this.uplink.visible = linked;
    this.pulseRing.visible = linked;
    if (!linked) return;

    // 天线端点在世界坐标里（角色会轻微转头/呼吸，所以每帧取一次）
    const tipLocal = this.headSlot.userData.tip as THREE.Vector3;
    const a = this.character.localToWorld(tipLocal.clone());
    const b = this.satellite.position;
    this.tmpA.copy(b).sub(a);
    const len = this.tmpA.length();
    this.uplink.position.copy(a).addScaledVector(this.tmpA, 0.5);
    this.uplink.scale.set(1, len, 1);
    this.uplink.quaternion.setFromUnitVectors(UP, this.tmpA.normalize());
    (this.uplink.material as THREE.MeshBasicMaterial).opacity = 0.24 + 0.18 * Math.sin(t * 7);

    const p = (t % 1.5) / 1.5;
    this.pulseRing.position.set(this.character.position.x, this.character.position.y + 0.06, this.character.position.z);
    this.pulseRing.scale.setScalar(0.5 + p * 3.2);
    (this.pulseRing.material as THREE.MeshBasicMaterial).opacity = 0.6 * (1 - p);
  }

  private stepFlight(dt: number, t: number) {
    this.flightT = Math.min(1, this.flightT + dt / this.flightDur);
    const e =
      this.flightT < 0.5
        ? 2 * this.flightT * this.flightT
        : 1 - Math.pow(-2 * this.flightT + 2, 2) / 2;

    const curve = this.shipCurve!;
    const p = curve.getPoint(e);
    const tangent = curve.getTangent(Math.min(0.999, e)).normalize();
    this.ship.position.copy(p);
    // ⚠️ 用「基准朝向 slerp + 每帧重算滚转」，不要 rotateZ() 逐帧累加 —— 那会让飞船自己转起来
    this.shipBaseQ.slerp(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), tangent), 0.22);
    this.rollQ.setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.sin(e * Math.PI) * 0.3);
    this.ship.quaternion.copy(this.shipBaseQ).multiply(this.rollQ);

    const flame = this.ship.getObjectByName('flame') as THREE.Mesh | undefined;
    if (flame) {
      (flame.material as THREE.MeshBasicMaterial).opacity = 0.6 + Math.sin(t * 40) * 0.2;
      flame.scale.set(1, 0.7 + Math.sin(t * 30) * 0.25, 1);
    }

    const speed = Math.sin(e * Math.PI);
    this.warp.visible = speed > 0.03;
    (this.warp.material as THREE.LineBasicMaterial).opacity = 0.65 * speed;
    if (this.warp.visible) {
      const arr = this.warp.geometry.getAttribute('position') as THREE.BufferAttribute;
      const a = arr.array as Float32Array;
      const len = 3 + 70 * speed;
      const dir = this.travelDir;
      for (let i = 0; i < this.warpBase.length / 3; i++) {
        const bx = this.warpBase[i * 3];
        const by = this.warpBase[i * 3 + 1];
        const bz = this.warpBase[i * 3 + 2];
        a[i * 6] = bx;
        a[i * 6 + 1] = by;
        a[i * 6 + 2] = bz;
        a[i * 6 + 3] = bx - dir.x * len;
        a[i * 6 + 4] = by - dir.y * len;
        a[i * 6 + 5] = bz - dir.z * len;
      }
      arr.needsUpdate = true;
    }

    const follow = p.clone().add(new THREE.Vector3(0, 2.0, 6.5).applyQuaternion(this.ship.quaternion));
    const blend = smoothstep(0.42, 1, e);
    this.camera.position.copy(follow.lerp(this.arrivalCam, blend));
    const destNow = this.phase === 'returning' ? this.character.position : STATION_POS;
    const look = p.clone().lerp(destNow, smoothstep(0.3, 1, e));
    this.lookNow.lerp(look, 0.35);
    this.camera.lookAt(this.lookNow);

    this.cb.onProgress?.(e, Math.max(0, Math.round(p.distanceTo(destNow) * 12)));
    if (this.flightT >= 1) this.finishFlight();
  }

  /** 已对接：镜头停在空间站外侧，飞船轻微悬停。 */
  private stepDocked(_dt: number, t: number) {
    this.camera.position.lerp(this.arrivalCam, 0.06);
    this.lookNow.lerp(STATION_POS, 0.1);
    this.camera.lookAt(this.lookNow);
    // ⚠️ 「基准点 + 偏移」，不要 position.y += （逐帧累加会随帧率漂走）
    this.ship.position.set(
      this.parkPos.x + Math.sin(t * 0.7) * 0.05,
      this.parkPos.y + Math.sin(t * 1.5) * 0.07,
      this.parkPos.z
    );
  }

  /** 把两个天体的屏幕坐标回传 HUD（用 ref 直改 DOM，不触发 React 重渲染）。 */
  private emitMarkers() {
    if (!this.cb.onMarkers) return;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const list: MarkerInfo[] = [];
    (['satellite', 'station'] as GalaxyTarget[]).forEach((key) => {
      const v = (key === 'satellite' ? SAT_POS : STATION_POS).clone().project(this.camera);
      const visible = v.z < 1 && v.x > -1.25 && v.x < 1.25 && v.y > -1.25 && v.y < 1.25;
      list.push({
        key,
        x: (v.x * 0.5 + 0.5) * w,
        y: (-v.y * 0.5 + 0.5) * h,
        visible,
      });
    });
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
    // 竖屏 / 窄屏：把机位往后拉，保证角色还在画面里
    const k = Math.min(1.75, Math.max(1, 1.6 / aspect));
    this.baseDist = 5.4 * k;
    this.orbit.dist = Math.min(26, Math.max(2.6, this.baseDist));
  }

  setPaused(p: boolean) {
    this.paused = p;
  }

  getPhase() {
    return this.phase;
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
    this.renderer.dispose();
  }

  private disposeMaterial(m: THREE.Material) {
    const mm = m as THREE.MeshStandardMaterial & { map?: THREE.Texture };
    ['map', 'emissiveMap', 'alphaMap', 'bumpMap', 'normalMap'].forEach((k) => {
      const t = (mm as unknown as Record<string, THREE.Texture | undefined>)[k];
      if (t) t.dispose();
    });
    m.dispose();
  }
}

/** WebGL 可用性探测：失败时前端直接走 2D 降级视图。 */
export function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch {
    return false;
  }
}
