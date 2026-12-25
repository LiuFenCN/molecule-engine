// cathi 主题皮肤注册表
// 三套主题（动森 / 终末地 / 液态玻璃）基于 GitHub 仓库 cathi-ui 的设计语言：
//   - 动森  → cathi-ui 默认「治愈系」调色（奶油纸感 + 薄荷绿 + 暖琥珀）
//   - 终末地 → 工业暗黑 + 琥珀黄（黑底黄字）
//   - 液态玻璃 → 苹果风磨砂通透（按壁纸亮度自适应）— 2026-09-03 用户指定为默认主题
//
// 每套主题返回 useThemeColors() 的完整 token 形状，命中后直接覆盖默认 light/dark 逻辑。

export interface CathiThemeTokens {
  isDark: boolean;
  glassBg: string;
  glassBorder: string;
  glassHeader: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  textShadow: string;
  inputBg: string;
  inputBorder: string;
  searchBg: string;
  searchBorder: string;
  dockBg: string;
  dockBorder: string;
  sidebarBg: string;
  sidebarBorder: string;
  shadow: string;
  shadowLg: string;
  accent: string;
}

export interface CathiThemeDef {
  id: string;
  name: string;
  desc: string;
  preview: [string, string];
  /** 日间 token（isDark=false 时命中）。null = 走默认 light/dark 逻辑（仅「经典紫蓝」用） */
  tokens: CathiThemeTokens | null;
  /**
   * 夜间 token。为 null/缺省时夜间仍用 tokens（固定风格皮肤）。
   * 2026-09-06：用户反馈「日夜切换没做好」——此前所有皮肤只有一套 token，
   * 切到浅色毫无变化。现在每套皮肤都提供 day/night 双份。
   */
  tokensDark?: CathiThemeTokens | null;
}

/** navTheme 的默认值 — 2026-09-03 用户指定液态玻璃为新默认 */
export const DEFAULT_NAV_THEME = 'liquidglass';

