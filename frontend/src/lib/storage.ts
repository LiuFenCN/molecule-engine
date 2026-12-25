// Unified localStorage helpers for nav features

import { type NavItem } from '@/stores/navStore';

// Default icon as data URI (simple globe icon)
export const DEFAULT_ICON = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23888' stroke-width='2'%3E%3Ccircle cx='12' cy='12' r='10'/%3E%3Cpath d='M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z'/%3E%3C/svg%3E";

/**
 * Get icon source URL from NavItem or similar object.
 *
 * Priority:
 *   1. item.src    — explicit custom or static icon (existing behavior).
 *   2. http(s) URL — route through our `/api/favicon?domain=...` proxy.
 *                     The Rust server tries /favicon.ico + /favicon.png +
 *                     /apple-touch-icon.png (covers modern sites), caches
 *                     the result 24h in memory. This avoids browser-side
 *                     CORP/CORB rejections and the "no favicon at root"
 *                     problem common today (most modern sites only host
 *                     PNG/SVG via <link rel="icon">). Falls back to letter
 *                     avatar via NavIcon's onError if the proxy 404s.
 *   3. DEFAULT_ICON — generic globe placeholder.
 */
/**
 * ★ 2026-10-07 favicon 处理版本。
 *
 * 服务端「小图放大 /超大图降采样」逻辑升级后，**浏览器里已缓存的旧版
 * （未放大的 16~48px ICO）还会继续生效 24 小时**（响应头 `max-age=86400`）。
 * 实测：服务已更新，但页面里仍有 48×48 的模糊图标。
 *
 * 加在 query 上即可一次性绕过所有旧缓存（URL 变了 = 缓存未命中），
 * 不需要用户手动清缓存或等 24 小时。以后再改 favicon 处理逻辑时，
 * 把这个常量 +1 就能同样地作废旧图。
 *
 * v4（2026-11-11）：后端修掉了「HTML 错误页 / 占位文本被当图标返回」的 bug，
 * 并把插件占位图标（1×1 透明 PNG）换成矢量 ico.svg。**必须 bump**：
 * 失败负缓存的浏览器侧 `max-age` 是 7 天，不换 URL 的话老用户那 25 个裂图
 * 会一直裂到一周后。v4 让全部条目重新走一遍新逻辑。
 *
 * v5（2026-11-11）：被墙站的图标改走「源站探测 ‖ 第三方库」**并行竞速**。
 * 旧版是串行：源站空等 8s 熔断后才轮到 icon.horse，实测 chatgpt/pixiv/youtube
 * 每个要 **12.9s** 才出图 —— 用户看到的就是「图标获取失败」。
 * 现在墙外站 0.6s 出图。必须 bump：v4 的浏览器缓存里存着那批 12.9s 才拿到的
 * 结果和一批 404（7 天有效），不换 URL 用户还是看不到。
 *
 * v6（2026-11-11）：负缓存分「硬/软」两档 —— 超时只锁 10 分钟，不再一锁 7 天；
 * 第三方候选改并行（最坏 10.5s → 3.5s）。bump 是为了作废 v5 里那批
 * 「一次超时就被判死」的 7 天负缓存。
 */
const FAVICON_BUILD = 'v7';

export function getIconSrc(item: { src?: string; name_en?: string; name?: string; url?: string }): string {
  const src = (item.src || '').trim();
  if (src) {
    if (src.startsWith('/')) return src;
    if (src.startsWith('http')) return `/api/proxy-image?url=${encodeURIComponent(src)}`;
    return `/navcathi/app/${src}`;
  }
  // No explicit src — try the proxy with origin so the server can fetch
  // and serve the actual favicon (ico/png/apple-touch).
  const url = (item.url || '').trim();
  if (url && /^https?:\/\//i.test(url)) {
    try {
      const origin = new URL(url).origin;
      return `/api/favicon?domain=${encodeURIComponent(origin)}&v=${FAVICON_BUILD}`;
    } catch {
      /* fall through */
    }
  }
  return DEFAULT_ICON;
}

/**
 * 安全读取 localStorage 里的 JSON：解析失败/读取被禁返回 fallback，并清掉脏值。
 *
 * 背景：导航站多个组件此前裸写 `JSON.parse(localStorage.getItem(...) || '{}')`，
 * 一旦某条记录被写坏（导入中途被打断、配额截断），会在 render 或点击回调里直接
 * 抛异常 —— 表现为导航页白屏、或点按钮"没反应"（navStore 里早有 safeParse，
 * 但其他组件没有统一走它）。
 */
