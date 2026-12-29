import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import './camp.css';
import { CampScene, SPOT_LABELS, webglAvailable } from './CampScene';
import type { CampMarker, CampSpot } from './CampScene';
import { CATHI_V4_THEMES, readCathiPref, writeBlogStyle, writeCathiPref } from '@/theme/cathiV4';
import { getBlogPersona } from '@/theme/blogPersona';

const CAMP_EYEBROWS: Record<string, string> = {
  cozy: '手账星球 · 今日露营',
  aqua: 'Editorial · Planet Camp',
  lumen: '灵感营地 · IDEAS',
  crisp: 'PERSONAL SITE · PLANET CAMP',
  rhine: 'MOLECULE ENGINE // CAMP TERMINAL',
};

/**
 * 星球露营 —— blog.cathi.cn 根首页（/camp 为别名）。
 * 2026-12-09 上线，替代原星系首页；旧版保留在 /galaxy。
 *
 * 交互：场景里的物件就是博客的入口。
 *   帐篷=文章 · 篝火=日记 · 望远镜=相册 · 露营车=项目 · 幕布=影视
 *   掌机=游戏 · 柴犬=友链 · 猫=标签 · 露营者=关于 · 补给箱=商品
 * 点物件（或它的跟随标签）→ 镜头推近 + 右侧弹玻璃面板显示**真实数据** → 再跳对应页面。
 *
 * 降级：无 WebGL 或手动切 2D → 同一批数据以卡片列表呈现。
 */

interface PostItem {
  slug: string;
  title: string;
  date: string;
  excerpt: string;
  tags?: string[];
  url: string;
}
interface DiaryItem {
  id: string;
  date: string;
  title: string;
  content: string;
  mood: string;
}
interface AlbumItem {
  slug: string;
  name: string;
  description?: string;
  image_count: number;
}
interface CollectionItem {
  id: string;
  title: string;
  description: string;
  url: string;
  cover: string;
  category: string;
  tags?: string[];
  extra?: Record<string, string>;
}
interface TagItem {
  name: string;
  count: number;
}

interface SpotDef {
  key: CampSpot;
  icon: string;
  title: string;
  en: string;
  path: string;
  unit: string;
  /** 面板副标题 */
  blurb: string;
}

const SPOTS: SpotDef[] = [
  { key: 'tent', icon: '⛺', title: '文章', en: 'Articles', path: '/blog/articles', unit: '篇', blurb: '帐篷里写下的长文。' },
  { key: 'fire', icon: '🔥', title: '日记', en: 'Diary', path: '/blog/diary', unit: '则', blurb: '围炉夜话，一天一则。' },
  { key: 'telescope', icon: '🔭', title: '相册', en: 'Gallery', path: '/blog/gallery', unit: '辑', blurb: '望远镜里看过的风景。' },
  { key: 'van', icon: '🚐', title: '项目', en: 'Projects', path: '/blog/projects', unit: '个', blurb: '露营车拉来的作品。' },
  { key: 'screen', icon: '🎬', title: '影视', en: 'Movies', path: '/blog/movies', unit: '部', blurb: '幕布上放过的片子。' },
  { key: 'console', icon: '🎮', title: '游戏', en: 'Games', path: '/blog/games', unit: '款', blurb: '掌机里打通的游戏。' },
  { key: 'dog', icon: '🐕', title: '友链', en: 'Links', path: '/blog/links', unit: '位', blurb: '常来串门的邻居。' },
  { key: 'cat', icon: '🐈', title: '标签', en: 'Tags', path: '/blog/tags', unit: '个', blurb: '猫把文章按标签分好了。' },
  { key: 'camper', icon: '🧑', title: '关于', en: 'About', path: '/blog/about', unit: '', blurb: '营地的主人。' },
  { key: 'crate', icon: '📦', title: '商品', en: 'Products', path: '/blog/products', unit: '件', blurb: '补给箱里的东西。' },
];

const NAV_LINKS: Array<{ label: string; path: string }> = [
  { label: '文章', path: '/blog/articles' },
  { label: '相册', path: '/blog/gallery' },
  { label: '关于', path: '/blog/about' },
];

