import { useEffect, useSyncExternalStore } from 'react';
import { useNavStore } from '@/stores/navStore';
import { CATHI_THEME_MAP, liquidGlassTokens, DEFAULT_NAV_THEME } from '@/theme/cathiThemes';

// ★ 2026-11-12 性能：日夜时钟做成模块级单例。
// 旧版每个 useTheme() 实例都自带 useState + useEffect + 一个 60s setInterval，
// 页面上有 36 处 useThemeColors() → 36 个定时器、36 份 state，
// 且 themeMode 每次变化要经历两轮 effect 才生效（会闪一下）。
// 现在全站只有 1 个定时器，订阅者按 useSyncExternalStore 精确更新。
function isDayNow() {
  const hour = new Date().getHours();
  return hour >= 6 && hour < 18;
}
let dayValue = isDayNow();
const dayListeners = new Set<() => void>();
let dayTimer: ReturnType<typeof setInterval> | null = null;

function subscribeDay(cb: () => void) {
  dayListeners.add(cb);
  if (!dayTimer) {
    dayTimer = setInterval(() => {
      const next = isDayNow();
      if (next !== dayValue) {
        dayValue = next;
        for (const fn of dayListeners) fn();
      }
    }, 60000);
  }
  return () => {
    dayListeners.delete(cb);
    if (dayListeners.size === 0 && dayTimer) {
      clearInterval(dayTimer);
      dayTimer = null;
    }
  };
}
const getIsDay = () => dayValue;
let lastAppliedTheme: 'light' | 'dark' | null = null;

export function useTheme() {
  // ★ 精确订阅：不带 selector 的 useNavStore() 会订阅整个 store，
  // 任何一次 set（拖拽位置、时钟、links 刷新）都会把 36 个组件全部重渲染。
  const themeMode = useNavStore((s) => s.themeMode);
  const isDay = useSyncExternalStore(subscribeDay, getIsDay, getIsDay);
  const effectiveTheme: 'light' | 'dark' =
    themeMode === 'light' ? 'light' : themeMode === 'dark' ? 'dark' : isDay ? 'light' : 'dark';

  // 2026-09-06：把「日/夜」结果同步到 <html class="dark"> 与 data-nav-mode。
  // lastApplied 去重，避免 36 个组件在每次挂载 / 切换时重复写同一个 DOM。
  useEffect(() => {
    if (lastAppliedTheme === effectiveTheme) return;
    lastAppliedTheme = effectiveTheme;
    const html = document.documentElement;
    html.classList.toggle('dark', effectiveTheme === 'dark');
    html.setAttribute('data-nav-mode', effectiveTheme);
  }, [effectiveTheme]);

  return effectiveTheme;
}

