import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { X, Upload, Plus, Trash2 } from 'lucide-react';
import { useNavStore } from '@/stores/navStore';
import { useThemeColors } from '@/hooks/useTheme';
import { useLazyLoad } from '@/hooks/useLazyLoad';
import { useViewport } from '@/lib/responsive';
import { ParticleBackground, WaveBackground, StarfieldBackground, MatrixBackground, AuroraBackground } from './AnimatedWallpapers';

const ANIMATION_STYLE = `
@keyframes gradient-shift {
  0% { background-position: 0% 50%; }
  50% { background-position: 100% 50%; }
  100% { background-position: 0% 50%; }
}
`;

const GRADIENTS = [
  'linear-gradient(135deg,#667eea 0%,#764ba2 100%)',
  'linear-gradient(135deg,#f093fb 0%,#f5576c 100%)',
  'linear-gradient(135deg,#4facfe 0%,#00f2fe 100%)',
  'linear-gradient(135deg,#43e97b 0%,#38f9d7 100%)',
  'linear-gradient(135deg,#fa709a 0%,#fee140 100%)',
  'linear-gradient(135deg,#a18cd1 0%,#fbc2eb 100%)',
  'linear-gradient(135deg,#ff9a9e 0%,#fecfef 100%)',
  'linear-gradient(135deg,#a1c4fd 0%,#c2e9fb 100%)',
  'linear-gradient(135deg,#d4fc79 0%,#96e6a1 100%)',
  'linear-gradient(135deg,#84fab0 0%,#8fd3f4 100%)',
  'linear-gradient(135deg,#ffecd2 0%,#fcb69f 100%)',
  'linear-gradient(135deg,#c3cfe2 0%,#f5f7fa 100%)',
];

// ★ 2026-10-06 新增 thumb：网格渲染用的小图（后端给的 512 宽缩略图），
//   url 仍是原图，点开才用。原图 3.6MB/张，一屏 16 张 = 58MB。
//   `loading`：只有被选中的那张才置 'eager'，其余保持 lazy ——
//   浏览器只会下载进入视口的图，避免一进面板就把 512 缩略图全下完。
interface WallpaperItem {
  url: string;
  title?: string;
  source?: string;
  thumb?: string;
  /** ★ 2026-10-06 图床原地址（服务端回源用）。
   *  `url` 已改为本站代理地址（浏览器连不上 i.pixiv.re），
   *  但亮度检测在服务端抓原图，必须拿原始 URL。 */
  origin?: string;
  /** ★ 2026-10-07 横竖屏分类依据（后端给）。
   *  landscape 横屏 / portrait 竖屏 / square 方形。
   *  自定义上传的图没有这个字段，由前端从 Image 尺寸推算。 */
  orientation?: string;
  width?: number;
  height?: number;
}

// 注：原「每日壁纸」(Bing) 分类已于 2026-09-08 移除——该源经常取不到图。
// ★ 2026-10-06 九轮整改：Bing 从「动漫壁纸」分区彻底剥离（用户反馈
//   「动漫分区根本不是动漫壁纸。我不要 bing 的壁纸」）。
//   现在两个在线源各自独立、互不掺假：
//     动漫壁纸 = /api/wallpaper-anime（只 lolicon 二次元 + 内容过滤）
//     4K 高清  = /api/wallpaper-hd（只 Bing UHD 3840×2160）
//
// ★ 2026-10-07 用户要求「壁纸中心应该有横屏和竖屏两种壁纸，并分类好」。
//   之前后端 `fetch_lolicon_once` 里是 `if w <= h { continue }` —— **把竖图全丢了**，
//   所以竖屏根本没得选。现在保留两者并按 `orientation` 分区。
//
// 分类分两层：**内容源**（这一排）+ **画面方向**（第二排，仅在线源有意义）。
// 横屏/竖屏切到没有对应图的源时给出明确空态，不静默空白。
const CATEGORIES = [
  { id: 'anime', name: '动漫壁纸', orientable: true },
  { id: 'hd', name: '4K 高清', orientable: true },
  { id: 'scenic', name: '风景壁纸', orientable: true },
  { id: 'custom', name: '自定义壁纸', orientable: false },
  { id: 'gradient', name: '渐变壁纸', orientable: false },
  { id: 'effects', name: '特效壁纸', orientable: false },
];

/// ★ 2026-10-16 用户要求「发的这么多壁纸 API，每个都当作一个单独的壁纸项」。
///
/// 每个随机图 API 一个独立分类（id = `feed:<srcId>`，srcId 必须是后端
/// `RANDOM_FEED_SOURCES` 的 id）。源表以**后端为准**：打开面板时拉
/// `/api/wallpaper-feed-sources` 校准，下面这份只是接口不可用时的兜底初值。
const FEED_FALLBACK: { id: string; name: string }[] = [
  { id: 'zichen', name: '梓宸随机' },
  { id: 'dmoe', name: '樱花随机' },
  { id: 'xjh', name: '岁月小筑' },
  { id: 'tomys-acg', name: 'TomyJan 动漫' },
  { id: 'tomys-mcj', name: 'TomyJan 插画' },
  { id: 'tomys-misaka', name: 'TomyJan 御坂' },
  { id: 'tomys-pns', name: 'TomyJan 明日方舟' },
  { id: 'tomys-meinv', name: 'TomyJan 美女' },
  { id: 'tomys-gqbz', name: 'TomyJan 国企' },
  { id: 'paugram', name: '保罗 API' },
  { id: 'luvying', name: 'Ying 随机' },
];

/** ★ 2026-10-16 换一批交互重做（点下去立刻清空网格）。
 *  悬停「换一批」按钮会显示这个值 —— 用户反馈"没变化"时先核对构建号，
 *  不一致说明浏览器还在跑旧 chunk（Ctrl+F5 强刷）。
 *  **每次改动本文件的换一批交互后 +1。** */
const WALLPAPER_BUILD = '2026-10-16a';

/** `feed:xxx` → `xxx`，否则返回 null。 */
function feedSrcOf(catId: string): string | null {
  return catId.startsWith('feed:') ? catId.slice(5) : null;
}

const ORIENT_TABS = [
  { id: 'all', name: '全部' },
  { id: 'landscape', name: '横屏' },
  { id: 'portrait', name: '竖屏' },
];

function LazyImage({ src, alt, className, onClick, style, onImgError, onNaturalSize, eager }: {
  src: string; alt?: string; className?: string; onClick?: () => void;
  style?: React.CSSProperties; onImgError?: () => void;
  /** ★ 2026-10-07 瀑布流：图片加载完回报 naturalWidth/Height，
   *  让容器按**真实比例**定高（否则只能靠 orientation 猜，会留空白或裁切）。 */
  onNaturalSize?: (w: number, h: number) => void;
  eager?: boolean;
}) {
  const { ref, isVisible } = useLazyLoad();

  return (
    <div ref={ref} className={className} onClick={onClick} style={style}>
      {isVisible ? (
        <img
          src={src}
          alt={alt || ''}
          // ★ 2026-10-07 瀑布流：改用 `contain`。
          //   `cover` 会按容器比例裁切/拉伸 —— 容器比例是**猜**的（orientation），
          //   与图片真实比例不符时视觉上就像「没加载出来/ 显示不全」。
          className="h-full w-full object-contain transition-opacity duration-300"
          // ★ 2026-10-06：网格一律走 512 缩略图（后端给的 &w=512&h=288）。
          //   decoding="async" 避免解码阻塞主线程；loading 保持 lazy，
          //   浏览器只下载进入视口的那些（进面板不会一次下完 16 张）。
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          onLoad={(e) => {
            const el = e.currentTarget;
            onNaturalSize?.(el.naturalWidth, el.naturalHeight);
          }}
          onError={(e) => {
            // ★ 2026-10-16：**先原地重试一次，绝不立刻移除**。
            // 之前 onError 直接 `onImgError()` → 从列表里删掉这张图。
            // 而缩略图失败绝大多数是**瞬时**的：限流 429、网络抖动、
            // 服务端缩放任务刚起还没落盘。一张失败就移除 → 几十张并发里
            // 只要有几张抖动，整屏就被清成「0 / 0 张」（用户实际看到的现象）。
            // 现在：第 1 次失败 → 1.2s 后带 cache-buster 重试；仍失败才移除。
            const el = e.currentTarget;
            if (el.dataset.retried) {
              onImgError?.();
              return;
            }
            el.dataset.retried = '1';
            window.setTimeout(() => {
              if (!el.isConnected) return;
              // 去掉可能已存在的重试参数再拼一个新的，避免无限叠加
              const clean = el.src.split('__r=')[0];
              const sep = clean.includes('?') ? '&' : '?';
              el.src = `${clean}${sep}__r=${Date.now()}`;
            }, 1200);
          }}
        />
      ) : (
        <div className="h-full w-full animate-pulse" style={{ background: 'rgba(255,255,255,0.1)' }} />
      )}
    </div>
  );
}