export function safeReadLS<T>(key: string, fallback: T): T {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(key);
  } catch {
    return fallback;
  }
  if (raw === null || raw === '') return fallback;
  try {
    const v = JSON.parse(raw);
    return (v ?? fallback) as T;
  } catch {
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
    console.warn(`[navStorage] ${key} 数据损坏，已重置为默认值`);
    return fallback;
  }
}

/**
 * 打开外部链接（新标签页）。只放行 http/https，并统一带 noopener,noreferrer：
 *   - 旧代码 `window.open(url, '_blank')` 未带 noopener，新标签页可通过
 *     window.opener 反向操作导航页（reverse tabnabbing）；
 *   - 链接数据来自 localStorage / 导入的浏览器书签，可能混入 `javascript:` 等
 *     伪协议，被 window.open 执行就变成脚本注入。非 http(s) 一律拒绝。
 * @returns 是否已打开
 */
export function openExternalUrl(raw?: string | null): boolean {
  const url = (raw || '').trim();
  if (!/^https?:\/\//i.test(url)) return false;
  window.open(url, '_blank', 'noopener,noreferrer');
  return true;
}

/**
 * Get custom icons from localStorage
 */
export function getCustomIcons(): Record<string, NavItem & { deleted?: boolean; custom?: boolean }> {
  return safeReadLS<Record<string, NavItem & { deleted?: boolean; custom?: boolean }>>('nav_custom_icons', {});
}

/**
 * Save custom icons to localStorage
 */
export function setCustomIcons(icons: Record<string, NavItem & { deleted?: boolean; custom?: boolean }>) {
  localStorage.setItem('nav_custom_icons', JSON.stringify(icons));
}

/**
 * Notify other components about custom icons change
 */
export function notifyChange() {
  setTimeout(() => window.dispatchEvent(new Event('custom-icons-changed')), 50);
}

/* ────────────────────────────────────────────────────────────────────────────
 * ★ 2026-11-13 文件夹删除：两种情况共用一份实现
 *   用户反馈「删文件夹时不该默认把内部站点自动放外边」，需要显式选择：
 *     keepChildren = true  → 只删文件夹，直接子项上提到父级（嵌套结构原样保留）
 *     keepChildren = false → 文件夹连同全部后代一起删除
 *   两个入口（右键菜单 / 编辑弹窗）必须调用这里，否则行为会漂移。
 * ──────────────────────────────────────────────────────────────────────────── */

/** 条目的「有效 pid」：customs 覆盖优先（含 null = 已移出），否则用 store 合并后的 pid。 */
function effectivePid(l: any, customs: Record<string, any>): string | null | undefined {
  const c = customs[l?.id];
  if (c && typeof c === 'object' && Object.prototype.hasOwnProperty.call(c, 'pid')) return c.pid;
  return l?.pid;
}

/** 文件夹内所有存活后代 id（含嵌套子文件夹），广度优先。 */
export function getFolderDescendants(
  folderId: string,
  links: NavItem[],
  customs: Record<string, any>,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>([folderId]);
  const queue = [folderId];
  while (queue.length) {
    const fid = queue.shift()!;
    for (const l of links as any[]) {
      if (!l || seen.has(l.id) || customs[l.id]?.deleted) continue;
      if (l.type !== 'icon' && l.type !== 'iconGroup') continue;
      if (effectivePid(l, customs) !== fid) continue;
      seen.add(l.id);
      out.push(l.id);
      if (l.type === 'iconGroup') queue.push(l.id);
    }
  }
  return out;
}

export interface FolderDeleteResult {
  /** 本次标 deleted 的 id（含文件夹本身；keepChildren=false 时含全部后代） */
  removedIds: string[];
  /** 更新后的 Dock 数组；null = 原本没有 nav_tabbar，无需同步 store */
  tabbar: any[] | null;
  /** 文件夹内原有内容项数（确认弹窗展示用） */
  childCount: number;
}

export function deleteNavFolder(
  folderId: string,
  links: NavItem[],
  keepChildren: boolean,
): FolderDeleteResult {
  const customs = getCustomIcons() as Record<string, any>;
  const folder = (links as any[]).find((l) => l?.id === folderId);
  const parentPid = folder?.pid ?? null;
  const descendants = getFolderDescendants(folderId, links, customs);
  const removedIds = keepChildren ? [folderId] : [folderId, ...descendants];

  if (keepChildren) {
    // 只上提「直接子项」；嵌套子文件夹整体搬走，内部层级不被打散。
    // 必须写 null 而不是 undefined —— JSON.stringify 会丢掉 undefined 键，
    // 回读后 navStore 合并时 base 的 pid 会复活，站点又钻回已删文件夹里。
    for (const l of links as any[]) {
      if (!l || customs[l.id]?.deleted) continue;
      if (l.type !== 'icon' && l.type !== 'iconGroup') continue;
      if (effectivePid(l, customs) !== folderId) continue;
      customs[l.id] = { ...(customs[l.id] || {}), id: l.id, pid: parentPid };
    }
  } else {
    for (const id of descendants) {
      customs[id] = { ...(customs[id] || {}), id, deleted: true };
    }
  }
  customs[folderId] = { ...(customs[folderId] || {}), id: folderId, deleted: true };
  setCustomIcons(customs as any);

  // 清自由定位，避免残留坐标指向已删条目
  const positions = getPositions();
  let posDirty = false;
  for (const id of removedIds) {
    if (positions[id]) { delete positions[id]; posDirty = true; }
  }
  if (posDirty) setPositions(positions);

  // 清 Dock 引用，否则 Dock 里会留下已删站点的空壳
  const savedTabbar = getTabbar();
  let tabbar: any[] | null = null;
  if (Array.isArray(savedTabbar)) {
    tabbar = savedTabbar.filter((t: any) => !removedIds.includes(t?.id));
    setTabbar(tabbar);
  }
  return { removedIds, tabbar, childCount: descendants.length };
}

/**
 * Get sorted groups with custom sort applied
 */
export function getSortedGroups(links: NavItem[]): NavItem[] {
  const customs = getCustomIcons();
  return links
    // 只取顶层页（pageGroup 且无 pid）。嵌套的 pageGroup 是历史书签导入产生的子页错误模型，
    // 不应作为侧栏按钮；页面内文件夹应建模为 iconGroup（页面内文件夹）。
    .filter(l => l.type === 'pageGroup' && !l.pid)
    .map(g => customs[g.id] ? { ...g, sort: customs[g.id].sort ?? g.sort } : g)
    .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
}

/**
 * Get all icons for a group (API + custom, excluding deleted)
 */
export function getGroupIcons(links: NavItem[], groupId: string): NavItem[] {
  const customs = getCustomIcons();
  const groupIcons = links
    .filter(l => l.type === 'icon' && l.pageGroup === groupId)
    .filter(l => !customs[l.id]?.deleted);

  const customOnlyIcons = Object.values(customs).filter(c =>
    c.type === 'icon' && c.pageGroup === groupId && !c.deleted && !links.some(l => l.id === c.id)
  );

  return [...groupIcons, ...customOnlyIcons as NavItem[]];
}

// Legacy exports for backward compatibility
export function getPositions(): Record<string, { x: number; y: number }> {
  try {
    return JSON.parse(localStorage.getItem('nav_positions') || '{}');
  } catch {
    return {};
  }
}

export function setPositions(positions: Record<string, { x: number; y: number }>) {
  localStorage.setItem('nav_positions', JSON.stringify(positions));
}

export function getTabbar(): any[] | null {
  try {
    return JSON.parse(localStorage.getItem('nav_tabbar') || 'null');
  } catch {
    return null;
  }
}

export function setTabbar(tabbar: any[]) {
  localStorage.setItem('nav_tabbar', JSON.stringify(tabbar));
}

export function getIconOrder(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem('nav_icon_order') || '{}');
  } catch {
    return {};
  }
}

