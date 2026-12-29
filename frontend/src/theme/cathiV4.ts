/**
 * Cat Island UI v4 接入（仅博客经典视图 /blog/* 使用）
 *
 * 样式与组件产物在 public/assets/cathi-ui/（由 Cat-Island-UI dist 同步），
 * 运行时通过自托管静态文件加载，不依赖外域 CDN，符合站点 CSP。
 * 唯一主题入口：window.CathiTheme.set({ theme, mode })。
 */
import { isBlogTemplate } from '@/lib/site';

export const CATHI_V4_BASE = '/assets/cathi-ui';
const STORAGE_KEY = 'cathi.theme';
const BLOG_STYLE_KEY = 'cathi.blogStyle';
const DEFAULT_THEME = 'rhine';
const DEFAULT_MODE = 'system';

export type CathiMode = 'light' | 'dark' | 'system';
export type BlogStyle = 'classic' | 'camp';

export interface BlogStyleInfo {
  id: BlogStyle;
  name: string;
  description: string;
}

export const BLOG_STYLES: BlogStyleInfo[] = [
  { id: 'classic', name: '档案版', description: 'Cat Island UI v4 归档式经典首页，完整页头与文章流。' },
  { id: 'camp', name: '星球 3D', description: '二次元 NPR 风格星球露营 3D 首页，物件即博客入口。' },
];

/** 读取站点首页风格；支持 ?style=classic|camp 快速直达并记住选择。 */
export function readBlogStyle(): BlogStyle {
  try {
    const q = new URLSearchParams(window.location.search).get('style');
    if (q === 'classic' || q === 'camp') {
      localStorage.setItem(BLOG_STYLE_KEY, q);
      return q;
    }
    return localStorage.getItem(BLOG_STYLE_KEY) === 'camp' ? 'camp' : 'classic';
  } catch {
    return 'classic';
  }
}

export function writeBlogStyle(style: BlogStyle) {
  try {
    localStorage.setItem(BLOG_STYLE_KEY, style);
  } catch {
    /* ignore */
  }
}

export interface CathiThemeInfo {
  id: string;
  name: string;
  description: string;
  default?: boolean;
}

export interface CathiPreferences {
  theme: string;
  mode: CathiMode;
}

export interface CathiUiState extends CathiPreferences {
  resolvedMode: 'light' | 'dark';
  style: BlogStyle;
  styles: BlogStyleInfo[];
  themes: CathiThemeInfo[];
  themeInfo?: CathiThemeInfo;
}

export const CATHI_V4_THEMES: CathiThemeInfo[] = [
  { id: 'rhine', name: '莱茵', description: '工业档案与实验终端：暖纸 / 深夜墨绿、信号橙与酸橙绿、切角、墨线与硬投影。' },
  { id: 'cozy', name: '奶油手账', description: '奶油纸张底色、柔和主色与手账质感。' },
  { id: 'aqua', name: '清透', description: '参考 Apple HIG：中性冷灰、系统字体、克制强调与轻材质。' },
  { id: 'lumen', name: '明快', description: '参考 Material 3：明快主色、柔色容器与大圆角。' },
  { id: 'crisp', name: '利落', description: '参考 Fluent 2：灰阶底、清晰描边与紧凑节奏。' },
];

const THEME_IDS = new Set(CATHI_V4_THEMES.map((t) => t.id));

declare global {
  interface Window {
    CathiTheme?: {
      set: (next: Partial<CathiPreferences>) => Promise<{ theme: string; mode: CathiMode; resolvedMode: 'light' | 'dark' }>;
      get: () => { theme: string; mode: CathiMode; resolvedMode: 'light' | 'dark' };
      init: () => Promise<{ theme: string; mode: CathiMode; resolvedMode: 'light' | 'dark' }>;
      list: () => CathiThemeInfo[];
      themes: CathiThemeInfo[];
      storageKey: string;
    };
    CATHI_THEME_BASE?: string;
  }
}

export function readCathiPref(): CathiPreferences {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const data = JSON.parse(raw) as Partial<CathiPreferences>;
      const theme = typeof data.theme === 'string' && THEME_IDS.has(data.theme) ? data.theme : DEFAULT_THEME;
      const mode: CathiMode =
        data.mode === 'light' || data.mode === 'dark' || data.mode === 'system' ? data.mode : DEFAULT_MODE;
      return { theme, mode };
    }
  } catch {
    /* localStorage 不可用或数据损坏时用默认值 */
  }
  return { theme: DEFAULT_THEME, mode: DEFAULT_MODE };
}

export function writeCathiPref(next: Partial<CathiPreferences>): CathiPreferences {
  const prev = readCathiPref();
  const theme = next.theme && THEME_IDS.has(next.theme) ? next.theme : prev.theme;
  const mode = next.mode === 'light' || next.mode === 'dark' || next.mode === 'system' ? next.mode : prev.mode;
  const merged: CathiPreferences = { theme, mode };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
  } catch {
    /* ignore */
  }
  applyRootAttributes(merged);
  return merged;
}

