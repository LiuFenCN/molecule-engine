import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import '@fontsource/anton/400.css';
import '@fontsource/condiment/400.css';
import './galaxy.css';
import { GalaxyScene, GalaxyPhase, GalaxyTarget, MarkerInfo, webglAvailable } from './GalaxyScene';

/**
 * 博客首页：地面近景场景（blog.cathi.cn 独占，导航站不加载这个 chunk）。
 *
 * 版式对齐用户指定的参考页（motionsites.ai ?prompt=orbis-nft-landing）：
 *   顶部一条极简导航（品牌 · 菜单 · 白色胶囊 CTA）
 *   左上角三行大标题 + 中间压一行霓虹绿手写体
 *   画面中央是角色 + 珊瑚礁地面，右上角悬着粉红巨行星
 *
 * 交互：
 *   🛰️ 通信卫星 —— 点标签/CTA **原地建链路**（不飞），弹出内容模块面板
 *   🛸 空间站   —— 点标签，飞船起飞对接停靠，弹出商店面板
 *
 * 降级：无 WebGL / 手动切 2D → 同样内容以卡片列表呈现（.gx-flat）。
 */

/** 首页大标题文案（想改字直接动这里就行）。
 *  ⚠️ script 用纯拉丁：Condiment 没有中文字形，中文落到兜底字体会变成一团糊。 */
const HERO = {
  line1: 'BEYOND BLOGS',
  line2: 'AND ( THEIR )',
  line3: 'FAMILIAR PAGES',
  script: 'liufen collection',
};

interface ProductItem {
  id: string;
  title: string;
  description: string;
  url: string;
  cover: string;
  category: string;
  extra?: Record<string, string>;
}

interface ModuleDef {
  key: string;
  icon: string;
  title: string;
  en: string;
  path: string;
  unit: string;
}

const MODULES: ModuleDef[] = [
  { key: 'posts', icon: '📝', title: '文章', en: 'Articles', path: '/blog/articles', unit: '篇' },
  { key: 'albums', icon: '🖼️', title: '相册', en: 'Gallery', path: '/blog/gallery', unit: '辑' },
  { key: 'diary', icon: '📔', title: '日记', en: 'Diary', path: '/blog/diary', unit: '则' },
  { key: 'movies', icon: '🎬', title: '影视', en: 'Movies', path: '/blog/movies', unit: '部' },
  { key: 'games', icon: '🎮', title: '游戏', en: 'Games', path: '/blog/games', unit: '款' },
  { key: 'projects', icon: '🛠️', title: '项目', en: 'Projects', path: '/blog/projects', unit: '个' },
  { key: 'links', icon: '🔗', title: '友链', en: 'Links', path: '/blog/links', unit: '位' },
  { key: 'tags', icon: '🏷️', title: '标签', en: 'Tags', path: '/blog/tags', unit: '个' },
  { key: 'about', icon: '👤', title: '关于', en: 'About', path: '/blog/about', unit: '' },
];

const NAV_LINKS: Array<{ label: string; path: string }> = [
  { label: '文章', path: '/blog/articles' },
  { label: '相册', path: '/blog/gallery' },
  { label: '关于', path: '/blog/about' },
];

/**
 * ⚠️ 必须先判 res.ok 再 json()。
 * 429/5xx 时 body 是空的，直接 res.json() 会抛异常，
 * 于是「服务端出错」在 UI 上表现为「静默空白」，极难排查。
 */
async function getJSON<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, { credentials: 'same-origin' });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function lenOf(v: unknown): number | null {
  if (Array.isArray(v)) return v.length;
  return null;
}