/**
 * ⚠️ 必须先判 res.ok 再 json()：
 * 429/5xx 时 body 为空，直接 res.json() 会抛 → 服务端出错在 UI 上表现为静默空白。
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

function arr<T>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}

export default function CampHome() {
  const navigate = useNavigate();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<CampScene | null>(null);
  const markRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  /** 面板打开时收起跟随标签（否则会浮在面板上）。每帧只读，故用 ref。 */
  const markersOn = useRef(true);

  const [booting, setBooting] = useState(true);
  const [flat, setFlat] = useState(() => !webglAvailable());
  const [themeId, setThemeId] = useState(() => readCathiPref().theme);
  const [active, setActive] = useState<CampSpot | null>(null);
  const [hovered, setHovered] = useState<CampSpot | null>(null);

  const [siteTitle, setSiteTitle] = useState('');
  const [siteDesc, setSiteDesc] = useState('');
  const [posts, setPosts] = useState<PostItem[]>([]);
  const [diary, setDiary] = useState<DiaryItem[]>([]);
  const [albums, setAlbums] = useState<AlbumItem[]>([]);
  const [movies, setMovies] = useState<CollectionItem[]>([]);
  const [games, setGames] = useState<CollectionItem[]>([]);
  const [projects, setProjects] = useState<CollectionItem[]>([]);
  const [links, setLinks] = useState<CollectionItem[]>([]);
  const [products, setProducts] = useState<CollectionItem[]>([]);
  const [tags, setTags] = useState<TagItem[]>([]);
  const [dataLoading, setDataLoading] = useState(true);

  // ---------- 数据 ----------
  useEffect(() => {
    let alive = true;
    (async () => {
      const [cfg, p, d, al, mv, gm, pj, lk, pd, tg] = await Promise.all([
        getJSON<{ site?: { title?: string; description?: string } }>('/api/config'),
        // ⚠️ 后端 /api/posts 默认 page_size=10；面板只展示前 6 条，够用
        getJSON<{ posts?: unknown }>('/api/posts?page=1&page_size=6'),
        getJSON<{ entries?: unknown }>('/api/diary'),
        getJSON<{ albums?: unknown }>('/api/gallery/albums'),
        getJSON<{ items?: unknown }>('/api/movies'),
        getJSON<{ items?: unknown }>('/api/games'),
        getJSON<{ items?: unknown }>('/api/projects'),
        getJSON<{ items?: unknown }>('/api/links'),
        getJSON<{ items?: unknown }>('/api/products'),
        // ⚠️ 真实路由是 /api/tags/list（星系首页写的 /api/tags 是失效的）
        getJSON<{ tags?: unknown }>('/api/tags/list'),
      ]);
      if (!alive) return;
      setSiteTitle(cfg?.site?.title || '');
      setSiteDesc(cfg?.site?.description || '');
      setPosts(arr<PostItem>(p?.posts));
      setDiary(arr<DiaryItem>(d?.entries));
      setAlbums(arr<AlbumItem>(al?.albums));
      setMovies(arr<CollectionItem>(mv?.items));
      setGames(arr<CollectionItem>(gm?.items));
      setProjects(arr<CollectionItem>(pj?.items));
      setLinks(arr<CollectionItem>(lk?.items));
      setProducts(arr<CollectionItem>(pd?.items));
      setTags(arr<TagItem>(tg?.tags));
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
    const paintMarkers = (list: CampMarker[]) => {
      for (const m of list) {
        const el = markRefs.current[m.key];
        if (!el) continue;
        const on = m.visible && markersOn.current;
        el.style.transform = `translate3d(${m.x.toFixed(1)}px, ${m.y.toFixed(1)}px, 0)`;
        el.style.opacity = on ? '1' : '0';
        el.style.pointerEvents = on ? 'auto' : 'none';
      }
    };

    let scene: CampScene;
    try {
      scene = new CampScene(
        canvas,
        {
          onPick: (spot) => {
            if (spot) setActive(spot);
            else setActive(null);
          },
          onHover: (spot) => setHovered(spot),
          onMarkers: paintMarkers,
        },
        { reducedMotion: reduced, quality, theme: themeId }
      );
    } catch (err) {
      // ⚠️ WebGL 探测通过 ≠ 一定能拿到上下文。构造失败必须降级，否则整页白屏。
      console.error('[camp] 3D 场景初始化失败，降级为平面视图', err);
      setFlat(true);
      setBooting(false);
      return;
    }
    sceneRef.current = scene;

    const timer = window.setTimeout(() => setBooting(false), 380);
    return () => {
      window.clearTimeout(timer);
      scene.dispose();
      sceneRef.current = null;
    };
  }, [flat, themeId]);

  // 沉浸式页面：锁住 body 滚动，离开时还原
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  useEffect(() => {
    markersOn.current = !active;
  }, [active]);

  const pick = useCallback((key: CampSpot) => {
    sceneRef.current?.focusOn(key);
    setActive(key);
  }, []);

  const close = useCallback(() => {
    sceneRef.current?.clearFocus();
    setActive(null);
  }, []);

  const open = useCallback((path: string) => navigate(path), [navigate]);

  // 切到「档案版」风格并回到根首页（整页重载，确保根属性与 v4 作用域干净）
  const goClassic = useCallback(() => {
    writeBlogStyle('classic');
    window.location.assign('/');
  }, []);

  const persona = getBlogPersona(themeId);
  const themeInfo = CATHI_V4_THEMES.find((item) => item.id === themeId) || CATHI_V4_THEMES[0];
  const cycleTheme = useCallback(() => {
    sceneRef.current?.clearFocus();
    setActive(null);
    const index = CATHI_V4_THEMES.findIndex((item) => item.id === themeId);
    const next = CATHI_V4_THEMES[(index + 1) % CATHI_V4_THEMES.length].id;
    writeCathiPref({ theme: next });
    setThemeId(next);
  }, [themeId]);

  const activeDef = active ? SPOTS.find((s) => s.key === active) || null : null;
  const brand = siteTitle.replace(/博客|blog/gi, '').trim() || 'CAMP';

  return (
    <div className="cp-root" data-camp-persona={themeId}>
      {!flat && <canvas ref={canvasRef} className="cp-canvas" />}
      <div className="cp-vignette" />

      {/* ---------- 顶部导航 ---------- */}
      <header className="cp-nav">
        <button className="cp-brand" onClick={close}>
          <span className="cp-brand-mark" />
          <span className="cp-brand-text">{brand}</span>
        </button>
        <nav className="cp-menu">
          {NAV_LINKS.map((l) => (
            <button key={l.path} className="cp-menu-item" onClick={() => open(l.path)}>
              {l.label}
            </button>
          ))}
        </nav>
        <button className="cp-cta" onClick={goClassic}>
          档案版首页
        </button>
      </header>

      {/* ---------- 大标题 ---------- */}
      {!active && (
        <div className="cp-hero">
          <span className="cp-hero-ghost" aria-hidden="true">
            {persona.copy.heroGhost}
          </span>
          <p className="cp-eyebrow">{CAMP_EYEBROWS[themeId] || 'Planet Camp · 星球露营'}</p>
          <h1 className="cp-hero-title">
            在一颗小星球上
            <br />
            扎营，看星星
          </h1>
          <p className="cp-hero-sub">
            {siteDesc || '点营地里的物件 —— 帐篷、篝火、望远镜、露营车，都是博客的入口。'}
          </p>
        </div>
      )}

      {/* ---------- 跟随物件的标签（坐标每帧由 3D 场景回传） ---------- */}
      {!flat &&
        SPOTS.map((s) => (
          <button
            key={s.key}
            ref={(el) => {
              markRefs.current[s.key] = el;
            }}
            className={`cp-marker${hovered === s.key ? ' cp-marker--hot' : ''}`}
            onClick={() => pick(s.key)}
          >
            <span className="cp-marker-dot" />
            <span className="cp-marker-body">
              <b>{SPOT_LABELS[s.key].title}</b>
              <i>{SPOT_LABELS[s.key].hint}</i>
            </span>
          </button>
        ))}

      {/* ---------- 右下角工具 ---------- */}
      <div className="cp-tools">
        <button
          className="cp-btn cp-btn--theme"
          onClick={cycleTheme}
          aria-label={`切换主题，当前 ${themeInfo.name}`}
        >
          主题 · {themeInfo.name}
        </button>
        {!flat ? (
          <button className="cp-btn" onClick={() => setFlat(true)} title="切换到无需 WebGL 的平面视图">
            2D 视图
          </button>
        ) : (
          webglAvailable() && (
            <button className="cp-btn" onClick={() => setFlat(false)}>
              3D 视图
            </button>
          )
        )}
        <button className="cp-btn" onClick={goClassic}>
          档案版首页
        </button>
      </div>

      {!flat && !active && <div className="cp-hint">拖拽环视 · 滚轮远近 · 点营地里的物件</div>}

      {/* ---------- 聚焦面板 ---------- */}
      {!flat && activeDef && (
        <div className="cp-panel-wrap">
          <div className="cp-glass cp-panel">
            <div className="cp-panel-head">
              <div>
                <p className="cp-eyebrow">{activeDef.en}</p>
                <h2 className="cp-panel-title">
                  <span className="cp-panel-icon">{activeDef.icon}</span>
                  {activeDef.title}
                </h2>
                <p className="cp-panel-desc">{activeDef.blurb}</p>
              </div>
              <button className="cp-btn" onClick={close}>
                返回营地
              </button>
            </div>

            {dataLoading ? (
              <div className="cp-empty">
                <span className="cp-loading-dot" />
                正在读取营地数据…
              </div>
            ) : (
              <div className="cp-panel-body">{renderBody(activeDef.key)}</div>
            )}

            <div className="cp-panel-foot">
              <button className="cp-btn cp-btn--warm" onClick={() => open(activeDef.path)}>
                进入{activeDef.title}
              </button>
              {activeDef.key !== 'camper' && (
                <button className="cp-btn" onClick={() => open('/blog/search')}>
                  全站搜索
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ---------- 平面降级视图 ---------- */}
      {flat && (
        <div className="cp-flat">
          <div className="cp-flat-inner">
            <div className="cp-glass cp-flat-hero">
              <p className="cp-eyebrow">Planet Camp</p>
              <h2 className="cp-panel-title">星球露营 · 平面视图</h2>
              <p className="cp-panel-desc">
                当前设备未启用 3D 渲染，已切换为平面视图。内容与场景视图完全一致。
              </p>
              <div className="cp-grid">{SPOTS.map(renderSpotCard)}</div>
            </div>
          </div>
        </div>
      )}

      {/* ---------- 载入遮罩 ---------- */}
      {booting && !flat && (
        <div className="cp-boot">
          <div className="cp-boot-title">正在搭营地…</div>
          <div className="cp-boot-bar">
            <i />
          </div>
        </div>
      )}
    </div>
  );

  // ==================== 各模块面板内容 ====================

  function renderBody(key: CampSpot) {
    switch (key) {
      case 'tent':
        return posts.length === 0 ? (
          <div className="cp-empty">帐篷里还没有文章。</div>
        ) : (
          <div className="cp-list">
            {posts.slice(0, 6).map((p) => (
              <button
                key={p.slug}
                className="cp-row"
                onClick={() => open(p.url || `/blog/article/${p.slug}`)}
              >
                <span className="cp-row-main">
                  <span className="cp-row-title">{p.title}</span>
                  {p.excerpt && <span className="cp-row-desc">{p.excerpt}</span>}
                </span>
                <span className="cp-row-meta">{p.date}</span>
              </button>
            ))}
          </div>
        );

      case 'fire':
        return diary.length === 0 ? (
          <div className="cp-empty">篝火旁还没有日记。</div>
        ) : (
          <div className="cp-list">
            {diary.slice(0, 6).map((d) => (
              <button key={d.id} className="cp-row" onClick={() => open('/blog/diary')}>
                <span className="cp-row-main">
                  <span className="cp-row-title">{d.title || d.date}</span>
                  {d.content && <span className="cp-row-desc">{d.content}</span>}
                </span>
                <span className="cp-row-meta">
                  {d.mood ? `${d.mood} · ` : ''}
                  {d.date}
                </span>
              </button>
            ))}
          </div>
        );

      case 'telescope':
        return albums.length === 0 ? (
          <div className="cp-empty">望远镜里还看不到相册。</div>
        ) : (
          <div className="cp-grid">
            {albums.slice(0, 8).map((a) => (
              <button
                key={a.slug}
                className="cp-card"
                onClick={() => open('/blog/gallery')}
              >
                <span className="cp-card-icon">🖼️</span>
                <span className="cp-card-title">{a.name}</span>
                <span className="cp-card-count">
                  {a.image_count}
                  <span>张</span>
                </span>
              </button>
            ))}
          </div>
        );

      case 'van':
        return renderCollection(projects, '露营车还没拉来项目。');
      case 'screen':
        return renderCollection(movies, '幕布上还没放过片子。');
      case 'console':
        return renderCollection(games, '掌机里还没有游戏。');
      case 'dog':
        return renderCollection(links, '还没有邻居来串门。');
      case 'crate':
        return renderCollection(products, '补给箱还是空的。');

      case 'cat':
        return tags.length === 0 ? (
          <div className="cp-empty">还没有标签。</div>
        ) : (
          <div className="cp-tags">
            {tags.slice(0, 30).map((t) => (
              <button
                key={t.name}
                className="cp-tag"
                onClick={() => open(`/blog/tags/${encodeURIComponent(t.name)}`)}
              >
                #{t.name}
                <span>{t.count}</span>
              </button>
            ))}
          </div>
        );

      case 'camper':
        return (
          <div className="cp-about">
            <p className="cp-about-title">{siteTitle || '这个营地'}</p>
            <p className="cp-about-desc">{siteDesc || '记录生活，探索技术。'}</p>
            <div className="cp-stat-row">
              <span className="cp-stat">
                <b>{posts.length}</b>
                文章
              </span>
              <span className="cp-stat">
                <b>{diary.length}</b>
                日记
              </span>
              <span className="cp-stat">
                <b>{albums.length}</b>
                相册
              </span>
              <span className="cp-stat">
                <b>{tags.length}</b>
                标签
              </span>
            </div>
          </div>
        );

      default:
        return null;
    }
  }

  function renderCollection(items: CollectionItem[], emptyText: string) {
    if (items.length === 0) return <div className="cp-empty">{emptyText}</div>;
    return (
      <div className="cp-list">
        {items.slice(0, 6).map((it) => {
          const buyUrl = it.extra?.buy_url || it.url || '';
          const external = /^https?:/i.test(buyUrl);
          const price = it.extra?.price || '';
          return (
            <button
              key={it.id}
              className="cp-row cp-row--media"
              onClick={() => {
                if (external) window.open(buyUrl, '_blank', 'noopener,noreferrer');
                else open(SPOTS.find((s) => s.key === active)?.path || '/blog');
              }}
            >
              {it.cover ? (
                <img className="cp-row-cover" src={it.cover} alt="" loading="lazy" />
              ) : (
                <span className="cp-row-cover cp-row-cover--empty">📦</span>
              )}
              <span className="cp-row-main">
                <span className="cp-row-title">{it.title}</span>
                {it.description && <span className="cp-row-desc">{it.description}</span>}
              </span>
              <span className="cp-row-meta">{price || it.category || ''}</span>
            </button>
          );
        })}
      </div>
    );
  }

  function renderSpotCard(s: SpotDef) {
    const count = countOf(s.key);
    return (
      <button key={s.key} className="cp-card" onClick={() => open(s.path)}>
        <span className="cp-card-icon">{s.icon}</span>
        <span className="cp-card-title">{s.title}</span>
        <span className="cp-card-en">{s.en}</span>
        {count !== null && (
          <span className="cp-card-count">
            {count}
            <span>{s.unit}</span>
          </span>
        )}
      </button>
    );
  }

  function countOf(key: CampSpot): number | null {
    switch (key) {
      case 'tent':
        return posts.length;
      case 'fire':
        return diary.length;
      case 'telescope':
        return albums.length;
      case 'van':
        return projects.length;
      case 'screen':
        return movies.length;
      case 'console':
        return games.length;
      case 'dog':
        return links.length;
      case 'cat':
        return tags.length;
      case 'crate':
        return products.length;
      default:
        return null;
    }
  }
}
