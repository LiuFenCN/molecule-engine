import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { isBlogTemplate } from './lib/site';
import './styles/globals.css';
import './styles/themes.css';
// 液态玻璃 2.0：表面高光 / 轻量玻璃底板 / 统一 spring 动效
import './styles/liquidGlass.css';
// cathi-ui 设计系统（GitHub 仓库 cathi-ui）+ 三主题 [data-cathi-theme] 覆盖
import './theme/cathi-ui.css';
import './theme/cathiThemes.css';
// Apple 设计层（HIG token + 材质/字阶/命中区/焦点环原语）。
// 必须最后导入：它提供的是"覆盖式基线"，早于 cathi 皮肤会被后者盖掉。
import './styles/apple.css';

// Apply saved theme on load（默认液态玻璃 — 2026-09-03 用户要求）
const savedTheme = localStorage.getItem('nav_theme') || 'liquidglass';
document.documentElement.setAttribute('data-theme', savedTheme);
// 同步 cathi 皮肤属性（动森/终末地/液态玻璃）。default 即液态玻璃，所以一致都设
document.documentElement.setAttribute('data-cathi-theme', savedTheme);

// Apply theme accent colors
const themes: Record<string, [string, string]> = {
  default: ['#667eea', '#764ba2'],
  dongsen: ['#18c2b3', '#ffb454'],
  endfield: ['#ffb000', '#1a1712'],
  liquidglass: ['#0a84ff', '#5e5ce6'],
};

if (themes[savedTheme]) {
  document.documentElement.style.setProperty('--theme-accent-1', themes[savedTheme][0]);
  document.documentElement.style.setProperty('--theme-accent-2', themes[savedTheme][1]);
}

// Auto day/night mode for main site (Tailwind .dark class)
function applyGlobalTheme() {
  const mode = localStorage.getItem('nav_theme_mode') || 'auto';
  const html = document.documentElement;
  if (mode === 'light') {
    html.classList.remove('dark');
  } else if (mode === 'dark') {
    html.classList.add('dark');
  } else {
    // auto: based on time of day
    const hour = new Date().getHours();
    const isDay = hour >= 6 && hour < 18;
    html.classList.toggle('dark', !isDay);
  }
}

applyGlobalTheme();
// ★ 2026-11-12：不再每 60s 轮询一次。后续日夜变化由 hooks/useTheme.ts 的
// 单例时钟接管（它读 store.themeMode，点按钮即刻生效）。
// 旧轮询读的是 localStorage，用户手动切主题后 60s 会把 .dark 改回去。

// ★ 深空皮肤：博客模板站点（template = blog）全域（含 /blog/* 子页面）统一成星系首页的配色。
//
// 根因（用户反馈「点文章啥的页面没适配星球风格」）：首页是 #010828 深空 + 霓虹绿，
// 点进 /blog/articles 却跳回浅色液态玻璃，视觉上像两个网站。
// 做法：博客模板下给 <html> 加 .gx-skin，靠覆盖 design token（globals.css 里那套
// --background/--card/--primary…）让所有页面自动变深空，不用逐个组件改样式。
// 导航模板（template = nav）不加，保持原样。
// 站点模板由服务端注入的 window.__SITE__ 提供；Vite 本地开发回退到 localhost 默认博客模板。
// 后台 /admin 与 /login 排除：那是仪表盘（图表 + 表格 + 表单），
// 换成深空底反而伤可读性，保持原来的中性深色。
const isCmsPath = /^\/(admin|login)(\/|$)/.test(window.location.pathname);
if (isBlogTemplate() && !isCmsPath) {
  document.documentElement.classList.add('gx-skin');
  // 深空皮肤下自动日/夜切换没有意义，直接按深色走，避免白天访问时变量被 .dark 拉开
  document.documentElement.classList.add('dark');
}

// ★ 2026-11-12 右键菜单加固（用户反馈「图标上 / 空白处的右键菜单都不见了」）。
// 代码链路本来是好的，但有三处脆弱点，任一被触发就表现为「两类菜单同时静默消失」：
//  ① 监听挂在 document 捕获阶段：油猴「解除右键限制」/广告屏蔽类脚本常在
//     document 捕获阶段 stopImmediatePropagation，把全局广播整个掐断。
//     → 改挂 window 捕获阶段（比 document 早一拍），并把 detail 留在事件对象上。
//  ② 背景判定用 `.fixed.inset-0.overflow-hidden` 这串 Tailwind class 精确匹配，
//     className 一改就全断。→ 改用 Nav 根容器的稳定标记 [data-nav-root]，旧选择器兜底。
//  ③ 事件上留 __navCtxHandled / __navCtxDetail，供 NavGlobalContextMenu 自检兜底。
window.addEventListener('contextmenu', (e) => {
  const raw = e.target;
  const target = (raw instanceof Element ? raw : document.body) as HTMLElement;

  // 菜单自身（portal 到 body，不在 nav root 内）：只拦浏览器菜单，不重开一份
  if (target.closest('[data-nav-menu]')) { e.preventDefault(); return; }

  const iconEl = target.closest('[data-nav-icon]');
  const dockEl = target.closest('[data-dock]');
  // Only treat as a real dock item if the closest match is a <button> carrying
  // a non-placeholder data-dock attribute. The outer <div data-dock="true">
  // container in Nav.tsx (and NavDock.tsx inner wrapper) must NOT be treated
  // as a dock item, otherwise right-clicking the empty dock area shows a
  // misleading "编辑/从Dock移除" menu.
  const dockBtn = target.closest('button[data-dock]');
  const dockId = dockBtn?.getAttribute('data-dock') || null;
  const isRealDockItem = !!dockBtn && !!dockId;

  // ★ 菜单已打开时，在空白处再按右键 = 用户想关掉它。
  // 旧逻辑会立刻重开一个背景菜单，看起来就是「点空白处菜单不消失」。
  // 必须放在 navPage 判定之前：右键落在 portal 出去的全屏层 / body 上时
  // navPage 为 null，若先 return 就永远关不掉（实测复现）。
  // 右键落在图标 / Dock 项上仍按标准行为直接换成对应菜单。
  const openMenu = (window as Window & { __navMenuOpen?: boolean }).__navMenuOpen
    || !!document.querySelector('[data-nav-menu]');
  if (openMenu && !iconEl && !isRealDockItem) {
    e.preventDefault();
    (e as MouseEvent & { __navCtxHandled?: boolean }).__navCtxHandled = true;
    window.dispatchEvent(new CustomEvent('nav-contextmenu-close'));
    return;
  }

  const navPage = target.closest('[data-nav-root]') || target.closest('.fixed.inset-0.overflow-hidden');
  if (!(iconEl || dockEl || navPage)) return;
  // 输入框 / 可编辑区保留浏览器原生右键（复制粘贴要用）
  if (target.closest('input, textarea, [contenteditable="true"]')) return;

  const detail = {
    x: e.clientX,
    y: e.clientY,
    type: (iconEl ? 'icon' : isRealDockItem ? 'dock' : 'background') as 'icon' | 'dock' | 'background',
    id: iconEl?.getAttribute('data-nav-icon') || (isRealDockItem ? dockId : null),
    t: Date.now(),
  };
  e.preventDefault();
  (e as MouseEvent & { __navCtxHandled?: boolean; __navCtxDetail?: typeof detail }).__navCtxHandled = true;
  (e as MouseEvent & { __navCtxDetail?: typeof detail }).__navCtxDetail = detail;
  window.dispatchEvent(new CustomEvent('nav-contextmenu', { detail }));
}, true);

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>
);
