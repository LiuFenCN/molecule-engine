import { create } from 'zustand';
import { migrateNavSchema } from '@/lib/navSchema';

export interface NavItem {
  id: string;
  name: string;
  name_en?: string;
  url?: string;
  src?: string;
  type: 'icon' | 'component' | 'iconGroup' | 'pageGroup';
  component?: string;
  size?: string;
  sort?: number;
  pageGroup?: string;
  pid?: string;
  bgColor?: string;
}

export type DockPosition = 'bottom' | 'top' | 'left' | 'right';

export interface ElemPosition {
  x: number; // percentage of viewport width
  y: number; // percentage of viewport height
}

export type ThemeMode = 'light' | 'dark' | 'auto';

// 可独立开关的浮动小组件 id（与 Nav.tsx 的 WIDGETS 对应）
export type WidgetId = 'calendar' | 'translate' | 'hotsearch' | 'todo' | 'notepad';

export const WIDGET_IDS: WidgetId[] = ['calendar', 'translate', 'hotsearch', 'todo', 'notepad'];

export interface NavState {
  links: NavItem[];
  tabbar: NavItem[];
  site: Record<string, unknown>;
  config: Record<string, unknown>;
  wallpaper: string;
  wallpaperType: 'image' | 'gradient' | 'effect' | 'video';
  wallpaperBrightness: number; // 0=dark, 1=bright
  currentGroup: string;
  editMode: boolean;
  searchQuery: string;
  searchHistory: string[];
  loaded: boolean;
  positions: Record<string, ElemPosition>;
  dockPosition: DockPosition;
  themeMode: ThemeMode;
  // cathi 主题皮肤（默认/动森/终末地/液态玻璃），独立于 light/dark 模式
  navTheme: string;
  widgetToggles: Record<string, boolean>;
  // 站点区最大高度（px）。0 = 不限制（默认），>0 时站点区域用 max-height 限高并滚动。
  siteHeight: number;
  // 单个站点图标尺寸（px），默认 80，范围 60~120。
  iconSize: number;
  // 单个站点图标圆角（px），默认 16（rounded-2xl），范围 0~24。
  iconRadius: number;

  loadData: () => Promise<void>;
  setWallpaper: (
    url: string,
    type: 'image' | 'gradient' | 'effect' | 'video',
    /** ★ 2026-10-06 图床原地址。`url` 现在可能是本站代理地址（浏览器连不上
     *  i.pixiv.re），而亮度检测在服务端回源，必须拿原始 URL。 */
    origin?: string,
  ) => void;
  setWallpaperBrightness: (brightness: number) => void;
  setCurrentGroup: (id: string) => void;
  setSiteHeight: (px: number) => void;
  setIconSize: (px: number) => void;
  setIconRadius: (px: number) => void;
  toggleEditMode: () => void;
  setSearchQuery: (q: string) => void;
  addSearchHistory: (query: string) => void;
  clearSearchHistory: () => void;
  deleteIcon: (id: string) => void;
  moveToGroup: (id: string, groupId: string) => void;
  getGroupIcons: () => NavItem[];
  getTabbarItems: () => NavItem[];
  setPosition: (id: string, pos: ElemPosition) => void;
  setDockPosition: (pos: DockPosition) => void;
  reorderIcons: (dragId: string, dropId: string) => void;
  setThemeMode: (mode: ThemeMode) => void;
  setNavTheme: (theme: string) => void;
  setWidgetToggle: (id: string, value: boolean) => void;
}

// Positions only set after user drags in edit mode
function loadPositions(): Record<string, ElemPosition> {
  try {
    const saved = localStorage.getItem('nav_positions');
    if (saved) return JSON.parse(saved);
  } catch {}
  return {};
}

// localStorage 读取 + JSON.parse 的安全封装（2026-10-05 新增）。
// 背景：平板端出现过「页面渲染出来了但 spinner 一直转」的死锁。除了 loadData
// 缺 finally 兜底，另一个诱因是某条 localStorage 记录被写坏（导入中途被打断、
// 刷新时写入截断），裸 JSON.parse 抛异常后整条加载链中断。
// 这里统一兜住：解析失败回退默认值并清掉脏数据，让下次刷新能恢复正常。
function safeParseLS<T>(key: string, fallback: T): T {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(key);
  } catch {
    return fallback;
  }
  if (!raw) return fallback;
  try {
    const v = JSON.parse(raw);
    return (v ?? fallback) as T;
  } catch {
    try { localStorage.removeItem(key); } catch { /* ignore */ }
    console.warn(`[navStore] ${key} 数据损坏，已重置为默认值`);
    return fallback;
  }
}

function savePositions(positions: Record<string, ElemPosition>) {
  localStorage.setItem('nav_positions', JSON.stringify(positions));
}

