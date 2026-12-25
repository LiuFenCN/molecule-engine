import * as THREE from 'three';

/**
 * 程序化贴图（全部 Canvas2D + 纯 JS，零外部资源、不依赖网络）。
 *
 * 三套：
 *   makeReefGround   —— 珊瑚礁地面：淡蓝白岩床 + 蓝紫裂隙 + 粉色珊瑚斑。
 *                       噪声在 x / y **双轴周期化**，所以贴图可以无缝平铺
 *                       （靠 vertexColors 做低频调制打散重复感）。
 *   makeAlienPlanet  —— 天空里那颗粉红巨行星：噪声底色 + Canvas2D 陨石坑戳印。
 *   makeStar / makeNebula / makePanel —— 星点、星云、太阳能板。
 */

function hash2(x: number, y: number, seed: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed, 971);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** 二维值噪声，x 方向按 period 取模（经度无缝）。 */
function pnoise(x: number, y: number, period: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const x0 = ((xi % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const c00 = hash2(x0, yi, seed);
  const c10 = hash2(x1, yi, seed);
  const c01 = hash2(x0, yi + 1, seed);
  const c11 = hash2(x1, yi + 1, seed);
  const a = c00 + (c10 - c00) * u;
  const b = c01 + (c11 - c01) * u;
  return a + (b - a) * v;
}

/** 二维值噪声，**双轴**都按 period 取模 → 贴图上下左右都无缝。 */
function qnoise(x: number, y: number, period: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const p = Math.max(1, period);
  const x0 = ((xi % p) + p) % p;
  const y0 = ((yi % p) + p) % p;
  const x1 = (x0 + 1) % p;
  const y1 = (y0 + 1) % p;
  const c00 = hash2(x0, y0, seed);
  const c10 = hash2(x1, y0, seed);
  const c01 = hash2(x0, y1, seed);
  const c11 = hash2(x1, y1, seed);
  const a = c00 + (c10 - c00) * u;
  const b = c01 + (c11 - c01) * u;
  return a + (b - a) * v;
}

/** 分形叠加，返回 0..1。periodic=true 用双轴周期噪声（贴图无缝）。 */
function fbm(
  x: number,
  y: number,
  period: number,
  seed: number,
  oct: number,
  periodic = false
): number {
  let amp = 0.5;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < oct; i++) {
    const n = periodic
      ? qnoise(x * freq, y * freq, period * freq, seed + i * 131)
      : pnoise(x * freq, y * freq, period * freq, seed + i * 131);
    sum += amp * n;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D context unavailable');
  return { c, ctx };
}

function toTexture(c: HTMLCanvasElement, srgb: boolean) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/**
 * 调试出口：带 `?texdump=1` 打开首页时，把所有程序化贴图的 canvas 挂到
 * `window.__texdump` 上，供 e2e 截图脚本单独导出检查。
 * 不影响正常渲染（不传参数就什么都不做）。
 */
function dump(c: HTMLCanvasElement, name: string) {
  if (typeof window === 'undefined') return;
  if (!window.location.search.includes('texdump')) return;
  const w = window as unknown as { __texdump?: Record<string, string> };
  w.__texdump = w.__texdump || {};
  try {
    w.__texdump[name] = c.toDataURL('image/png');
  } catch {
    /* ignore */
  }
}

function mix(a: number[], b: number[], t: number): number[] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function clamp01(x: number) {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function smoothstep01(x: number) {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
}

/** 一片柔和的圆形色斑，用来堆出星云。 */
function blob(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color: string,
  alpha = 1
) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(0.55, color);
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.globalAlpha = alpha;
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
}

// ============================================================
//  珊瑚礁地面
// ============================================================

export interface GroundMaps {
  map: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
}

/**
 * 珊瑚礁岩床：淡蓝白岩床 + 砂斑 + 成簇珊瑚 + 低洼处的暗裂隙。
 *
 * ⚠️ 两条硬规矩：
 *  1. 噪声双轴都要严格周期化（qnoise），平铺才无缝；
 *  2. **period 必须 = P × 域缩放系数**。第一版把 `fbm(u*0.5, v*0.5, P/2=3, …)` 这么写，
 *     域实际走到 12 而周期只有 3，噪声在中途回绕 → 贴图上出现整条接缝带。
 *  3. 岩床起伏只用「高度→明暗」，别用等值线画裂缝 —— 等值线画出来是一圈圈闭合
 *     的卡通描边（第一版就是这个效果，像水彩地图）。
 */
export function makeReefGround(size: number, seed = 9137): GroundMaps {
  const P = 8; // 主噪声晶格数
  const { c, ctx } = canvas(size, size);
  const img = ctx.createImageData(size, size);
  const d = img.data;

  const { c: cb, ctx: xb } = canvas(size, size);
  const ib = xb.createImageData(size, size);
  const db = ib.data;

  // 配这套色的方法：**对着光照预算反推**，不要凭屏幕感觉。
  // 实测（node e2e/pngstat.cjs 采样近景地面）：light ≈ 1.15、tint 均值 ≈ 0.96，
  // 所以「贴图 sRGB × 1.15 ≈ 最终屏幕值」，再被 vignette 压掉约 30%。
  // 目标最终值 ≈ 145/165/205，反推回贴图就要给到下面这个亮度。
  // ⚠️ 另一条：基色千万别配成粉紫（R > G），否则整片地面渲出来是「紫薯泥」而不是
  // 「蓝绿礁床」。G 通道必须稳住，粉只留给**成簇珊瑚**那一层。
  const ROCK_LO = [118, 148, 196]; // 礁盘凹处：蓝（最终 ≈ 120,140,180）
  const ROCK_HI = [176, 202, 232]; // 礁盘凸起：浅蓝（最终 ≈ 195,215,245）
  const SAND = [196, 184, 190]; // 珊瑚砂：中性偏暖，别太粉
  const CORAL = [214, 96, 130]; // 成簇珊瑚：品红
  const CORAL_WARM = [214, 138, 104]; // 少量暖珊瑚，打散纯品红
  const ALGAE = [96, 186, 176]; // 藻类 / 水螅：青绿
  const CREV = [58, 74, 118]; // 裂隙（别压到发黑，会变成一块块脏斑）

  for (let j = 0; j < size; j++) {
    const v = (j / size) * P;
    for (let i = 0; i < size; i++) {
      const u = (i / size) * P;
      const o = (j * size + i) * 4;

      const h = fbm(u, v, P, seed, 5, true); // 岩床隆起/凹陷
      const fine = fbm(u * 3, v * 3, P * 3, seed + 211, 2, true); // 砂粒
      const cn = fbm(u * 0.5, v * 0.5, P * 0.5, seed + 7, 3, true); // 珊瑚簇
      const tint = fbm(u * 0.25, v * 0.25, P * 0.25, seed + 55, 2, true); // 大色偏

      let col = mix(ROCK_LO, ROCK_HI, smoothstep01((h - 0.34) / 0.44));
      col = mix(col, SAND, smoothstep01((fine - 0.58) / 0.16) * 0.5);
      col = mix(col, ALGAE, smoothstep01((0.34 - fine) / 0.14) * 0.38);
      // 珊瑚簇：硬边 + 内部带砂粒细节，不然就是一块纯色补丁。
      // ⚠️ 阈值 0.56 / 权重 0.55 —— 第一版 0.52/0.74 让**半个地面**都变成品红补丁，
      // 远看是一片紫色沼泽。参考图里珊瑚斑是点缀，主色仍是礁床。
      const coralT = smoothstep01((cn - 0.56) / 0.09) * (0.5 + 0.65 * fine);
      col = mix(col, cn > 0.72 ? CORAL_WARM : CORAL, Math.min(1, coralT) * 0.55);
      // 大色偏：让每一片礁盘整体偏紫或偏青（权重也要收着，否则又会把地面拉紫）
      col = mix(col, [138, 134, 200], smoothstep01((tint - 0.58) / 0.18) * 0.22);
      col = mix(col, [116, 182, 190], smoothstep01((0.42 - tint) / 0.16) * 0.24);
      // 裂隙：低洼处压暗（不是画线，是「凹进去所以暗」）
      col = mix(col, CREV, smoothstep01((0.44 - h) / 0.12) * 0.5);

      const grain = (hash2(i, j, seed + 4242) - 0.5) * 0.07;
      const shade = 0.94 + (h - 0.5) * 0.24 + grain;
      d[o] = Math.max(0, Math.min(255, col[0] * shade));
      d[o + 1] = Math.max(0, Math.min(255, col[1] * shade));
      d[o + 2] = Math.max(0, Math.min(255, col[2] * shade));
      d[o + 3] = 255;

      const g = Math.max(0, Math.min(255, h * 255));
      db[o] = db[o + 1] = db[o + 2] = g;
      db[o + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  xb.putImageData(ib, 0, 0);
  dump(c, 'ground');
  dump(cb, 'ground-bump');
  return { map: toTexture(c, true), bump: toTexture(cb, false) };
}

/**
 * 地形高度场（世界坐标，单位与场景一致）。
 * ⚠️ 地面网格顶点、角色落位、珊瑚落位**必须共用这一个函数**，
 * 否则物体会悬空或陷进地里。
 */
export function groundHeight(x: number, z: number): number {
  const big = fbm(x * 0.0125, z * 0.0125, 4096, 3301, 3);
  const mid = fbm(x * 0.055, z * 0.055, 4096, 5501, 3);
  const fine = fbm(x * 0.22, z * 0.22, 4096, 7717, 2);
  let h = (big - 0.5) * 5.2 + (mid - 0.5) * 0.95 + (fine - 0.5) * 0.16;
  // 角色周围压平：脚下必须是一片平整的地面（出生点 + 停机坪）
  const r = Math.hypot(x, z);
  return h * smoothstep01((r - 4) / 14);
}

/** 地面大尺度色相/明暗调制（打在 vertexColors 上，打散平铺重复感）。 */
export function groundTint(x: number, z: number): [number, number, number] {
  const a = fbm(x * 0.008, z * 0.008, 4096, 8123, 2);
  const b = fbm(x * 0.021, z * 0.021, 4096, 4477, 2);
  const l = 0.8 + a * 0.38;
  // ⚠️ 只做明暗是不够的：贴图平铺 11 遍，明暗变化照样能看出一块块方格。
  // 必须给「偏粉 / 偏青 / 偏紫」三个方向的色偏，重复感才会被真正打散。
  // ⚠️ 但 pink 的权重别超 0.25 —— 它是唯一会把地面整体推向「紫」的分量。
  const pink = smoothstep01((b - 0.58) / 0.18) * 0.24;
  const mint = smoothstep01((0.42 - b) / 0.18) * 0.24;
  const violet = smoothstep01((a - 0.6) / 0.2) * 0.2;
  return [
    l * (1 + pink * 0.45 - mint * 0.06 - violet * 0.18),
    l * (1 - pink * 0.06 + mint * 0.12),
    l * (1 - pink * 0.24 + mint * 0.02 + violet * 0.24),
  ];
}

// ============================================================
//  天空里的粉红巨行星
// ============================================================

/**
 * 粉红/赭红岩质行星：噪声底色 + 大尺度暗斑 + Canvas2D 戳出来的陨石坑。
 * 真正的高光/明暗交界线在 shader 里算（见 GalaxyScene 的行星材质），
 * 所以这张图只负责「表面长什么样」。
 */
export function makeAlienPlanet(w: number, h: number, seed = 5150) {
  const period = w / 6;
  const { c, ctx } = canvas(w, h);
  const img = ctx.createImageData(w, h);
  const d = img.data;

  // ⚠️ 别把基色配到接近 255：shader 里还有 (0.55 + 0.52·d) 的光照乘子，
  // 基色 250 的红通道乘完直接削顶 → 整颗星变成一块死板的高饱和品红。
  const DARK = [190, 104, 146];
  const MID = [220, 142, 172];
  const LIGHT = [238, 186, 198];
  const PALE = [250, 216, 226];
  const RUST = [172, 102, 132];

  for (let j = 0; j < h; j++) {
    const v = j / h;
    const latScale = 0.6 + 0.4 * Math.cos((v - 0.5) * Math.PI);
    for (let i = 0; i < w; i++) {
      const u = i / w;
      const n = fbm(u * period, v * period * latScale, period, seed, 5);
      const big = fbm(u * (period / 3), v * (period / 3) * latScale, period / 3, seed + 4021, 2);

      let col = mix(DARK, LIGHT, smoothstep01((n - 0.32) / 0.5));
      col = mix(col, MID, smoothstep01((0.34 - n) / 0.18) * 0.5);
      col = mix(col, PALE, smoothstep01((n - 0.72) / 0.2) * 0.8);
      col = mix(col, RUST, smoothstep01((0.42 - big) / 0.16) * 0.4);

      const shade = 0.95 + (n - 0.5) * 0.14;
      const o = (j * w + i) * 4;
      d[o] = Math.max(0, Math.min(255, col[0] * shade));
      d[o + 1] = Math.max(0, Math.min(255, col[1] * shade));
      d[o + 2] = Math.max(0, Math.min(255, col[2] * shade));
      d[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // 陨石坑：中间略陷 + 一圈亮边，是「岩质星球」最省事的辨识特征。
  // ⚠️ 别戳太多太重 —— 第一版 90 个高对比坑洞，远看像一颗发霉的岩浆球。
  const rnd = (n: number) => hash2(n * 71, n * 137, seed);
  const craters = 44;
  for (let k = 0; k < craters; k++) {
    const cx = rnd(k * 5) * w;
    const cy = h * (0.1 + rnd(k * 5 + 1) * 0.8);
    const r = w * (0.008 + rnd(k * 5 + 2) * 0.032);
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, 'rgba(178,96,138,0.16)');
    g.addColorStop(0.62, 'rgba(206,124,156,0.1)');
    g.addColorStop(0.82, 'rgba(255,232,238,0.22)');
    g.addColorStop(1, 'rgba(255,232,238,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // 高层薄雾带：几条横贯球面的浅色云带，避免表面过于干硬
  for (let k = 0; k < 6; k++) {
    const y = h * (0.1 + rnd(k * 3 + 200) * 0.8);
    const th = h * (0.03 + rnd(k * 3 + 201) * 0.06);
    const g = ctx.createLinearGradient(0, y - th, 0, y + th);
    g.addColorStop(0, 'rgba(255,214,212,0)');
    g.addColorStop(0.5, 'rgba(255,226,222,0.16)');
    g.addColorStop(1, 'rgba(255,214,212,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, y - th, w, th * 2);
  }

  const t = toTexture(c, true);
  t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

// ============================================================
//  杂项
// ============================================================

/** 星空点精灵：中心亮、边缘透明的小圆。 */
export function makeStarTexture(size = 64) {
  const { c, ctx } = canvas(size, size);
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.85)');
  g.addColorStop(0.6, 'rgba(180,210,255,0.25)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return toTexture(c, true);
}

/** 星云：一大团柔和渐变，用加色混合的 Sprite 贴在远处当背景。 */
export function makeNebulaTexture(color: string, size = 512, seed = 3) {
  const { c, ctx } = canvas(size, size);
  const rand = (n: number) => hash2(n * 37, n * 91, seed);
  for (let i = 0; i < 26; i++) {
    blob(
      ctx,
      size * (0.2 + rand(i * 3) * 0.6),
      size * (0.2 + rand(i * 3 + 1) * 0.6),
      size * (0.12 + rand(i * 3 + 2) * 0.3),
      color,
      0.05 + rand(i * 3 + 4) * 0.07
    );
  }
  return toTexture(c, true);
}

/** 卫星/空间站的太阳能板网格贴图：深蓝底 + 细分割线。 */
export function makePanelTexture(size = 256) {
  const { c, ctx } = canvas(size, size);
  ctx.fillStyle = '#0b1a3a';
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = 'rgba(120,170,255,0.45)';
  ctx.lineWidth = 1.5;
  const step = size / 8;
  for (let i = 0; i <= 8; i++) {
    ctx.beginPath();
    ctx.moveTo(i * step, 0);
    ctx.lineTo(i * step, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i * step);
    ctx.lineTo(size, i * step);
    ctx.stroke();
  }
  const g = ctx.createLinearGradient(0, 0, size, size);
  g.addColorStop(0, 'rgba(120,190,255,0.25)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.06)');
  g.addColorStop(1, 'rgba(120,190,255,0.2)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return toTexture(c, true);
}