export function setIconOrder(order: Record<string, number>) {
  localStorage.setItem('nav_icon_order', JSON.stringify(order));
}

/**
 * ★ 2026-09-07 dock 去重（用户：「dock栏有的，就不需要显示到别的地方了。
 * dock栏也参与去重，不过优先保留dock栏的」）。
 * 归一化规则与去重工具一致：http/https 对齐、去末尾斜杠、小写。
 */
export function normalizeNavUrl(u: string): string {
  let s = (u || '').trim().toLowerCase();
  s = s.replace(/^https?:\/\//i, '');
  s = s.replace(/\/+$/, '');
  return s;
}

/** 读 dock（nav_tabbar），返回其中所有 http(s) URL 的归一化集合 */
export function getDockUrls(): Set<string> {
  const set = new Set<string>();
  try {
    const tabbar = JSON.parse(localStorage.getItem('nav_tabbar') || 'null') || [];
    for (const t of tabbar) {
      if (t?.url && /^https?:\/\//i.test(String(t.url).trim())) {
        set.add(normalizeNavUrl(t.url));
      }
    }
  } catch {
    /* ignore */
  }
  return set;
}

/** dock 条目 id 集合（渲染层按 id 排除 dock 自身时用） */
export function getDockIds(): Set<string> {
  const set = new Set<string>();
  try {
    const tabbar = JSON.parse(localStorage.getItem('nav_tabbar') || 'null') || [];
    for (const t of tabbar) if (t?.id) set.add(t.id);
  } catch {
    /* ignore */
  }
  return set;
}