function loadWidgetToggles(): Record<string, boolean> {
  const defaults: Record<string, boolean> = {
    calendar: true,
    translate: true,
    hotsearch: true,
    todo: true,
    notepad: true,
  };
  try {
    const saved = localStorage.getItem('nav_widget_toggles');
    if (saved) return { ...defaults, ...JSON.parse(saved) };
  } catch {}
  return defaults;
}

function loadSiteHeight(): number {
  // ⚠️ 2026-08-05 用户要求移除「站区高度设置」。
  // 之前拖动过 slider 会在 localStorage 残留非 0 的 nav_site_height，
  // 导致站点区容器带 overflow-y:auto，滚轮被容器吃掉而无法切站点页。
  // 这里永远返回 0（不再读 localStorage），并在 loadData 里清理残留值。
  return 0;
}

function loadIconSize(): number {
  const n = parseInt(localStorage.getItem('nav_icon_size') || '80', 10);
  return Number.isFinite(n) && n >= 60 && n <= 120 ? n : 80;
}

function loadIconRadius(): number {
  const n = parseInt(localStorage.getItem('nav_icon_radius') || '16', 10);
  return Number.isFinite(n) && n >= 0 && n <= 24 ? n : 16;
}

/**
 * ★ 2026-09-06：浏览器出厂内置书签 URL 黑名单（用户 2026-09-06 反馈：
 * 「获取帮助/定制 Firefox/参与进来/关于我们/Mozilla 开发者网络/Planet Mozilla/
 * Fedora Magazine…这部分站点排除，不导入」）。
 * 这些是 Firefox 自带的默认书签，对导航毫无价值：
 * - 导入时（NavSettings.applyBookmarksImport）直接跳过；
 * - 已导入的（customs 里 type=icon 且 url 命中），加载时自动标 deleted 清理。
 * 只作用于 customs（导入数据），base 数据不受影响。
 */
export const BROWSER_DEFAULT_URL_RE =
  /mozilla\.(?:org|com|net)|bugzilla\.mozilla|fedoramagazine\.org/i;

/**
 * ★ 2026-11-08：彻底清除 free.中国（free.xn--fiqs8s / free.中国）跳转站。
 *
 * 背景（用户反馈）：点导航站里的站点会被跳到 free.中国 的「安全警告页」。
 * 根因是数据里 84 条链接是 `https://free.中国/go/?url=<base64>` 的跳转包裹，
 * Dock 里还有一条 pansou.free.中国 子域。
 *
 * 服务端数据（public/navcathi/index/all.json）已清洗过一遍，但**老用户浏览器
 * localStorage**（nav_custom_icons / nav_tabbar）里仍存着旧值，只改数据文件
 * 对他们无效。所以加载时再兜一层：能解包的解出真实地址，解不出的直接丢弃。
 */
const FREE_CHINA_RE = /free\.(?:xn--fiqs8s|中国)/i;

function isFreeChinaUrl(url?: string | null): boolean {
  return !!url && FREE_CHINA_RE.test(String(url));
}

/** 解开 `https://free.中国/go/?url=<base64>`，失败返回空串（调用方丢弃该条） */
function decodeFreeWrapper(url: string): string {
  try {
    const m = /[?&]url=([^&]+)/.exec(url);
    if (!m) return '';
    let b64 = decodeURIComponent(m[1]).replace(/-/g, '+').replace(/_/g, '/');
    b64 += '='.repeat((4 - (b64.length % 4)) % 4);
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const out = new TextDecoder().decode(bytes);
    return /^https?:\/\//i.test(out) ? out : '';
  } catch {
    return '';
  }
}

/**
 * ★ 2026-09-06：加载时合并「customs 独有 + 与 base 同名同页」的重复文件夹。
 *
 * 背景（用户反馈「怎么出现了两个未分类」）：历史导入/迁移可能在 localStorage 里
 * 留下与 base 数据同名的 iconGroup（如第二个「未分类」）。导入时的同名合并只在
 * 重新导入时触发，用户只刷新不导入就永远看到两个。
 *
 * 规则：customs 里 type=iconGroup、未删除、根级(!pid)、且 base 同一 pageGroup 下
 * 存在同名的 → 子项 pid 改挂到 base 文件夹 → 本体标 deleted → 清除其自由定位。
 * base 文件夹是权威数据源，保留；children 一律不丢。
 * 幂等：合并过的即标 deleted，下次加载直接跳过。
 */