function resolveMode(mode: CathiMode): 'light' | 'dark' {
  if (mode === 'dark') return 'dark';
  if (mode === 'system') {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

function applyRootAttributes(pref: CathiPreferences) {
  const root = document.documentElement;
  const resolved = resolveMode(pref.mode);
  root.setAttribute('data-cathi-theme', pref.theme);
  root.setAttribute('data-cathi-mode', resolved);
  root.classList.toggle('dark', resolved === 'dark');
}

/** 进入博客经典视图：切到 v4 主题作用域（去掉旧深空皮肤 gx-skin） */
export function enterCathiBlogScope() {
  const root = document.documentElement;
  root.classList.add('cathi-blog-scope');
  root.classList.remove('gx-skin');
  applyRootAttributes(readCathiPref());

  let meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.setAttribute('name', 'theme-color');
    document.head.appendChild(meta);
  }
  const pref = readCathiPref();
  const canvas = getComputedStyle(root).getPropertyValue('--cathi-color-bg-canvas').trim();
  if (canvas) meta.setAttribute('content', canvas);
  else if (pref.mode === 'dark') meta.setAttribute('content', '#0d120c');
}

/** 离开博客经典视图：恢复旧导航/深空皮肤的根属性 */
export function leaveCathiBlogScope() {
  const root = document.documentElement;
  root.classList.remove('cathi-blog-scope');
  if (isBlogTemplate()) {
    root.classList.add('gx-skin');
    root.classList.add('dark');
  }
  try {
    const savedNavTheme = localStorage.getItem('nav_theme') || 'liquidglass';
    root.setAttribute('data-cathi-theme', savedNavTheme);
  } catch {
    root.setAttribute('data-cathi-theme', 'liquidglass');
  }
}

export function syncCathiDocument(resolvedMode: 'light' | 'dark') {
  document.documentElement.classList.toggle('dark', resolvedMode === 'dark');
  try {
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--cathi-color-bg-canvas').trim();
    const meta = document.querySelector('meta[name="theme-color"]');
    if (raw && meta) meta.setAttribute('content', raw);
  } catch {
    /* ignore */
  }
}

const CSS_LINKS: Array<{ href: string; attrs?: Record<string, string> }> = [
  { href: `${CATHI_V4_BASE}/vendor/webawesome.css` },
  { href: `${CATHI_V4_BASE}/cathi-tokens.css` },
  { href: `${CATHI_V4_BASE}/cathi-fonts.css` },
  { href: `${CATHI_V4_BASE}/cathi.css` },
];

let cssPromise: Promise<void> | null = null;
let preloadPromise: Promise<void> | null = null;

function ensureCathiCss(): Promise<void> {
  if (cssPromise) return cssPromise;
  const pref = readCathiPref();
  const links: Array<{ href: string; attrs?: Record<string, string> }> = [
    CSS_LINKS[0],
    CSS_LINKS[1],
    // 初始主题样式放在令牌之后、基础样式之前，由 CathiTheme 按 data-cathi-theme-css 接管
    { href: `${CATHI_V4_BASE}/themes/${pref.theme}.css`, attrs: { 'data-cathi-theme-css': pref.theme } },
    CSS_LINKS[2],
    CSS_LINKS[3],
  ];

  cssPromise = Promise.all(
    links.map(
      (item) =>
        new Promise<void>((resolve) => {
          const existing = document.querySelector<HTMLLinkElement>(`link[data-cathi-v4-href="${item.href}"]`);
          if (existing) {
            resolve();
            return;
          }
          const link = document.createElement('link');
          link.rel = 'stylesheet';
          link.href = item.href;
          link.setAttribute('data-cathi-v4-href', item.href);
          if (item.attrs) {
            for (const [key, value] of Object.entries(item.attrs)) link.setAttribute(key, value);
          }
          link.addEventListener('load', () => resolve(), { once: true });
          link.addEventListener('error', () => resolve(), { once: true });
          document.head.appendChild(link);
        })
    )
  ).then(() => undefined);
  return cssPromise;
}

function loadScriptOnce(src: string): Promise<void> {
  return new Promise((resolve) => {
    if (window.CathiTheme) {
      resolve();
      return;
    }
    const existing = document.querySelector<HTMLScriptElement>(`script[data-cathi-v4-src="${src}"]`);
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => resolve(), { once: true });
      if (window.CathiTheme) resolve();
      return;
    }
    window.CATHI_THEME_BASE = `${CATHI_V4_BASE}/themes/`;
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.setAttribute('data-cathi-v4-src', src);
    script.addEventListener('load', () => resolve(), { once: true });
    script.addEventListener('error', () => resolve(), { once: true });
    document.head.appendChild(script);
  });
}

/** 预加载 Cat Island UI v4 样式、主题运行时与 Web Awesome 组件；幂等 */
export function preloadCathiV4(): Promise<void> {
  if (preloadPromise) return preloadPromise;
  const cssReady = ensureCathiCss();
  window.CATHI_THEME_BASE = `${CATHI_V4_BASE}/themes/`;
  preloadPromise = Promise.all([
    cssReady,
    loadScriptOnce(`${CATHI_V4_BASE}/cathi.js`).then(async () => {
      if (window.CathiTheme) {
        try {
          await window.CathiTheme.init();
        } catch {
          /* ignore */
        }
      }
    }),
    // Web Awesome 子集（ESM）：动态 import 避免把 1MB 依赖打进导航站首屏
    import(/* @vite-ignore */ `${CATHI_V4_BASE}/vendor/webawesome.js`).catch(() => {}),
  ]).then(() => undefined);
  return preloadPromise;
}

export function currentUiState(): CathiUiState {
  const pref = readCathiPref();
  const ui = typeof window !== 'undefined' && window.CathiTheme ? window.CathiTheme.get() : null;
  const theme = ui?.theme || pref.theme;
  const mode = (ui?.mode || pref.mode) as CathiMode;
  const resolvedMode = ui?.resolvedMode || resolveMode(mode);
  const info = CATHI_V4_THEMES.find((t) => t.id === theme);
  return {
    theme,
    mode,
    resolvedMode,
    style: readBlogStyle(),
    styles: BLOG_STYLES,
    themes: CATHI_V4_THEMES.map((t) => ({ ...t, default: t.id === DEFAULT_THEME })),
    themeInfo: info,
  };
}