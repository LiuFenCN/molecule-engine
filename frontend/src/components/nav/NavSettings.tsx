import { useState, useEffect, useLayoutEffect, useRef, type CSSProperties } from 'react';
import { X, Settings, Palette, Info, Download, Trash2, RotateCcw, Upload, Undo2, LayoutGrid, Heart, Mail, Users, MessageCircle, Database, Eraser, FileText, Activity, ExternalLink } from 'lucide-react';
import { useNavStore, WIDGET_IDS, BROWSER_DEFAULT_URL_RE } from '@/stores/navStore';
import { useShallow } from 'zustand/react/shallow';
import { useThemeColors } from '@/hooks/useTheme';
import { CATHI_THEMES, CATHI_THEME_MAP } from '@/theme/cathiThemes';
import { getCustomIcons, setCustomIcons, notifyChange, safeReadLS, openExternalUrl } from '@/lib/storage';
import { createNavSnapshot, listNavSnapshots, restoreNavSnapshot, deleteNavSnapshot, formatSnapshotTime } from '@/lib/navSnapshot';
import { isNavSelectOpen } from './NavSelect';
import { getSiteBoot } from '@/lib/site';

interface NavSettingsProps {
  open: boolean;
  onClose: () => void;
  onOpenWallpaper?: () => void;
}

function ImageIcon({ className }: { className?: string }) {
  return (
    <svg className={className} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="18" height="18" rx="2" ry="2"/>
      <circle cx="8.5" cy="8.5" r="1.5"/>
      <polyline points="21 15 16 10 5 21"/>
    </svg>
  );
}

function Toggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  const tc = useThemeColors();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className="relative h-6 w-11 shrink-0 rounded-full transition-colors duration-200"
      style={{ background: on ? tc.accent : tc.inputBorder }}
    >
      <span
        className="absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform duration-200"
        style={{ left: 2, transform: on ? 'translateX(20px)' : 'translateX(0)' }}
      />
    </button>
  );
}

/**
 * 通用滑杆 —— 在 NavSettings 的"区域大小"板块实时调整。
 * - value/onChange: 受控值 / 改变回调（直接写到 store，store 持久化到 localStorage）。
 * - min/max/step: 数值范围。
 * - formatValue: 显示当前值文本（默认 `${value}`）。
 * - 用户反馈："调整区域高度、图标大小、图标角的曲度应该是滑杆实时调整"。
 *   onChange 即时触发 store setter，store 立刻通知订阅者，所以图标大小和圆角
 *   拖动时实时变化，无需「应用」按钮。
 */
function Slider({
  label,
  value,
  min,
  max,
  step,
  onChange,
  formatValue,
  accent,
  fg,
  muted,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  formatValue?: (v: number) => string;
  accent: string;
  fg: string;
  muted: string;
}) {
  const pct = max === min ? 0 : ((value - min) / (max - min)) * 100;
  return (
    <div>
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-xs" style={{ color: fg }}>{label}</span>
        <span className="text-xs tabular-nums" style={{ color: muted }}>
          {formatValue ? formatValue(value) : value}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full appearance-none h-1.5 rounded-full outline-none"
        style={{
          background: `linear-gradient(to right, ${accent} 0%, ${accent} ${pct}%, rgba(255,255,255,0.18) ${pct}%, rgba(255,255,255,0.18) 100%)`,
        }}
      />
    </div>
  );
}

const MENU_ITEMS = [
  { id: 'general', icon: Settings, label: '常规设置' },
  { id: 'theme', icon: Palette, label: '主题外观' },
  { id: 'wallpaper', icon: ImageIcon, label: '壁纸设置' },
  { id: 'widgets', icon: LayoutGrid, label: '组件管理' },
  { id: 'linkcheck', icon: Activity, label: '连通检测' },
  { id: 'data', icon: Database, label: '数据管理' },
  { id: 'appreciate', icon: Heart, label: '赞赏支持' },
  { id: 'about', icon: Info, label: '关于我们' },
];

// 浮动小组件的中文名（与 Nav.tsx 的 WIDGETS 对应）
const WIDGET_LABELS: Record<string, string> = {
  calendar: '日历',
  translate: '快捷翻译',
  hotsearch: '实时热搜',
  todo: '待办事项',
  notepad: '记事本',
};

// 赞赏收款码（图片由后端从 public/navcathi/app 提供）
const PAY_CODES = [
  { key: 'alipay-qr', label: '支付宝收款码', desc: '扫码请我喝杯奶茶 ~', src: '/navcathi/app/alipay-qr.png' },
  { key: 'alipay-redpacket', label: '支付宝红包码', desc: '领红包也是支持我', src: '/navcathi/app/alipay-redpacket.jpg' },
  { key: 'wechat-pay', label: '微信收款码', desc: '微信扫一扫赞赏', src: '/navcathi/app/wechat-pay.png' },
];

function recordChange(action: string) {
  const history = safeReadLS<any[]>('nav_change_history', []);
  history.unshift({ time: new Date().toLocaleString('zh-CN'), action });
  if (history.length > 50) history.length = 50;
  localStorage.setItem('nav_change_history', JSON.stringify(history));
}