export const CATHI_THEMES: CathiThemeDef[] = [
  {
    id: 'dongsen',
    name: '动森',
    desc: '治愈系 · 奶油薄荷',
    preview: ['#18c2b3', '#ffb454'],
    tokens: {
      isDark: false,
      glassBg: 'rgba(255, 253, 246, 0.62)',
      glassBorder: 'rgba(217, 199, 156, 0.70)',
      glassHeader: 'rgba(255, 253, 246, 0.50)',
      textPrimary: '#574430',
      textSecondary: '#8a7659',
      textMuted: '#b6a688',
      textShadow: '0 1px 2px rgba(255, 253, 246, 0.6)',
      inputBg: 'rgba(255, 255, 255, 0.70)',
      inputBorder: 'rgba(217, 199, 156, 0.80)',
      searchBg: 'rgba(255, 255, 255, 0.60)',
      searchBorder: 'rgba(217, 199, 156, 0.80)',
      dockBg: 'rgba(255, 253, 246, 0.55)',
      dockBorder: 'rgba(217, 199, 156, 0.70)',
      sidebarBg: 'rgba(255, 253, 246, 0.60)',
      sidebarBorder: 'rgba(217, 199, 156, 0.60)',
      shadow: '0 4px 0 rgba(87,68,48,0.10), 0 8px 16px rgba(87,68,48,0.12)',
      shadowLg: '0 6px 0 rgba(87,68,48,0.14), 0 14px 28px rgba(87,68,48,0.16)',
      accent: 'rgba(24, 194, 179, 0.95)',
    },
    // 夜间：同色系压暗（深可可底 + 暖米字 + 薄荷点缀），保留治愈感但适合暗光环境
    tokensDark: {
      isDark: true,
      glassBg: 'rgba(38, 30, 24, 0.55)',
      glassBorder: 'rgba(255, 208, 140, 0.28)',
      glassHeader: 'rgba(255, 208, 140, 0.10)',
      textPrimary: '#f6ece0',
      textSecondary: 'rgba(246, 236, 224, 0.82)',
      textMuted: 'rgba(246, 236, 224, 0.55)',
      textShadow: '0 1px 3px rgba(0,0,0,0.55)',
      inputBg: 'rgba(255, 255, 255, 0.10)',
      inputBorder: 'rgba(255, 208, 140, 0.30)',
      searchBg: 'rgba(255, 255, 255, 0.08)',
      searchBorder: 'rgba(255, 208, 140, 0.28)',
      dockBg: 'rgba(38, 30, 24, 0.60)',
      dockBorder: 'rgba(255, 208, 140, 0.26)',
      sidebarBg: 'rgba(30, 24, 18, 0.60)',
      sidebarBorder: 'rgba(255, 208, 140, 0.20)',
      shadow: '0 4px 0 rgba(0,0,0,0.22), 0 8px 18px rgba(0,0,0,0.35)',
      shadowLg: '0 6px 0 rgba(0,0,0,0.26), 0 14px 32px rgba(0,0,0,0.42)',
      accent: 'rgba(24, 194, 179, 0.95)',
    },
  },
  {
    id: 'endfield',
    name: '终末地',
    desc: '工业暗黑 · 琥珀黄',
    preview: ['#ffb000', '#1a1712'],
    // 日间：工业档案纸（米黄纸感 + 深褐字），保留琥珀识别色
    tokens: {
      isDark: false,
      glassBg: 'rgba(240, 230, 210, 0.62)',
      glassBorder: 'rgba(120, 96, 56, 0.35)',
      glassHeader: 'rgba(240, 230, 210, 0.50)',
      textPrimary: '#2b2318',
      textSecondary: '#4a3d2a',
      textMuted: '#7a6a4e',
      textShadow: '0 1px 2px rgba(255, 250, 235, 0.6)',
      inputBg: 'rgba(255, 252, 244, 0.75)',
      inputBorder: 'rgba(120, 96, 56, 0.40)',
      searchBg: 'rgba(255, 252, 244, 0.65)',
      searchBorder: 'rgba(120, 96, 56, 0.40)',
      dockBg: 'rgba(240, 230, 210, 0.60)',
      dockBorder: 'rgba(120, 96, 56, 0.35)',
      sidebarBg: 'rgba(240, 230, 210, 0.62)',
      sidebarBorder: 'rgba(120, 96, 56, 0.30)',
      shadow: '0 2px 10px rgba(87, 68, 40, 0.14)',
      shadowLg: '0 4px 22px rgba(87, 68, 40, 0.18)',
      accent: 'rgba(214, 138, 0, 0.95)',
    },
    // 夜间：原工业暗黑（黑底琥珀）
    tokensDark: {
      isDark: true,
      glassBg: 'rgba(22, 19, 14, 0.60)',
      glassBorder: 'rgba(255, 176, 0, 0.40)',
      glassHeader: 'rgba(255, 176, 0, 0.10)',
      textPrimary: '#f6e7c1',
      textSecondary: '#e3c98c',
      textMuted: '#b89a5e',
      textShadow: '0 1px 3px rgba(0,0,0,0.85)',
      inputBg: 'rgba(255, 176, 0, 0.10)',
      inputBorder: 'rgba(255, 176, 0, 0.35)',
      searchBg: 'rgba(28, 24, 18, 0.65)',
      searchBorder: 'rgba(255, 176, 0, 0.35)',
      dockBg: 'rgba(22, 19, 14, 0.62)',
      dockBorder: 'rgba(255, 176, 0, 0.40)',
      sidebarBg: 'rgba(16, 14, 10, 0.62)',
      sidebarBorder: 'rgba(255, 176, 0, 0.30)',
      shadow: '0 2px 12px rgba(0,0,0,0.55)',
      shadowLg: '0 4px 26px rgba(0,0,0,0.65)',
      accent: 'rgba(255, 176, 0, 0.95)',
    },
  },
  {
    // 液态玻璃按壁纸亮度动态计算，见 liquidGlassTokens()
    id: 'liquidglass',
    name: '液态玻璃',
    desc: '苹果风 · 磨砂通透',
    preview: ['#0a84ff', '#5e5ce6'],
    tokens: null,
  },
];

export const CATHI_THEME_MAP: Record<string, CathiThemeDef> = Object.fromEntries(
  CATHI_THEMES.map((t) => [t.id, t])
);

