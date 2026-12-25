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
export function makeRingTexture(w = 64, h = 512): THREE.CanvasTexture {
  const { c, ctx } = canvas(w, h);
  const bands: Array<[number, number, string]> = [
    [0.0, 0.08, 'rgba(255,255,255,0)'],
    [0.08, 0.22, 'rgba(255,214,170,0.85)'],
    [0.22, 0.3, 'rgba(255,214,170,0.2)'],
    [0.3, 0.52, 'rgba(255,186,150,0.75)'],
    [0.52, 0.6, 'rgba(255,255,255,0.12)'],
    [0.6, 0.78, 'rgba(255,206,180,0.6)'],
    [0.78, 0.84, 'rgba(255,206,180,0.15)'],
    [0.84, 0.95, 'rgba(240,180,200,0.5)'],
    [0.95, 1.0, 'rgba(255,255,255,0)'],
  ];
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
export function makeGasGiantTexture(w = 512, h = 256, seed = 7): THREE.CanvasTexture {
  const { c, ctx } = canvas(w, h);
  const base = ctx.createLinearGradient(0, 0, 0, h);
  base.addColorStop(0, '#ffd9a8');
  base.addColorStop(0.35, '#ff9f7a');
  base.addColorStop(0.6, '#e8789a');
  base.addColorStop(1, '#8d5bb5');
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
export function makePlanetGroundTexture(size = 512, seed = 41): THREE.CanvasTexture {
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