function mergeDuplicateFoldersOnLoad(
  customs: Record<string, any>,
  apiLinks: NavItem[],
): void {
  try {
    // base 同名文件夹索引：key = `${pageGroup}::${name}`（取首个）
    const baseFolders = new Map<string, string>();
    for (const l of apiLinks) {
      if (l.type === 'iconGroup' && l.name) {
        const key = `${l.pageGroup || ''}::${l.name}`;
        if (!baseFolders.has(key)) baseFolders.set(key, (l as any).id);
      }
    }
    if (baseFolders.size === 0) return; // 后端不可用时跳过，不误删
    const savedPos = JSON.parse(localStorage.getItem('nav_positions') || '{}');
    let changed = false;
    for (const [id, c] of Object.entries(customs)) {
      const ci = c as any;
      if (!ci || ci.deleted || ci.type !== 'iconGroup') continue;
      if (apiLinks.some((l: NavItem) => (l as any).id === id)) continue; // base 自身不动
      if (ci.pid) continue; // 只合并根级重复，嵌套的重名文件夹不动
      const keepId = baseFolders.get(`${ci.pageGroup || ''}::${ci.name}`);
      if (!keepId) continue;
      // 子项改挂到 base 文件夹（customs 里 pid 指向重复者的全部改）
      for (const [cid, cc] of Object.entries(customs)) {
        const cci = cc as any;
        if (cci && !cci.deleted && cci.pid === id) {
          customs[cid] = { ...cci, pid: keepId };
          changed = true;
        }
      }
      customs[id] = { ...ci, deleted: true };
      delete savedPos[id];
      changed = true;
    }
    if (changed) {
      localStorage.setItem('nav_custom_icons', JSON.stringify(customs));
      localStorage.setItem('nav_positions', JSON.stringify(savedPos));
    }
  } catch {
    // 合并失败不阻断加载
  }
}

/**
 * 一次性迁移：旧版浏览器书签导入会把「每个 HTML 文件夹」写成一个顶层 pageGroup，
 * 导致左栏被几十个页面撑爆。新版导入已改为「只建一个🏠首页 + iconGroup 嵌套」。
 *
 * 这里把遗留的顶层垃圾 pageGroup 重挂回「首页」下：
 *   - 垃圾页 → 转为首页下的 iconGroup（嵌套文件夹，沿用同名去重）
 *   - 其下图标/子文件夹 → 重定父到首页下的该 iconGroup
 *   - 删除原垃圾 pageGroup
 * 左栏因此只剩后端定义的顶层页（首页 / AI / 工具 / 学习），书签全部保留在首页里。
 *
 * 通过 localStorage 标志位 `nav_migrated_legacy_pages_v2` 保证只跑一次，
 * 不干扰用户后续自己新建的顶层页面。迁移失败也不影响正常加载。
 *
 * @returns 规范化后的「首页」id（用于把当前页重置到首页）
 */
function migrateLegacyImportPages(
  customs: Record<string, any>,
  apiLinks: NavItem[],
): string | undefined {
  const MIG_FLAG = 'nav_migrated_legacy_pages_v2';
  if (localStorage.getItem(MIG_FLAG)) return undefined;
  try {
    // 后端顶层 pageGroup 的 id 集合 = 合法顶层页（首页 / AI / 工具 / 学习）
    const backendTopIds = new Set(
      apiLinks.filter((l) => l.type === 'pageGroup' && !l.pid).map((l) => l.id),
    );
    // 规范化「首页」id：优先后端，其次 localStorage 里名为🏠首页/首页的自定义页
    let homeId = apiLinks.find(
      (l) => l.type === 'pageGroup' && (l.name === '🏠 首页' || l.name === '首页'),
    )?.id;
    if (!homeId) {
      const h = Object.values(customs).find(
        (c: any) => c && c.type === 'pageGroup' && (c.name === '🏠 首页' || c.name === '首页'),
      ) as any;
      homeId = h?.id;
    }
    if (!homeId) {
      localStorage.setItem(MIG_FLAG, '1');
      return undefined;
    }

    const entries = Object.entries(customs);
    // 遗留垃圾页：顶层 pageGroup，且不是首页、也不是后端合法顶层页
    const junk = entries.filter(([id, c]) => {
      const ci = c as any;
      return ci && ci.type === 'pageGroup' && !ci.pid && id !== homeId && !backendTopIds.has(id);
    });
    if (junk.length === 0) {
      localStorage.setItem(MIG_FLAG, '1');
      return homeId;
    }

    // 首页下已有的 iconGroup（按名去重，避免重复建）
    const homeIG: Record<string, string> = {};
    for (const [id, c] of entries) {
      const ci = c as any;
      if (ci && ci.type === 'iconGroup' && ci.pageGroup === homeId && !ci.deleted) {
        homeIG[ci.name] = id;
      }
    }
    let sortBase = entries.length;
    // 首页副本的名字（旧版导入产生的重复顶层页）：这类页直接平铺进真正的首页，
    // 不再生成嵌套的「🏠 首页」文件夹，避免首页里出现一个同名怪文件夹。
    const HOME_DUP_NAMES = new Set(['🏠 首页', '📥 浏览器收藏']);
    for (const [jid, jc] of junk) {
      const name = (jc as any).name;
      const isHomeDup = HOME_DUP_NAMES.has(name);
      let igId: string | undefined;
      if (!isHomeDup) {
        igId = homeIG[name];
        if (!igId) {
          igId = `fldr_mig_${jid}`;
          customs[igId] = {
            id: igId,
            name,
            type: 'iconGroup',
            pageGroup: homeId,
            pid: undefined,
            sort: sortBase++,
            custom: true,
          };
          homeIG[name] = igId;
        }
      }
      // 重定父该垃圾页下的图标与子文件夹
      for (const [cid, cc] of entries) {
        const cci = cc as any;
        if (!cci) continue;
        if (cci.pageGroup === jid || cci.pid === jid) {
          // 首页副本：仅断开"指向该垃圾页本身"的 pid，保留指向其子文件夹的 pid（维持嵌套）；
          // 其它垃圾页：子项统一挂到新建的 iconGroup (igId) 下。
          const newPid = isHomeDup ? (cci.pid === jid ? undefined : cci.pid) : igId;
          customs[cid] = { ...cci, pageGroup: homeId, pid: newPid };
        }
      }
      delete customs[jid];
    }
    localStorage.setItem('nav_custom_icons', JSON.stringify(customs));
    localStorage.setItem(MIG_FLAG, '1');
    return homeId;
  } catch {
    // 迁移失败绝不能阻断正常加载
    try {
      localStorage.setItem(MIG_FLAG, '1');
    } catch {
      /* ignore */
    }
    return undefined;
  }
}