// Theme-aware color tokens
export function useThemeColors() {
  const theme = useTheme();
  const isDark = theme === 'dark';
  const wallpaperBrightness = useNavStore((s) => s.wallpaperBrightness);
  const hasWallpaper = useNavStore((s) => !!s.wallpaper);
  const navTheme = useNavStore((s) => s.navTheme);

  // 若启用了 cathi 皮肤（动森/终末地/液态玻璃），直接返回其完整 token 集合，
  // 覆盖默认 light/dark 逻辑。液态玻璃按日夜动态计算。
  // 2026-09-03：navTheme 默认值是 liquidglass，所以『默认主题无值』也要走液态玻璃。
  // 2026-09-06：日夜切换此前在这里被完全忽略（皮肤只返回固定 token），
  // 现在每套皮肤都有 day/night 两份 token，按 effectiveTheme 选用。
  const navThemeId = navTheme || DEFAULT_NAV_THEME;
  // ★ 2026-10-05：阈值见上方 BRIGHT_WALLPAPER_THRESHOLD（0.50）。
  // 0.5 恰好是「采样失败时的中性回退值」，用 0.5 做阈值意味着
  // 采样失败的壁纸会落进「亮壁纸」分支，行为不确定。
  // 0.50 让中性值落在**分界线上**，而真正偏亮的壁纸（实测 >= 0.528）稳定判亮。
  //
  // ★ 2026-10-06：手动覆盖优先于自动判定。
  // localStorage `nav_text_color` = 'light' | 'dark' 时直接钉死字色，
  // 忽略阈值 —— 自动判定在明暗临界壁纸上仍会误判，
  // 给用户一个显式出口。'auto'（默认）走原有阈值逻辑。
  const override = (() => {
    try {
      return localStorage.getItem('nav_text_color') || 'auto';
    } catch {
      return 'auto';
    }
  })();
  const forcedBrightWallpaper = override === 'light' ? false : override === 'dark' ? true : null;
  // ★★2026-10-06 第十二轮补充：阈值 0.58 → 0.50（实测反推）。
  //
  // 反推依据（用户实截图逐区采样，这张壁纸用户明确认为「壁纸是浅色的，应该深色字」）：
  //   枕头区 0.552 / 被子区 0.550 / 时钟区 0.528 / 顶部天空 0.884
  //   → 阈值必须 <= 0.528 才判亮，0.58 会全部误判成暗壁纸 → 白字压浅背景。
  //
  // 为什么 0.50 而不是取 0.528：
  //   反例校验过常见深色壁纸（纯黑 0.05 / 深蓝夜空 0.18 / 暗红 0.22 / 深灰 0.32），
  //   阈值 0.50 全部正确判暗；再降到 0.45 收益极小但开始接近「深灰水泥」，
  //   误判风险陡增。0.50 是「亮色壁纸必判亮、深色壁纸必判暗」的分界。
  //
  // 另：`navThemeId` 分支（液态玻璃）与下面 default 分支必须用**同一个值**，
  //   之前是 0.58 常量 + 0.58 硬编码两处，现在统一走这个常量。
  const BRIGHT_WALLPAPER_THRESHOLD = 0.50;
  // ★ 2026-12-18 修复「没有壁纸时整页白字压白底」：
  //   壁纸亮度只有**存在壁纸**时才有意义。此前无壁纸时 wallpaperBrightness
  //   取的是默认 0.5，落进「暗壁纸」分支 → 日间模式被强制切成白字 + 深玻璃，
  //   而根容器背景是近白色（Nav.tsx 的默认渐变），结果时钟、图标名几乎看不见。
  //   无壁纸时按「背景 = 主题底色」处理：浅色主题当作亮底，深色主题当作暗底。
  const brightWallpaper = hasWallpaper
    ? (forcedBrightWallpaper ?? (wallpaperBrightness > BRIGHT_WALLPAPER_THRESHOLD))
    : !isDark;
  if (navThemeId !== 'default') {
    if (navThemeId === 'liquidglass') {
      return liquidGlassTokens(!isDark, brightWallpaper);
    }
    const def = CATHI_THEME_MAP[navThemeId];
    if (def) {
      if (isDark && def.tokensDark) return def.tokensDark;
      if (def.tokens) return def.tokens;
    }
  }

  // Wallpaper brightness affects glass opacity AND text colors.
  // 2026-09-08 修复：之前只调玻璃面板透明度和 textMuted，深色壁纸 + 浅色主题时
  // 主文字仍是 #1a1a1a，与深色背景糊在一起（如红旗壁纸时钟看不清）。
  // 现在把"壁纸亮"也参与文字色决策：壁纸亮 → 沿用主题色；壁纸暗 → 强制浅色 +
  // 加深色阴影保持可读。
  const isBrightWallpaper = brightWallpaper;
  // 只在"浅色主题 + 浅色壁纸"时使用深色文字；其他三种组合都强制浅色文字
  // （深色主题不论壁纸深浅都浅色；浅色主题遇到深色壁纸也必须切到浅色）。
  const useDarkText = !isDark && isBrightWallpaper;

  return {
    isDark: isDark,
    // Glass: adapt to wallpaper brightness for better visibility
    glassBg: isDark
      ? (isBrightWallpaper ? 'rgba(20,20,30,0.15)' : 'rgba(20,20,30,0.12)')
      : (isBrightWallpaper ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.45)'),
    glassBorder: isDark ? 'rgba(255,255,255,0.18)' : 'rgba(255,255,255,0.35)',
    glassHeader: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.3)',
    // Text: 由主题 + 壁纸亮度共同决定。壁纸暗时强制浅色 + 深阴影；
    // 壁纸亮且主题是浅色才用深色文字。textShadow 同步：浅色文字配深色阴影。
    textPrimary: useDarkText ? '#1a1a1a' : '#f0f0f0',
    textSecondary: useDarkText ? '#444444' : '#d0d0d0',
    textMuted: useDarkText
      ? (isBrightWallpaper ? '#666666' : '#888888')
      : (isBrightWallpaper ? '#d0d0d0' : '#b0b0b0'),
    textShadow: useDarkText
      ? '0 1px 2px rgba(255,255,255,0.5)'
      : '0 1px 3px rgba(0,0,0,0.6)',
    // Input
    inputBg: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.6)',
    inputBorder: isDark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.06)',
    // Search bar
    searchBg: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.25)',
    searchBorder: isDark ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.35)',
    // Dock
    dockBg: isDark ? 'rgba(20,20,30,0.15)' : 'rgba(255,255,255,0.2)',
    dockBorder: isDark ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.35)',
    // Sidebar
    sidebarBg: isDark ? 'rgba(10,10,20,0.12)' : 'rgba(255,255,255,0.45)',
    sidebarBorder: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(255,255,255,0.3)',
    // Shadows — softer, more subtle
    shadow: isDark ? '0 1px 8px rgba(0,0,0,0.15)' : '0 1px 8px rgba(0,0,0,0.06)',
    shadowLg: isDark ? '0 2px 16px rgba(0,0,0,0.2)' : '0 2px 16px rgba(0,0,0,0.06)',
    // Accent
    accent: isDark ? 'rgba(59,130,246,0.65)' : 'rgba(59,130,246,0.8)',
  };
}