/** ★ 2026-10-07 横竖屏归类。阈值与后端 `fetch_lolicon_once` 一致：
 *  长短边比 ≥ 0.87 视为方形，否则按大小判横/竖。 */
function orientationOf(w?: number, h?: number): 'landscape' | 'portrait' | 'square' {
  if (!w || !h) return 'landscape';
  const long = Math.max(w, h);
  const short = Math.min(w, h);
  if (short / long >= 0.87) return 'square';
  return w > h ? 'landscape' : 'portrait';
}

function loadCustomWallpapers(): WallpaperItem[] {
  try {
    const list = JSON.parse(localStorage.getItem('nav_custom_wallpapers') || '[]');
    // ★ 2026-10-07：旧条目没有 orientation/width/height（上传时没存），
    //   这里**不猜**——猜错会让用户图跑到错误分区。
    //   缺字段的条目按landscape 兜底展示，横竖屏筛选时归入「全部」，
    //   只有明确标记的才参与方向过滤。
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}

function saveCustomWallpapers(items: WallpaperItem[]): boolean {
  try {
    localStorage.setItem('nav_custom_wallpapers', JSON.stringify(items));
    return true;
  } catch {
    return false; // QuotaExceeded —— 由调用方提示用户
  }
}

// ★ 2026-09-08：上传图先压缩再入 localStorage。
// 根因：原图 data URL 直塞 localStorage（配额 ~5MB），3 张手机照片就爆配额，
// save 抛 QuotaExceededError 且无提示 → 用户看到「传了但不出现」。
// 压缩到最长边 1920 / WebP 0.82 后单张 ~150-350KB（比同质量 JPEG 小约 30%），可存更多张。
// 旧 Safari 不支持 canvas WebP 编码，toDataURL 会静默回退成 PNG，故先探测再决定 mime。

// 探测浏览器是否支持 WebP 编码（一次性缓存，避免每次上传都重建探测画布）
let _webpEncode: boolean | null = null;
function supportsWebpEncode(): boolean {
  if (_webpEncode !== null) return _webpEncode;
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    c.getContext('2d')!.fillRect(0, 0, 1, 1);
    _webpEncode = c.toDataURL('image/webp').startsWith('data:image/webp');
  } catch {
    _webpEncode = false;
  }
  return _webpEncode;
}

// ★ 2026-10-06 第十二轮：压缩改为**自适应降质量**。
//   背景：用户实测图 7500×5000 / 5.17MB，固定 q0.82 压完 data URL 仍有 399KB。
//   data URL 的体积 ≈ 原始字节 × 4/3（base64），
//   而 localStorage 配额只有 ~5MB，且**同一张图会被存两份**
//   （nav_custom_wallpapers 列表一份 + nav_wallpaper 当前壁纸一份）。
//   也就是说 399KB/张 → 6 张就爆配额，爆了就「点了设为壁纸没反应」。
//
//   现在：压完先看体积，超预算就逐级降质量重压；
//   仍超标则再降分辨率。目标是**单张 data URL ≤ 260KB**，
//   配合上面的持久化兜底，正常使用不会触发配额告警。
const TARGET_DATA_URL = 260 * 1024;

/**
 * 把已解码的图片按候选「分辨率 × 质量」组合编码，返回第一个
 * data URL 长度 ≤ 预算的结果。候选顺序从高保真到低体积，
 * 保证在预算内取画质最好的一档；全都不合格则返回最长的一档（至少能存）。
 */
function encodeBestUnderBudget(
  img: HTMLImageElement,
  mime: string,
  maxSide: number,
): { url: string; len: number; w: number; h: number } {
  const base = Math.min(1, maxSide / Math.max(img.width, img.height));
  // 候选分辨率（相对 maxSide 递减）+ 对应质量
  const sizes: Array<[number, number]> = [
    [maxSide, 0.82],
    [maxSide, 0.72],
    [maxSide, 0.62],
    [1600, 0.62],
    [1360, 0.55],
  ];

  let fallback: { url: string; len: number; w: number; h: number } | null = null;

  for (const [side, q] of sizes) {
    const scale = Math.min(1, side / Math.max(img.width, img.height));
    const w = Math.round(img.width * scale);
    const h = Math.round(img.height * scale);
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d');
    if (!ctx) continue;
    ctx.drawImage(img, 0, 0, w, h);
    let url: string;
    try {
      url = cv.toDataURL(mime, q);
    } catch {
      continue;
    }
    // 第一个进入预算的组合就是预算内画质最优解，直接返回
    if (url.length <= TARGET_DATA_URL) {
      return { url, len: url.length, w, h };
    }
    // 都超预算时保留**最小**的那档（画质损失最少），作为兜底
    if (!fallback || url.length < fallback.len) {
      fallback = { url, len: url.length, w, h };
    }
  }
  return fallback!;
}

/** 从 WebP 字节头解析宽高（VP8X / VP8 lossy / VP8L lossless），只需前 30 字节。 */
function webpDimensions(buf: ArrayBuffer): { w: number; h: number } | null {
  try {
    const d = new DataView(buf);
    const fourcc = (o: number) => String.fromCharCode(d.getUint8(o), d.getUint8(o + 1), d.getUint8(o + 2), d.getUint8(o + 3));
    if (buf.byteLength < 30 || fourcc(0) !== 'RIFF' || fourcc(8) !== 'WEBP') return null;
    const kind = fourcc(12);
    if (kind === 'VP8X') {
      const w = 1 + d.getUint8(24) | (d.getUint8(25) << 8) | (d.getUint8(26) << 16);
      const h = 1 + d.getUint8(27) | (d.getUint8(28) << 8) | (d.getUint8(29) << 16);
      return { w, h };
    }
    if (kind === 'VP8 ') {
      // VP8 payload at 20: 3-byte frame tag, then 3-byte sync 0x9d 0x01 0x2a, then 2-byte W/H (14-bit)
      const o = 20 + 3 + 3;
      if (d.getUint8(o) !== 0x9d || d.getUint8(o + 1) !== 0x01 || d.getUint8(o + 2) !== 0x2a) return null;
      return { w: d.getUint16(o + 3, true) & 0x3fff, h: d.getUint16(o + 5, true) & 0x3fff };
    }
    if (kind === 'VP8L') {
      // VP8L at 21: signature 0x2f, then 14+14 bits W-1/H-1
      if (d.getUint8(21) !== 0x2f) return null;
      const bits = d.getUint32(22, true);
      return { w: (bits & 0x3fff) + 1, h: ((bits >> 14) & 0x3fff) + 1 };
    }
    return null;
  } catch {
    return null;
  }
}

/** 是否动图文件：GIF / 动画 WebP / APNG（按类型 + 文件头，均廉价）。 */
function isAnimatedFile(file: File): boolean {
  if (file.type === 'image/gif') return true;
  // APNG 的 type 仍是 image/png，动画 WebP 仍是 image/webp → 读前 64 字节判容器标记
  // 这里用同步的轻量判断：GIF 已覆盖；WebP/PNG 动图用文件头，交给后端 `to_webp` 兜底识别，
  // 前端只要「疑似」就走后端，后端会自动判静态/动画，不会误伤。
  return file.type === 'image/webp' || file.type === 'image/apng';
}

/**
 * 动图 → 后端统一转「动画 WebP」（浏览器 canvas 只能编静态帧，做不到）。
 * 失败降级：返回原始 data URL，绝不丢用户选择。
 */
async function convertAnimatedViaServer(file: File, maxSide: number): Promise<{ url: string; w: number; h: number } | null> {
  try {
    const res = await fetch(`/api/to-webp?max_side=${maxSide}&q=82`, {
      method: 'POST',
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
      body: file,
      credentials: 'omit',
    });
    if (!res.ok) return null;
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('webp')) return null;
    const buf = await res.arrayBuffer();
    const dim = webpDimensions(buf);
    // ArrayBuffer → data URL（FileReader 分块读，避免 btoa 大字符串爆栈）
    const url = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('读取转换结果失败'));
      reader.onload = () => resolve(reader.result as string);
      reader.readAsDataURL(new Blob([buf], { type: 'image/webp' }));
    });
    return { url, w: dim?.w ?? 0, h: dim?.h ?? 0 };
  } catch {
    return null;
  }
}

