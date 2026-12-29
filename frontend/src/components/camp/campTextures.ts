import * as THREE from 'three';

/**
 * 星球露营页（/camp）的程序化资源：卡通色阶、描边法线、天空贴图。
 *
 * 全部 Canvas2D / 纯 JS 生成，零外部资源、不依赖网络 —— 和星系首页同一套约束。
 *
 * NPR（赛璐璐）三件套：
 *   ① toonRamp        —— 三阶硬边色阶，MeshToonMaterial 的 gradientMap；
 *   ② smoothNormals   —— 给「反向外壳描边」用的平滑法线（硬边模型直接外扩会裂开）；
 *   ③ inkColor        —— 描边墨色（不是纯黑，带一点夜空紫，和整体色调才不打架）。
 */

// ———————————————————————————— 卡通色阶 ————————————————————————————

let rampCache: THREE.DataTexture | null = null;

/**
 * 三阶硬边色阶贴图。
 *
 * ⚠️ 必须 NearestFilter：线性过滤会把三阶糊成渐变，赛璐璐的「硬边」就没了。
 * ⚠️ 必须 RedFormat + 单行：three 的 getGradientIrradiance 只读 `.r`，
 *    并且用 `vec2(dotNL * 0.5 + 0.5, 0.0)` 采样（横跨整张宽度）。
 *
 * 三阶取值（暗 / 中 / 亮）：暗部不压到纯黑，留出「背光面依然有颜色」的二次元感。
 */
export function toonRamp(): THREE.DataTexture {
  if (rampCache) return rampCache;
  const data = new Uint8Array([118, 186, 255]);
  const tex = new THREE.DataTexture(data, data.length, 1, THREE.RedFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  rampCache = tex;
  return tex;
}

/** 统一的描边墨色：偏紫的深色，比纯黑柔和。 */
export const INK = 0x1b1433;

/** 常用色板（黄昏 + 夜空 + 篝火暖色）。改配色只动这里。 */
export const PALETTE = {
  skyTop: 0x1a1b4b,
  skyMid: 0x5b3a8c,
  skyLow: 0xff8a5c,
  skyGlow: 0xffc46b,
  ground: 0x4c5fa8,
  groundDark: 0x353f7d,
  groundWarm: 0x6d6bc0,
  tent: 0xff7a59,
  tentDark: 0xd9534a,
  van: 0xf4ecd8,
  vanAccent: 0x3fb6a8,
  vanWindow: 0xffd27a,
  fire: 0xffa53d,
  fireCore: 0xfff0b0,
  wood: 0x7a4a3a,
  skin: 0xffe0c8,
  hair: 0x3a2f5b,
  cloth: 0x5ec8c0,
  dog: 0xe9a35f,
  cat: 0xf5f1ea,
  metal: 0x9aa3c7,
  screen: 0x9fe8ff,
};

// ———————————————————————————— 描边用平滑法线 ————————————————————————————

/**
 * 给几何体生成「按位置合并后的平滑法线」，写进 `smoothNormal` 属性。
 *
 * 为什么需要：反向外壳描边是「沿法线把顶点往外推一点，再只画背面」。
 * 硬边模型（Box、Cylinder 的棱、棱柱帐篷）的顶点法线是**按面拆开**的，
 * 沿它外扩会在每条棱上裂出一道缝，描边断成一段一段。
 * 按位置合并后求平均法线，棱上的顶点只有一个法线，外扩后壳体连续。
 *
 * 实现上不去动 position/normal（toon 着色仍要用原来的硬边法线），
 * 只额外挂一个属性，描边材质读它。
 */
export function withSmoothNormals(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const nor = geo.getAttribute('normal') as THREE.BufferAttribute | undefined;
  const acc = new Map<string, THREE.Vector3>();
  const keyOf = (i: number) => {
    // 量化到 1e-4，避免浮点误差导致本该合并的顶点没合上
    const x = Math.round(pos.getX(i) * 1e4);
    const y = Math.round(pos.getY(i) * 1e4);
    const z = Math.round(pos.getZ(i) * 1e4);
    return `${x},${y},${z}`;
  };
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const k = keyOf(i);
    let a = acc.get(k);
    if (!a) {
      a = new THREE.Vector3();
      acc.set(k, a);
    }
    if (nor) v.fromBufferAttribute(nor, i);
    else v.set(0, 1, 0);
    a.add(v);
  }
  const out = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const a = acc.get(keyOf(i));
    if (!a || a.lengthSq() < 1e-8) {
      // 退化（对向法线互相抵消）时退回原法线
      if (nor) v.fromBufferAttribute(nor, i);
      else v.set(0, 1, 0);
    } else {
      v.copy(a).normalize();
    }
    out[i * 3] = v.x;
    out[i * 3 + 1] = v.y;
    out[i * 3 + 2] = v.z;
  }
  geo.setAttribute('smoothNormal', new THREE.BufferAttribute(out, 3));
  return geo;
}