// 液态玻璃：日/夜两套玻璃。
// 2026-09-06 修复「日夜切换没做好」：此前只按壁纸亮度算（bright 参数），
// themeMode 根本没参与——点 ☀/☾ 按钮页面毫无变化。现在日夜由 themeMode 决定，
// 壁纸亮度降级为二级微调：夜间遇到亮壁纸要压深玻璃保证白字对比，
// 日间遇到暗壁纸要提亮玻璃保证黑字对比。
export function liquidGlassTokens(isLight: boolean, brightWallpaper = false): CathiThemeTokens {
  // ★ 2026-12-18 Apple 化：整套 token 改成 Apple 系统语义色 + 材质厚度。
  //   旧值的问题不是「不好看」，而是**没有语义**：0.28 / 0.32 / 0.34 三个
  //   几乎一样的透明度却是三种不同的东西（面板 / 搜索框 / 侧栏），
  //   叠在一起既分不出层次，白字黑字又各自为政。
  //   现在按 HIG 的 material 分层：面板 0.62、浮起控件 0.55、栏 0.60；
  //   文字统一取 label / secondaryLabel / tertiaryLabel 三档。
  //   强调色取 systemBlue（浅色 #0071e3，深色 #0a84ff），全天只有一个强调色。
  const t: CathiThemeTokens = isLight
    ? {
      isDark: false,
      glassBg: 'rgba(255, 255, 255, 0.62)',
      glassBorder: 'rgba(255, 255, 255, 0.72)',
      glassHeader: 'rgba(255, 255, 255, 0.50)',
      textPrimary: '#1d1d1f',
      textSecondary: 'rgba(0, 0, 0, 0.60)',
      textMuted: 'rgba(0, 0, 0, 0.38)',
      textShadow: '0 1px 2px rgba(255,255,255,0.45)',
      inputBg: 'rgba(255, 255, 255, 0.55)',
      inputBorder: 'rgba(0, 0, 0, 0.08)',
      searchBg: 'rgba(255, 255, 255, 0.58)',
      searchBorder: 'rgba(0, 0, 0, 0.07)',
      dockBg: 'rgba(255, 255, 255, 0.55)',
      dockBorder: 'rgba(255, 255, 255, 0.70)',
      sidebarBg: 'rgba(250, 250, 252, 0.58)',
      sidebarBorder: 'rgba(0, 0, 0, 0.07)',
      shadow: '0 1px 2px rgba(0,0,0,0.05), 0 6px 16px rgba(0,0,0,0.06)',
      shadowLg: '0 2px 6px rgba(0,0,0,0.06), 0 16px 40px rgba(0,0,0,0.14)',
      accent: '#0071e3',
    }
    : {
      isDark: true,
      // 夜间：Apple 的 dark material 是「近黑中性灰」而不是纯黑，
      // 纯黑叠在壁纸上会显脏，且失去玻璃的通透感。
      glassBg: 'rgba(28, 28, 30, 0.58)',
      glassBorder: 'rgba(255, 255, 255, 0.14)',
      glassHeader: 'rgba(255, 255, 255, 0.08)',
      textPrimary: '#f5f5f7',
      textSecondary: 'rgba(235, 235, 245, 0.62)',
      textMuted: 'rgba(235, 235, 245, 0.38)',
      textShadow: '0 1px 4px rgba(0,0,0,0.45)',
      inputBg: 'rgba(120, 120, 128, 0.24)',
      inputBorder: 'rgba(255, 255, 255, 0.12)',
      searchBg: 'rgba(120, 120, 128, 0.20)',
      searchBorder: 'rgba(255, 255, 255, 0.10)',
      dockBg: 'rgba(28, 28, 30, 0.55)',
      dockBorder: 'rgba(255, 255, 255, 0.13)',
      sidebarBg: 'rgba(24, 24, 26, 0.55)',
      sidebarBorder: 'rgba(255, 255, 255, 0.10)',
      shadow: '0 1px 2px rgba(0,0,0,0.34), 0 6px 18px rgba(0,0,0,0.32)',
      shadowLg: '0 2px 8px rgba(0,0,0,0.40), 0 18px 44px rgba(0,0,0,0.46)',
      accent: '#0a84ff',
    };

  // 二级微调：保证文字与背景的对比度始终够用
  if (isLight && !brightWallpaper) {
    t.glassBg = 'rgba(255, 255, 255, 0.66)';
    t.dockBg = 'rgba(255, 255, 255, 0.60)';
    t.sidebarBg = 'rgba(250, 250, 252, 0.66)';
  }
  if (!isLight && brightWallpaper) {
    // 夜间+亮壁纸（彩色/亮图）：玻璃加深，避免白字泛光
    t.glassBg = 'rgba(20, 20, 22, 0.66)';
    t.dockBg = 'rgba(20, 20, 22, 0.62)';
    t.sidebarBg = 'rgba(20, 20, 22, 0.66)';
  }

  // ★ 2026-10-06 关键修复：**日间模式此前完全不看壁纸亮度**。
  //
  // 根因（用户截图 1642×1131 实测：全图 0.517 / 上45% 0.546 / 时钟区 0.394）：
  //   老逻辑只在 `!isLight && brightWallpaper`（夜间+亮壁纸）分支切深色字，
  //   `isLight`（日间）分支无论壁纸多亮都返回 `#1a1a1a` 深色字。
  //   也就是说「日间 + 亮壁纸」永远是黑字 —— 而这张壁纸时钟区平均只有
  //   0.394（偏暗！），黑字压在深色水花上几乎看不清（截图实测）。
  //   顺带发现阈值方向也反了：0.546 < 0.58 判为「暗壁纸」，
  //   但 `brightWallpaper` 的语义是"壁纸亮 → 需要深色字"，
  //   0.546 已经偏亮却被判暗，日间分支又忽略它，结论纯属巧合。
  //
  // 正确判定：日间也要看壁纸。
  //   壁纸偏亮（> 0.58）→ 深色字（黑字压亮背景才看得清）
  //   壁纸偏暗（<= 0.58）→ 浅色字 + 深色玻璃（白字压暗背景）
  if (isLight && brightWallpaper) {
    // 日间 + 亮壁纸：深字 + 白玻璃
    t.textPrimary = '#1d1d1f';
    t.textSecondary = 'rgba(0, 0, 0, 0.62)';
    t.textMuted = 'rgba(0, 0, 0, 0.38)';
    t.textShadow = '0 1px 3px rgba(255,255,255,0.65)';
    t.glassBg = 'rgba(255, 255, 255, 0.55)';
    t.dockBg = 'rgba(255, 255, 255, 0.50)';
    t.sidebarBg = 'rgba(250, 250, 252, 0.56)';
  } else if (!isLight && brightWallpaper) {
    // 夜间 + 亮壁纸：白字不可读 → 切深色文字
    t.textPrimary = '#1d1d1f';
    t.textSecondary = 'rgba(0, 0, 0, 0.62)';
    t.textMuted = 'rgba(0, 0, 0, 0.38)';
    t.textShadow = '0 1px 3px rgba(255,255,255,0.65)';
    t.isDark = false; // 供 NavClock 等处判断「该配深色描边」
    t.glassBg = 'rgba(255, 255, 255, 0.62)';
    t.glassBorder = 'rgba(255, 255, 255, 0.72)';
    t.glassHeader = 'rgba(255, 255, 255, 0.48)';
    t.dockBg = 'rgba(255, 255, 255, 0.56)';
    t.dockBorder = 'rgba(255, 255, 255, 0.70)';
    t.sidebarBg = 'rgba(250, 250, 252, 0.62)';
    t.sidebarBorder = 'rgba(0, 0, 0, 0.07)';
  } else if (isLight && !brightWallpaper) {
    // ★ 2026-10-06 新增：日间 + 暗壁纸。
    //   老逻辑此处保留深字，但实测深字压在 0.394 的暗背景上不可读。
    //   改用浅色字，并把玻璃压深（否则白字压在近白玻璃上同样看不见 ——
    //   这是「日间模式」最尴尬的一点：玻璃天生是白的，浅色字必须靠深玻璃承载）。
    t.textPrimary = '#f5f5f7';
    t.textSecondary = 'rgba(235,235,245,0.62)';
    t.textMuted = 'rgba(235,235,245,0.38)';
    t.textShadow = '0 1px 3px rgba(0,0,0,0.45)';
    // isDark 保持 false（仍是日间），但玻璃整体转深色玻璃
    t.isDark = true;   // 让 NavClock 知道该用深色描边
    t.glassBg = 'rgba(22, 22, 24, 0.58)';
    t.glassBorder = 'rgba(255, 255, 255, 0.14)';
    t.glassHeader = 'rgba(0, 0, 0, 0.18)';
    t.dockBg = 'rgba(22, 22, 24, 0.56)';
    t.dockBorder = 'rgba(255, 255, 255, 0.14)';
    t.sidebarBg = 'rgba(16, 16, 18, 0.60)';
    t.sidebarBorder = 'rgba(255, 255, 255, 0.12)';
  }
  return t;
}