export default function GalaxyHome() {
  const navigate = useNavigate();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<GalaxyScene | null>(null);
  const satMarkRef = useRef<HTMLButtonElement>(null);
  const staMarkRef = useRef<HTMLButtonElement>(null);
  /** 面板打开 / 飞行中时隐藏跟随标签。用 ref 是因为它只在每帧的 DOM 直改里读。 */
  const markersOn = useRef(true);

  const [booting, setBooting] = useState(true);
  const [flat, setFlat] = useState(() => !webglAvailable());
  const [phase, setPhase] = useState<GalaxyPhase>('home');
  const [target, setTarget] = useState<GalaxyTarget | null>(null);
  const [progress, setProgress] = useState(0);
  const [distance, setDistance] = useState(0);

  const [counts, setCounts] = useState<Record<string, number | null>>({});
  const [products, setProducts] = useState<ProductItem[]>([]);
  const [siteTitle, setSiteTitle] = useState('');
  const [siteDesc, setSiteDesc] = useState('');
  const [dataLoading, setDataLoading] = useState(true);

  // ---------- 数据 ----------
  useEffect(() => {
    let alive = true;
    (async () => {
      const [cfg, stats, albums, diary, movies, games, projects, links, tags, prods] =
        await Promise.all([
          getJSON<{ site?: { title?: string; description?: string } }>('/api/config'),
          getJSON<{ stats?: { total_posts?: number } }>('/api/stats'),
          getJSON<{ albums?: unknown }>('/api/gallery/albums'),
          getJSON<{ entries?: unknown }>('/api/diary'),
          getJSON<{ items?: unknown }>('/api/movies'),
          getJSON<{ items?: unknown }>('/api/games'),
          getJSON<{ items?: unknown }>('/api/projects'),
          getJSON<{ items?: unknown }>('/api/links'),
          getJSON<{ tags?: unknown }>('/api/tags'),
          getJSON<{ items?: ProductItem[] }>('/api/products'),
        ]);
      if (!alive) return;
      setSiteTitle(cfg?.site?.title || '');
      setSiteDesc(cfg?.site?.description || '');
      setCounts({
        posts: stats?.stats?.total_posts ?? null,
        albums: lenOf(albums?.albums),
        diary: lenOf(diary?.entries),
        movies: lenOf(movies?.items),
        games: lenOf(games?.items),
        projects: lenOf(projects?.items),
        links: lenOf(links?.items),
        tags: lenOf(tags?.tags),
      });
      setProducts(Array.isArray(prods?.items) ? prods!.items! : []);
      setDataLoading(false);
    })();
    return () => {
      alive = false;
    };
  }, []);

  // ---------- 场景 ----------
  useEffect(() => {
    if (flat) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const quality = window.innerWidth < 900 ? 'low' : 'high';

    // 跟随标签：每帧由场景回传屏幕坐标，直接改 DOM style。
    // ⚠️ 不要走 setState —— 每帧 setState 会把 React 拖垮。
    const paintMarkers = (list: MarkerInfo[]) => {
      for (const m of list) {
        const el = m.key === 'satellite' ? satMarkRef.current : staMarkRef.current;
        if (!el) continue;
        const on = m.visible && markersOn.current;
        // ⚠️ 不要再叠 translate(-50%,-50%)：盒子本身已经用 margin 把圆点对齐到锚点，
        // 多一层百分比位移会让标签整体偏掉半个宽度（第一版就这样偏了 134px）。
        el.style.transform = `translate3d(${m.x.toFixed(1)}px, ${m.y.toFixed(1)}px, 0)`;
        el.style.opacity = on ? '1' : '0';
        el.style.pointerEvents = on ? 'auto' : 'none';
      }
    };

    // ⚠️ WebGL 探测通过 ≠ 一定能拿到上下文（驱动黑名单、显存不足、被策略禁用）。
    // 构造失败必须降级，否则整页白屏且无错误提示。
    let scene: GalaxyScene;
    try {
      scene = new GalaxyScene(
        canvas,
        {
          onPhase: (p, t) => {
            setPhase(p);
            setTarget(t);
            if (p === 'home') {
              setProgress(0);
              setDistance(0);
            }
          },
          onProgress: (p, d) => {
            setProgress(p);
            setDistance(d);
          },
          onPick: (t) => {
            // 通信卫星原地建链路；只有空间站才起飞对接
            if (t === 'satellite') sceneRef.current?.linkSatellite();
            else if (t === 'station') sceneRef.current?.flyTo('station');
          },
          onMarkers: paintMarkers,
        },
        { reducedMotion: reduced, quality }
      );
    } catch (err) {
      console.error('[galaxy] 3D 场景初始化失败，降级为平面视图', err);
      setFlat(true);
      setBooting(false);
      return;
    }
    sceneRef.current = scene;

    const timer = window.setTimeout(() => setBooting(false), 420);
    return () => {
      window.clearTimeout(timer);
      scene.dispose();
      sceneRef.current = null;
    };
  }, [flat]);

  // 沉浸式页面：锁住 body 滚动，离开时还原
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const flying = phase === 'flying' || phase === 'returning';
  const arrived = phase === 'arrived';
  const panelOpen = arrived;

  // 面板打开或飞行时藏掉跟随标签（否则会浮在面板上）
  useEffect(() => {
    markersOn.current = !panelOpen && !flying;
  }, [panelOpen, flying]);

  const go = useCallback((t: GalaxyTarget) => {
    if (t === 'satellite') sceneRef.current?.linkSatellite();
    else sceneRef.current?.flyTo(t);
  }, []);

  const backHome = useCallback(() => {
    sceneRef.current?.returnHome();
  }, []);

  const openModule = useCallback((path: string) => navigate(path), [navigate]);

  const brand = siteTitle.replace(/博客|blog/gi, '').trim() || 'LIUFEN';

  return (
    <div className="gx-root">
      {!flat && <canvas ref={canvasRef} className="gx-canvas" />}
      {!flat && flying && <div className="gx-warp gx-warp--on" />}
      <div className="gx-vignette" />
      <div className="gx-grain" />

      {/* ---------- 顶部导航 ---------- */}
      <header className="gx-nav">
        <button className="gx-brand" onClick={() => sceneRef.current?.returnHome()}>
          <span className="gx-brand-mark" />
          <span className="gx-brand-text">{brand}</span>
        </button>
        <nav className="gx-menu">
          {NAV_LINKS.map((l) => (
            <button key={l.path} className="gx-menu-item" onClick={() => openModule(l.path)}>
              {l.label}
            </button>
          ))}
          <button className="gx-menu-item" onClick={() => go('station')}>
            商店
          </button>
        </nav>
        <button className="gx-cta" onClick={() => go('satellite')}>
          建立链路
        </button>
      </header>

      {/* ---------- 大标题 ---------- */}
      <div className="gx-hero">
        <h1 className="gx-hero-title">
          <span>{HERO.line1}</span>
          <span>{HERO.line2}</span>
          <span>{HERO.line3}</span>
          <em className="gx-hero-script">{HERO.script}</em>
        </h1>
        <p className="gx-hero-sub">
          {siteDesc || '深空通信站 · 一个由 molecule-engine 驱动的极简博客'}
        </p>
      </div>

      {/* ---------- 跟随天体的标签（坐标每帧由 3D 场景回传） ---------- */}
      {!flat && (
        <div className="gx-marker-layer">
          <button ref={satMarkRef} className="gx-marker" onClick={() => go('satellite')}>
            <span className="gx-marker-dot" />
            <span className="gx-marker-body">
              <b>通信卫星</b>
              <i>建立链路 · 获取全部内容</i>
            </span>
          </button>
          <button ref={staMarkRef} className="gx-marker" onClick={() => go('station')}>
            <span className="gx-marker-dot" />
            <span className="gx-marker-body">
              <b>空间站</b>
              <i>对接停靠 · 补给商店</i>
            </span>
          </button>
        </div>
      )}

      {/* ---------- 右下角工具 ---------- */}
      <div className="gx-tools">
        {!flat ? (
          <button className="gx-btn" onClick={() => setFlat(true)} title="切换到无需 WebGL 的平面视图">
            2D 视图
          </button>
        ) : (
          webglAvailable() && (
            <button className="gx-btn" onClick={() => setFlat(false)}>
              3D 视图
            </button>
          )
        )}
        <button className="gx-btn" onClick={() => navigate('/blog')}>
          经典视图
        </button>
      </div>

      {!flat && !panelOpen && !flying && (
        <div className="gx-hint">拖拽环视 · 滚轮远近 · 点天上的卫星或空间站</div>
      )}

      {/* ---------- 平面降级视图 ---------- */}
      {flat && (
        <div className="gx-flat">
          <div className="gx-flat-inner">
            <div className="gx-glass gx-flat-hero">
              <p className="gx-eyebrow">Communication Satellite</p>
              <h2 className="gx-panel-title">通信卫星 · 内容链路</h2>
              <p className="gx-panel-desc">
                当前设备未启用 3D 渲染，已切换为平面视图。内容与场景视图完全一致。
              </p>
              <div className="gx-orbit">{MODULES.map(renderModuleCard)}</div>
            </div>
            <div className="gx-glass gx-panel">
              <div className="gx-panel-head">
                <div>
                  <p className="gx-eyebrow">Space Station</p>
                  <h2 className="gx-panel-title">空间站 · 补给商店</h2>
                </div>
                <button className="gx-btn" onClick={() => navigate('/blog/products')}>
                  全部商品
                </button>
              </div>
              {renderShopBody()}
            </div>
          </div>
        </div>
      )}

      {/* ---------- 飞行状态条 ---------- */}
      {flying && (
        <div className="gx-glass gx-flight">
          <span className="gx-flight-label">{phase === 'returning' ? 'Returning' : 'Docking'}</span>
          <span className="gx-flight-dist">{distance.toLocaleString()} km</span>
          <span className="gx-bar">
            <span className="gx-bar-fill" style={{ width: `${Math.round(progress * 100)}%` }} />
          </span>
          <button className="gx-btn" onClick={() => sceneRef.current?.skipFlight()}>
            跳过
          </button>
        </div>
      )}

      {/* ---------- 通信卫星面板 ---------- */}
      {arrived && target === 'satellite' && (
        <div className="gx-panel-wrap">
          <div className="gx-glass gx-panel">
            <div className="gx-panel-head">
              <div>
                <p className="gx-eyebrow">Link established</p>
                <h2 className="gx-panel-title">通信卫星 · 内容链路</h2>
                <p className="gx-panel-desc">
                  链路已建立。主星上的全部内容都由这颗卫星中转，选择一个频道接入。
                </p>
              </div>
              <button className="gx-btn" onClick={backHome}>
                断开
              </button>
            </div>

            {dataLoading ? (
              <div className="gx-empty">
                <span className="gx-loading-dot" />
                正在同步卫星数据…
              </div>
            ) : (
              <div className="gx-grid">{MODULES.map(renderModuleCard)}</div>
            )}

            <div className="gx-panel-foot">
              <button className="gx-btn gx-btn--neon" onClick={() => openModule('/blog/articles')}>
                进入文章库
              </button>
              <button className="gx-btn" onClick={() => openModule('/blog/search')}>
                全站搜索
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ---------- 空间站面板 ---------- */}
      {arrived && target === 'station' && (
        <div className="gx-panel-wrap">
          <div className="gx-glass gx-panel">
            <div className="gx-panel-head">
              <div>
                <p className="gx-eyebrow">Docking complete</p>
                <h2 className="gx-panel-title">空间站 · 补给商店</h2>
                <p className="gx-panel-desc">对接完成。货舱内的商品支持跳转外部商店完成购买。</p>
              </div>
              <button className="gx-btn" onClick={backHome}>
                脱离
              </button>
            </div>
            {renderShopBody()}
            <div className="gx-panel-foot">
              <button className="gx-btn gx-btn--neon" onClick={() => openModule('/blog/products')}>
                进入商品页
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ---------- 载入遮罩 ---------- */}
      {booting && !flat && (
        <div className="gx-boot">
          <div className="gx-boot-title">Initializing surface</div>
          <div className="gx-boot-bar">
            <i />
          </div>
        </div>
      )}
    </div>
  );

  function renderModuleCard(m: ModuleDef) {
    const c = counts[m.key];
    return (
      <button key={m.key} className="gx-card" onClick={() => openModule(m.path)}>
        <span className="gx-card-icon">{m.icon}</span>
        <span className="gx-card-title">{m.title}</span>
        <span className="gx-card-en">{m.en}</span>
        {c !== null && c !== undefined && (
          <span className="gx-card-count">
            {c}
            <span>{m.unit}</span>
          </span>
        )}
      </button>
    );
  }

  function renderShopBody() {
    if (dataLoading) {
      return (
        <div className="gx-empty">
          <span className="gx-loading-dot" />
          正在开启货舱…
        </div>
      );
    }
    if (products.length === 0) {
      return (
        <div className="gx-empty">
          货舱还是空的 —— 商品上架后会出现在这里。
          <br />
          <button className="gx-btn" style={{ marginTop: 12 }} onClick={() => openModule('/blog/products')}>
            前往商品页查看
          </button>
        </div>
      );
    }
    return (
      <div className="gx-grid">
        {products.map((p) => {
          const price = p.extra?.price || '';
          const buyUrl = p.extra?.buy_url || p.url || '';
          return (
            <a
              key={p.id}
              className="gx-card gx-shop-card"
              href={buyUrl || '/blog/products'}
              target={buyUrl && /^https?:/i.test(buyUrl) ? '_blank' : undefined}
              rel="noreferrer"
            >
              {p.cover ? (
                <img className="gx-shop-cover" src={p.cover} alt={p.title} loading="lazy" />
              ) : (
                <span className="gx-shop-cover gx-shop-cover--empty">📦</span>
              )}
              <span className="gx-shop-body">
                <span className="gx-shop-title">{p.title}</span>
                {p.description && <span className="gx-shop-desc">{p.description}</span>}
                <span className="gx-shop-foot">
                  <span className="gx-price">{price || (p.category ? p.category : '—')}</span>
                  <span className="gx-buy">{buyUrl ? '前往购买 →' : '查看详情'}</span>
                </span>
              </span>
            </a>
          );
        })}
      </div>
    );
  }
}