// ———————————————————————————— Canvas 工具 ————————————————————————————

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return { c, ctx };
}

function toTexture(c: HTMLCanvasElement, srgb = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function hash(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

// ———————————————————————————— 天空 ————————————————————————————

/** 星点：中心亮、边缘透明。 */
export function makeStarTexture(size = 64): THREE.CanvasTexture {
  const { c, ctx } = canvas(size, size);
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.28, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.6, 'rgba(200,215,255,0.22)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return toTexture(c, true);
}

/** 柔和光晕：给篝火、窗、屏幕当「泛光」Sprite 用。 */
export function makeGlowTexture(size = 128, inner = 'rgba(255,255,255,1)'): THREE.CanvasTexture {
  const { c, ctx } = canvas(size, size);
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, inner);
  g.addColorStop(0.35, 'rgba(255,255,255,0.42)');
  g.addColorStop(0.7, 'rgba(255,255,255,0.1)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return toTexture(c, true);
}

/** 星云团：加色混合的远景 Sprite。 */
export function makeNebulaTexture(color: string, size = 512, seed = 3): THREE.CanvasTexture {
  const { c, ctx } = canvas(size, size);
  for (let i = 0; i < 26; i++) {
    const x = size * (0.2 + hash(i * 3 + seed) * 0.6);
    const y = size * (0.2 + hash(i * 3 + 1 + seed) * 0.6);
    const r = size * (0.12 + hash(i * 3 + 2 + seed) * 0.3);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = 0.06 + hash(i * 5 + seed) * 0.08;
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  ctx.globalAlpha = 1;
  return toTexture(c, true);
}

/**
 * 远处那颗带环行星的环：径向条带（透明底）。
 * 画成 1D 渐变后映射到 RingGeometry 的 UV（RingGeometry 的 uv 是按半径展开的）。
 */
export function makeRingTexture(
  w = 64,
  h = 512,
  variant: 'default' | 'rhine' | 'cozy' | 'aqua' | 'lumen' | 'crisp' = 'default'
): THREE.CanvasTexture {
  const { c, ctx } = canvas(w, h);
  const palettes: Record<string, Array<[number, number, string]>> = {
    default: [
      [0.0, 0.08, 'rgba(255,255,255,0)'],
      [0.08, 0.22, 'rgba(255,214,170,0.85)'],
      [0.22, 0.3, 'rgba(255,214,170,0.2)'],
      [0.3, 0.52, 'rgba(255,186,150,0.75)'],
      [0.52, 0.6, 'rgba(255,255,255,0.12)'],
      [0.6, 0.78, 'rgba(255,206,180,0.6)'],
      [0.78, 0.84, 'rgba(255,206,180,0.15)'],
      [0.84, 0.95, 'rgba(240,180,200,0.5)'],
      [0.95, 1.0, 'rgba(255,255,255,0)'],
    ],
    rhine: [
      [0.0, 0.08, 'rgba(255,255,255,0)'],
      [0.08, 0.2, 'rgba(242,239,230,0.72)'],
      [0.2, 0.3, 'rgba(242,239,230,0.16)'],
      [0.3, 0.48, 'rgba(199,242,102,0.62)'],
      [0.48, 0.56, 'rgba(13,18,12,0.2)'],
      [0.56, 0.72, 'rgba(236,88,16,0.68)'],
      [0.72, 0.82, 'rgba(242,239,230,0.18)'],
      [0.82, 0.94, 'rgba(199,242,102,0.42)'],
      [0.94, 1.0, 'rgba(255,255,255,0)'],
    ],
    cozy: [
      [0.0, 0.08, 'rgba(255,255,255,0)'],
      [0.08, 0.24, 'rgba(255,246,230,0.82)'],
      [0.24, 0.34, 'rgba(255,232,196,0.24)'],
      [0.34, 0.54, 'rgba(246,201,170,0.72)'],
      [0.54, 0.62, 'rgba(255,255,255,0.16)'],
      [0.62, 0.8, 'rgba(176,220,206,0.58)'],
      [0.8, 0.88, 'rgba(255,255,255,0.12)'],
      [0.88, 0.96, 'rgba(244,190,210,0.46)'],
      [0.96, 1.0, 'rgba(255,255,255,0)'],
    ],
    aqua: [
      [0.0, 0.08, 'rgba(255,255,255,0)'],
      [0.08, 0.22, 'rgba(255,255,255,0.86)'],
      [0.22, 0.32, 'rgba(223,246,255,0.28)'],
      [0.32, 0.5, 'rgba(127,216,242,0.68)'],
      [0.5, 0.58, 'rgba(255,255,255,0.18)'],
      [0.58, 0.76, 'rgba(57,198,232,0.5)'],
      [0.76, 0.84, 'rgba(255,196,214,0.2)'],
      [0.84, 0.95, 'rgba(185,242,230,0.5)'],
      [0.95, 1.0, 'rgba(255,255,255,0)'],
    ],
    lumen: [
      [0.0, 0.08, 'rgba(255,255,255,0)'],
      [0.08, 0.2, 'rgba(253,224,71,0.78)'],
      [0.2, 0.3, 'rgba(249,168,212,0.24)'],
      [0.3, 0.48, 'rgba(249,168,212,0.7)'],
      [0.48, 0.58, 'rgba(196,181,253,0.22)'],
      [0.58, 0.74, 'rgba(167,139,250,0.62)'],
      [0.74, 0.84, 'rgba(153,246,228,0.2)'],
      [0.84, 0.95, 'rgba(96,165,250,0.5)'],
      [0.95, 1.0, 'rgba(255,255,255,0)'],
    ],
    crisp: [
      [0.0, 0.08, 'rgba(255,255,255,0)'],
      [0.08, 0.2, 'rgba(219,234,254,0.78)'],
      [0.2, 0.3, 'rgba(219,234,254,0.2)'],
      [0.3, 0.48, 'rgba(147,197,253,0.62)'],
      [0.48, 0.56, 'rgba(30,58,95,0.3)'],
      [0.56, 0.74, 'rgba(59,130,246,0.62)'],
      [0.74, 0.84, 'rgba(226,232,240,0.18)'],
      [0.84, 0.95, 'rgba(148,163,184,0.46)'],
      [0.95, 1.0, 'rgba(255,255,255,0)'],
    ],
  };
  const bands = palettes[variant] || palettes.default;
  for (const [a, b, col] of bands) {
    ctx.fillStyle = col;
    ctx.fillRect(0, h - b * h, w, (b - a) * h);
  }
  const t = toTexture(c, true);
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/** 带环行星本体：横向条带 + 几处风暴斑，卡通化的气态巨行星。 */
export function makeGasGiantTexture(
  w = 512,
  h = 256,
  seed = 7,
  stops: string[] = ['#ffd9a8', '#ff9f7a', '#e8789a', '#8d5bb5']
): THREE.CanvasTexture {
  const { c, ctx } = canvas(w, h);
  const base = ctx.createLinearGradient(0, 0, 0, h);
  base.addColorStop(0, stops[0] ?? '#ffd9a8');
  base.addColorStop(0.35, stops[1] ?? '#ff9f7a');
  base.addColorStop(0.6, stops[2] ?? '#e8789a');
  base.addColorStop(1, stops[3] ?? '#8d5bb5');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 9; i++) {
    const y = h * (0.08 + (i / 9) * 0.86);
    const th = h * (0.012 + hash(i + seed) * 0.03);
    ctx.fillStyle = i % 2 ? 'rgba(255,255,255,0.16)' : 'rgba(60,20,80,0.14)';
    ctx.fillRect(0, y, w, th);
  }
  for (let i = 0; i < 5; i++) {
    const x = w * hash(i * 7 + seed);
    const y = h * (0.25 + hash(i * 11 + seed) * 0.5);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(2.2, 1);
    ctx.beginPath();
    ctx.arc(0, 0, h * 0.035, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fill();
    ctx.restore();
  }
  return toTexture(c, true);
}

/** 幕布/掌机屏幕上的「正在放映」画面：抽象色块 + 扫描线。 */
export function makeScreenTexture(w = 256, h = 160): THREE.CanvasTexture {
  const { c, ctx } = canvas(w, h);
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, '#7fe7ff');
  g.addColorStop(0.55, '#b79bff');
  g.addColorStop(1, '#ff9ec4');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  // 远山剪影
  ctx.fillStyle = 'rgba(40,30,90,0.5)';
  ctx.beginPath();
  ctx.moveTo(0, h);
  ctx.lineTo(0, h * 0.7);
  ctx.lineTo(w * 0.22, h * 0.48);
  ctx.lineTo(w * 0.44, h * 0.72);
  ctx.lineTo(w * 0.68, h * 0.42);
  ctx.lineTo(w, h * 0.68);
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fill();
  // 一颗小月亮
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.beginPath();
  ctx.arc(w * 0.8, h * 0.24, h * 0.09, 0, Math.PI * 2);
  ctx.fill();
  // 扫描线
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  for (let y = 0; y < h; y += 4) ctx.fillRect(0, y, w, 1);
  const t = toTexture(c, true);
  // 幕布画面会缓慢横向流动（offset.x），必须 Repeat，否则边缘会被拉伸成条纹
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/**
 * 星球地表贴图：卡通色块（不是写实地表）。
 * 噪声在两个方向都周期化 → 可无缝平铺。
 */
export function makePlanetGroundTexture(
  size = 512,
  seed = 41,
  variant: 'default' | 'rhine' | 'cozy' | 'aqua' | 'lumen' | 'crisp' = 'default'
): THREE.CanvasTexture {
  if (variant === 'rhine') return makeRhineGroundTexture(size, seed);
  if (variant === 'cozy') return makeCozyGroundTexture(size, seed);
  if (variant === 'aqua') return makeAquaGroundTexture(size, seed);
  if (variant === 'lumen') return makeLumenGroundTexture(size, seed);
  if (variant === 'crisp') return makeCrispGroundTexture(size, seed);
  const { c, ctx } = canvas(size, size);
  ctx.fillStyle = '#4c5fa8';
  ctx.fillRect(0, 0, size, size);

  // 大块色斑（周期化：画 9 次偏移，保证跨边界的斑块完整）
  const blobs: Array<[number, number, number, string]> = [];
  for (let i = 0; i < 26; i++) {
    blobs.push([
      hash(i * 3 + seed),
      hash(i * 3 + 1 + seed),
      0.06 + hash(i * 3 + 2 + seed) * 0.14,
      i % 3 === 0 ? 'rgba(109,107,192,0.55)' : i % 3 === 1 ? 'rgba(53,63,125,0.5)' : 'rgba(120,150,220,0.35)',
    ]);
  }
  for (const [bx, by, br, col] of blobs) {
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const x = (bx + ox) * size;
        const y = (by + oy) * size;
        const r = br * size;
        ctx.fillStyle = col;
        ctx.beginPath();
        // 椭圆斑：卡通地表用圆润色块，不用真实噪声
        ctx.ellipse(x, y, r, r * 0.62, hash(bx * 91 + by * 17) * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // 细碎小草点
  for (let i = 0; i < 260; i++) {
    const x = hash(i * 13 + seed) * size;
    const y = hash(i * 17 + seed) * size;
    ctx.fillStyle = i % 2 ? 'rgba(160,190,255,0.3)' : 'rgba(40,50,110,0.3)';
    ctx.fillRect(x, y, 2, 2);
  }

  const t = toTexture(c, true);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  return t;
}

// ———————————————————————————— 主题化地表 / 屏幕 / 云 ————————————————————————————

/** 莱茵：深墨绿地壳 + 技术网格 / 黄线 / 橙色危险标记。 */
function makeRhineGroundTexture(size = 512, seed = 41): THREE.CanvasTexture {
  const { c, ctx } = canvas(size, size);
  ctx.fillStyle = '#111810';
  ctx.fillRect(0, 0, size, size);

  // 大块深绿/钢灰斑块（周期化）
  for (let i = 0; i < 22; i++) {
    const bx = hash(i * 3 + seed);
    const by = hash(i * 3 + 1 + seed);
    const br = 0.07 + hash(i * 3 + 2 + seed) * 0.13;
    const col =
      i % 3 === 0 ? 'rgba(26,38,24,0.85)' : i % 3 === 1 ? 'rgba(20,29,20,0.9)' : 'rgba(40,54,34,0.55)';
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const x = (bx + ox) * size;
        const y = (by + oy) * size;
        const r = br * size;
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.ellipse(x, y, r, r * 0.6, hash(i * 7 + seed) * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // 技术网格（次级线 + 主刻度线）
  const step = size / 8;
  for (let i = 0; i < 8; i++) {
    const p = i * step;
    ctx.fillStyle = 'rgba(199,242,102,0.08)';
    ctx.fillRect(p, 0, 1.5, size);
    ctx.fillRect(0, p, size, 1.5);
    if (i % 2 === 0) {
      ctx.fillStyle = 'rgba(199,242,102,0.16)';
      ctx.fillRect(p - 0.5, 0, 2.5, size);
      ctx.fillRect(0, p - 0.5, size, 2.5);
      // 交叉刻度
      ctx.fillStyle = 'rgba(242,239,230,0.34)';
      ctx.fillRect(p - 7, 0, 1, 12);
      ctx.fillRect(p + 6, 0, 1, 12);
      ctx.fillRect(0, p - 7, 12, 1);
      ctx.fillRect(0, p + 6, 12, 1);
    }
  }

  // 橙色危险标记与点阵颗粒
  for (let i = 0; i < 14; i++) {
    const x = hash(i * 17 + seed) * size;
    const y = hash(i * 19 + seed) * size;
    const w = 10 + hash(i + seed) * 24;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate((i % 2 ? 1 : -1) * 0.35);
    ctx.fillStyle = i % 3 === 0 ? 'rgba(236,88,16,0.55)' : 'rgba(199,242,102,0.4)';
    ctx.fillRect(0, 0, w, 2.5);
    ctx.restore();
  }
  for (let i = 0; i < 240; i++) {
    const x = hash(i * 13 + seed) * size;
    const y = hash(i * 17 + seed) * size;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(199,242,102,0.22)' : 'rgba(242,239,230,0.12)';
    ctx.fillRect(x, y, 2, 2);
  }

  const t = toTexture(c, true);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** 奶油手账：淡鼠尾草绿草地 + 低对比柔和色斑 + 小雏菊点（避免球面极点出现明显放射拉伸）。 */
function makeCozyGroundTexture(size = 512, seed = 41): THREE.CanvasTexture {
  const { c, ctx } = canvas(size, size);
  ctx.fillStyle = '#b7d7b0';
  ctx.fillRect(0, 0, size, size);

  const blobCols = [
    'rgba(246,231,201,0.16)',
    'rgba(143,197,164,0.16)',
    'rgba(233,214,239,0.12)',
    'rgba(255,243,214,0.14)',
  ];
  for (let i = 0; i < 36; i++) {
    const bx = hash(i * 3 + seed);
    const by = 0.42 + hash(i * 3 + 1 + seed) * 0.5;
    const br = 0.035 + hash(i * 3 + 2 + seed) * 0.05;
    ctx.fillStyle = blobCols[i % blobCols.length];
    ctx.beginPath();
    ctx.ellipse(bx * size, by * size, br * size, br * size * 0.72, hash(bx * 91 + by * 17) * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }

  // 小雏菊与淡色草点（只铺在纹理中下段，球面极点附近保持纯底色，避免放射拉伸）
  for (let i = 0; i < 220; i++) {
    const x = hash(i * 13 + seed) * size;
    const y = (0.36 + hash(i * 17 + seed) * 0.64) * size;
    if (i % 6 === 0) {
      ctx.fillStyle = 'rgba(255,247,232,0.62)';
      ctx.beginPath();
      ctx.arc(x, y, 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(246,190,110,0.7)';
      ctx.beginPath();
      ctx.arc(x, y, 0.9, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = i % 2 ? 'rgba(255,245,225,0.22)' : 'rgba(126,180,150,0.22)';
      ctx.fillRect(x, y, 2, 2);
    }
  }

  const t = toTexture(c, true);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** 清透：浅青玻璃水面 + 柔和焦散波纹（顶部留纯底色，避免球面极点放射拉伸）。 */
function makeAquaGroundTexture(size = 512, seed = 41): THREE.CanvasTexture {
  const { c, ctx } = canvas(size, size);
  ctx.fillStyle = '#a9e7df';
  ctx.fillRect(0, 0, size, size);

  // 中下段的浅色水光斑块与焦散线（周期化）
  for (let i = 0; i < 28; i++) {
    const bx = hash(i * 3 + seed);
    const by = 0.45 + hash(i * 3 + 1 + seed) * 0.5;
    const br = 0.05 + hash(i * 3 + 2 + seed) * 0.1;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(223,246,255,0.42)' : i % 3 === 1 ? 'rgba(127,216,242,0.28)' : 'rgba(185,242,230,0.34)';
    ctx.beginPath();
    ctx.ellipse(bx * size, by * size, br * size, br * size * 0.55, hash(i * 7 + seed) * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  // 焦散波纹：细白曲线
  for (let i = 0; i < 26; i++) {
    const x = hash(i * 11 + seed) * size;
    const y = (0.42 + hash(i * 13 + seed) * 0.56) * size;
    const rw = 26 + hash(i * 5 + seed) * 50;
    ctx.strokeStyle = i % 2 ? 'rgba(255,255,255,0.38)' : 'rgba(223,246,255,0.5)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.ellipse(x, y, rw, rw * 0.28, 0, 0.1, Math.PI * 1.05);
    ctx.stroke();
  }
  for (let i = 0; i < 180; i++) {
    const x = hash(i * 13 + seed) * size;
    const y = (0.4 + hash(i * 17 + seed) * 0.6) * size;
    ctx.fillStyle = i % 2 ? 'rgba(255,255,255,0.45)' : 'rgba(57,198,232,0.25)';
    ctx.fillRect(x, y, 2, 2);
  }

  const t = toTexture(c, true);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** 明快：深紫底 + 柔和的彩色圆点/方块纸屑（顶部留纯底色，立体装饰承担积木感）。 */
function makeLumenGroundTexture(size = 512, seed = 41): THREE.CanvasTexture {
  const { c, ctx } = canvas(size, size);
  ctx.fillStyle = '#3b2a78';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 32; i++) {
    const bx = hash(i * 3 + seed);
    const by = 0.45 + hash(i * 3 + 1 + seed) * 0.5;
    const br = 0.04 + hash(i * 3 + 2 + seed) * 0.08;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(167,139,250,0.18)' : i % 3 === 1 ? 'rgba(96,165,250,0.13)' : 'rgba(244,114,182,0.12)';
    ctx.beginPath();
    ctx.ellipse(bx * size, by * size, br * size, br * size * 0.7, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  const cols = ['rgba(253,224,71,0.35)', 'rgba(249,168,212,0.32)', 'rgba(153,246,228,0.3)', 'rgba(147,197,253,0.3)'];
  for (let i = 0; i < 200; i++) {
    const x = hash(i * 13 + seed) * size;
    const y = (0.42 + hash(i * 17 + seed) * 0.58) * size;
    const s = 2 + (i % 3) * 1.4;
    ctx.fillStyle = cols[i % cols.length];
    if (i % 3 === 0) ctx.fillRect(x, y, s, s);
    else {
      ctx.beginPath();
      ctx.arc(x, y, s * 0.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const t = toTexture(c, true);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** 利落：冷石墨蓝壳体 + 建筑蓝图细网格/刻度/尺寸标注线。 */
function makeCrispGroundTexture(size = 512, seed = 41): THREE.CanvasTexture {
  const { c, ctx } = canvas(size, size);
  ctx.fillStyle = '#1b2a3d';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 20; i++) {
    const bx = hash(i * 3 + seed);
    const by = hash(i * 3 + 1 + seed);
    const br = 0.07 + hash(i * 3 + 2 + seed) * 0.12;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(30,48,72,0.8)' : i % 3 === 1 ? 'rgba(22,36,55,0.85)' : 'rgba(38,60,88,0.55)';
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        ctx.beginPath();
        ctx.ellipse((bx + ox) * size, (by + oy) * size, br * size, br * size * 0.62, hash(i * 7 + seed) * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // 蓝图网格：细线 + 主刻度 + 十字定位点
  const step = size / 12;
  for (let i = 0; i <= 12; i++) {
    const p = i * step;
    ctx.fillStyle = 'rgba(147,197,253,0.07)';
    ctx.fillRect(p, 0, 1.4, size);
    ctx.fillRect(0, p, size, 1.4);
    if (i % 3 === 0) {
      ctx.fillStyle = 'rgba(147,197,253,0.17)';
      ctx.fillRect(p - 0.5, 0, 2.2, size);
      ctx.fillRect(0, p - 0.5, size, 2.2);
      ctx.fillStyle = 'rgba(226,232,240,0.36)';
      for (let k = 0; k < 12; k++) {
        const t = (k + 0.5) * (size / 12);
        ctx.fillRect(p - 4, t - 0.5, 9, 1.2);
        ctx.fillRect(t - 0.5, p - 4, 1.2, 9);
      }
    }
  }
  // 蓝色尺寸标注短线与白色节点
  for (let i = 0; i < 16; i++) {
    const x = hash(i * 17 + seed) * size;
    const y = hash(i * 19 + seed) * size;
    const len = 16 + hash(i + seed) * 34;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(i % 2 ? 0 : Math.PI / 2);
    ctx.fillStyle = i % 3 === 0 ? 'rgba(59,130,246,0.5)' : 'rgba(226,232,240,0.28)';
    ctx.fillRect(0, 0, len, 1.6);
    ctx.fillRect(0, -4, 1.6, 9);
    ctx.fillRect(len, -4, 1.6, 9);
    ctx.restore();
  }
  for (let i = 0; i < 160; i++) {
    const x = hash(i * 13 + seed) * size;
    const y = hash(i * 17 + seed) * size;
    ctx.fillStyle = i % 4 === 0 ? 'rgba(147,197,253,0.35)' : 'rgba(226,232,240,0.12)';
    ctx.fillRect(x, y, 2, 2);
  }

  const t = toTexture(c, true);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** 莱茵终端屏幕：墨绿底 + 酸橙数据条 + 橙色告警块 + 扫描线。 */
export function makeTerminalScreenTexture(
  w = 512,
  h = 288,
  variant: 'rhine' | 'cozy' | 'aqua' | 'lumen' | 'crisp' = 'rhine'
): THREE.CanvasTexture {
  const { c, ctx } = canvas(w, h);
  if (variant === 'aqua') {
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#eafaff');
    g.addColorStop(0.5, '#9fe3f6');
    g.addColorStop(1, '#42b8df');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    // 玻璃水波弧线与气泡
    ctx.strokeStyle = 'rgba(255,255,255,0.72)';
    ctx.lineWidth = 3;
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.ellipse(w * 0.32, h * (0.42 + i * 0.13), w * (0.3 - i * 0.045), h * 0.14, 0, 0.1, Math.PI * 0.95);
      ctx.stroke();
    }
    for (let i = 0; i < 9; i++) {
      const bx = w * (0.08 + hash(i + 3) * 0.84);
      const by = h * (0.12 + hash(i + 9) * 0.72);
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(bx, by, 3 + hash(i * 3) * 7, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,158,138,0.85)';
    ctx.beginPath();
    ctx.arc(w * 0.8, h * 0.26, h * 0.09, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillRect(w * 0.07, h * 0.1, w * 0.22, h * 0.05);
    ctx.fillRect(w * 0.07, h * 0.18, w * 0.14, h * 0.035);
  } else if (variant === 'lumen') {
    ctx.fillStyle = '#2d1b59';
    ctx.fillRect(0, 0, w, h);
    const blocks: Array<[number, number, number, number, string]> = [
      [0.08, 0.12, 0.26, 0.36, '#7c3aed'],
      [0.4, 0.08, 0.2, 0.2, '#f472b6'],
      [0.66, 0.14, 0.26, 0.44, '#60a5fa'],
      [0.1, 0.58, 0.32, 0.26, '#2dd4bf'],
      [0.5, 0.58, 0.4, 0.1, '#fde047'],
      [0.5, 0.74, 0.22, 0.16, '#c4b5fd'],
      [0.78, 0.66, 0.14, 0.24, '#fb7185'],
    ];
    for (const [bx, by, bw, bh, col] of blocks) {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.roundRect(bx * w, by * h, bw * w, bh * h, Math.min(bw * w, bh * h) * 0.22);
      ctx.fill();
    }
    ctx.fillStyle = '#fef3c7';
    ctx.beginPath();
    ctx.arc(w * 0.84, h * 0.38, h * 0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#2d1b59';
    ctx.beginPath();
    ctx.arc(w * 0.84, h * 0.38, h * 0.045, 0, Math.PI * 2);
    ctx.fill();
  } else if (variant === 'crisp') {
    ctx.fillStyle = '#0f1e33';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(147,197,253,0.16)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= w; x += w / 18) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y <= h; y += h / 10) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    // 蓝图式建筑立面线稿
    ctx.strokeStyle = 'rgba(226,232,240,0.9)';
    ctx.lineWidth = 2;
    ctx.strokeRect(w * 0.1, h * 0.22, w * 0.4, h * 0.56);
    ctx.strokeRect(w * 0.16, h * 0.32, w * 0.13, h * 0.46);
    ctx.strokeRect(w * 0.33, h * 0.38, w * 0.11, h * 0.4);
    ctx.fillStyle = 'rgba(59,130,246,0.55)';
    ctx.fillRect(w * 0.1, h * 0.76, w * 0.4, h * 0.02);
    ctx.fillStyle = '#3b82f6';
    ctx.fillRect(w * 0.06, h * 0.1, w * 0.2, h * 0.055);
    ctx.fillStyle = 'rgba(226,232,240,0.75)';
    ctx.fillRect(w * 0.29, h * 0.115, w * 0.22, h * 0.03);
    // 右侧数据面板
    ctx.fillStyle = 'rgba(59,130,246,0.22)';
    ctx.fillRect(w * 0.58, h * 0.14, w * 0.34, h * 0.28);
    ctx.fillStyle = '#93c5fd';
    for (let i = 0; i < 4; i++) {
      ctx.fillRect(w * 0.61, h * (0.2 + i * 0.05), w * (0.12 + hash(i * 3 + 1) * 0.18), h * 0.025);
    }
    ctx.fillStyle = 'rgba(226,232,240,0.5)';
    for (let i = 0; i < 3; i++) {
      ctx.fillRect(w * 0.58, h * (0.54 + i * 0.09), w * (0.22 + hash(i + 4) * 0.12), h * 0.02);
    }
    ctx.fillStyle = '#60a5fa';
    ctx.fillRect(w * 0.58, h * 0.86, w * 0.34, h * 0.035);
  } else if (variant === 'cozy') {
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#fff3dc');
    g.addColorStop(0.5, '#f8d9c8');
    g.addColorStop(1, '#cfe8dc');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    // 圆润小山 + 星星
    ctx.fillStyle = 'rgba(126,200,184,0.72)';
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(0, h * 0.72);
    ctx.quadraticCurveTo(w * 0.25, h * 0.42, w * 0.48, h * 0.72);
    ctx.quadraticCurveTo(w * 0.72, h * 0.38, w, h * 0.7);
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    for (let i = 0; i < 7; i++) {
      const sx = w * (0.12 + hash(i + 5) * 0.78);
      const sy = h * (0.12 + hash(i + 15) * 0.32);
      ctx.beginPath();
      ctx.arc(sx, sy, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(246,178,146,0.85)';
    ctx.beginPath();
    ctx.arc(w * 0.78, h * 0.22, h * 0.09, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.fillStyle = '#0b120c';
    ctx.fillRect(0, 0, w, h);
    // 网格
    ctx.strokeStyle = 'rgba(199,242,102,0.14)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= w; x += w / 16) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y <= h; y += h / 9) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    // 标题条与告警块
    ctx.fillStyle = '#ec5810';
    ctx.fillRect(w * 0.06, h * 0.08, w * 0.16, h * 0.06);
    ctx.fillStyle = '#c7f266';
    ctx.fillRect(w * 0.24, h * 0.08, w * 0.3, h * 0.06);
    ctx.fillStyle = 'rgba(242,239,230,0.75)';
    ctx.fillRect(w * 0.06, h * 0.18, w * 0.42, 2);
    // 数据条
    for (let i = 0; i < 5; i++) {
      const bw = w * (0.12 + hash(i * 3 + 2) * 0.34);
      ctx.fillStyle = i === 1 ? '#ec5810' : i === 3 ? 'rgba(242,239,230,0.7)' : '#c7f266';
      ctx.fillRect(w * 0.06, h * (0.28 + i * 0.09), bw, h * 0.035);
      ctx.fillStyle = 'rgba(242,239,230,0.45)';
      ctx.fillRect(w * 0.52, h * (0.28 + i * 0.09), w * 0.12, h * 0.035);
    }
    // 右侧雷达圆环 / 波形
    ctx.strokeStyle = '#c7f266';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(w * 0.76, h * 0.56, h * 0.2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(199,242,102,0.45)';
    ctx.beginPath();
    ctx.arc(w * 0.76, h * 0.56, h * 0.12, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = '#ec5810';
    ctx.beginPath();
    ctx.moveTo(w * 0.76, h * 0.56);
    ctx.lineTo(w * 0.86, h * 0.42);
    ctx.stroke();
    // 扫描线
    ctx.fillStyle = 'rgba(255,255,255,0.045)';
    for (let y = 0; y < h; y += 4) ctx.fillRect(0, y, w, 1);
  }
  const t = toTexture(c, true);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/** 奶油手账的云朵：几团柔边圆形叠出来的 Canvas 贴图。 */
export function makeCloudTexture(size = 256): THREE.CanvasTexture {
  const { c, ctx } = canvas(size, size);
  const puffs: Array<[number, number, number]> = [
    [0.3, 0.58, 0.18],
    [0.48, 0.48, 0.23],
    [0.66, 0.56, 0.19],
    [0.42, 0.66, 0.17],
    [0.58, 0.67, 0.16],
  ];
  for (const [px, py, pr] of puffs) {
    const g = ctx.createRadialGradient(
      px * size,
      py * size,
      pr * size * 0.2,
      px * size,
      py * size,
      pr * size
    );
    g.addColorStop(0, 'rgba(255,248,238,0.95)');
    g.addColorStop(0.7, 'rgba(255,244,228,0.7)');
    g.addColorStop(1, 'rgba(255,244,228,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  return toTexture(c, true);
}