function compressImageFile(file: File, maxSide = 1920): Promise<{ url: string; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取文件失败'));
    reader.onload = async () => {
      const originalUrl = reader.result as string;
      const img = new Image();
      img.onerror = () => reject(new Error('图片解析失败'));
      img.onload = async () => {
        // ★ 2026-12-12：动图走后端转「动画 WebP」，保留动画（canvas 会压成静态首帧）。
        if (isAnimatedFile(file)) {
          const conv = await convertAnimatedViaServer(file, maxSide);
          if (conv && conv.url) {
            resolve({
              url: conv.url,
              width: conv.w || img.naturalWidth,
              height: conv.h || img.naturalHeight,
            });
            return;
          }
          // 后端不可用 → 降级保留原动图（GIF/动画 WebP 都能在 <img> 里播放）
          resolve({ url: originalUrl, width: img.naturalWidth, height: img.naturalHeight });
          return;
        }
        // 静态图：优先 WebP（体积更小）；不支持则回退 JPEG，保证所有浏览器可用
        const mime = supportsWebpEncode() ? 'image/webp' : 'image/jpeg';
        try {
          const out = encodeBestUnderBudget(img, mime, maxSide);
          // 极端兜底：连一帧都编不出来（canvas 被污染等）→ 用原图，至少不丢用户选择
          if (out) resolve({ url: out.url, width: out.w, height: out.h });
          else resolve({ url: originalUrl, width: img.naturalWidth, height: img.naturalHeight });
        } catch {
          resolve({ url: originalUrl, width: img.naturalWidth, height: img.naturalHeight });
        }
      };
      img.src = originalUrl;
    };
    reader.readAsDataURL(file);
  });
}