export function NavSettings({ open, onClose, onOpenWallpaper }: NavSettingsProps) {
  const [activeTab, setActiveTab] = useState('general');
  const {
    wallpaper, wallpaperType, setWallpaper, widgetToggles, setWidgetToggle,
    iconSize, setIconSize, iconRadius, setIconRadius, links, tabbar,
  } = useNavStore(useShallow((s) => ({
    wallpaper: s.wallpaper, wallpaperType: s.wallpaperType, setWallpaper: s.setWallpaper,
    widgetToggles: s.widgetToggles, setWidgetToggle: s.setWidgetToggle,
    iconSize: s.iconSize, setIconSize: s.setIconSize, iconRadius: s.iconRadius, setIconRadius: s.setIconRadius,
    links: s.links, tabbar: s.tabbar,
  })));
  const tc = useThemeColors();
  const navTheme = useNavStore((s) => s.navTheme);
  const setNavTheme = useNavStore((s) => s.setNavTheme);
  const [activeTheme, setActiveTheme] = useState(navTheme || 'liquidglass');
  const [clockStyle, setClockStyle] = useState(localStorage.getItem('nav_clock_style') || 'digital');
  // ★ 2026-10-06 文字颜色手动覆盖（用户反馈「这张壁纸用白色也可以啊，为啥判成黑色」）。
  //   自动判定基于亮度阈值，壁纸明暗临界时仍可能翻车，给一个显式开关兜底。
  //   'auto' = 按亮度自动；'light' = 强制浅色字；'dark' = 强制深色字。
  const [textColor, setTextColorState] = useState<'auto' | 'light' | 'dark'>(
    () => (localStorage.getItem('nav_text_color') as 'auto' | 'light' | 'dark') || 'auto'
  );
  // 默认启动模式（用户 2026-09-08 反馈：点时钟切简洁模式很好用，但要能设置默认是哪种）
  // 'widgets' = 多组件模式（默认）；'simple' = 简洁模式（仅时间 + 搜索框）
  const [defaultMode, setDefaultMode] = useState<'widgets' | 'simple'>(
    () => (localStorage.getItem('nav_default_minimal') === 'simple' ? 'simple' : 'widgets')
  );

  // ── 站点连通性检测（2026-09-08 新增）──────────────────────────────
  // 由服务端 /api/nav/check-links 批量探测（浏览器直连会被 CORS/混合内容拦，
  // 测出来的结果不可信）。忽略列表持久化在 nav_linkcheck_ignore。
  const [linkChecking, setLinkChecking] = useState(false);
  const [linkProgress, setLinkProgress] = useState({ done: 0, total: 0 });
  const [linkFailures, setLinkFailures] = useState<
    Array<{ id: string; name: string; url: string; status: number; error: string }>
  >([]);
  const [linkIgnored, setLinkIgnored] = useState<Set<string>>(
    () => new Set<string>(safeReadLS<any[]>('nav_linkcheck_ignore', []))
  );
  const [linkSelected, setLinkSelected] = useState<Set<string>>(new Set());
  const [linkCheckedTotal, setLinkCheckedTotal] = useState(0);
  // 全部检测结果（含可访问项），用于点击访问测试；失败项由它过滤得到
  const [linkAll, setLinkAll] = useState<
    Array<{ id: string; name: string; url: string; ok: boolean; status: number; error: string }>
  >([]);
  const [linkShowOk, setLinkShowOk] = useState(false);

  // 去重结果弹窗（独立 modal，列表展示全部重复项；用户 2026-09-03 反馈 alert 文本看不懂）
  // null = 关闭；{ empty: true } = 没发现重复；其它 = 实际结果
  const [dedupResult, setDedupResult] = useState<null | {
    merged: number;
    bookmarks?: number;
    folders?: number;
    reparents?: number;
    shared: Array<{ name: string; url: string }>;
    empty: boolean;
  }>(null);

  // ★ 2026-09-06：去重「执行前预览」弹窗（用户反馈：去重列表应在执行前列出，
  // 而不是执行后才列出）。null=关闭；非 null=待确认的完整执行计划。
  const [dedupPlan, setDedupPlan] = useState<null | {
    bookmarkDeletes: Array<{ id: string; name: string; url: string }>;
    folderDeletes: Array<{ id: string; name: string }>;
    reparents: Array<{ id: string; name: string; fromName: string; newPid: string; toName: string }>;
    skipReport: Array<{ name: string; url: string }>;
  }>(null);

  // ★ 2026-09-06 优化项：本地快照列表（导入/去重/清除数据前自动拍摄，可一键回滚）
  const [snapshots, setSnapshots] = useState<ReturnType<typeof listNavSnapshots>>([]);
  /** 右侧滚动区：切 tab 时回到顶部，避免继承上一个分类的滚动位置 */
  const bodyRef = useRef<HTMLDivElement>(null);

  // ★ 2026-11-13 二轮：用户要「就在左下角、离按钮别太远」。
  //   用齿轮按钮的真实 rect 算锚点，而不是写死 16/56：侧栏展开/收起、
  //   不同屏宽的 uiGap 都会挪动按钮，写死就会再次「离按钮很远」。
  const [anchor, setAnchor] = useState({ left: 80, bottom: 66 });
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const btn = document.querySelector<HTMLElement>('[data-nav-settings-btn]');
      if (!btn) return;
      const r = btn.getBoundingClientRect();
      setAnchor({
        left: Math.max(12, Math.round(r.left)),
        // 面板底边停在按钮上方 10px：按钮不被遮住，视觉上从按钮弹出
        bottom: Math.max(16, Math.round(window.innerHeight - r.top + 10)),
      });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setActiveTab('general');
    // 快照列表在每次打开设置时刷新（2026-09-06 优化项：本地快照回滚）
    setSnapshots(listNavSnapshots());
    setDedupResult(null);
    setDedupPlan(null);
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [open]);

  // ★ 2026-11-13 设置面板补 Esc 关闭。挂冒泡阶段：自定义下拉自己在 window
  //   捕获阶段先吃掉 Esc，天然不会「关下拉时连带关掉设置」；再加一道
  //   isNavSelectOpen() 兜底，避免将来下拉改监听方式后误关。
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (isNavSelectOpen()) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  // Parse Netscape Bookmark File Format HTML
  const parseBookmarksHtml = (html: string): {
    folders: { name: string; bookmarks: { name: string; url: string }[] }[];
  } => {
    const result: {
      folders: { name: string; bookmarks: { name: string; url: string }[] }[];
    } = { folders: [] };
    // 'Mozilla Firefox' / 'Firefox Nightly 资源' 是 Firefox 浏览器内置容器
    // （同步、用户配置等），与用户书签无关。
    // '书签工具栏' 是 Firefox 导出的聚合目录（汇总所有书签），
    // 与我们单独的导航数据冲突。用户 2026-09-05 反馈「直接排除」。
    const SKIP_FOLDERS = new Set([
      'Mozilla Firefox',
      'Firefox Nightly 资源',
      '书签工具栏',
      '收藏夹栏',
    ]);
    const seenFolders = new Set<string>();
    const MAX_DEPTH = 2; // Only parse top 2 levels (matches user's toolbar folders)
    const allLines = html.replace(/\r\n/g, '\n').split('\n');
    // Stack of {folder, depth} - depth is the dlDepth when this folder's H3 was seen
    const folderStack: { folder: { name: string; bookmarks: { name: string; url: string }[] }; depth: number }[] = [];
    let dlDepth = 0;
    // 无归属书签的兜底文件夹（延迟创建：只有确实遇到散落书签时才加入 result）。
    // ★ 2026-09-07 设计意图（用户重申）：外部导入的、不在任何文件夹里的散落书签
    //   统一收进「未分类」文件夹——不是铺到根级。首页根级只保留 base 默认散站
    //   （固定显示、不随文件夹翻页）。
    let uncategorized: { name: string; bookmarks: { name: string; url: string }[] } | null = null;

    for (const line of allLines) {
      const trimmed = line.trim();

      if (/^<DL[ >]/i.test(trimmed)) {
        dlDepth++;
        continue;
      }

      if (/^<\/DL>/i.test(trimmed)) {
        dlDepth--;
        // Only pop if this dlDepth matches the top folder's depth
        if (folderStack.length > 0 && folderStack[folderStack.length - 1].depth === dlDepth) {
          folderStack.pop();
        }
        continue;
      }

      const h3Match = trimmed.match(/<H3[^>]*>(.*?)<\/H3>/i);
      if (h3Match) {
        const name = h3Match[1].trim();
        if (!SKIP_FOLDERS.has(name) && !seenFolders.has(name) && dlDepth <= MAX_DEPTH) {
          seenFolders.add(name);
          const folder = { name, bookmarks: [] as { name: string; url: string }[] };
          result.folders.push(folder);
          folderStack.push({ folder, depth: dlDepth });
        }
        continue;
      }

      if (/\bHREF="/i.test(trimmed)) {
        const hrefMatch = trimmed.match(/HREF="([^"]*)"/i);
        const textMatch = trimmed.match(/>([^<]*)<\/A>/i);
        if (hrefMatch) {
          const url = hrefMatch[1];
          const name = textMatch ? textMatch[1].trim() : url;
          if (url && !url.startsWith('place:') && !url.startsWith('about:')) {
            // ★ 散落书签（Firefox 根目录下、或父级全被 SKIP_FOLDERS 排除）→
            // 统一归入「未分类」文件夹（2026-09-07 用户重申的设计意图）。
            if (!folderStack.some((f) => !SKIP_FOLDERS.has(f.folder.name))) {
              if (!uncategorized) {
                uncategorized = { name: '未分类', bookmarks: [] };
                result.folders.push(uncategorized);
              }
              if (!uncategorized.bookmarks.some(b => b.url === url)) {
                uncategorized.bookmarks.push({ name, url });
              }
              continue;
            }
            const folder = folderStack[folderStack.length - 1].folder;
            if (!folder.bookmarks.some(b => b.url === url)) {
              folder.bookmarks.push({ name, url });
            }
          }
        }
      }
    }

    result.folders = result.folders.filter(f => f.bookmarks.length > 0);
    return result;
  };

  // Reusable: apply a nav-config JSON import to localStorage (used by both
  // 导入导航配置 and the auto-detect fallback in 导入浏览器书签).
  const applyNavConfigImport = async (text: string, fileName: string) => {
    const cfg = JSON.parse(text);
    if (!cfg || typeof cfg !== 'object') throw new Error('文件格式不正确');
    // 批量写入前拍快照，可从 设置→数据管理 回滚（2026-09-06 优化项）
    createNavSnapshot(`导入配置 ${fileName}`);
    const baseIds = new Set(useNavStore.getState().links.map((l) => l.id));
    const customs: Record<string, any> = getCustomIcons();

    for (const l of (cfg.links || [])) {
      if (!l || !l.id) continue;
      const isNew = !baseIds.has(l.id);
      if (isNew) {
        customs[l.id] = {
          id: l.id, name: l.name, url: l.url, src: l.src,
          type: l.type || 'icon', pageGroup: l.pageGroup, pid: l.pid,
          sort: l.sort, custom: true,
        };
      } else {
        customs[l.id] = {
          ...(customs[l.id] || {}),
          ...(l.src ? { src: l.src } : {}),
          ...(l.name ? { name: l.name } : {}),
          ...(l.url ? { url: l.url } : {}),
        };
      }
    }
    if (cfg.custom_icons && typeof cfg.custom_icons === 'object') {
      for (const [id, val] of Object.entries(cfg.custom_icons)) {
        customs[id] = { ...(customs[id] || {}), ...(val as object) };
      }
    }
    localStorage.setItem('nav_custom_icons', JSON.stringify(customs));
    if (cfg.tabbar) localStorage.setItem('nav_tabbar', JSON.stringify(cfg.tabbar));
    if (cfg.icon_order) localStorage.setItem('nav_icon_order', JSON.stringify(cfg.icon_order));
    if (cfg.positions) localStorage.setItem('nav_positions', JSON.stringify(cfg.positions));

    notifyChange();
    await useNavStore.getState().loadData();
    alert('导入成功！');
    recordChange(`导入数据: ${fileName}`);
  };

  // Reusable: 将书签 HTML 解析出的 folders 转成嵌套 iconGroup 结构，
  // 写到与导出的 JSON 完全同一组 localStorage key 里。
  //
  // 旧设计（每个 HTML 文件夹 → 一个 pageGroup）会让左侧栏被几十个文件夹
  // 撑爆。新设计只创建 **一个** 顶层 pageGroup「📥 浏览器收藏」，
  // HTML 文件夹作为其中的 iconGroup（嵌套文件夹），书签挂到对应 iconGroup。
  // 左侧栏只多一个入口；右键「浏览器收藏」→ 新建/重命名/删除页面就能换页面。
  const applyBookmarksImport = async (
    parsed: {
      folders: { name: string; bookmarks: { name: string; url: string }[] }[];
    },
    fileName: string,
  ) => {
    // 批量写入前拍快照，可从 设置→数据管理 回滚（2026-09-06 优化项）
    createNavSnapshot(`导入书签 ${fileName}`);
    const customs: Record<string, any> = getCustomIcons();
    const existingLinks = useNavStore.getState().links;

    // 1) 顶层 pageGroup：永远复用后端定义的「首页」（id 233A57D8…，name=首页），
    //    绝不新建第二个顶层页。旧版导入的「📥 浏览器收藏」/「🏠 首页」会被
    //    navStore 的 migrateLegacyImportPages 一次性折叠进「首页」并删除，不会残留。
    const HOME_NAMES = ['首页', '🏠 首页', '📥 浏览器收藏'];
    let rootGroupId: string;
    let rootName = '首页';
    const existingRoot = existingLinks.find(
      (l) => l.type === 'pageGroup' && HOME_NAMES.includes(l.name)
    );
    if (existingRoot) {
      rootGroupId = existingRoot.id;
      rootName = existingRoot.name;
      // 旧名字对齐到「首页」，让默认页语义统一（仅一次性、不打扰用户）
      if (existingRoot.name !== '首页' && customs[rootGroupId]) {
        customs[rootGroupId] = { ...customs[rootGroupId], name: '首页' };
        rootName = '首页';
      }
    } else {
      // 仅当后端没有任何首页页时才新建（正常情况后端必有「首页」，此分支几乎不触发）
      rootGroupId = `group_home_${Date.now()}`;
      customs[rootGroupId] = {
        id: rootGroupId,
        name: '首页',
        type: 'pageGroup',
        sort: 0,
        custom: true,
      };
    }
    const sortOffset = existingLinks.length + 1;

    // 2) **查重的关键**：按 文件夹名（人类可见、不变）而非 folderId 索引已有书签。
    //    旧实现里 idSeed = `${folderId}::${url}`，folderId 每次导入都新生成，所以
    //    同一书签每次都被当成新条目。这里改为按文件夹名索引，断开对 folderId 的依赖。
    //
    //    索引结构：folderName(folderId) → Set<url>
    //             pageGroupRoot 中所有 iconGroup 的 folderName → 其子书签的 url 集合
    const existingUrlsByFolderName = new Map<string, Set<string>>();
    const folderNameToId = new Map<string, string>();
    // ★ 2026-09-06：先索引后端 base links 里的同名文件夹（例如已存在的「未分类」），
    //   让导入的书签挂到已有文件夹上，而不是再新建一个同名文件夹造成重复。
    for (const l of existingLinks) {
      if (l.type === 'iconGroup' && l.name && !folderNameToId.has(l.name)) {
        folderNameToId.set(l.name, l.id);
      }
    }
    for (const [id, c] of Object.entries(customs)) {
      const ci = c as any;
      if (!ci || ci.deleted) continue;
      if (ci.type === 'iconGroup' && ci.pageGroup === rootGroupId) {
        if (!folderNameToId.has(ci.name)) folderNameToId.set(ci.name, id);
      }
    }
    // ★ 2026-09-06：合并同名重复文件夹（用户反馈「怎么出现了两个未分类」）。
    // 历史：旧版导入/手建可能在 customs 里留下与 base 同名的文件夹（如第二个「未分类」），
    // base 的那条被 folderNameToId 选中复用，customs 的那条继续显示 → 屏幕上出现两个同名文件夹。
    // 修法：对本次导入涉及的每个文件夹名，保留 folderNameToId 选中的那一条（base 优先），
    // 其余同名 customs 文件夹：子项 pid 改挂到保留者 → 本体标 deleted → 清除其自由定位。
    {
      const importNames = new Set(parsed.folders.map((f) => f.name));
      const savedPosDup = safeReadLS<Record<string, any>>('nav_positions', {});
      let mergedFolders = 0;
      for (const name of importNames) {
        const keepId = folderNameToId.get(name);
        if (!keepId) continue;
        for (const [dupId, c] of Object.entries(customs)) {
          const ci = c as any;
          if (dupId === keepId || !ci || ci.deleted) continue;
          if (ci.type !== 'iconGroup' || ci.name !== name) continue;
          // 子项改挂到保留者（customs 里 pid 指向 dup 的都改）
          for (const [cid, cc] of Object.entries(customs)) {
            const cci = cc as any;
            if (cci && !cci.deleted && cci.pid === dupId) {
              customs[cid] = { ...cci, pid: keepId };
            }
          }
          customs[dupId] = { ...ci, deleted: true };
          delete savedPosDup[dupId];
          mergedFolders++;
        }
      }
      if (mergedFolders > 0) localStorage.setItem('nav_positions', JSON.stringify(savedPosDup));
    }
    // ★ 查重索引覆盖 base links 的书签：避免重新导入时把 base 里已有的书签
    //   （同文件夹名 + 同 url）再加一遍，制造新的重复副本。
    for (const l of existingLinks) {
      if (l.type !== 'icon' || !l.url || !l.pid) continue;
      const parent = existingLinks.find((x) => x.id === l.pid);
      if (!parent || parent.type !== 'iconGroup') continue;
      if (!existingUrlsByFolderName.has(parent.name)) {
        existingUrlsByFolderName.set(parent.name, new Set());
      }
      existingUrlsByFolderName.get(parent.name)!.add(l.url);
    }
    for (const [id, c] of Object.entries(customs)) {
      const ci = c as any;
      if (!ci || ci.deleted || ci.type !== 'icon' || ci.pageGroup !== rootGroupId || !ci.url) continue;
      const folderId = ci.pid;
      if (!folderId) continue;
      // 通过现有 iconGroup 的 folderId 反查其名（也可能该文件夹已经删了，那就跳过）
      let folderName: string | undefined;
      for (const [name, fid] of folderNameToId) if (fid === folderId) { folderName = name; break; }
      if (!folderName) continue;
      if (!existingUrlsByFolderName.has(folderName)) {
        existingUrlsByFolderName.set(folderName, new Set());
      }
      existingUrlsByFolderName.get(folderName)!.add(ci.url);
    }

    // ★ 2026-09-06：全局 URL 查重（用户反馈「重新导入数据时就应该检查重复项而跳过导入」）。
    // 旧逻辑只按「文件夹名+URL」查重——同一站点换个文件夹就会被再导一遍，
    // 随后去重又把它当重复删掉，表现为「导入→去重→好像丢了大量数据」。
    // 现在只要 URL 已存在于任何地方（base 或 customs，归一化后）就跳过，绝不制造副本。
    const normUrlImp = (u: string) => {
      let s = (u || '').trim().toLowerCase();
      s = s.replace(/^https?:\/\//i, '');
      s = s.replace(/\/+$/, '');
      return s;
    };
    const allExistingUrls = new Set<string>();
    for (const l of existingLinks) {
      if (l.type === 'icon' && l.url) allExistingUrls.add(normUrlImp(l.url));
    }
    for (const [, c] of Object.entries(customs)) {
      const ci = c as any;
      if (!ci || ci.deleted || ci.type !== 'icon' || !ci.url) continue;
      allExistingUrls.add(normUrlImp(ci.url));
    }
    // ★ 2026-09-07 dock 也算「已存在」——dock 里的 URL 导入时直接跳过
    // （用户：「dock栏也参与去重，优先保留dock栏的」）。
    const savedTabbarImp = (() => {
      try { return JSON.parse(localStorage.getItem('nav_tabbar') || 'null') || []; } catch { return []; }
    })();
    for (const t of savedTabbarImp) {
      if (t?.url) allExistingUrls.add(normUrlImp(t.url));
    }

    // （2026-09-07 回归设计意图：散落书签不再铺根级——parseBookmarksHtml 已把它们
    // 归入「未分类」文件夹，走下方通用 folder 循环；folderNameToId 会复用 base 的
    // 「未分类」，不会重复建。）

    let foldersAdded = 0;
    let bookmarksAdded = 0;
    let emptyFoldersSkipped = 0;

    for (const folder of parsed.folders) {
      // ★ 2026-09-08：先算出这个文件夹「真正会导入」的书签，再决定是否创建文件夹。
      // 旧实现先建文件夹、再逐条加书签——若书签全部命中查重（已存在）或属于浏览器
      // 出厂内置页，文件夹就被建成空壳，用户界面上多出一堆空文件夹。
      const seenInFolder = existingUrlsByFolderName.get(folder.name) || new Set<string>();
      const pending = folder.bookmarks.filter((b) => {
        if (BROWSER_DEFAULT_URL_RE.test(b.url)) return false;
        const ku = normUrlImp(b.url);
        if (!ku || allExistingUrls.has(ku)) return false;
        if (seenInFolder.has(b.url)) return false;
        return true;
      });

      let folderId = folderNameToId.get(folder.name);
      let renamedLocal = false;
      if (!folderId) {
        // 全新文件夹：没有任何新书签就整个跳过，绝不建空壳
        if (pending.length === 0) { emptyFoldersSkipped++; continue; }
        folderId = `fldr_bk_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        customs[folderId] = {
          id: folderId,
          name: folder.name,
          type: 'iconGroup',
          pageGroup: rootGroupId,
          pid: undefined,
          sort: sortOffset + foldersAdded,
          custom: true,
        };
        folderNameToId.set(folder.name, folderId);
        foldersAdded++;
        renamedLocal = true;
      }
      // 「未分类」作为普通文件夹走本循环：folderNameToId 会复用 base 的「未分类」，
      // 首次导入时若 base 没有（理论上现在必有）才新建。散落书签已由解析器归入其中。
      const existingUrls = existingUrlsByFolderName.get(folder.name) || new Set<string>();
      existingUrlsByFolderName.set(folder.name, existingUrls);

      for (const bookmark of pending) {
        // ★ 全局查重（归一化：http/https 等价、去末尾斜杠、忽略大小写）：
        // URL 已存在于任何地方就直接跳过——不管它在哪个文件夹。
        const ku = normUrlImp(bookmark.url);
        // 同文件夹内的旧查重（精确匹配）保留兜底
        if (existingUrls.has(bookmark.url)) continue;

        // 全新的书签 —— idSeed 用页面级 + 文件夹名 + URL 三元组，稳定且不依赖会变的 folderId
        const idSeed = `${rootGroupId}::${folder.name}::${bookmark.url}`;
        const idHash = Array.from(idSeed).reduce(
          (h, c) => ((h << 5) - h + c.charCodeAt(0)) | 0, 0
        );
        const iconId = `bk_${idHash.toString(36)}`;
        customs[iconId] = {
          id: iconId,
          name: bookmark.name,
          url: bookmark.url,
          // 不强制带 favicon —— 让 NavIcon 的 favicon 自动获取 + 字母头像兜底接管
          src: '',
          type: 'icon',
          pageGroup: rootGroupId,
          pid: folderId,
          sort: sortOffset + foldersAdded + bookmarksAdded,
          custom: true,
        };
        bookmarksAdded++;
        existingUrls.add(bookmark.url);
        allExistingUrls.add(ku);
      }
      void renamedLocal; // 占位，避免 TS 报 unused
    }

    localStorage.setItem('nav_custom_icons', JSON.stringify(customs));
    notifyChange();
    await useNavStore.getState().loadData();
    // 导入书签后自动把「🏠 首页」设为当前页面，避免用户看到「导入完了但站点还是空的」
    // 的感受（之前 currentGroup 还停留在旧页面，icons 渲染了但被当前页面过滤掉）。
    useNavStore.getState().setCurrentGroup(rootGroupId);
    const skipTip = emptyFoldersSkipped > 0 ? `，跳过 ${emptyFoldersSkipped} 个空文件夹` : '';
    const tip = foldersAdded || bookmarksAdded
      ? `导入成功！新增 ${foldersAdded} 个文件夹，${bookmarksAdded} 条书签${skipTip}，已整理到「${rootName}」页面`
      : `导入完成！没有新增内容（${parsed.folders.length} 个文件夹的书签都已存在，已自动跳过）`;
    alert(tip);
    recordChange(`导入数据: ${fileName}`);
  };

  // 统一导出：导出导航配置 JSON（含浏览器导入的文件夹）。
  const handleExport = () => {
    const state = useNavStore.getState();
    const links = state.links.map((l) => ({
      id: l.id,
      name: l.name,
      url: l.url,
      pid: l.pid,
      src: l.src,
      type: l.type,
      pageGroup: l.pageGroup,
      sort: l.sort,
    }));
    const data = {
      version: 1,
      type: 'nav-personal-config',
      exportedAt: new Date().toISOString(),
      note:
        '个人导航配置导出（含站点、文件夹、图标、排序、布局）。可在 设置 → 数据管理 → 导入 中恢复。',
      links,
      custom_icons: getCustomIcons(),
      tabbar: safeReadLS<any[]>('nav_tabbar', []),
      icon_order: safeReadLS<Record<string, any>>('nav_icon_order', {}),
      positions: safeReadLS<Record<string, any>>('nav_positions', {}),
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nav-config-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    recordChange('导出数据');
  };

  // 统一导入入口：自动识别 JSON（导出的导航配置）或 HTML（浏览器书签）。
  // 不管哪种来源，最终都落到同一组 localStorage key（nav_custom_icons/
  // nav_tabbar/nav_icon_order/nav_positions）——格式与导航配置一致。
  const handleImport = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.html,.htm,.json,application/json';
    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const trimmed = text.trimStart();
        // 以 `{` 或 `[` 开头即视为 JSON -> 导航配置导入
        if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
          await applyNavConfigImport(text, file.name);
          return;
        }
        // 否则按 Netscape 书签 HTML 解析，解析出的 folder+bookmark 转成
        // 标准 pageGroup/icon 写入，与导出的 JSON 字段完全一致。
        const parsed = parseBookmarksHtml(text);
        if (parsed.folders.length === 0) {
          alert('未找到有效的书签数据');
          return;
        }
        const totalBookmarks = parsed.folders.reduce((sum, f) => sum + f.bookmarks.length, 0);
        if (totalBookmarks === 0) {
          alert('书签文件中没有找到任何网址');
          return;
        }
        const uncFolder = parsed.folders.find((f) => f.name === '未分类');
        const uncTip = uncFolder ? `（其中 ${uncFolder.bookmarks.length} 个未归档书签将收入「未分类」文件夹）` : '';
        if (!confirm(`识别为浏览器书签：${parsed.folders.length} 个文件夹，共 ${totalBookmarks} 个书签${uncTip}。\n\n导入后将与导航配置使用同一份数据格式，可随时通过「导出数据」备份。\n\n确定要导入吗？`)) return;
        await applyBookmarksImport(parsed, file.name);
      } catch (err) {
        console.error('Import error:', err);
        alert('导入失败，请检查文件格式');
      }
    };
    input.click();
  };

  const handleResetTags = () => {
    if (confirm('确定要重置标签栏吗？')) {
      localStorage.removeItem('nav_tabbar');
      localStorage.removeItem('nav_custom_icons');
      recordChange('重置标签栏');
      setTimeout(() => window.dispatchEvent(new Event('custom-icons-changed')), 50);
    }
  };

  // 重复书签去重（用户 2026-09-03 反馈：设置面板没有去重按钮）。
  // 算法：
  //   1. 把后端 links 与 customs 合并成单一视图（customs 覆盖后端）。
  //      ⚠️ 必须包含 customs 独有的项（不在 apiLinks 中的导入书签）—— 否则
  //      用户导入的书签之间的重复根本看不到。
  //   2. 仅看 type==='icon' 且 url 非空。
  //   3. 同一 url 留最早出现的那条；其它记入「待删除」。
  //   4. 待删除项若是 customs 中的（可能覆盖了后端）→ 标记 deleted=true 写回。
  //   5. 若待删除项就是后端数据、未被 customs 覆盖 → 没法删后端（保持原状），给提示。
  //
  // 注意：normalize URL 时去掉末尾 / 和统一 https，屏蔽 foo.com 与 foo.com/ 之类的重复。
  // ★ 2026-09-06 重构：去重改为「先扫描出完整计划 → 预览弹窗列出全部动作 →
  // 用户确认后才执行」（用户反馈：去重列表应在执行之前列出）。扫描阶段是纯函数，
  // 不写任何数据。本次顺带修了两个正确性 bug：
  //   (a) 只对 http(s) URL 去重——排除 tab://addicon 等页面内置占位条目
  //       （4 个 pageGroup 各有一个「添加标签」，url 全是 tab://addicon，
  //       之前被当重复列出，用户困惑「页面自带的添加标签会有两个」）；
  //   (b) 文件夹 keeper 优先选 base/api 条目（稳定，且与加载期同名合并方向一致），
  //       避免把 base 子项重定向到 customs 文件夹、随后又被加载期合并再次改写。
  const scanDedupPlan = () => {
    const customs: Record<string, any> = getCustomIcons();
    const apiLinks = useNavStore.getState().links;
    const apiIds = new Set(apiLinks.map((l: any) => l.id));
    const customOnly: any[] = Object.entries(customs)
      .filter(([id, c]: [string, any]) => !c?.deleted && !apiIds.has(id))
      .map(([id, c]: [string, any]) => c as any);
    // 关键顺序：customs（含 customOnly + 覆盖 api 的项）排前面，**用户自己的书签优先保留**。
    // 后端 apiLinks 中与 customs 重复的项再被看到时，自然滑入 skipReport（无法替你删后端）。
    const customsCovered: any[] = apiLinks
      .filter((l: any) => customs[l.id])
      .map((l: any) => ({ ...l, ...customs[l.id] }));
    const customsFull: any[] = [...customsCovered, ...customOnly];
    const merged: any[] = [
      ...customsFull,
      ...apiLinks.filter((l: any) => !customs[l.id]),
    ];

    const norm = (u: string) => {
      if (!u) return '';
      let s = u.trim();
      s = s.replace(/^https?:\/\//i, 'http://');  // http=https 对齐
      s = s.replace(/\/+$/, '');                  // 去掉末尾斜杠
      return s.toLowerCase();
    };
    // ★ (a) 页面内置占位（tab://addicon）、place: 等内部 scheme 不参与去重
    const isWebUrl = (u: string) => /^https?:\/\//i.test(u.trim());

    const seenNormUrl = new Map<string, { id: string; source: 'api' | 'custom' }>();
    const toDeleteInCustom: string[] = [];
    const skipReport: Array<{ name: string; url: string }> = [];

    // ★ 2026-09-07 dock 最高优先（用户：「dock栏也参与去重，不过优先保留dock栏的。
    // 别的去重，也是优先保留已经存在的」）。
    // 先把 dock 条目播种进 seenNormUrl——之后 merged 循环里任何同 URL 条目
    // （customs 或 api）都会被当成重复处理，dock 版本永远保留。
    const savedTabbarDedup = (() => {
      try { return JSON.parse(localStorage.getItem('nav_tabbar') || 'null') || []; } catch { return []; }
    })();
    const dockIdSetDedup = new Set(savedTabbarDedup.map((t: any) => t.id));
    for (const t of savedTabbarDedup) {
      if (t?.url && isWebUrl(t.url)) {
        const key = norm(t.url);
        if (!seenNormUrl.has(key)) seenNormUrl.set(key, { id: t.id, source: customs[t.id] ? 'custom' : 'api' });
      }
    }

    // ★ 2026-09-03：扩展去重到文件夹（type==='iconGroup'）。
    //   同 pageGroup + 同 name 的 iconGroup 视为重复；keeper 优先 base 条目（★ b），
    //   其余标记 deleted（customs 可写回的），子项重指向 keeper。
    const folderGroups = new Map<string, any[]>();
    for (const l of merged) {
      if (l.type !== 'iconGroup' || !l.name || l.deleted) continue;
      const key = `${l.pageGroup || ''}::${norm(l.name)}`;
      if (!folderGroups.has(key)) folderGroups.set(key, []);
      folderGroups.get(key)!.push(l);
    }
    const folderDeletes: string[] = [];   // customs 中待标 deleted 的 iconGroup
    const folderReparents: Array<{ id: string; newPid: string; name: string; fromName: string }> = [];
    for (const members of folderGroups.values()) {
      if (members.length < 2) continue;
      // ★ (b) keeper：优先 base/api 条目；都没有才用 customs 条目（保持旧顺序）
      const keep = members.find((m) => apiIds.has(m.id)) || members[0];
      for (const l of members) {
        if (l.id === keep.id) continue;
        // 把被删文件夹的子项重指向保留的文件夹
        for (const child of merged) {
          if (!child.deleted && child.pid === l.id) {
            folderReparents.push({ id: child.id, newPid: keep.id, name: child.name, fromName: l.name });
          }
        }
        // customs 里能写回的（customs 覆盖了它或它只在 customs）就标 deleted
        if (customs[l.id]) {
          folderDeletes.push(l.id);
        } else if (apiIds.has(l.id)) {
          // 后端数据中存在的，没法用浏览器删 — 加进 skipReport
          skipReport.push({ name: `[文件夹] ${l.name}`, url: `(后端共享 · ${apiLinks.length} 项)` });
        }
      }
    }

    for (const l of merged) {
      if (l.type !== 'icon' || !l.url || !isWebUrl(l.url)) continue;
      // dock 本体永不进删除名单（它是 keeper 的载体）
      if (dockIdSetDedup.has(l.id)) continue;
      const key = norm(l.url);
      const seen = seenNormUrl.get(key);
      if (!seen) {
        seenNormUrl.set(key, { id: l.id, source: customs[l.id] ? 'custom' : 'api' });
        continue;
      }
      if (seen.id === l.id) continue; // dock 播种的就是自己
      // ★ 2026-09-06：保留优先级改为 base 优先。旧逻辑 customs 排在合并视图最前，
      //   先被当作 keeper → 导入的副本保留、base 原件进「无法删除」报告，用户观感
      //   就是「去重后站点变了/丢了」。现在：同 URL 冲突时保留 base 原件，
      //   删除 customs 副本（与导入的全局查重语义一致）。
      if (seen.source === 'custom' && apiIds.has(l.id) && !customs[l.id]) {
        toDeleteInCustom.push(seen.id);
        seenNormUrl.set(key, { id: l.id, source: 'api' });
        continue;
      }
      // 已存在同 url：处理这一条
      const isCustom = !!customs[l.id];
      if (isCustom) {
        toDeleteInCustom.push(l.id);
      } else {
        skipReport.push({ name: l.name, url: l.url });
      }
    }

    // 生成带名称的执行计划（供预览弹窗列出全部动作）
    const nameById = new Map<string, string>();
    for (const l of merged) nameById.set(l.id, l.name);
    return {
      bookmarkDeletes: toDeleteInCustom.map((id) => ({
        id,
        name: nameById.get(id) || customs[id]?.name || id,
        url: customs[id]?.url || '',
      })),
      folderDeletes: folderDeletes.map((id) => ({
        id,
        name: nameById.get(id) || customs[id]?.name || id,
      })),
      reparents: folderReparents.map((r) => ({
        ...r,
        toName: nameById.get(r.newPid) || r.newPid,
      })),
      skipReport,
    };
  };

  // ── 站点连通性检测 ────────────────────────────────────────────────
  // 收集待检测站点：图标（含文件夹内的）+ Dock 项，去重、跳过已忽略/已删除
  const collectLinkTargets = () => {
    const customs = getCustomIcons();
    const seen = new Set<string>();
    const out: Array<{ id: string; name: string; url: string }> = [];
    const push = (it: any) => {
      if (!it || !it.url || typeof it.url !== 'string') return;
      if (!/^https?:\/\//i.test(it.url)) return;
      if (!it.id || seen.has(it.id)) return;
      if (linkIgnored.has(it.id)) return;
      if (customs[it.id]?.deleted) return;
      seen.add(it.id);
      out.push({ id: it.id, name: it.name || it.url, url: it.url });
    };
    for (const l of links) push(l);
    for (const t of tabbar) push(t);
    return out;
  };

  const runLinkCheck = async () => {
    const targets = collectLinkTargets();
    if (targets.length === 0) {
      setLinkFailures([]);
      setLinkCheckedTotal(0);
      return;
    }
    setLinkChecking(true);
    setLinkSelected(new Set());
    setLinkFailures([]);
    setLinkProgress({ done: 0, total: targets.length });
    setLinkCheckedTotal(targets.length);

    const resultByUrl = new Map<string, { ok: boolean; status: number; error: string }>();
    // 前端分批（每批 100）上报进度；服务端内部再并发 24 探测
    const BATCH = 100;
    for (let i = 0; i < targets.length; i += BATCH) {
      const batch = targets.slice(i, i + BATCH);
      try {
        const res = await fetch('/api/nav/check-links', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ urls: batch.map((t) => t.url) }),
        });
        const json = await res.json();
        if (json && json.code === 1 && Array.isArray(json.data)) {
          for (const r of json.data) {
            resultByUrl.set(r.url, { ok: !!r.ok, status: r.status || 0, error: r.error || '' });
          }
        }
      } catch {
        /* 自己服务端都连不上：该批记为全部失败由下面 filter 兜底（无结果即失败） */
      }
      setLinkProgress({ done: Math.min(i + BATCH, targets.length), total: targets.length });
    }

    const all = targets.map((t) => {
      const r = resultByUrl.get(t.url);
      return r
        ? { ...t, ok: r.ok, status: r.status, error: r.error }
        : { ...t, ok: false, status: 0, error: '未返回检测结果' };
    });
    setLinkAll(all);
    setLinkFailures(all.filter((t) => !t.ok));
    setLinkChecking(false);
  };

  const toggleSelectAll = () => {
    if (linkSelected.size === linkFailures.length) setLinkSelected(new Set());
    else setLinkSelected(new Set(linkFailures.map((f) => f.id)));
  };

  // 忽略：写入 nav_linkcheck_ignore，后续检测不再包含这些站点
  const ignoreSelectedLinks = () => {
    const next = new Set([...linkIgnored, ...linkSelected]);
    setLinkIgnored(next);
    localStorage.setItem('nav_linkcheck_ignore', JSON.stringify([...next]));
    setLinkFailures((f) => f.filter((x) => !linkSelected.has(x.id)));
    setLinkSelected(new Set());
  };

  // 删除：与右键「删除」一致 —— 在 nav_custom_icons 里标 deleted，再广播刷新
  const deleteSelectedLinks = () => {
    const customs = getCustomIcons();
    for (const id of linkSelected) {
      customs[id] = { ...(customs[id] || { id }), deleted: true };
    }
    localStorage.setItem('nav_custom_icons', JSON.stringify(customs));
    // 已删除的站点没必要再占忽略列表
    const nextIgnored = new Set([...linkIgnored].filter((id) => !linkSelected.has(id)));
    setLinkIgnored(nextIgnored);
    localStorage.setItem('nav_linkcheck_ignore', JSON.stringify([...nextIgnored]));
    setLinkFailures((f) => f.filter((x) => !linkSelected.has(x.id)));
    setLinkSelected(new Set());
    setTimeout(() => window.dispatchEvent(new Event('custom-icons-changed')), 50);
  };

  // 入口：扫描 → 有计划就弹「执行前预览」弹窗；没有重复直接报空
  const handleDedupBookmarks = () => {
    const plan = scanDedupPlan();
    if (plan.bookmarkDeletes.length === 0 && plan.folderDeletes.length === 0 && plan.reparents.length === 0 && plan.skipReport.length === 0) {
      setDedupResult({ merged: 0, shared: [], empty: true });
      return;
    }
    setDedupPlan(plan);
  };

  // 真正执行（预览弹窗里点「确认执行」才走到这）
  const executeDedup = async () => {
    const plan = dedupPlan;
    if (!plan) return;
    // 批量写入前拍快照，可从 设置→数据管理 回滚（2026-09-06 优化项）
    createNavSnapshot('去重执行');
    const customs: Record<string, any> = getCustomIcons();
    const next = { ...customs };
    for (const b of plan.bookmarkDeletes) {
      next[b.id] = { ...(next[b.id] || {}), deleted: true };
    }
    for (const f of plan.folderDeletes) {
      next[f.id] = { ...(next[f.id] || {}), deleted: true };
    }
    for (const r of plan.reparents) {
      next[r.id] = { ...(next[r.id] || {}), pid: r.newPid };
    }
    localStorage.setItem('nav_custom_icons', JSON.stringify(next));
    recordChange(`去重：清理 ${plan.bookmarkDeletes.length} 个书签 / ${plan.folderDeletes.length} 个文件夹 / 重定 ${plan.reparents.length} 个子项`);
    notifyChange();
    setDedupPlan(null);
    await useNavStore.getState().loadData();
    setDedupResult({
      merged: plan.bookmarkDeletes.length + plan.folderDeletes.length + plan.reparents.length,
      bookmarks: plan.bookmarkDeletes.length,
      folders: plan.folderDeletes.length,
      reparents: plan.reparents.length,
      shared: plan.skipReport,
      empty: false,
    });
  };

  const handleClearLocalData = () => {
    if (confirm('确定要清除所有本地数据吗？这将重置壁纸、标签等设置。')) {
      // 清空前拍快照——清除错了还能回滚（2026-09-06 优化项）
      createNavSnapshot('清除本地数据前');
      localStorage.removeItem('nav_wallpaper');
      localStorage.removeItem('nav_wallpaper_type');
      localStorage.removeItem('nav_current_group');
      localStorage.removeItem('nav_custom_icons');
      localStorage.removeItem('nav_tabbar');
      localStorage.removeItem('nav_positions');
      localStorage.removeItem('nav_icon_order');
      setWallpaper('', 'image');
      recordChange('清除本地数据');
      alert('本地数据已清除');
      // 关键：通知页面重新加载数据，否则 UI 仍显示旧数据 → 表现为"清除无效"
      setTimeout(() => window.dispatchEvent(new Event('custom-icons-changed')), 50);
    }
  };

  // ★ 2026-09-06 恢复误删：清除 customs 中所有 deleted=true 的标记。
  // 适用：用户右键删了被 SKIP_FOLDERS 列为「排除」的聚合根（如「书签工具栏」），
  // 旧版递归删除会把真实收藏一起标 deleted。点此一键恢复。
  const handleRestoreDeleted = () => {
    const customs = getCustomIcons();
    let n = 0;
    for (const id of Object.keys(customs)) {
      if (customs[id] && customs[id].deleted) {
        delete customs[id].deleted;
        n++;
      }
    }
    localStorage.setItem('nav_custom_icons', JSON.stringify(customs));
    window.dispatchEvent(new Event('custom-icons-changed'));
    useNavStore.getState().loadData();
    alert(n > 0 ? `已恢复 ${n} 个被标记删除的项，请刷新页面` : '没有需要恢复的项');
  };

  // ★ 2026-09-06 优化项：本地快照回滚
  const handleRestoreSnapshot = (ts: number) => {
    const snap = snapshots.find((s) => s.ts === ts);
    if (!snap) return;
    if (!confirm(`恢复「${snap.label}」快照？\n当前的个性化数据（书签/布局/标签栏）会被快照内容覆盖。`)) return;
    // 恢复前先拍一份「恢复前」快照，恢复错了还能切回来
    createNavSnapshot('恢复快照前（自动）');
    if (restoreNavSnapshot(ts)) {
      alert('已恢复，页面即将刷新');
      setTimeout(() => location.reload(), 300);
    } else {
      alert('恢复失败，请重试');
    }
  };

  const handleDeleteSnapshot = (ts: number) => {
    deleteNavSnapshot(ts);
    setSnapshots(listNavSnapshots());
  };

  const handleThemeChange = (theme: string) => {
    setActiveTheme(theme);
    setNavTheme(theme); // store 持久化 + 同步 data-cathi-theme / data-theme / accent 变量

    // 同步 accent 变量（兼容任何使用 --theme-accent 的地方）
    const def = CATHI_THEME_MAP[theme];
    if (def && def.preview) {
      document.documentElement.style.setProperty('--theme-accent-1', def.preview[0]);
      document.documentElement.style.setProperty('--theme-accent-2', def.preview[1]);
    }

    recordChange(`切换主题: ${theme}`);
  };

  const handleClockStyleChange = (style: string) => {
    setClockStyle(style);
    localStorage.setItem('nav_clock_style', style);
    recordChange(`切换时钟样式: ${style}`);
  };

  // ★ 2026-10-06：切换后强制刷新页面。
  //   useThemeColors 依赖 zustand 的 wallpaperBrightness，而亮度值存在
  //   localStorage 里 —— 只写 localStorage 不会触发任何 React 重渲染，
  //   主题色要等下一次 store 变化才会重算（实测点按钮后界面毫无反应）。
  const setTextColor = (v: 'auto' | 'light' | 'dark') => {
    setTextColorState(v);
    localStorage.setItem('nav_text_color', v);
    recordChange(`文字颜色: ${v}`);
    setTimeout(() => window.location.reload(), 120);
  };

  return (
    // ★ 2026-11-13 二轮位置：桌面锚定左下角齿轮按钮（左边缘对齐按钮、
    //   底边停在按钮上方 10px），不再跑到屏幕中央；尺寸由 CSS 按视口夹取。
    //   移动端是全宽贴底抽屉，分类导航改 4×2 网格，不再横向裁切。
    <div
      data-nav-settings=""
      data-nav-modal=""
      className="lg-fade fixed inset-0"
      style={{
        zIndex: 900000,
        '--nav-settings-left': `${anchor.left}px`,
        '--nav-settings-bottom': `${anchor.bottom}px`,
      } as CSSProperties}
      onClick={onClose}
    >
      {/* 遮罩只压暗、不模糊背景（沿用「不要模糊背景」的反馈）；
          玻璃质感全部由 .lg-surface 面板本体承担 */}
      <div className="absolute inset-0" style={{ background: 'rgba(4, 6, 14, 0.50)' }} />
      <div
        className="lg-modal lg-surface nav-settings-panel flex flex-col overflow-hidden rounded-t-3xl sm:flex-row sm:rounded-[26px]"
        style={{
          // 比右键菜单/编辑弹窗略实：设置面板面积大，太透会让壁纸把长文本洗糊
          background: tc.isDark ? 'rgba(18, 20, 30, 0.82)' : 'rgba(248, 250, 255, 0.88)',
          border: `1px solid ${tc.glassBorder}`,
          boxShadow: tc.isDark
            ? '0 30px 90px rgba(0,0,0,0.55), 0 4px 18px rgba(0,0,0,0.30)'
            : '0 30px 90px rgba(20,28,50,0.25), 0 4px 18px rgba(20,28,50,0.12)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Menu：移动端 4 列 × 2 行（8 个分类全部可见，不再横向溢出），桌面竖排 */}
        <div className="lg-settings-nav grid w-full shrink-0 grid-cols-4 gap-1 px-2 py-2 sm:flex sm:w-[176px] sm:flex-col sm:gap-0 sm:px-0 sm:py-3"
          style={{ borderBottom: `1px solid ${tc.glassBorder}` }}>
          <div className="hidden sm:flex items-center gap-2 px-5 pb-3 pt-1 text-[11px] tracking-[0.16em]"
            style={{ color: tc.textMuted }}>
            <Settings className="h-3.5 w-3.5" /> 设置中心
          </div>
          {MENU_ITEMS.map((item) => (
            <button
              key={item.id}
              onClick={() => {
                setActiveTab(item.id);
                if (bodyRef.current) bodyRef.current.scrollTop = 0;
              }}
              className={`lg-settings-nav-item flex items-center justify-center gap-1.5 px-1 py-2 text-[11px] leading-tight whitespace-nowrap sm:mx-2 sm:justify-start sm:gap-2.5 sm:px-3 sm:py-2.5 sm:text-sm ${activeTab === item.id ? 'is-active' : ''}`}
              style={{ color: activeTab === item.id ? tc.textPrimary : tc.textSecondary }}
            >
              <item.icon className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />
              {item.label}
            </button>
          ))}
        </div>

        {/* Right content：标题栏固定 + 内容区独立滚动，滚动条也换成玻璃细条 */}
        <div className="flex min-w-0 flex-1 flex-col" style={{ color: tc.textPrimary }}>
          <div className="lg-settings-header flex shrink-0 items-center justify-between gap-3 px-4 py-3 sm:px-6 sm:py-3.5"
            style={{ borderBottom: `1px solid ${tc.glassBorder}` }}>
            <div className="flex items-center gap-2.5">
              <span className="lg-settings-dot" />
              <span className="text-sm font-semibold">{MENU_ITEMS.find((m) => m.id === activeTab)?.label || '设置'}</span>
            </div>
            <button type="button" onClick={onClose} aria-label="关闭设置" data-nav-settings-close=""
              className="lg-settings-close flex h-8 w-8 items-center justify-center rounded-full">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div ref={bodyRef} className="lg-settings-body lg-scroll min-w-0 flex-1 overflow-y-auto px-3.5 py-5 sm:px-6 sm:py-6">
          {/* 压紧间距：640px 固定高度内让 4 个区块全部落在首屏，
              避免「启动行为」标题被切成半截看着像溢出；数据类功能已归到「数据管理」。 */}
          {activeTab === 'general' && (
            <div className="space-y-3.5">
              <div>
                <h3 className="text-sm font-semibold mb-3" style={{ color: tc.textPrimary }}>时钟样式</h3>
                <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                  {[
                    { id: 'digital', name: '数字', desc: '大字体时分秒' },
                    { id: 'minimal', name: '极简', desc: '精简风格' },
                    { id: 'analog', name: '指针', desc: '模拟表盘' },
                  ].map((s) => (
                    <button
                      key={s.id}
                      onClick={() => handleClockStyleChange(s.id)}
                      className="rounded-lg p-2 text-center transition-all sm:p-3"
                      style={{
                        border: `2px solid ${clockStyle === s.id ? tc.accent : tc.glassBorder}`,
                        background: clockStyle === s.id ? `${tc.accent}20` : tc.inputBg,
                      }}
                    >
                      <div className="text-sm font-medium" style={{ color: tc.textPrimary }}>{s.name}</div>
                      <div className="mt-0.5 text-[10px] leading-tight sm:mt-1 sm:text-xs" style={{ color: tc.textMuted }}>{s.desc}</div>
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <h3 className="text-sm font-semibold mb-3" style={{ color: tc.textPrimary }}>文字与图标颜色</h3>
                <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                  {([
                    { id: 'auto', name: '自动', desc: '按壁纸亮度判断' },
                    { id: 'light', name: '浅色', desc: '白字，适合深壁纸' },
                    { id: 'dark', name: '深色', desc: '黑字，适合亮壁纸' },
                  ] as const).map((s) => (
                    <button
                      key={s.id}
                      onClick={() => setTextColor(s.id)}
                      className="rounded-lg p-2 text-center transition-all sm:p-3"
                      style={{
                        border: `2px solid ${textColor === s.id ? tc.accent : tc.glassBorder}`,
                        background: textColor === s.id ? `${tc.accent}20` : tc.inputBg,
                      }}
                    >
                      <div className="text-sm font-medium" style={{ color: tc.textPrimary }}>{s.name}</div>
                      <div className="mt-0.5 text-[10px] leading-tight sm:mt-1 sm:text-xs" style={{ color: tc.textMuted }}>{s.desc}</div>
                    </button>
                  ))}
                </div>
                <p className="text-[11px] mt-2" style={{ color: tc.textMuted }}>
                  自动模式按时钟所在区域的壁纸亮度自动切换深/浅色字。若某张壁纸判断不准，可在此手动指定。
                </p>
              </div>
              <div>
                <h3 className="text-sm font-semibold mb-3" style={{ color: tc.textPrimary }}>区域大小</h3>
                <div className="space-y-3 rounded-lg p-3" style={{ border: `1px solid ${tc.glassBorder}` }}>
                  <Slider
                    label="图标大小"
                    value={iconSize}
                    min={60}
                    max={120}
                    step={2}
                    onChange={setIconSize}
                    formatValue={(v) => `${v}px`}
                    accent={tc.accent}
                    fg={tc.textPrimary}
                    muted={tc.textMuted}
                  />
                  <Slider
                    label="图标圆角"
                    value={iconRadius}
                    min={0}
                    max={24}
                    step={1}
                    onChange={setIconRadius}
                    formatValue={(v) => `${v}px`}
                    accent={tc.accent}
                    fg={tc.textPrimary}
                    muted={tc.textMuted}
                  />
                </div>
              </div>
              {/* 默认启动模式（用户 2026-09-08 反馈）：管的是整页启动行为，不是某个组件，
                  2026-11-13 从「组件管理」归位到「常规设置」；点击时钟仍可临时切换（仅当前会话生效）。 */}
              <div>
                <h3 className="text-sm font-semibold mb-3" style={{ color: tc.textPrimary }}>启动行为</h3>
                <div className="flex items-center justify-between gap-3 rounded-lg px-3 py-3" style={{ border: `1px solid ${tc.glassBorder}` }}>
                  <div className="min-w-0">
                    <p className="text-sm" style={{ color: tc.textPrimary }}>默认启动模式</p>
                    <p className="text-[11px] mt-0.5 leading-relaxed" style={{ color: tc.textMuted }}>
                      新开页面时默认进入的模式；点击时钟可临时切换（仅当前会话生效）
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1 rounded-full p-1" style={{ background: tc.inputBg }}>
                    {([['widgets', '多组件'], ['simple', '简洁']] as const).map(([m, label]) => {
                      const active = defaultMode === m;
                      return (
                        <button
                          key={m}
                          onClick={() => { setDefaultMode(m); localStorage.setItem('nav_default_minimal', m); }}
                          className="rounded-full px-3 py-1.5 text-xs font-medium transition-all duration-200"
                          style={{
                            background: active ? tc.accent : 'transparent',
                            color: active ? '#fff' : tc.textSecondary,
                          }}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'theme' && (
            <div className="space-y-4">
              <h3 className="text-sm font-semibold mb-3" style={{ color: tc.textPrimary }}>主题外观</h3>
              <p className="text-xs mb-3" style={{ color: tc.textMuted }}>
                基于 cathi-ui 设计系统，三套皮肤：液态玻璃（默认 · 苹果磨砂）、动森（治愈系）、终末地（工业暗黑）。
              </p>
              <div className="grid grid-cols-3 gap-1.5 sm:gap-3">
                {CATHI_THEMES.map((theme) => {
                  const isActive = activeTheme === theme.id;
                  const isDefault = theme.id === 'liquidglass';
                  return (
                    <button
                      key={theme.id}
                      onClick={() => handleThemeChange(theme.id)}
                      className="relative rounded-lg p-2 text-center transition-all hover:scale-105 sm:p-4"
                      style={{
                        border: `2px solid ${isActive ? tc.accent : tc.glassBorder}`,
                        background: `linear-gradient(135deg, ${theme.preview[0]}20, ${theme.preview[1]}20)`,
                      }}
                    >
                      {isDefault && (
                        <span
                          className="absolute -top-2 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-full text-[10px] font-medium"
                          style={{ background: tc.accent, color: '#fff' }}
                        >
                          默认
                        </span>
                      )}
                      <div className="flex gap-1 justify-center mb-2">
                        {theme.preview.map((c, i) => (
                          <div key={i} className="w-4 h-4 rounded-full" style={{ background: c }} />
                        ))}
                      </div>
                      <div className="text-sm font-medium" style={{ color: tc.textPrimary }}>{theme.name}</div>
                      <div className="text-[10px] leading-tight sm:mt-0.5 sm:text-[11px]" style={{ color: tc.textMuted }}>{theme.desc}</div>
                    </button>
                  );
                })}
              </div>
              <div className="mt-4 rounded-lg p-3" style={{ border: `1px solid ${tc.glassBorder}` }}>
                <div className="text-xs mb-2" style={{ color: tc.textMuted }}>自定义主题</div>
                <div className="flex gap-2">
                  <input type="color" defaultValue="#667eea" className="w-8 h-8 rounded cursor-pointer border-0" />
                  <span className="text-xs self-center" style={{ color: tc.textSecondary }}>主色调</span>
                  <input type="color" defaultValue="#764ba2" className="w-8 h-8 rounded cursor-pointer border-0 ml-4" />
                  <span className="text-xs self-center" style={{ color: tc.textSecondary }}>辅助色</span>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'wallpaper' && (
            <div className="space-y-4">
              <h3 className="text-sm font-semibold mb-3" style={{ color: tc.textPrimary }}>壁纸设置</h3>
              {wallpaper ? (
                <div className="space-y-3">
                  <div className="rounded-lg overflow-hidden" style={{ height: 140, border: `1px solid ${tc.glassBorder}` }}>
                    {wallpaperType === 'gradient' ? (
                      <div className="h-full w-full" style={{ background: wallpaper }} />
                    ) : (
                      <img src={wallpaper} alt="" className="h-full w-full object-cover" />
                    )}
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => { setWallpaper('', 'image'); recordChange('恢复默认壁纸'); }} className="flex-1 rounded-lg px-3 py-2 text-sm text-red-400" style={{ border: `1px solid ${tc.glassBorder}` }}
                      onMouseEnter={(e) => e.currentTarget.style.background = tc.isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.03)'}
                      onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}>
                      恢复默认
                    </button>
                    <button onClick={() => { onClose(); setTimeout(() => onOpenWallpaper?.(), 100); }} className="flex-1 rounded-lg px-3 py-2 text-sm text-white" style={{ background: tc.accent }}>
                      更换壁纸
                    </button>
                  </div>
                </div>
              ) : (
                <div className="text-center py-8">
                  <p className="text-sm mb-3" style={{ color: tc.textMuted }}>未设置壁纸，使用默认渐变背景</p>
                  <button onClick={() => { onClose(); setTimeout(() => onOpenWallpaper?.(), 100); }} className="rounded-lg px-6 py-2 text-sm text-white" style={{ background: tc.accent }}>
                    去设置壁纸
                  </button>
                </div>
              )}
            </div>
          )}

          {activeTab === 'widgets' && (
            <div className="space-y-4">
              <h3 className="text-sm font-semibold mb-3" style={{ color: tc.textPrimary }}>小组件开关</h3>
              <p className="text-xs mb-3" style={{ color: tc.textMuted }}>
                关闭后对应组件不再显示。当所有组件关闭且界面没有任何站点时，将自动进入简洁模式（仅保留时间与搜索框）。
              </p>
              <div className="space-y-2">
                {WIDGET_IDS.map((id) => (
                  <div key={id} className="flex items-center justify-between rounded-lg px-3 py-3" style={{ border: `1px solid ${tc.glassBorder}` }}>
                    <span className="text-sm" style={{ color: tc.textPrimary }}>{WIDGET_LABELS[id]}</span>
                    <Toggle on={widgetToggles[id] !== false} onChange={(v) => setWidgetToggle(id, v)} />
                  </div>
                ))}
              </div>

            </div>
          )}

          {activeTab === 'linkcheck' && (
            <div className="space-y-4">
              <h3 className="text-sm font-semibold mb-1" style={{ color: tc.textPrimary }}>站点连通检测</h3>
              <p className="text-xs mb-3" style={{ color: tc.textMuted }}>
                批量探测所有站点的可访问性，列出打不开的站点，可逐个选择「忽略」（下次不再检测）或「删除」。
                检测由服务端发起（浏览器直连会被跨域策略拦截，结果不可信），站点较多时需要一点时间。
              </p>
              <div className="flex items-center gap-3">
                <button
                  onClick={runLinkCheck}
                  disabled={linkChecking}
                  className="rounded-lg px-4 py-2 text-sm font-medium text-white transition-opacity disabled:opacity-60"
                  style={{ background: tc.accent }}
                >
                  {linkChecking ? `检测中 ${linkProgress.done}/${linkProgress.total}` : '开始检测'}
                </button>
                <button
                  onClick={() => { setLinkIgnored(new Set()); localStorage.setItem('nav_linkcheck_ignore', '[]'); }}
                  className="rounded-lg px-3 py-2 text-sm transition-colors"
                  style={{ border: `1px solid ${tc.glassBorder}`, color: tc.textSecondary }}
                  disabled={linkChecking}
                >
                  清空忽略列表（{linkIgnored.size}）
                </button>
              </div>

              {linkCheckedTotal > 0 && !linkChecking && (
                <p className="text-xs" style={{ color: tc.textMuted }}>
                  已检测 {linkCheckedTotal} 个站点，
                  {linkFailures.length === 0
                    ? '全部可访问。'
                    : <span style={{ color: '#ef4444' }}> {linkFailures.length} 个无法访问。</span>}
                </p>
              )}

              {linkFailures.length > 0 && (
                <>
                  <div className="flex items-center justify-between rounded-lg px-3 py-2" style={{ background: tc.inputBg }}>
                    <button onClick={toggleSelectAll} className="text-xs font-medium" style={{ color: tc.accent }}>
                      {linkSelected.size === linkFailures.length ? '取消全选' : '全选'}
                    </button>
                    <span className="text-xs" style={{ color: tc.textMuted }}>已选 {linkSelected.size} / {linkFailures.length}</span>
                  </div>
                  <div className="space-y-1.5 max-h-[320px] overflow-y-auto pr-1">
                    {linkFailures.map((f) => {
                      const on = linkSelected.has(f.id);
                      return (
                        <div
                          key={f.id}
                          className="flex items-start gap-2.5 rounded-lg px-3 py-2.5"
                          style={{ border: `1px solid ${on ? tc.accent : tc.glassBorder}`, background: on ? tc.inputBg : 'transparent' }}
                        >
                          <input
                            type="checkbox"
                            checked={on}
                            onChange={() => {
                              const n = new Set(linkSelected);
                              if (on) n.delete(f.id); else n.add(f.id);
                              setLinkSelected(n);
                            }}
                            className="mt-0.5 shrink-0"
                            style={{ accentColor: tc.accent }}
                          />
                          <div
                            className="min-w-0 flex-1 cursor-pointer"
                            onClick={() => openExternalUrl(f.url)}
                            title="点击在新标签页打开此站点进行访问测试"
                          >
                            <div className="flex items-center gap-1">
                              <p className="text-sm truncate" style={{ color: tc.textPrimary }}>{f.name}</p>
                              <ExternalLink className="h-3 w-3 shrink-0" style={{ color: tc.textMuted }} />
                            </div>
                            <p className="text-[11px] truncate mt-0.5" style={{ color: tc.textMuted }}>{f.url}</p>
                            <p className="text-[10px] mt-1" style={{ color: '#ef4444' }}>
                              {f.status ? `HTTP ${f.status}` : '连接失败'}{f.error ? ` · ${f.error}` : ''}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={ignoreSelectedLinks}
                      disabled={!linkSelected.size}
                      className="flex-1 rounded-lg px-3 py-2 text-sm transition-opacity disabled:opacity-40"
                      style={{ border: `1px solid ${tc.glassBorder}`, color: tc.textSecondary }}
                    >
                      忽略选中（{linkSelected.size}）
                    </button>
                    <button
                      onClick={deleteSelectedLinks}
                      disabled={!linkSelected.size}
                      className="flex-1 rounded-lg px-3 py-2 text-sm font-medium text-white transition-opacity disabled:opacity-40"
                      style={{ background: '#ef4444' }}
                    >
                      删除选中（{linkSelected.size}）
                    </button>
                  </div>
                </>
              )}

              {/* 可访问站点折叠区：同样可点击访问测试 */}
              {linkAll.length > linkFailures.length && (
                <div className="space-y-2">
                  <button
                    onClick={() => setLinkShowOk(!linkShowOk)}
                    className="text-xs font-medium"
                    style={{ color: tc.accent }}
                  >
                    {linkShowOk ? '收起可访问站点' : `显示可访问站点（${linkAll.length - linkFailures.length}）`}
                  </button>
                  {linkShowOk && (
                    <div className="space-y-1.5 max-h-[220px] overflow-y-auto pr-1">
                      {linkAll.filter((t) => t.ok).map((t) => (
                        <div
                          key={t.id}
                          className="flex items-center gap-2 rounded-lg px-3 py-2 cursor-pointer"
                          style={{ border: `1px solid ${tc.glassBorder}` }}
                          onClick={() => openExternalUrl(t.url)}
                          title="点击在新标签页打开此站点进行访问测试"
                        >
                          <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: '#22c55e' }} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1">
                              <p className="text-sm truncate" style={{ color: tc.textPrimary }}>{t.name}</p>
                              <ExternalLink className="h-3 w-3 shrink-0" style={{ color: tc.textMuted }} />
                            </div>
                            <p className="text-[11px] truncate mt-0.5" style={{ color: tc.textMuted }}>{t.url}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {activeTab === 'data' && (
            <div className="space-y-5">
              <h3 className="text-sm font-semibold mb-1" style={{ color: tc.textPrimary }}>数据管理</h3>
              <p className="text-xs mb-3 leading-relaxed" style={{ color: tc.textMuted }}>
                导入、导出、去重、快照、重置与清理统一放在这里。危险操作执行前会二次确认，改动实时生效并写入操作日志。
              </p>

              {/* 备份与恢复 */}
              <div>
                <h4 className="lg-settings-group">备份与恢复</h4>
                <div className="space-y-2">
                  <button onClick={handleImport} className="flex w-full items-center gap-3 rounded-lg p-3 text-left transition-colors" style={{ border: `1px solid ${tc.glassBorder}` }}
                    onMouseEnter={(e) => e.currentTarget.style.background = tc.isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.03)'}
                    onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}>
                    <Upload className="h-5 w-5 shrink-0 text-green-400" />
                    <div className="min-w-0">
                      <div className="text-sm font-medium" style={{ color: tc.textPrimary }}>导入数据</div>
                      <div className="text-xs leading-relaxed" style={{ color: tc.textMuted }}>自动识别浏览器书签 HTML 或导出的 JSON 配置文件，书签自动转成文件夹结构</div>
                    </div>
                  </button>
                  <button onClick={handleExport} className="flex w-full items-center gap-3 rounded-lg p-3 text-left transition-colors" style={{ border: `1px solid ${tc.glassBorder}` }}
                    onMouseEnter={(e) => e.currentTarget.style.background = tc.isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.03)'}
                    onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}>
                    <Download className="h-5 w-5 shrink-0 text-purple-400" />
                    <div className="min-w-0">
                      <div className="text-sm font-medium" style={{ color: tc.textPrimary }}>导出数据</div>
                      <div className="text-xs leading-relaxed" style={{ color: tc.textMuted }}>导出全部个人配置为 JSON（含浏览器导入的文件夹、图标、排序、布局），可在「导入」中恢复</div>
                    </div>
                  </button>
                </div>

                {/* 本地快照回滚（数据只存本地，随浏览器存亡） */}
                <div className="mt-3 rounded-lg p-3" style={{ border: `1px solid ${tc.glassBorder}` }}>
                  <div className="flex items-center justify-between mb-2 gap-2">
                    <div className="text-sm font-medium" style={{ color: tc.textPrimary }}>本地快照（最多 5 份）</div>
                    <button
                      onClick={() => { createNavSnapshot('手动快照'); setSnapshots(listNavSnapshots()); }}
                      className="text-xs px-2 py-1 rounded-md transition-colors shrink-0"
                      style={{ border: `1px solid ${tc.glassBorder}`, color: tc.accent }}
                    >
                      + 立即快照
                    </button>
                  </div>
                  {snapshots.length === 0 ? (
                    <div className="text-xs" style={{ color: tc.textMuted }}>
                      暂无快照。导入书签、执行去重、清除数据、schema 迁移前都会自动拍摄一份。
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {snapshots.map((s) => (
                        <div key={s.ts} className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-xs" style={{ background: tc.isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)' }}>
                          <div className="min-w-0">
                            <span className="font-mono mr-2" style={{ color: tc.textMuted }}>{formatSnapshotTime(s.ts)}</span>
                            <span className="truncate" style={{ color: tc.textPrimary }}>{s.label}</span>
                          </div>
                          <div className="flex gap-1.5 shrink-0">
                            <button
                              onClick={() => handleRestoreSnapshot(s.ts)}
                              className="px-2 py-0.5 rounded-md"
                              style={{ border: `1px solid ${tc.glassBorder}`, color: tc.accent }}
                            >
                              恢复
                            </button>
                            <button
                              onClick={() => handleDeleteSnapshot(s.ts)}
                              className="px-2 py-0.5 rounded-md"
                              style={{ border: `1px solid ${tc.glassBorder}`, color: tc.textMuted }}
                            >
                              删除
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* 数据维护 */}
              <div>
                <h4 className="lg-settings-group">数据维护</h4>
                <div className="space-y-2">
                  <button onClick={handleDedupBookmarks} className="flex w-full items-center gap-3 rounded-lg p-3 text-left transition-colors" style={{ border: `1px solid ${tc.glassBorder}` }}
                    onMouseEnter={(e) => e.currentTarget.style.background = tc.isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.03)'}
                    onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}>
                    <Eraser className="h-5 w-5 shrink-0 text-sky-400" />
                    <div className="min-w-0">
                      <div className="text-sm font-medium" style={{ color: tc.textPrimary }}>重复书签去重</div>
                      <div className="text-xs leading-relaxed" style={{ color: tc.textMuted }}>按 url 归一化比较，同一地址只保留最早一条；执行前会列出全部待处理条目供确认</div>
                    </div>
                  </button>
                  <button onClick={handleResetTags} className="flex w-full items-center gap-3 rounded-lg p-3 text-left transition-colors" style={{ border: `1px solid ${tc.glassBorder}` }}
                    onMouseEnter={(e) => e.currentTarget.style.background = tc.isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.03)'}
                    onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}>
                    <RotateCcw className="h-5 w-5 shrink-0 text-orange-400" />
                    <div className="min-w-0">
                      <div className="text-sm font-medium" style={{ color: tc.textPrimary }}>重置标签栏</div>
                      <div className="text-xs leading-relaxed" style={{ color: tc.textMuted }}>恢复标签栏到默认状态</div>
                    </div>
                  </button>
                  <button onClick={handleRestoreDeleted} className="flex w-full items-center gap-3 rounded-lg p-3 text-left transition-colors" style={{ border: `1px solid ${tc.glassBorder}` }}
                    onMouseEnter={(e) => e.currentTarget.style.background = tc.isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.03)'}
                    onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}>
                    <Undo2 className="h-5 w-5 shrink-0 text-cyan-400" />
                    <div className="min-w-0">
                      <div className="text-sm font-medium" style={{ color: tc.textPrimary }}>恢复最近删除的收藏</div>
                      <div className="text-xs leading-relaxed" style={{ color: tc.textMuted }}>清除所有 deleted 标记，找回被误删的图标和文件夹</div>
                    </div>
                  </button>
                  <button onClick={handleClearLocalData} className="flex w-full items-center gap-3 rounded-lg p-3 text-left transition-colors" style={{ border: `1px solid ${tc.glassBorder}` }}
                    onMouseEnter={(e) => e.currentTarget.style.background = tc.isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.03)'}
                    onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}>
                    <Trash2 className="h-5 w-5 shrink-0 text-red-400" />
                    <div className="min-w-0">
                      <div className="text-sm font-medium" style={{ color: tc.textPrimary }}>清除本地数据</div>
                      <div className="text-xs leading-relaxed" style={{ color: tc.textMuted }}>清除壁纸、标签等所有本地缓存</div>
                    </div>
                  </button>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'appreciate' && (
            <div className="space-y-4">
              <h3 className="text-sm font-semibold mb-1" style={{ color: tc.textPrimary }}>赞赏支持</h3>
              <p className="text-xs mb-3" style={{ color: tc.textMuted }}>
                如果这个导航站对你有帮助，可以扫码请我喝杯奶茶 ~ 你的支持是我继续维护的动力。
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {PAY_CODES.map((code) => (
                  <div key={code.key} className="flex flex-col items-center rounded-xl p-3" style={{ border: `1px solid ${tc.glassBorder}`, background: tc.inputBg }}>
                    <div className="flex h-[180px] w-[180px] items-center justify-center overflow-hidden rounded-lg shrink-0" style={{ background: '#fff' }}>
                      <img
                        src={code.src}
                        alt={code.label}
                        className="h-full w-full object-contain p-2"
                        style={{ imageRendering: 'pixelated' }}
                        onError={(e) => {
                          (e.currentTarget as HTMLImageElement).style.display = 'none';
                          const box = (e.currentTarget.parentElement as HTMLElement);
                          box.innerHTML = '<div style="color:#999;font-size:12px;text-align:center;padding:8px">未找到二维码图片</div>';
                        }}
                      />
                    </div>
                    <div className="mt-2 text-sm font-medium text-center" style={{ color: tc.textPrimary }}>{code.label}</div>
                    <div className="text-[11px] mt-0.5 text-center" style={{ color: tc.textMuted }}>{code.desc}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'about' && (
            <div className="flex flex-col h-full text-sm overflow-y-auto" style={{ color: tc.textSecondary }}>
              <div className="flex flex-col items-center text-center pt-2">
                <div className="mb-3 text-2xl">🏷️</div>
                <p className="font-medium" style={{ color: tc.textPrimary }}>{getSiteBoot().title}</p>
                <p className="mt-1">版本: 2.0.0</p>
                <p className="mt-1">基于分子引擎构建</p>
                <p className="mt-4 text-xs" style={{ color: tc.textMuted }}>一个现代化的书签导航页面</p>
              </div>

              {/* 反馈渠道 */}
              <div className="mt-5 rounded-lg p-3 text-left" style={{ background: tc.inputBg, border: `1px solid ${tc.inputBorder}` }}>
                <p className="font-medium mb-2 flex items-center gap-1" style={{ color: tc.textPrimary }}>
                  <Mail className="w-3.5 h-3.5" /> 反馈渠道
                </p>
                <div className="space-y-1.5 text-xs">
                  <a
                    href="mailto:792818521@qq.com"
                    className="flex items-center gap-2 hover:opacity-80"
                    style={{ color: tc.textSecondary }}
                  >
                    <Mail className="w-3 h-3 shrink-0" />
                    <span>邮箱：</span>
                    <span style={{ color: tc.textPrimary }}>792818521@qq.com</span>
                  </a>
                  <div className="flex items-center gap-2" style={{ color: tc.textSecondary }}>
                    <Users className="w-3 h-3 shrink-0" />
                    <span>QQ 交流群：扫码加入（见下方二维码）</span>
                  </div>
                  <div className="flex items-center gap-2" style={{ color: tc.textSecondary }}>
                    <MessageCircle className="w-3 h-3 shrink-0" />
                    <span>微信公众号：扫码关注（见下方二维码）</span>
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <div className="flex flex-col items-center rounded-md p-3" style={{ background: '#fff' }}>
                    <img
                      src="/navcathi/about/qq_group.png"
                      alt="QQ交流群二维码"
                      className="h-44 w-44 object-contain"
                      style={{ imageRendering: 'pixelated' }}
                      onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
                    />
                    <div className="mt-2 text-[11px]" style={{ color: tc.textMuted }}>QQ 交流群</div>
                  </div>
                  <div className="flex flex-col items-center rounded-md p-3" style={{ background: '#fff' }}>
                    <img
                      src="/navcathi/about/wechat_official.jpeg"
                      alt="微信公众号二维码"
                      className="h-44 w-44 object-contain"
                      style={{ imageRendering: 'pixelated' }}
                      onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
                    />
                    <div className="mt-2 text-[11px]" style={{ color: tc.textMuted }}>微信公众号</div>
                  </div>
                </div>
              </div>

              <div className="mt-4 rounded-lg p-3 text-left text-xs" style={{ background: tc.inputBg, border: `1px solid ${tc.inputBorder}`, color: tc.textMuted }}>
                <p className="font-medium mb-1" style={{ color: tc.textSecondary }}>提示</p>
                <p>若右键菜单不生效，请检查浏览器插件：</p>
                <ul className="list-disc ml-4 mt-1 space-y-0.5">
                  <li>油猴脚本（如"解除复制限制"类脚本）</li>
                  <li>广告屏蔽插件</li>
                </ul>
                <p className="mt-1">临时禁用后刷新页面即可恢复。</p>
              </div>
            </div>
          )}
          </div>
        </div>
      </div>

      {/* ★ 2026-09-06 去重「执行前预览」弹窗：完整列出将要执行的每一项动作，
          用户确认后才真正执行（用户反馈：去重列表应在执行前列出） */}
      {dedupPlan && (
        <div
          className="flex items-center justify-center p-4"
          style={{ position: 'fixed', inset: 0, zIndex: 1000001 }}
          onClick={() => setDedupPlan(null)}
        >
          <div className="absolute inset-0" style={{ background: 'rgba(0,0,0,0.55)' }} />
          <div
            className="lg-modal lg-surface relative w-full max-w-[92vw] sm:w-[560px] rounded-2xl flex flex-col"
            style={{
              maxHeight: '85vh',
              background: tc.isDark ? 'rgba(22, 24, 34, 0.88)' : 'rgba(250, 251, 255, 0.92)',
              border: `1px solid ${tc.glassBorder}`,
              boxShadow: tc.shadowLg,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 shrink-0" style={{ borderBottom: `1px solid ${tc.glassBorder}` }}>
              <h3 className="text-base font-semibold" style={{ color: tc.textPrimary }}>
                去重预览 — 请确认后再执行
              </h3>
              <button onClick={() => setDedupPlan(null)} className="rounded-md p-1.5 transition-colors hover:opacity-70" aria-label="关闭">
                <X className="h-4 w-4" style={{ color: tc.textMuted }} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              <div className="rounded-lg p-3 text-sm" style={{ background: tc.inputBg, border: `1px solid ${tc.glassBorder}` }}>
                将执行：<b style={{ color: tc.accent }}>{dedupPlan.bookmarkDeletes.length}</b> 个重复书签删除
                {dedupPlan.folderDeletes.length ? `、${dedupPlan.folderDeletes.length} 个重复文件夹删除` : ''}
                {dedupPlan.reparents.length ? `、${dedupPlan.reparents.length} 个子项移入保留的文件夹` : ''}
                。确认前不会改动任何数据。
              </div>

              {dedupPlan.bookmarkDeletes.length > 0 && (
                <div>
                  <p className="text-xs mb-1.5 font-medium" style={{ color: tc.textSecondary }}>① 将删除的重复书签（{dedupPlan.bookmarkDeletes.length}）</p>
                  <div className="rounded-lg overflow-hidden" style={{ border: `1px solid ${tc.glassBorder}` }}>
                    <div className="max-h-[22vh] overflow-y-auto">
                      {dedupPlan.bookmarkDeletes.map((b, idx) => (
                        <div key={b.id} className="px-3 py-1.5 text-xs flex items-center gap-2" style={{ borderTop: idx === 0 ? 'none' : `1px solid ${tc.glassBorder}` }}>
                          <span className="truncate" style={{ color: tc.textPrimary, maxWidth: '40%' }}>{b.name}</span>
                          <span className="truncate" style={{ color: tc.textMuted }}>{b.url}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {dedupPlan.folderDeletes.length > 0 && (
                <div>
                  <p className="text-xs mb-1.5 font-medium" style={{ color: tc.textSecondary }}>② 将删除的重复文件夹（{dedupPlan.folderDeletes.length}，子项会移入保留的同名文件夹）</p>
                  <div className="rounded-lg overflow-hidden" style={{ border: `1px solid ${tc.glassBorder}` }}>
                    <div className="max-h-[16vh] overflow-y-auto">
                      {dedupPlan.folderDeletes.map((f, idx) => (
                        <div key={f.id} className="px-3 py-1.5 text-xs" style={{ borderTop: idx === 0 ? 'none' : `1px solid ${tc.glassBorder}`, color: tc.textPrimary }}>
                          📁 {f.name}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {dedupPlan.reparents.length > 0 && (
                <div>
                  <p className="text-xs mb-1.5 font-medium" style={{ color: tc.textSecondary }}>③ 将移动的子项（{dedupPlan.reparents.length}）</p>
                  <div className="rounded-lg overflow-hidden" style={{ border: `1px solid ${tc.glassBorder}` }}>
                    <div className="max-h-[16vh] overflow-y-auto">
                      {dedupPlan.reparents.map((r, idx) => (
                        <div key={r.id + r.newPid} className="px-3 py-1.5 text-xs truncate" style={{ borderTop: idx === 0 ? 'none' : `1px solid ${tc.glassBorder}`, color: tc.textPrimary }}>
                          {r.name}：{r.fromName} → {r.toName}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {dedupPlan.skipReport.length > 0 && (
                <div>
                  <p className="text-xs mb-1.5 font-medium" style={{ color: '#ef4444' }}>④ 后端共享数据中的重复（{dedupPlan.skipReport.length}，本地无法删除，仅提示）</p>
                  <div className="rounded-lg overflow-hidden" style={{ border: `1px solid ${tc.glassBorder}` }}>
                    <div className="max-h-[16vh] overflow-y-auto">
                      {dedupPlan.skipReport.map((s, idx) => (
                        <div key={idx} className="px-3 py-1.5 text-xs flex items-center gap-2" style={{ borderTop: idx === 0 ? 'none' : `1px solid ${tc.glassBorder}` }}>
                          <span className="truncate" style={{ color: tc.textPrimary, maxWidth: '40%' }}>{s.name}</span>
                          <span className="truncate" style={{ color: tc.textMuted }}>{s.url}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                  <p className="text-xs mt-1.5" style={{ color: tc.textMuted }}>
                    这些重复保存在服务器文件里（所有访客共用），需要管理员编辑 <code style={{ background: tc.inputBg, padding: '0 4px', borderRadius: 3 }}>public/navcathi/index/all.json</code> 清理。
                  </p>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-3 px-5 py-4 shrink-0" style={{ borderTop: `1px solid ${tc.glassBorder}` }}>
              <button
                onClick={() => setDedupPlan(null)}
                className="rounded-lg px-4 py-2 text-sm transition-colors"
                style={{ border: `1px solid ${tc.glassBorder}`, color: tc.textSecondary }}
              >
                取消
              </button>
              <button
                onClick={executeDedup}
                className="rounded-lg px-4 py-2 text-sm font-medium text-white transition-colors"
                style={{ background: '#ef4444' }}
              >
                确认执行
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 去重结果弹窗（独立 modal；用户 2026-09-03 反馈 alert 文本看不懂，要求做成列表） */}
      {dedupResult && (
        <div
          className="flex items-center justify-center p-4"
          style={{ position: 'fixed', inset: 0, zIndex: 1000000 }}
          onClick={() => setDedupResult(null)}
        >
          <div className="absolute inset-0" style={{ background: 'rgba(0,0,0,0.55)' }} />
          <div
            className="lg-modal lg-surface relative w-full max-w-[92vw] sm:w-[560px] rounded-2xl flex flex-col"
            style={{
              maxHeight: '85vh',
              background: tc.isDark ? 'rgba(22, 24, 34, 0.88)' : 'rgba(250, 251, 255, 0.92)',
              border: `1px solid ${tc.glassBorder}`,
              boxShadow: tc.shadowLg,
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* 标题栏 */}
            <div className="flex items-center justify-between px-5 py-4 shrink-0" style={{ borderBottom: `1px solid ${tc.glassBorder}` }}>
              <h3 className="text-base font-semibold" style={{ color: tc.textPrimary }}>
                {dedupResult.empty ? '✨ 没有发现重复的书签' : '去重结果'}
              </h3>
              <button
                onClick={() => setDedupResult(null)}
                className="rounded-md p-1.5 transition-colors hover:opacity-70"
                aria-label="关闭"
              >
                <X className="h-4 w-4" style={{ color: tc.textMuted }} />
              </button>
            </div>

            {/* 摘要区（可滚动） */}
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              {dedupResult.empty ? (
                <p className="text-sm" style={{ color: tc.textSecondary }}>
                  所有书签 URL 已检查过（按 http/https + 末尾斜杠 归一化后），未发现重复。
                </p>
              ) : (
                <>
                  <div className="rounded-lg p-3 text-sm" style={{ background: tc.inputBg, border: `1px solid ${tc.glassBorder}` }}>
                    <p style={{ color: tc.textPrimary }}>
                      本次已合并 <b style={{ color: tc.accent }}>{dedupResult.merged}</b> 项重复
                      {dedupResult.bookmarks ? `（${dedupResult.bookmarks} 个书签` : ''}{dedupResult.folders ? `、${dedupResult.folders} 个文件夹` : ''}{dedupResult.reparents ? `、${dedupResult.reparents} 个子项重指向` : ''}{dedupResult.bookmarks || dedupResult.folders || dedupResult.reparents ? '）' : ''}。
                    </p>
                    {dedupResult.shared.length > 0 && (
                      <p className="mt-2" style={{ color: tc.textPrimary }}>
                        还有 <b style={{ color: '#ef4444' }}>{dedupResult.shared.length}</b> 条重复只存在于「后端共享数据」里。
                      </p>
                    )}
                  </div>

                  {dedupResult.shared.length > 0 && (
                    <div>
                      <p className="text-xs mb-2 leading-relaxed" style={{ color: tc.textMuted }}>
                        <b>什么是「后端共享数据」？</b><br />
                        这些书签保存在服务器文件 <code style={{ background: tc.inputBg, padding: '0 4px', borderRadius: 3 }}>public/navcathi/index/all.json</code> 里。
                        所有访问这个导航站的用户读的都是这份数据，相当于「公共书库」。<br />
                        浏览器没有权限改它——必须由你（或管理员）用编辑器打开那个文件、删掉重复的条目后保存。
                      </p>

                      <div
                        className="rounded-lg overflow-hidden"
                        style={{ border: `1px solid ${tc.glassBorder}` }}
                      >
                        <div className="px-3 py-2 text-xs font-medium" style={{ background: tc.inputBg, color: tc.textSecondary }}>
                          重复项清单（共 {dedupResult.shared.length} 条，可滚动 ↓）
                        </div>
                        <div className="max-h-[40vh] overflow-y-auto">
                          {dedupResult.shared.map((item, idx) => (
                            <div
                              key={idx}
                              className="px-3 py-2 text-xs flex items-start gap-2"
                              style={{
                                borderTop: idx === 0 ? 'none' : `1px solid ${tc.glassBorder}`,
                                color: tc.textPrimary,
                              }}
                            >
                              <span
                                className="shrink-0 tabular-nums font-mono"
                                style={{ color: tc.textMuted, minWidth: '2.5em', textAlign: 'right' }}
                              >
                                {idx + 1}.
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="font-medium truncate" title={item.name}>{item.name}</div>
                                <div
                                  className="truncate mt-0.5"
                                  style={{ color: tc.textMuted, fontSize: '11px' }}
                                  title={item.url}
                                >
                                  {item.url}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* 底部按钮 */}
            <div className="px-5 py-3 flex justify-end shrink-0" style={{ borderTop: `1px solid ${tc.glassBorder}` }}>
              <button
                onClick={() => setDedupResult(null)}
                className="rounded-md px-4 py-1.5 text-sm font-medium transition-all hover:opacity-90"
                style={{ background: tc.accent, color: '#fff' }}
              >
                {dedupResult.empty ? '好的' : '知道了'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