export const useNavStore = create<NavState>((set, get) => ({
  links: [],
  tabbar: [],
  site: {},
  config: {},
  wallpaper: localStorage.getItem('nav_wallpaper') || '',
  wallpaperType: (localStorage.getItem('nav_wallpaper_type') as 'image' | 'gradient') || 'image',
  wallpaperBrightness: parseFloat(localStorage.getItem('nav_wallpaper_brightness') || '0.5'),
  currentGroup: localStorage.getItem('nav_current_group') || '',
  editMode: false,
  searchQuery: '',
  searchHistory: JSON.parse(localStorage.getItem('nav_search_history') || '[]'),
  loaded: false,
  positions: loadPositions(),
  dockPosition: (localStorage.getItem('nav_dock_position') as DockPosition) || 'bottom',
  themeMode: (localStorage.getItem('nav_theme_mode') as ThemeMode) || 'auto',
  navTheme: localStorage.getItem('nav_theme') || 'liquidglass',
  widgetToggles: loadWidgetToggles(),
  siteHeight: loadSiteHeight(),
  iconSize: loadIconSize(),
  iconRadius: loadIconRadius(),

  // ★ 全函数兜底（2026-10-05）：无论中间哪一步抛异常，都必须把 loaded 置 true。
  // 平板端曾出现「页面渲染出来了但spinner 一直转」的死锁，根因就是本函数中段
  // 抛出异常 → 末尾那行 set({loaded:true}) 根本执行不到。加载态的收尾必须由
  // finally 保证，不能顺带写在函数末尾。
  loadData: async () => {
    try {
      // ★ schema 版本化迁移（2026-09-06）：历史损坏数据的兜底清洗 + 未来形态升级的通道。
      // 内部自带「迁移前自动拍快照」，失败不阻断加载。
      migrateNavSchema();
      // 清理站区高度残留（用户已移除该功能，旧值会干扰滚轮切页）
      try {
        if (localStorage.getItem('nav_site_height')) localStorage.removeItem('nav_site_height');
      } catch { /* ignore */ }
      // 健壮性：本地导入的数据（存于 localStorage 的 nav_custom_icons）必须「始终」
      // 进入 links，即使后端 /index/all 不可用（宕机 / 404 / 返回 SPA fallback HTML）。
      // 旧逻辑只在 fetch 成功且 json.code===1 时才合并 customs；一旦 /index/all 返回
      // 非 JSON（如后端旧进程未注册该路由），catch 分支不会合并 → 导入后 links 仍为空，
      // 表现为「只能看到简洁模式 / 看不到站点」。现在改为：try 拉后端做数据补充，
      // 无论成功失败，统一在后面把 localStorage 的 customs 合并进 links。
      let apiLinks: NavItem[] = [];
      let apiTabbar: NavItem[] = [];
      let site: Record<string, unknown> = {};
      let config: Record<string, unknown> = {};
      // ★ 2026-11-08：服务端「已下线名单」（data.removed_ids）。
      //   必须带到客户端做二次剔除，否则删了等于没删 —— 见下方 customs 段注释。
      let removedIds: string[] = [];
      try {
        const res = await fetch('/index/all');
        // 后端可能返回 HTML（SPA fallback）而非 JSON，先读文本再安全解析，避免
        // res.json() 在 HTML 上抛错导致整条 load 失败。
        const text = await res.text();
        let json: any = null;
        try { json = JSON.parse(text); } catch { /* 非 JSON，忽略，走本地数据 */ }
        if (json && json.code === 1 && json.data) {
          apiLinks = (json.data.link || []) as NavItem[];
          apiTabbar = (json.data.tabbar || []).map((t: NavItem) => ({ ...t }));
          site = json.data.site || {};
          config = json.data.config || {};
          if (Array.isArray(json.data.removed_ids)) {
            removedIds = json.data.removed_ids.filter((x: unknown) => typeof x === 'string');
          }
        }
      } catch (e) {
        console.warn('[Nav] /index/all 不可用，仅使用本地导入数据：', e);
      }
      const removedSet = new Set(removedIds);

      // 始终合并 localStorage 自定义数据（导入的站点 / 文件夹 / 页面都在这）
      const customs: Record<string, any> = safeParseLS<Record<string, any>>('nav_custom_icons', {});
      // ★ 2026-11-08「后台删了、页面还在」根治。
      //   触发链：customs 除「用户新建」外，还存着用户对**服务端条目**的覆盖
      //   （拖进文件夹写 pid、改名写 name、批量移动写 pageGroup…都会落一条 cs[id]）。
      //   服务端把某个站点删掉后，这条覆盖就成了「孤儿」，而下面
      //   `customItems.filter(c => !apiLinks.some(...))` 的分支会把它当成自定义
      //   站点重新追加回 links —— 于是删除在界面上永远不生效。
      //   两道防线：
      //     ① removedIds：后端下线的 id，本地覆盖一并清除并落盘；
      //     ② 孤儿清理：icon 类条目若既不在 apiLinks、自身又没有 url，说明它只是
      //        一条覆盖残留（真正新建的站点必有 url），直接丢弃。
      {
        const aliveIds = new Set<string>();
        for (const l of apiLinks) aliveIds.add((l as any).id);
        let dirty = false;
        for (const k of Object.keys(customs)) {
          const c = customs[k];
          if (removedSet.has(k) || removedSet.has(String(c?.id ?? ''))) {
            delete customs[k];
            dirty = true;
            continue;
          }
          if (c && typeof c === 'object' && c.type === 'icon' && !c.url && !aliveIds.has(String(c.id || k))) {
            delete customs[k];
            dirty = true;
          }
        }
        if (dirty) {
          localStorage.setItem('nav_custom_icons', JSON.stringify(customs));
        }
      }
      // ★ 2026-09-06：清洗——组件(component)/页面(pageGroup)永远不该是文件夹子项。
      // 历史损坏数据可能给它们写了 pid（用户截图「未分类里出现 首页/日历/番茄钟…」），
      // 加载时剥掉 pid 让它们回到正常渲染位置。type 优先取 customs 覆盖值，其次 base。
      {
        const baseTypeById = new Map<string, string>();
        for (const l of apiLinks) baseTypeById.set((l as any).id, (l as any).type);
        let sanitized = false;
        for (const k of Object.keys(customs)) {
          const c = customs[k];
          if (!c || typeof c !== 'object' || !c.pid) continue;
          const t = c.type || baseTypeById.get(c.id || k);
          if (t === 'component' || t === 'pageGroup') {
            customs[k] = { ...c, pid: null };
            sanitized = true;
          }
        }
        // ★ 浏览器内置默认书签清理（BROWSER_DEFAULT_URL_RE，见顶部注释）：
        // 历史导入进来的 Mozilla/Fedora Magazine 等默认书签，加载时自动标删除。
        for (const k of Object.keys(customs)) {
          const c = customs[k];
          if (!c || typeof c !== 'object' || c.deleted) continue;
          if (c.type === 'icon' && typeof c.url === 'string' && BROWSER_DEFAULT_URL_RE.test(c.url)) {
            customs[k] = { ...c, deleted: true };
            sanitized = true;
          }
        }
        // ★ 2026-09-06：根级条目 pid 自愈（用户反馈「执行去重后，就完蛋了」——
        // 去重的文件夹合并把 base 根级条目（音乐/视频/动漫…base 本无父级）写上了
        // pid，整排顶层文件夹被吸进「未分类」弹窗）。规则：
        //   (a) base 里 pid 为空的条目是根级成员，只能靠 position 排序，绝不该被
        //       customs 重新挂爹 → customs.pid 一律剥除；
        //   (b) customs.pid 指向的文件夹不存在或已删除（孤儿）→ 也剥掉。
        // 合法场景不受影响：导入只写 customs 独有的 bk_* 条目；「移出文件夹」写
        // pid:null（falsy，不触发）；base 子项的合法重定向 base.pid 必为真值。
        {
          const baseById = new Map<string, any>();
          for (const l of apiLinks) baseById.set((l as any).id, l);
          const aliveIds = new Set<string>(baseById.keys());
          for (const k of Object.keys(customs)) {
            const c = customs[k];
            if (!c || typeof c !== 'object' || c.deleted) continue;
            aliveIds.add(k);
          }
          for (const k of Object.keys(customs)) {
            const c = customs[k];
            if (!c || typeof c !== 'object' || typeof c.pid !== 'string' || !c.pid) continue;
            const b = baseById.get(c.id || k);
            const isRootInBase = b && !b.pid;
            const isOrphan = !aliveIds.has(c.pid);
            if (isRootInBase || isOrphan) {
              customs[k] = { ...c, pid: null };
              sanitized = true;
            }
          }
        }
        // ★ 清洗结果必须落盘——否则只改了内存副本，刷新后又从旧 localStorage
        // 读回来，清洗等于白做（2026-09-06 E2E 实测踩过：UI 对但 deleted 没落盘）。
        if (sanitized) localStorage.setItem('nav_custom_icons', JSON.stringify(customs));
      }
      // 一次性迁移遗留的顶层垃圾页面 → 重挂回首页下（详见函数注释）
      const migratedHomeId = migrateLegacyImportPages(customs, apiLinks);
      // ★ 加载时合并同名重复文件夹（不依赖重新导入，用户只刷新即生效）
      mergeDuplicateFoldersOnLoad(customs, apiLinks);
      const customItems = Object.values(customs).filter((c: any) => !c.deleted) as NavItem[];
      const links = [
        ...apiLinks,
        ...customItems.filter((c: any) => !apiLinks.some((l: NavItem) => l.id === c.id)),
      ];
      const merged = links.map((l) =>
        customs[(l as any).id] ? { ...l, ...(customs[(l as any).id] as any), deleted: undefined } : l,
      );
      // ★ 2026-11-08：清掉 free.中国 跳转包裹（详见 FREE_CHINA_RE 注释）。
      //   能解包 → 换成真实地址；解不出 → 丢弃，绝不让它继续出现在页面上。
      const mergedClean = merged
        .map((l) => {
          if (!isFreeChinaUrl((l as any).url)) return l;
          const real = decodeFreeWrapper(String((l as any).url));
          return real ? { ...l, url: real } : null;
        })
        .filter(Boolean)
        // ★ 服务端已下线名单兜底（这是最后一道闸，宁可多滤不可漏）
        .filter((l) => !removedSet.has((l as any).id)) as NavItem[];

      // Merge tabbar: localStorage takes priority over API
      const savedTabbar = safeParseLS<NavItem[] | null>('nav_tabbar', null);
      let tabbar = savedTabbar || apiTabbar;
      // 「设置」入口已迁到左下角圆形按钮（用户 2026-09-03 反馈）。
      // 双重保护：① 后端 data.tabbar 不再下发设置项；② 即便 localStorage nav_tabbar
      // 持久化了旧设置项（含老用户），加载时也直接过滤掉，否则 dock 里仍会冒出"⚙ 设置"。
      // ★ 2026-11-08：同时过滤 free.中国 跳转项（如「盘搜」）——同上，只改数据文件
      //   对已经持久化过 nav_tabbar 的老用户无效，必须在加载时清。
      if (Array.isArray(tabbar)) {
        tabbar = tabbar
          .filter((t: any) => t && t.url !== 'tab://setting' && !isFreeChinaUrl(t?.url))
          .map((t: any) => ({ ...t }));
      }
      // 同时同步重写持久化，避免下次再过滤一次（性能微小但语义干净）
      const tabbarDirty =
        Array.isArray(savedTabbar) &&
        savedTabbar.some((t: any) => t && (t.url === 'tab://setting' || isFreeChinaUrl(t?.url)));
      if (tabbarDirty) {
        const cleaned = (savedTabbar as any[]).filter(
          (t: any) => t && t.url !== 'tab://setting' && !isFreeChinaUrl(t?.url),
        );
        localStorage.setItem('nav_tabbar', JSON.stringify(cleaned));
      }
      const savedWallpaper = localStorage.getItem('nav_wallpaper') || '';
      const savedType = (localStorage.getItem('nav_wallpaper_type') as 'image' | 'gradient') || 'image';

      set({ links: mergedClean, tabbar, site, config, wallpaper: savedWallpaper, wallpaperType: savedType });

      const groups = mergedClean.filter((l: NavItem) => l.type === 'pageGroup');
      const cur = get().currentGroup;
      // 当前页无效（曾被垃圾页占用、现已迁移删除）→ 重置到首页，否则停留在旧页导致站点区空白
      if (groups.length > 0 && (!cur || !groups.some((g) => g.id === cur))) {
        const target = migratedHomeId && groups.some((g) => g.id === migratedHomeId)
          ? migratedHomeId
          : groups[0].id;
        set({ currentGroup: target });
      }
    } catch (e) {
      console.error('[Nav] loadData 执行出错，已用现有数据兜底渲染：', e);
    } finally {
      set({ loaded: true });
    }
  },

  setWallpaper: (url, type, origin) => {
    // ★ 2026-10-06 第十二轮：localStorage 写入必须包try/catch。
    //   根因（真实故障）：用户上传 7500×5000 / 5.17MB 图，压缩后 data URL 仍有
    //   399KB。自定义壁纸列表存一份 + 当前壁纸存一份 + 亮度缓存 key 一份，
    //   逼近 5MB 配额。此时 `localStorage.setItem` 抛QuotaExceededError，
    //   而原来没有 catch → 异常直接冒出→ 后面的 `set()` 根本不执行 →
    //   **点「设为壁纸」界面毫无反应**（用户反馈「上传了应用不了」）。
    //
    //   现在：写失败也照常更新内存 state（本次会话立刻生效），
    //   持久化失败则回退到「只留最新一张、丢弃旧的亮度缓存」再试一次，
    //   仍失败就放弃持久化但保持界面可用 —— 任何情况下都不静默失败。
    const write = (k: string, v: string) => {
      try { localStorage.setItem(k, v); return true; }
      catch { return false; }
    };

    let persisted = write('nav_wallpaper', url);
    if (!persisted) {
      // 清掉所有亮度缓存（v3/v4 都清）腾空间后重试一次
      try {
        Object.keys(localStorage)
          .filter((k) => k.startsWith('nav_wp_bright_v'))
          .forEach((k) => localStorage.removeItem(k));
      } catch { /* ignore */ }
      persisted = write('nav_wallpaper', url);
    }
    write('nav_wallpaper_type', type);
    // 与 url 同步写入/清除，避免换壁纸后残留上一次的 origin。
    if (origin) write('nav_wallpaper_origin', origin);
    else { try { localStorage.removeItem('nav_wallpaper_origin'); } catch { /* ignore */ } }

    // ⚠️ 无论持久化成功与否，都必须更新 state，否则界面无反应。
    set({ wallpaper: url, wallpaperType: type });

    if (!persisted) {
      console.warn('[navStore] 壁纸已应用（本次会话有效），但 localStorage 空间不足未能持久化：刷新后会恢复为上一张壁纸。建议删除部分自定义壁纸。');
      // 给用户一个明确提示，而不是静默失败
      try {
        window.dispatchEvent(new CustomEvent('nav-wallpaper-persist-failed'));
      } catch { /* ignore */ }
    }
  },

  setWallpaperBrightness: (brightness: number) => {
    // 同 setWallpaper：亮度写失败不能抛，否则会打断调用方（视觉优化不该引发报错）
    try { localStorage.setItem('nav_wallpaper_brightness', String(brightness)); } catch { /* 配额满，忽略 */ }
    set({ wallpaperBrightness: brightness });
  },

  setCurrentGroup: (id) => {
    localStorage.setItem('nav_current_group', id);
    set({ currentGroup: id });
  },

  toggleEditMode: () => set((s) => ({ editMode: !s.editMode })),
  setSearchQuery: (q) => set({ searchQuery: q }),

  addSearchHistory: (query) => {
    const { searchHistory } = get();
    const newHistory = [query, ...searchHistory.filter(h => h !== query)].slice(0, 10);
    localStorage.setItem('nav_search_history', JSON.stringify(newHistory));
    set({ searchHistory: newHistory });
  },

  clearSearchHistory: () => {
    localStorage.removeItem('nav_search_history');
    set({ searchHistory: [] });
  },

  deleteIcon: (id) => {
    const customs = safeParseLS<Record<string, any>>('nav_custom_icons', {});
    customs[id] = { ...(customs[id] || {}), deleted: true };
    localStorage.setItem('nav_custom_icons', JSON.stringify(customs));
    set((s) => ({ links: s.links }));
  },

  moveToGroup: (id, groupId) => {
    const customs = safeParseLS<Record<string, any>>('nav_custom_icons', {});
    customs[id] = { ...(customs[id] || {}), pageGroup: groupId };
    localStorage.setItem('nav_custom_icons', JSON.stringify(customs));
    set((s) => ({ links: s.links }));
  },

  getGroupIcons: () => {
    const { links, currentGroup } = get();
    const customs = safeParseLS<Record<string, any>>('nav_custom_icons', {});
    const savedOrder = JSON.parse(localStorage.getItem('nav_icon_order') || '{}');
    return links
      .filter((l) => l.type === 'icon' && l.pageGroup === currentGroup && !l.pid)
      .filter((l) => !customs[l.id]?.deleted)
      .sort((a, b) => {
        const orderA = savedOrder[a.id] ?? (a.sort || 0);
        const orderB = savedOrder[b.id] ?? (b.sort || 0);
        return orderA - orderB;
      });
  },

  getTabbarItems: () => {
    const { tabbar } = get();
    const customs = safeParseLS<Record<string, any>>('nav_custom_icons', {});
    const savedTabbar = safeParseLS<NavItem[] | null>('nav_tabbar', null);
    const items = savedTabbar || tabbar;
    return items
      .map((t: any) => {
        // Dock item: start with tabbar data, apply customs overrides
        const base = { ...t, type: 'icon' as const };
        const custom = customs[t.id];
        return custom && !custom.deleted ? { ...base, ...custom } : base;
      })
      .filter((item: any) => !customs[item.id]?.deleted) as NavItem[];
  },

  setPosition: (id, pos) => {
    const positions = { ...get().positions, [id]: pos };
    savePositions(positions);
    set({ positions });
  },

  setDockPosition: (pos) => {
    localStorage.setItem('nav_dock_position', pos);
    set({ dockPosition: pos });
  },

  setThemeMode: (mode) => {
    localStorage.setItem('nav_theme_mode', mode);
    set({ themeMode: mode });
  },

  setNavTheme: (theme: string) => {
    localStorage.setItem('nav_theme', theme);
    set({ navTheme: theme });
    const html = document.documentElement;
    // data-cathi-theme 驱动 cathi-ui.css 的组件级换肤；默认主题清空
    if (theme && theme !== 'default') html.setAttribute('data-cathi-theme', theme);
    else html.removeAttribute('data-cathi-theme');
    // data-theme 兼容旧逻辑；accent 变量供任何使用 --theme-accent 的地方
    html.setAttribute('data-theme', theme);
    const accentMap: Record<string, [string, string]> = {
      default: ['#667eea', '#764ba2'],
      dongsen: ['#18c2b3', '#ffb454'],
      endfield: ['#ffb000', '#1a1712'],
      liquidglass: ['#0a84ff', '#5e5ce6'],
    };
    if (accentMap[theme]) {
      html.style.setProperty('--theme-accent-1', accentMap[theme][0]);
      html.style.setProperty('--theme-accent-2', accentMap[theme][1]);
    }
  },

  setWidgetToggle: (id, value) => {
    const next = { ...get().widgetToggles, [id]: value };
    localStorage.setItem('nav_widget_toggles', JSON.stringify(next));
    set({ widgetToggles: next });
  },

  setSiteHeight: (px) => {
    const n = Math.max(0, Math.min(4000, Math.floor(px)));
    localStorage.setItem('nav_site_height', String(n));
    set({ siteHeight: n });
  },

  setIconSize: (px) => {
    const n = Math.max(60, Math.min(120, Math.floor(px)));
    localStorage.setItem('nav_icon_size', String(n));
    set({ iconSize: n });
  },

  setIconRadius: (px) => {
    const n = Math.max(0, Math.min(24, Math.floor(px)));
    localStorage.setItem('nav_icon_radius', String(n));
    set({ iconRadius: n });
  },

  reorderIcons: (dragId, dropId) => {
    const { currentGroup, links } = get();
    const customs = safeParseLS<Record<string, any>>('nav_custom_icons', {});
    const savedOrder = JSON.parse(localStorage.getItem('nav_icon_order') || '{}');

    const groupIcons = links
      .filter((l) => l.type === 'icon' && l.pageGroup === currentGroup && !l.pid)
      .filter((l) => !customs[l.id]?.deleted)
      .sort((a, b) => {
        const orderA = savedOrder[a.id] ?? (a.sort || 0);
        const orderB = savedOrder[b.id] ?? (b.sort || 0);
        return orderA - orderB;
      });

    const dragIdx = groupIcons.findIndex((i) => i.id === dragId);
    const dropIdx = groupIcons.findIndex((i) => i.id === dropId);
    if (dragIdx < 0 || dropIdx < 0 || dragIdx === dropIdx) return;

    const reordered = [...groupIcons];
    const [dragged] = reordered.splice(dragIdx, 1);
    reordered.splice(dropIdx, 0, dragged);

    reordered.forEach((item, i) => { savedOrder[item.id] = i; });
    localStorage.setItem('nav_icon_order', JSON.stringify(savedOrder));
    set((s) => ({ links: s.links }));
  },
}));