export function NavWallpaperCenter({ open, onClose }: { open: boolean; onClose: () => void }) {
  const setWallpaper = useNavStore((s) => s.setWallpaper);
  const tc = useThemeColors();
  const vp = useViewport();
  const [category, setCategory] = useState('anime');
  /** ★ 2026-10-16：随机壁纸 API 源表，**以后端为准**。
   *  拉不到时退回 FEED_FALLBACK（本地静态初值），保证分类列表不为空。 */
  const [feedSources, setFeedSources] = useState<{ id: string; name: string }[]>(FEED_FALLBACK);
  /** ★ 2026-10-07 横竖屏筛选：all / landscape / portrait */
  const [orient, setOrient] = useState('all');
  const [wallpapers, setWallpapers] = useState<WallpaperItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [effectOverlay, setEffectOverlay] = useState(() => localStorage.getItem('nav_effect_overlay') !== 'false');
  const [customWallpapers, setCustomWallpapers] = useState<WallpaperItem[]>(loadCustomWallpapers);
  const [showUrlInput, setShowUrlInput] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [urlError, setUrlError] = useState('');
  const [uploadError, setUploadError] = useState('');
  /** 大图压缩进行中的提示（没有它用户会以为点了没反应） */
  const [uploading, setUploading] = useState(false);
  const [uploadHint, setUploadHint] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const categoryRef = useRef(category);
  // ★ 2026-10-06 九轮整改：「用户点了哪个，哪个在显示完整尺寸」。
  //   网格里一律只请求 512 缩略图；点某一张 → 这里记录选中项，
  //   顶部渲染一条**完整尺寸大图预览**（这条才会请求原图 url），
  //   用户点「设为壁纸」才真正应用。
  //   这样既满足"只下选中的那张原图"，又能先看清再决定。
  const [preview, setPreview] = useState<WallpaperItem | null>(null);
  // ★ 2026-10-09 预览图**先用已加载的缩略图秒显**，原图在后台就绪后替换。
  //   原来 `src={preview.url}` 直接指向原图 —— 点开要重新回源（pixiv 慢时几十秒空白，
  //   这正是"预览还要加载一次"的根源）。thumb 已在网格里加载过、浏览器有缓存，
  //   用它先顶上 → 点开即出图；原图加载完再无缝替换。
  const [previewSrc, setPreviewSrc] = useState('');
  /** 「换一批」进行中的提示文案（lolicon 令牌桶要等 15s，不提示会像卡死） */
  const [refreshHint, setRefreshHint] = useState('');
  /** ★ 2026-10-08 后台刷新进行中（换一批秒回后，等待后台抓取新图自动刷新） */
  const [refreshing, setRefreshing] = useState(false);
  const pollingRef = useRef<number | null>(null);
  const previewRef = useRef<HTMLImageElement>(null);

  // ★ 2026-10-07 方向筛选结果（网格渲染用这个，不是原始 wallpapers）。
  //   无orientation 字段的条目（老缓存 / 网址添加）在非「全部」时**不显示**——
  //   宁可少展示也不要把竖图混进横屏分区（那正是本次要修的问题）。
  const visibleWallpapers = useMemo(() => {
    if (orient === 'all') return wallpapers;
    return wallpapers.filter((w) => w.orientation === orient);
  }, [wallpapers, orient]);

  // ★ 2026-10-09 预览两级加载：先 thumb（缓存命中，秒出）→ 原图就绪后替换。
  //   放独立 effect 而非渲染期计算，避免每次 re-render 都 new Image()。
  useEffect(() => {
    if (!preview) { setPreviewSrc(''); return; }
    const fast = preview.thumb || preview.url;
    const full = preview.url;
    setPreviewSrc(fast);
    if (fast === full) return;
    let alive = true;
    const img = new Image();
    img.onload = () => { if (alive) setPreviewSrc(full); };
    img.src = full;
    return () => { alive = false; img.onload = null; };
  }, [preview]);

  useEffect(() => {
    // 切换分类时清掉预览，避免上一次的选中态串台
    setPreview(null);
    // ★ 2026-10-07 同时重置方向筛选：4K 高清全是横图，从「动漫·竖屏」
    // 切过去会看到一个空网格，用户会以为坏了。
    setOrient('all');
  }, [category]);
  // 自定义壁纸最新值 ref：同批多文件上传时避免过期闭包/在 setState updater 里做副作用
  const customRef = useRef<WallpaperItem[]>(loadCustomWallpapers());
  useEffect(() => { customRef.current = customWallpapers; }, [customWallpapers]);
  // ★ 2026-10-09 当前网格列表的最新值 ref：换批轮询据此判断「哪些是新图」，
  //   并实现「换一批不保留旧的」（新图到达前旧图先留着，到了就整批替换）。
  const wallpapersRef = useRef<WallpaperItem[]>(wallpapers);
  useEffect(() => { wallpapersRef.current = wallpapers; }, [wallpapers]);

  const loadCategory = useCallback(async (cat: string, refresh = false) => {
    // Cancel previous request
    if (abortRef.current) {
      abortRef.current.abort();
    }
    const controller = new AbortController();
    abortRef.current = controller;
    const rq = refresh ? '?refresh=1' : '';
    if (!refresh) { setRefreshing(false); }
    // ★ 2026-10-16：点「换一批」**立刻清空网格**（对所有在线分类）。
    //   旧图一直挂着干等 6~30 秒（实测 anime 8s / feed 6s），
    //   人眼无法区分「正在刷」和「没反应」→ 用户反馈"换一批没啥变化"。
    //   先清空 + 进度提示，变化才确定可见。
    //   anime/feed 走 startPolling 内部清空（那里要连 seen 基准一起算）；
    //   hd/scenic 是同步返回，在等响应前先清掉旧图。
    if (refresh && cat !== 'anime' && !feedSrcOf(cat) && wallpapersRef.current.length > 0) {
      setWallpapers([]);
    }

    if (cat === 'anime' || cat === 'hd') {
      // ★ 2026-10-06 九轮整改：**两个在线源彻底分离**。
      //   旧版两者都打 `/api/wallpaper-anime`，后端返回混合列表，
      //   前端再按 source 过滤 —— 结果「动漫壁纸」里 16 张只有 1 张是动漫
      //   （线上实测：bing-uhd 5 + picsum 10 + lolicon 1），
      //   用户反馈「动漫分区根本不是动漫壁纸。我不要 bing 的壁纸」。
      //   现在后端已拆成两个接口，前端直接一一对应，不再做 source 过滤。
      setLoading(true);
      // ★ 「换一批」会绕过后端缓存，真去 lolicon 抓 —— 上游令牌桶要求两次请求
      //   间隔 15s，后端错峰试 3 个关键词，所以可能要等 30 秒出头。
      //   不给提示用户会以为按钮坏了。
      setRefreshHint(refresh ? '正在后台获取新图…' : '');
      try {
        const endpoint = cat === 'hd' ? '/api/wallpaper-hd' : '/api/wallpaper-anime';
        // ★ 2026-10-08:refresh 后端已秒回(带 refreshing 标记),不再 45s 超时等待转圈。
        let res: Response;
        try {
          res = await fetch(`${endpoint}${rq}`, { signal: controller.signal });
        } catch {
          if (categoryRef.current === cat) {
            setRefreshHint('');
            setRefreshing(false);
            setLoading(false);
          }
          return;
        }
        // ★ 2026-10-16：429 的 body 是空的，`res.json()` 抛异常 → 静默进 catch，
        //   用户只看到网格空着。显式判状态码，给出可读原因。
        if (!res.ok) {
          if (categoryRef.current === cat) {
            setRefreshHint(res.status === 429 ? '请求太频繁，请稍后再试' : `服务暂时不可用（${res.status}）`);
            setRefreshing(false);
            setLoading(false);
          }
          return;
        }
        const d = await res.json();
        if (categoryRef.current === cat) {
          // 带上 thumb（512 宽缩略图）；url 是完整尺寸原图。
          // 网格只请求 thumb，**点开时才加载 url 的完整尺寸**。
          const list = (d.wallpapers || []).map((w: any) => ({
            url: w.url, title: w.title, source: w.source, thumb: w.thumb || w.url,
            origin: w.origin || w.url,
            // ★ 2026-10-07 横竖屏；老条目缺字段时用 width/height 现算
            orientation: w.orientation
              || orientationOf(Number(w.width) || undefined, Number(w.height) || undefined),
            width: Number(w.width) || undefined,
            height: Number(w.height) || undefined,
          }));
          // ★ 2026-10-09「换一批不保留旧的」：refresh 且后台正在抓新图时，
          //   **不**用秒回的旧池覆盖网格（否则新图到达前旧图会闪回来），
          //   保留当前网格，等轮询拿到新图后直接整批替换。
          //   网格为空时（首次进入）仍显示旧池，避免白屏。
          const keepOld = refresh && cat === 'anime' && d.refreshing
            && wallpapersRef.current.length > 0;
          if (!keepOld) {
            setWallpapers(list);
          }
          setLoading(false);
          // 仅 anime 走后台刷新(秒回旧池 + 后台抓新图),启动轮询自动刷新;
          // hd/scenic 的 refresh 是同步返回新一批,无需轮询。
          if (refresh && cat === 'anime' && d.refreshing) {
            // 基准集 = 当前网格里正在显示的图（不能用 setState 后的 list，
            // 那是旧池 —— 会导致把整池旧图误判成「新增 48 张」）
            startPolling('anime', keepOld ? wallpapersRef.current : list);
          } else {
            setRefreshHint('');
            setRefreshing(false);
          }
        }
      } catch {
        if (categoryRef.current === cat) {
          // ⚠️ 超时/失败时**不要清空**已有列表 —— 累积池里的图仍然可用，
          //   清空会让用户以为「一张图都没有」。
          setRefreshHint('');
          setRefreshing(false);
          setLoading(false);
        }
      }
    } else if (feedSrcOf(cat)) {
      // ★ 2026-10-16 单个随机壁纸 API 分类。
      //   后端为每个源维护独立累积池（data/cache/feed_<src>.json），
      //   与 anime 主池互不干扰 —— 点「樱花随机」不会挤掉「明日方舟」的图。
      //   响应结构与 anime 一致（含 refreshing），所以复用同一套
      //   秒回 + 轮询整批替换的交互语义。
      const src = feedSrcOf(cat)!;
      setLoading(true);
      setRefreshHint(refresh ? '正在后台获取新图…' : '');
      try {
        const res = await fetch(`/api/wallpaper-feed?src=${encodeURIComponent(src)}${rq}`,
          { signal: controller.signal });
        // ★ 2026-10-16：429 时 `res.json()` 会抛（body 是空的），
        //   掉进下面的 catch 静默 setLoading(false) → 网格空白、无任何提示。
        //   这里显式判状态码，给出可读原因。
        if (!res.ok) {
          if (categoryRef.current === cat) {
            setRefreshHint(res.status === 429 ? '请求太频繁，请稍后再试' : `服务暂时不可用（${res.status}）`);
            setRefreshing(false);
            setLoading(false);
          }
          return;
        }
        const d = await res.json();
        if (categoryRef.current === cat) {
          const list = (d.wallpapers || []).map((w: any) => ({
            url: w.url, title: w.title, source: w.source, thumb: w.thumb || w.url,
            origin: w.origin || w.url,
            orientation: w.orientation
              || orientationOf(Number(w.width) || undefined, Number(w.height) || undefined),
            width: Number(w.width) || undefined,
            height: Number(w.height) || undefined,
          }));
          // 同 anime：refresh 期间不用旧池覆盖网格，等新图到达整批替换
          const keepOld = refresh && d.refreshing && wallpapersRef.current.length > 0;
          if (!keepOld) setWallpapers(list);
          setLoading(false);
          // ★ 2026-10-16：`d.refreshing` 为真就**一定要**启轮询，
          //   不再要求 `refresh === true`。后端冷启动 6 秒内没抓到图时
          //   会返回 `{wallpapers: [], refreshing: true}` 让前端轮询接第一批 ——
          //   之前这里漏判，网格就永久停在空白状态（正是用户截图的样子）。
          if (d.refreshing) {
            startPolling(cat, keepOld ? wallpapersRef.current : list);
          } else {
            setRefreshHint('');
            setRefreshing(false);
          }
        }
      } catch {
        if (categoryRef.current === cat) {
          setRefreshHint('');
          setRefreshing(false);
          setLoading(false);
        }
      }
    } else if (cat === 'scenic') {
      // ★ 2026-09-07：风景壁纸走服务端 picsum 图库随机翻页（旧版固定 seed 永远同一批图）
      setLoading(true);
      try {
        const res = await fetch(`/api/wallpaper-scenic${rq}`, { signal: controller.signal });
        const d = await res.json();
        if (categoryRef.current === cat) {
          setWallpapers((d.wallpapers || []).map((w: any) => ({
            url: `/api/proxy-image?url=${encodeURIComponent(w.url)}`,
            // ★ 2026-10-07：picsum 有服务端缩放，缩略图直接用 512 档，
            //   不再走本站 thumb 代理（原图 2560×1440 约 300KB/张）。
            thumb: `/api/proxy-image?url=${encodeURIComponent(w.thumb || w.url)}`,
            title: w.title,
            origin: w.url,
            orientation: w.orientation
              || orientationOf(Number(w.width) || undefined, Number(w.height) || undefined),
            width: Number(w.width) || undefined,
            height: Number(w.height) || undefined,
          })));
          setLoading(false);
        }
      } catch {
        if (categoryRef.current === cat) { setWallpapers([]); setLoading(false); }
      }
    } else if (cat === 'custom') {
      setLoading(false);
      setWallpapers(loadCustomWallpapers());
    } else if (cat === 'gradient') {
      setLoading(false);
      setWallpapers(GRADIENTS.map((g) => ({ url: g })));
    } else if (cat === 'effects') {
      setLoading(false);
      setWallpapers([
        { url: 'effect:particles', title: '粒子漂浮' },
        { url: 'effect:wave', title: '流动波浪' },
        { url: 'effect:starfield', title: '星空闪烁' },
        { url: 'effect:matrix', title: '数字雨' },
        { url: 'effect:aurora', title: '极光' },
      ]);
    }
  }, []);

  // ★ 2026-10-09 换批轮询:换一批秒回后,每隔 3s 查一次普通请求;
  //   后台抓到新图后**整批替换**当前网格（不保留旧图）并自动生效,
  //   不再提示「刷新查看」。`base` = 点换一批时网格里正在显示的图。
  const startPolling = (cat: 'anime' | 'hd' | string, base: WallpaperItem[]) => {
    if (pollingRef.current) { window.clearInterval(pollingRef.current); pollingRef.current = null; }
    // 分类 → 轮询用的接口地址。
    // ★ 2026-10-16：新增 `feed:<src>` 分类（每个随机壁纸 API 一个），
    //   它和 anime 一样是「秒回旧池 + 后台抓新图」，所以走同一套轮询逻辑。
    const feedSrc = feedSrcOf(cat);
    const endpoint = feedSrc
      ? `/api/wallpaper-feed?src=${encodeURIComponent(feedSrc)}`
      : (cat === 'hd' ? '/api/wallpaper-hd' : '/api/wallpaper-anime');
    const seen = new Set(base.map((w) => w.url));
    let ticks = 0;
    // ★ 2026-10-16：**点换一批立刻清空网格**。
    //   之前旧图一直挂着等 6~30 秒，用户点完看几秒没变化 → 「没啥变化」。
    //   后台刷新的平均耗时是 6~8 秒（实测 lolicon 8s / feed 6s），
    //   留着一屏旧图干等，人眼完全无法区分「正在刷」和「没反应」。
    //   现在点下去网格立刻清空 + 顶部进度提示，变化是确定可见的。
    if (base.length > 0) setWallpapers([]);
    setRefreshing(true);
    setRefreshHint('正在后台获取新图…');
    pollingRef.current = window.setInterval(async () => {
      ticks += 1;
      try {
        const res = await fetch(endpoint);
        // ★ 2026-10-16：429 之前会走进下面的 catch，而 catch 只在 ticks>=30 才解锁
        //   → 按钮 disabled 整整 90 秒，用户看到的就是「点了没反应」。
        //   限流/服务端错误不该让 UI 锁死：立刻停轮询、恢复按钮、给出可读提示。
        if (!res.ok) {
          if (pollingRef.current) { window.clearInterval(pollingRef.current); pollingRef.current = null; }
          setRefreshHint(res.status === 429 ? '请求太频繁，请稍后再点换一批' : `服务暂时不可用（${res.status}）`);
          setRefreshing(false);
          return;
        }
        const d = await res.json();
        const list = (d.wallpapers || []).map((w: any) => ({
          url: w.url, title: w.title, source: w.source, thumb: w.thumb || w.url,
          origin: w.origin || w.url,
          orientation: w.orientation
            || orientationOf(Number(w.width) || undefined, Number(w.height) || undefined),
          width: Number(w.width) || undefined,
          height: Number(w.height) || undefined,
        }));
        const freshOnes = list.filter((w: WallpaperItem) => !seen.has(w.url));
        if (pollingRef.current === null) return; // 已被卸载/切换分类清理
        if (freshOnes.length > 0) {
          // ★ 2026-10-09 换一批语义 = **整批替换**：只显示这次抓到的新图。
          //   setWallpapers 即时生效，不需要用户再手动刷新。
          setWallpapers(freshOnes);
          setRefreshHint(`已换上 ${freshOnes.length} 张新图`);
          window.setTimeout(() => { setRefreshHint((h) => (h.startsWith('已换上') ? '' : h)); }, 6000);
          setRefreshing(false);
          if (pollingRef.current) { window.clearInterval(pollingRef.current); pollingRef.current = null; }
        } else if (ticks >= 30) {
          // 30×3s = 90s 超时。⚠️ 后台刷新链路：3 个关键词（15s 间隔 → ~32s）
          //   **再串行等**新图缩略图预生成（并发 2、单张上限 20s）。
          //   预生成刻意排在「写入累积池」之前 —— 这样前端一看到新图，缩略图就已落盘、
          //   点开即出，不会又出现「图加载不出来」。代价是总耗时会到 ~70s，所以轮询放宽到 90s。
          setRefreshHint('上游暂时没有新图，稍后再试');
          window.setTimeout(() => { setRefreshHint((h) => (h.startsWith('上游') ? '' : h)); }, 6000);
          setRefreshing(false);
          if (pollingRef.current) { window.clearInterval(pollingRef.current); pollingRef.current = null; }
        }
      } catch {
        // ★ 2026-10-16：网络异常（离线/代理中断）**立即**解锁。
        //   之前要等 ticks>=30 才恢复，按钮 90 秒 disabled —— 用户点「换一批」
        //   毫无反应，正是这个原因。
        if (pollingRef.current) { window.clearInterval(pollingRef.current); pollingRef.current = null; }
        setRefreshHint('网络异常，已停止刷新');
        setRefreshing(false);
      }
    }, 3000);
  };

  useEffect(() => {
    if (!open) return;
    categoryRef.current = category;
    loadCategory(category);
    return () => {
      abortRef.current?.abort();
      if (pollingRef.current) { window.clearInterval(pollingRef.current); pollingRef.current = null; }
      setRefreshing(false);
    };
  }, [category, open, loadCategory]);

  useEffect(() => {
    if (open) {
      setCustomWallpapers(loadCustomWallpapers());
      // 源表以后端为准：分类列表要跟 RANDOM_FEED_SOURCES 严格对齐，
      // 少一个就少一个分类项，多一个则点了会 404。
      fetch('/api/wallpaper-feed-sources')
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (Array.isArray(d?.sources) && d.sources.length) {
            setFeedSources(d.sources);
          }
        })
        .catch(() => { /* 保留 FEED_FALLBACK */ });
    }
  }, [open]);

  const handleSelect = (url: string, isEffect?: boolean, origin?: string) => {
    if (isEffect) {
      localStorage.setItem('nav_effect_overlay', String(effectOverlay));
      setWallpaper(url, 'effect');
    } else if (url.startsWith('data:video/') && !url.includes('gif')) {
      setWallpaper(url, 'video');
    } else if (url.includes('.mp4') || url.includes('.webm')) {
      setWallpaper(url, 'video');
    } else if (url.startsWith('linear-gradient')) {
      setWallpaper(url, 'gradient');
    } else {
      // Images, GIFs, and data:image all treated as image (GIF auto-plays in img tag)
      setWallpaper(url, 'image', origin);
    }
    // ★ 2026-10-06 第十二轮：应用后必须清空选中态。
    //   否则下次打开壁纸中心，预览条会带着**上一次**的选中项重新出现
    //   （组件是常驻挂载的，preview 状态跨开关保留），
    //   用户会以为「还没点就选中了」。
    setPreview(null);
    onClose();
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setUploadError('');
    setUploading(true);
    let saved = true;
    for (const file of Array.from(files)) {
      try {
        // ★ 2026-10-06：大图压缩要几百毫秒（实测 5.17MB → 约 0.4s，
        //   逐档降质量时更久）。没有提示用户会以为「点了没反应」，
        //   正好和上一轮「点了没反应」的真故障撞在一起，极难区分。
        setUploadHint(`正在处理 ${file.name}…`);
        const r = await compressImageFile(file);
        const dataUrl = r.url;
        if (customRef.current.some((x) => x.url === dataUrl)) continue; // 去重
        // ★ 2026-10-07 记录压缩后尺寸 + 横竖屏，供分区筛选使用
        const updated = [{
          url: dataUrl, title: file.name,
          width: r.width, height: r.height,
          orientation: orientationOf(r.width, r.height),
        }, ...customRef.current];
        if (!saveCustomWallpapers(updated)) { saved = false; break; } // 配额满
        customRef.current = updated;
        setCustomWallpapers(updated);
        if (categoryRef.current === 'custom') setWallpapers(updated);
      } catch (err) {
        setUploadError(err instanceof Error ? err.message : '上传失败');
      }
    }
    if (!saved) setUploadError('本地存储已满（约 5MB 上限），请先删除部分自定义壁纸');
    setUploadHint('');
    setUploading(false);
    e.target.value = '';
  };

  const handleUrlAdd = () => {
    setUrlError('');
    const url = urlInput.trim();
    if (!url) { setUrlError('请输入URL'); return; }
    try { new URL(url); } catch { setUrlError('URL格式不正确'); return; }
    if (customRef.current.some((x) => x.url === url)) { setUrlError('该壁纸已存在'); return; }
    const item: WallpaperItem = { url, title: url.split('/').pop() || '网络壁纸' };
    const updated = [item, ...customRef.current];
    if (!saveCustomWallpapers(updated)) { setUrlError('本地存储已满，请先删除部分自定义壁纸'); return; }
    customRef.current = updated;
    setCustomWallpapers(updated);
    if (categoryRef.current === 'custom') {
      setWallpapers(updated);
    }
    setUrlInput('');
    setShowUrlInput(false);
  };

  const handleDeleteCustom = (index: number, e: React.MouseEvent) => {
    e.stopPropagation();
    const updated = customRef.current.filter((_, i) => i !== index);
    saveCustomWallpapers(updated);
    customRef.current = updated;
    setCustomWallpapers(updated);
    if (categoryRef.current === 'custom') {
      setWallpapers(updated);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[900000] flex items-center justify-center" onClick={onClose}>
      <style>{ANIMATION_STYLE}</style>
      <div className="absolute inset-0" style={{ background: 'rgba(0,0,0,0.25)', backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)' }} />
      <div
        className="relative flex flex-col overflow-hidden rounded-3xl"
        style={{
          // ★ 2026-10-05 响应式：此前固定 860×520（w-[860px] max-w-[90vw] + height 520），
          // 平板竖屏（≈700px 宽）下左右留白极窄、网格被压成 2 列。
          // 现在宽高都按视口缩放，并给移动端留出上下边距。
          width: `min(860px, ${Math.round(92)}vw)`,
          height: `min(520px, ${vp.shortViewport ? 82 : 76}vh)`,
          background: tc.glassBg,
          backdropFilter: 'blur(80px) saturate(180%)',
          WebkitBackdropFilter: 'blur(80px) saturate(180%)',
          border: `1px solid ${tc.glassBorder}`,
          boxShadow: `${tc.shadowLg}, inset 0 1px 0 rgba(255,255,255,0.25)`,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3" style={{ borderBottom: `1px solid ${tc.glassBorder}` }}>
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold" style={{ color: tc.textPrimary }}>壁纸</span>
            {/* 恢复默认（2026-09-08：去掉紫蓝渐变，改为与面板一致的半透明玻璃风格） */}
            <button
              onClick={() => {
                setWallpaper('', 'image');
                onClose();
              }}
              className="rounded-md px-2 py-0.5 text-[11px] transition-all"
              style={{
                background: tc.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)',
                color: tc.textSecondary,
                border: `1px solid ${tc.glassBorder}`,
              }}
              onMouseEnter={(e) => e.currentTarget.style.background = tc.isDark ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.08)'}
              onMouseLeave={(e) => e.currentTarget.style.background = tc.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)'}
              title="清除已选壁纸，回到默认紫蓝渐变"
            >
              恢复默认
            </button>
          </div>
          <button onClick={onClose} className="rounded-full p-1 transition-colors" style={{ color: tc.textMuted }}
            onMouseEnter={(e) => e.currentTarget.style.background = tc.isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)'}
            onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}>
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-1 overflow-hidden">
          <div className="shrink-0 overflow-y-auto py-3" style={{ width: vp.narrow ? 72 : 96, borderRight: `1px solid ${tc.glassBorder}` }}>
            {/* 分类列表：前3 个是主分类，中间插入每个随机壁纸 API 的独立分类
                （源表以后端为准，打开面板时拉 /api/wallpaper-feed-sources 校准），
                最后是自定义/渐变/特效。侧栏加了 overflow-y-auto ——
                加了 11 个源分类后高度会超出面板，列表必须能滚。 */}
            {(() => {
              const lead = CATEGORIES.filter((c) => c.id === 'anime' || c.id === 'hd' || c.id === 'scenic');
              const tail = CATEGORIES.filter((c) => c.id === 'custom' || c.id === 'gradient' || c.id === 'effects');
              const feedCats = (feedSources.length ? feedSources : FEED_FALLBACK).map((s) => ({
                id: `feed:${s.id}`, name: s.name, orientable: true,
              }));
              return [...lead, ...feedCats, ...tail].map((c) => (
              <button
                key={c.id}
                onClick={() => setCategory(c.id)}
                className="mb-1 ml-1.5 w-[calc(100%-12px)] rounded-lg transition-all text-left"
                style={{
                  paddingLeft: vp.narrow ? 6 : 12,
                  paddingRight: vp.narrow ? 6 : 12,
                  paddingTop: 6,
                  paddingBottom: 6,
                  fontSize: vp.narrow ? 11 : 12,
                  background: category === c.id ? tc.accent : 'transparent',
                  color: category === c.id ? '#fff' : tc.textSecondary,
                }}
              >
                {c.name}
              </button>
              ));
            })()}
          </div>

          {/* ★ 2026-10-09 用户反馈「功能按键不要跟随滚动」+「没看到下载按钮」。
              根因：原先「方向 / 换一批 / 预览条（含下载按钮）」全在同一个
              `overflow-y-auto` 滚动容器里 —— 向下滚网格时整块被滚走，
              所以下载按钮看不到、功能键也跟着滚。
              改为两层 flex：固定控制区(shrink-0，永不滚动) + 只滚网格(overflow-y-auto)。 */}
          <div className="flex flex-1 flex-col overflow-hidden">
          <div className="shrink-0 px-3 pt-3 pb-1">
            {category === 'effects' && (
              <div className="mb-3 flex items-center gap-2 rounded-lg px-3 py-2" style={{ background: 'rgba(255,255,255,0.05)' }}>
                <span className="text-xs" style={{ color: tc.textSecondary }}>叠加到壁纸上</span>
                <button
                  onClick={() => setEffectOverlay(!effectOverlay)}
                  className="relative h-5 w-9 rounded-full transition-colors"
                  style={{ background: effectOverlay ? tc.accent : 'rgba(255,255,255,0.2)' }}
                >
                  <div
                    className="absolute top-0.5 h-4 w-4 rounded-full bg-white transition-transform"
                    style={{ left: effectOverlay ? '18px' : '2px' }}
                  />
                </button>
              </div>
            )}
            {category === 'custom' && (
              <div className="mb-3 flex gap-2">
                {/*★ 2026-10-07 手机上传选文件必刷新页面 —— 根因是 `<input type="file">`
                    用了 Tailwind `hidden`（display:none）。

                    iOS Safari / 部分安卓 WebView 对 **display:none 的 file input
                    调用 `input.click()`** 存在已知缺陷：它不会正常唤起系统选择器，
                    而是走「导航到当前 URL」的分支 —— 表现为**选完文件整页刷新**，
                    于是 onChange 拿到的 FileList 为空，上传必然失败。
                    （桌面 Chrome 无此问题，所以之前只在手机复现。）

                    修法两条同时上：
                    ① input 改为**视觉隐藏**（1×1 + opacity:0 + pointer-events:none
                       + position:fixed），元素仍在渲染树内、可被 click()；
                    ② 触发方式从 JS `.click()` 改为 `<label htmlFor>` 原生关联，
                       不依赖程序化 click，用户手势直达 input。            */}
                <input
                  ref={fileInputRef}
                  id="nav-wallpaper-file-input"
                  type="file"
                  accept="image/*,video/*,.gif,.webm,.mp4"
                  multiple
                  aria-hidden="true"
                  tabIndex={-1}
                  className="pointer-events-none fixed left-0 top-0 h-px w-px opacity-0"
                  onClick={(e) => e.stopPropagation()}
                  onChange={handleFileUpload}
                />
                <label
                  htmlFor="nav-wallpaper-file-input"
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs transition-all${uploading ? ' cursor-wait opacity-60' : ' cursor-pointer'}`}
                  style={{ background: 'rgba(255,255,255,0.1)', color: tc.textPrimary, border: `1px solid ${tc.glassBorder}` }}
                >
                  <Upload className="h-3.5 w-3.5" />
                  {uploading ? '处理中…' : '上传文件'}
                </label>
                <button
                  onClick={() => setShowUrlInput(!showUrlInput)}
                  className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs transition-all"
                  style={{ background: 'rgba(255,255,255,0.1)', color: tc.textPrimary, border: `1px solid ${tc.glassBorder}` }}
                >
                  <Plus className="h-3.5 w-3.5" />
                  输入网址
                </button>
              </div>
            )}
            {showUrlInput && category === 'custom' && (
              <div className="mb-3 flex gap-2">
                <input
                  type="text"
                  value={urlInput}
                  onChange={(e) => { setUrlInput(e.target.value); setUrlError(''); }}
                  onKeyDown={(e) => e.key === 'Enter' && handleUrlAdd()}
                  placeholder="输入图片/视频/GIF的在线地址"
                  className="flex-1 rounded-lg px-3 py-1.5 text-xs outline-none"
                  style={{ background: 'rgba(255,255,255,0.1)', color: tc.textPrimary, border: `1px solid ${urlError ? '#ef4444' : tc.glassBorder}` }}
                />
                <button
                  onClick={handleUrlAdd}
                  className="rounded-lg px-3 py-1.5 text-xs transition-all"
                  style={{ background: tc.accent, color: '#fff' }}
                >
                  添加
                </button>
              </div>
            )}
            {showUrlInput && urlError && category === 'custom' && (
              <div className="mb-2 text-xs" style={{ color: '#ef4444' }}>{urlError}</div>
            )}
            {category === 'custom' && uploadHint && (
              <div className="mb-2 text-xs" style={{ color: tc.textMuted }}>{uploadHint}</div>
            )}
            {category === 'custom' && uploadError && (
              <div className="mb-2 text-xs" style={{ color: '#ef4444' }}>{uploadError}</div>
            )}
            {/* 方向筛选：主分类里 orientable 的那些 + 全部 feed 分类（随机源也分横竖屏） */}
            {(CATEGORIES.find((c) => c.id === category)?.orientable || !!feedSrcOf(category)) && (
              /* ★ 2026-10-07 横屏/竖屏分区。
                 之前后端把竖图全丢了，这里是纯前端筛选 → 切到「竖屏」会空。
                 现在后端保留两者（见 fetch_lolicon_once 的 orientation 字段），
                 竖屏图会随累积池慢慢填进来。 */
              <div className="mb-2 flex items-center gap-1.5 px-1">
                <span className="text-[11px]" style={{ color: tc.textMuted }}>方向</span>
                {ORIENT_TABS.map((o) => (
                  <button
                    key={o.id}
                    onClick={() => setOrient(o.id)}
                    className="rounded-md px-2 py-0.5 text-[11px] transition-all"
                    style={{
                      background: orient === o.id ? tc.accent : 'rgba(255,255,255,0.08)',
                      color: orient === o.id ? '#fff' : tc.textSecondary,
                    }}
                  >
                    {o.name}
                  </button>
                ))}
                <span className="ml-auto text-[11px]" style={{ color: tc.textMuted }}>
                  {visibleWallpapers.length} / {wallpapers.length} 张
                </span>
              </div>
            )}
            {/* ★ 2026-09-07：在线壁纸类目支持「换一批」——跳过服务端缓存重新拉取。
                ★ 2026-10-16：feed:*（每个随机壁纸 API 的独立分类）同样支持。 */}
            {(['anime', 'hd', 'scenic'].includes(category) || !!feedSrcOf(category)) && (
              <div className="mb-2 flex items-center justify-between px-1">
                <span className="text-[11px]" style={{ color: tc.textMuted }}>
                  {refreshHint || (category === 'anime'
                    ? '二次元精选 · 仅动漫图（已过滤擦边内容）'
                    : category === 'hd'
                      ? 'Bing 每日壁纸 · 3840×2160 超清'
                      : category === 'scenic'
                        ? '风景摄影图库 · 2560×1440'
                        /* ★ feed 分类是用户主动点选的随机 API，无元数据不过滤，
                           提示文案要说清楚，别让人误以为跟主池一样过滤过。 */
                        : `${(feedSources.find((s) => `feed:${s.id}` === category)?.name) || '随机壁纸API'} · 随机壁纸API（该站无标签数据，未做内容过滤）`)}
                </span>
                <button
                  onClick={() => loadCategory(category, true)}
                  disabled={loading || refreshing}
                  className="rounded-lg px-2.5 py-1 text-[11px] transition-all hover:opacity-80 disabled:opacity-40"
                  style={{ background: 'rgba(255,255,255,0.1)', color: tc.textPrimary, border: `1px solid ${tc.glassBorder}` }}
                  title={`构建 ${WALLPAPER_BUILD}（若换一批没反应，先 Ctrl+F5 强制刷新拿到新版本）`}
                >
                  ⟳ 换一批
                </button>
              </div>
            )}
            {/* ★ 2026-10-06 九轮整改：选中预览条 —— 只有被点中的那张才加载完整尺寸。
                网格里全是 512 缩略图（约 46KB/张），这条预览才请求原图（1.3MB+，服务端已落盘缓存）。

                ⚠️ 高度不能写死。v1 是 `h-[72px]` → 1200×828 被压成 590×72 细条；
                v2 用 `absolute inset-0` +`min-h-96` → 又变成 590×96 中间一小块图两侧留白。
                最终：图片 `max-h-full w-full object-contain`，容器 `flex-1 maxHeight:34vh`，
                高度由图片自身比例撑开。 */}
            {preview && (
              <div
                data-wp-preview=""
                className="mb-3 flex items-center gap-3 rounded-xl p-2"
                style={{ background: 'rgba(255,255,255,0.06)', border: `1px solid ${tc.glassBorder}` }}
              >
                <div
                  className="relative flex-1 overflow-hidden rounded-lg"
                  // ★ 2026-10-09：预览条改为**固定不滚动**后，高度必须收紧。
                  //   原 `34vh` 是视口高度 —— 而弹窗总高是 `min(520px, 76vh)`，
                  //   在 1080p 屏上 34vh=367px 会吃掉 520px 弹窗的 70%，
                  //   固定后网格只剩一条缝。改为 160px（配合缩略图 hover 下载，
                  //   大预览不再必要），保证网格始终有足够高度。
                  style={{ background: 'rgba(0,0,0,0.25)', maxHeight: 160 }}
                >
                  <img
                    ref={previewRef}
                    src={previewSrc || preview.url}
                    alt={preview.title || '预览'}
                    className="max-h-full w-full object-contain"
                    onError={() => { if (previewRef.current) previewRef.current.style.opacity = '0.3'; }}
                  />
                  {/* ★ 2026-10-09 右上角下载按钮：经本站代理从**源地址**下载原图
                      （浏览器直连不了 pixiv 图床，必须走 /api/proxy-image 中转）。
                      同源 + `download` 属性 → 浏览器直接落盘而不是打开图片。 */}
                  {preview.origin && !preview.origin.startsWith('data:') && (
                    <a
                      data-wp-download=""
                      href={`/api/proxy-image?url=${encodeURIComponent(preview.origin)}`}
                      download={(preview.title || 'wallpaper').replace(/[\\/:*?"<>|]/g, '_') + '.jpg'}
                      title="下载原图"
                      className="absolute right-2 top-2 z-10 rounded-lg px-2.5 py-1 text-[11px] font-medium text-white transition-all hover:opacity-90"
                      style={{ background: 'rgba(0,0,0,0.55)', border: `1px solid ${tc.glassBorder}`, backdropFilter: 'blur(4px)' }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      ⬇ 下载
                    </a>
                  )}
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  <span className="max-w-[160px] truncate text-[11px]" style={{ color: tc.textSecondary }}>
                    {preview.title || '未命名'}
                  </span>
                  <div className="flex gap-1.5">
                    <button
                      onClick={() => setPreview(null)}
                      className="rounded-lg px-2.5 py-1 text-[11px] transition-all hover:opacity-80"
                      style={{ background: 'rgba(255,255,255,0.1)', color: tc.textPrimary, border: `1px solid ${tc.glassBorder}` }}
                    >
                      取消
                    </button>
                    <button
                      data-wp-apply=""
                      onClick={() => handleSelect(preview.url, preview.url.startsWith('effect:'), preview.origin)}
                      className="rounded-lg px-3 py-1 text-[11px] font-medium text-white transition-all hover:opacity-90"
                      style={{ background: tc.accent }}
                    >
                      设为壁纸
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
          {/* 只滚网格：控制行与预览条已固定在顶部，不再随滚动消失 */}
          <div className="flex-1 overflow-y-auto px-3 pb-3">
            {loading ? (
              <div className="py-8 text-center text-xs" style={{ color: tc.textMuted }}>加载中...</div>
            ) : visibleWallpapers.length === 0 && refreshing ? (
              // ★ 2026-10-16 后台正在抓新图（冷启动没抓到、或刚点了「换一批」
              //   把网格清空后等待新图）。给明确进度文案，否则就是一块纯白，
              //   用户只会说「没反应」。
              <div className="flex flex-col items-center gap-2 py-10">
                <div className="text-xs" style={{ color: tc.textMuted }}>
                  {refreshing ? '正在后台获取新图…' : ''}
                </div>
              </div>
            ) : visibleWallpapers.length === 0
              && (['anime', 'hd', 'scenic'].includes(category) || !!feedSrcOf(category)) ? (
              // ★ 空态：不再白屏，给出重试入口。
              //   orient !=='all' 时是「该方向暂无图」（不是获取失败）——
              //   竖屏图在 lolicon 累积池里需慢慢积累，文案要区分，
              //   否则用户会以为坏了去点「重试」。
              // ★ 2026-10-16：`feed:*` 分类也纳入空态。之前它不在白名单里，
              //   空数组会掉进瀑布流分支渲染成**完全空白的一块**（用户截图），
              //   连"获取失败"四个字都没有。
              <div className="flex flex-col items-center gap-2 py-10">
                {orient === 'all' ? (
                  <>
                    <div className="text-xs" style={{ color: tc.textMuted }}>
                      {feedSrcOf(category) ? '该源暂时没返回图片（上游限流或站点异常）' : '获取失败（外网源暂时不可达）'}
                    </div>
                    <button
                      onClick={() => loadCategory(category, true)}
                      className="rounded-lg px-3 py-1.5 text-xs transition-all hover:opacity-80"
                      style={{ background: tc.accent, color: '#fff' }}
                    >
                      重试
                    </button>
                  </>
                ) : (
                  <>
                    <div className="text-xs" style={{ color: tc.textMuted }}>
                      暂无{orient === 'landscape' ? '横屏' : '竖屏'}壁纸
                    </div>
                    <button
                      onClick={() => setOrient('all')}
                      className="rounded-lg px-3 py-1.5 text-xs transition-all hover:opacity-80"
                      style={{ background: 'rgba(255,255,255,0.1)', color: tc.textPrimary, border: `1px solid ${tc.glassBorder}` }}
                    >
                      查看全部
                    </button>
                  </>
                )}
              </div>
            ) : (
              // ★ 2026-10-07 用户要求「用瀑布流不规则布局」。
              //
              // 之前是 `grid + aspectRatio` 固定比例，有两个必现的毛病：
              //   ① **位置填不上**：图片 onError 时 LazyImage 只把 <img> 设 display:none，
      //      而外层 div 仍被 `aspectRatio` 撑着固定高度 → 原地留一个空洞，
              //      正是用户截图里那些「缺一块」的位置。
              //   ② **看着像没加载出来**：固定比例 + `object-cover` 与图片真实比例不符时
              //      会被裁切/拉伸，视觉上像图糊了或没显示全。
              //
              // 瀑布流（CSS multi-column）同时解决两点：
              //   · 列高由内容自然决定，某张图挂掉/被移除，相邻块自动回流填补，**永不留空位**
              //   · 每张图按**自身宽高比**决定高度，不再被容器裁切
              // `break-inside: avoid` 保证一张图不被列尾切成两半。
              <div
                data-masonry="1"
                style={{
                  columnCount: vp.narrow ? 2 : 3,
                  columnGap: 8,
                }}
              >
                {visibleWallpapers.map((wp, i) => {
                  // ★ 2026-10-07：方向筛选后i 是**筛选后**的下标，
                  //   而删除/移除要作用于原始 `wallpapers`（customWallpapers）。
                  //这里回查真实下标，不能直接用 i。
                  const realIdx = wallpapers.indexOf(wp);
                  const isGradient = wp.url.startsWith('linear-gradient');
                  const isEffect = wp.url.startsWith('effect:');
                  const isVideo = (wp.url.startsWith('data:video/') && !wp.url.includes('gif')) || wp.url.includes('.mp4') || wp.url.includes('.webm');
                  const effectType = isEffect ? wp.url.replace('effect:', '') : null;
                  const isCustom = category === 'custom';
                  // 特效/渐变/视频/自定义上传：没有可信的原始宽高比，
                  // 退回一个「看起来合适」的固定比例（特效是抽象画面，比例不敏感）。
                  const hasRealRatio = !isGradient && !isEffect && !isVideo && isCustom && !!wp.width && !!wp.height;
                  // 在线源已知 orientation 但没有精确 width/height（lolicon 接口不返回），
                  // 用orientation 给个合理默认，避免图片加载完前容器高度乱跳。
                  const ratio = hasRealRatio
                    ? `${wp.width} / ${wp.height}`
                    : wp.orientation === 'portrait' ? '3 / 4' : '16 / 9';
                  return (
                    <div
                      key={`${category}-${wp.url}`}
                      data-wp-item={i}
                      // ★ 2026-10-06：在线图（anime/hd/scenic）点一下 = 选中预览，
                      //   顶部显示完整尺寸；本地已有的（自定义 data URL / 渐变 / 特效）
                      //   没有大文件下载问题，点一下直接应用。
                      onClick={() => {
                        if (isEffect || isGradient || isCustom) handleSelect(wp.url, isEffect, wp.origin);
                        else setPreview(wp);
                      }}
                      className="group cursor-pointer overflow-hidden rounded-lg transition-all hover:scale-[1.02] mb-2"
                      style={{
                        // ★ 2026-10-07 瀑布流：高度由图片自身比例决定。
                        //   已知精确 width/height（自定义上传）用真实值；
                        //   未知则按 orientation 给默认，图片加载后由 onLoad 校正。
                        aspectRatio: ratio,
                        border: `2px solid ${preview === wp ? tc.accent : 'transparent'}`,
                        position: 'relative',
                        // 瀑布流靠 break-inside 防止一张图被切成两半
                        // （不需要 -webkit- 前缀，Chrome 78+/Edge79+ 都支持标准属性）
                        breakInside: 'avoid',
                      }}
                      onMouseEnter={(e) => { if (preview !== wp) e.currentTarget.style.borderColor = 'rgba(59,130,246,0.6)'; }}
                      onMouseLeave={(e) => { if (preview !== wp) e.currentTarget.style.borderColor = 'transparent'; }}
                    >
                      {isEffect ? (
                        <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', background: effectType === 'starfield' ? 'linear-gradient(180deg, #0a0a2e 0%, #1a1a4e 50%, #2a1a3e 100%)' : effectType === 'matrix' ? '#000' : 'linear-gradient(135deg, #1a1a2e 0%, #16213e 100%)', opacity: effectOverlay ? 0.6 : 1 }}>
                          {effectType === 'particles' && <ParticleBackground />}
                          {effectType === 'wave' && <WaveBackground />}
                          {effectType === 'starfield' && <StarfieldBackground />}
                          {effectType === 'matrix' && <MatrixBackground />}
                          {effectType === 'aurora' && <AuroraBackground />}
                          <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.15)' }} />
                          <div style={{ position: 'absolute', bottom: 4, right: 4, background: 'rgba(0,0,0,0.6)', borderRadius: 4, padding: '2px 6px', fontSize: 9, color: '#fff' }}>
                            特效
                          </div>
                        </div>
                      ) : isVideo ? (
                        <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', background: '#000' }}>
                          <video src={wp.url} style={{ width: '100%', height: '100%', objectFit: 'cover' }} loop muted autoPlay playsInline />
                          <div style={{ position: 'absolute', bottom: 4, right: 4, background: 'rgba(0,0,0,0.6)', borderRadius: 4, padding: '2px 6px', fontSize: 9, color: '#fff' }}>
                            视频
                          </div>
                        </div>
                      ) : isGradient ? (
                        <div className="h-full w-full" style={{ background: wp.url }} />
                      ) : (
                        <LazyImage
                          // ★ 2026-10-06：网格用缩略图，不加载 3.6MB 原图。
                          //   wp.url 仍是原图（onClick → handleSelect 用它铺满屏幕），
                          //   这里只换渲染源。fallback 兜住没有 thumb 的旧缓存数据。
                          src={wp.thumb || wp.url}
                          // ★ 2026-10-07：瀑布流用 `contain` 而非 `cover`——
                          //   cover 会裁掉边缘（用户之前反馈过图标类问题同理），
                          //   且容器比例与图片不符时视觉上像"没加载出来"。
                          className="h-full w-full"
                          // ★ 2026-10-07：图片加载完用**真实尺寸**校正容器比例，
                          //   这样瀑布流高度完全由内容决定，不会出现半截空白。
                          onNaturalSize={(nw, nh) => {
                            if (!nw || !nh) return;
                            // ⚠️ 不用闭包里的 realIdx（onLoad 是异步回调，
                            //   渲染批次过后它可能已指向别的项）。
                            //   改用**图片 URL** 定位——URL 唯一且不受排序影响。
                            setWallpapers((prev) => {
                              const i = prev.findIndex((x) => (x.thumb || x.url) === (wp.thumb || wp.url));
                              if (i < 0) return prev;
                              if (prev[i].width === nw && prev[i].height === nh) return prev;
                              const next = [...prev];
                              next[i] = { ...next[i], width: nw, height: nh, orientation: orientationOf(nw, nh) };
                              return next;
                            });
                          }}
                          onImgError={() => {
                            // 加载失败的图直接移出列表。
                            // ★ 瀑布流下不需要额外清理外层容器 —— 相邻块会自动回流填补。
                            // ⚠️ 同样**不能**用闭包里的 realIdx（异步回调下可能已过期，
                            //   会删错图），改用 URL 定位。
                            setWallpapers((prev) => {
                              const key = wp.thumb || wp.url;
                              const i = prev.findIndex((x) => (x.thumb || x.url) === key);
                              return i < 0 ? prev : prev.filter((_, idx) => idx !== i);
                            });
                          }}
                        />
                      )}
                      {/* ★ 2026-10-09 缩略图右上角下载按钮（仅在线源）——**常显**。
                          之前是 hover 才显形(opacity-0 group-hover:opacity-100)，用户根本看不到，
                          以为"必须点开预览才有下载"。改为常驻显示 → 不预览也能直接下载，
                          省掉"预览再加载一次原图"的等待。
                          同一逻辑：经 /api/proxy-image 从**源地址**取原图（浏览器直连不了
                          pixiv 图床），同源 + `download` 属性直接落盘。
                          点击要 stopPropagation，否则会触发「选中预览」。 */}
                      {!isCustom && !isGradient && !isEffect && !isVideo && !!wp.origin
                        && !String(wp.origin).startsWith('data:') && (
                        <a
                          data-wp-download=""
                          href={`/api/proxy-image?url=${encodeURIComponent(String(wp.origin))}`}
                          download={String(wp.title || 'wallpaper').replace(/[\\/:*?"<>|]/g, '_') + '.jpg'}
                          title="下载原图"
                          onClick={(e) => e.stopPropagation()}
                          className="absolute right-1 top-1 z-10 rounded-md px-1.5 py-0.5 text-[10px] font-medium text-white opacity-90 transition-opacity hover:opacity-100"
                          style={{ background: 'rgba(0,0,0,0.6)', border: `1px solid ${tc.glassBorder}`, backdropFilter: 'blur(4px)' }}
                        >
                          ⬇ 下载
                        </a>
                      )}
                      {isCustom && (
                        <button
                          onClick={(e) => handleDeleteCustom(realIdx, e)}
                          className="absolute top-1 right-1 rounded-full p-1 opacity-0 group-hover:opacity-100 transition-opacity"
                          style={{ background: 'rgba(0,0,0,0.6)', color: '#fff' }}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          </div>
        </div>
      </div>
    </div>
  );
}
