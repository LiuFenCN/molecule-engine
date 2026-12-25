import { useNavStore } from '@/stores/navStore';
import { useShallow } from 'zustand/react/shallow';
import { useThemeColors } from '@/hooks/useTheme';
import { useState, useEffect } from 'react';
import { getSortedGroups } from '@/lib/storage';
import { useViewport } from '@/lib/responsive';

// 提取页名前缀的 emoji —— 「🏠 首页」→ 「🏠」，「搜索发现」→ null。
// 覆盖常见单 codepoint emoji + 修饰符（U+FE0F）+ ZWJ 组合（U+200D）。
function extractLeadingEmoji(name: string): string | null {
  if (!name) return null;
  // 一个常见 emoji 段：Extended_Pictographic + 可选 FE0F/200D，循环 1-3 次
  const m = name.match(/^((?:[\p{Extended_Pictographic}][\uFE0F\u200D]?){1,3}[\p{Extended_Pictographic}]?)/u);
  if (!m) return null;
  const emoji = m[1];
  const rest = name.slice(m[0].length);
  // 要求后面紧跟空格（或只有 emoji 本身）才算真正的 emoji 前缀
  if (!rest || rest.startsWith(' ') || rest.startsWith('\u3000')) return emoji;
  return null;
}

// ★ 2026-10-05 侧栏视觉重做（用户反馈「左边这个菜单好丑」）。
// 旧版用 8 套高饱和渐变（珊瑚/丁香/樱粉/薄荷…）铺满一列，视觉噪音极大。
// ★ 2026-12-18 Apple 化：连这 8 组淡色也去掉了 —— HIG 的侧栏（Finder /
//   系统设置 / 邮件）只有一个选中底色 + 一个强调色，页面之间不做色彩区分。
//   选中态 = systemBlue 的 14% 淡底 + accent 图标 + 600 字重，其余一律中性。

/**
 * ★ 2026-10-05 第六轮：页面图标从「文字/字母」改为**绘制的简约线性图标**。
 * 用户反馈「左侧菜单图标目前是文字」——原来无 emoji 时只显示首字母（首/软/学…），
 * 一列单字辨认度很低。
 *
 * 全部用 24×24 viewBox 的 stroke 风格（stroke-width 1.7、圆头圆角），
 * 视觉重量统一、任意颜色下都清晰；未收录的页面名回退到首字母。
 */
const PAGE_ICONS: Record<string, string> = {
  // 首页：屋顶 + 门
  home: 'M3.5 10.6 12 3.6l8.5 7M5.6 9.2V19a1.4 1.4 0 0 0 1.4 1.4h10a1.4 1.4 0 0 0 1.4-1.4V9.2M9.8 20.4v-5.2a2.2 2.2 0 0 1 4.4 0v5.2',
  // AI：主星 + 副星
  ai: 'M11 3.2l1.7 4.6 4.6 1.7-4.6 1.7L11 15.8 9.3 11.2 4.7 9.5l4.6-1.7zM18 14.4l.9 2.4 2.4.9-2.4.9-.9 2.4-.9-2.4-2.4-.9 2.4-.9z',
  // 软件：四个圆角块
  software: 'M4.2 4.2h6v6h-6zM13.8 4.2h6v6h-6zM4.2 13.8h6v6h-6zM13.8 13.8h6v6h-6z',
  // 学习：翻开的书
  study: 'M12 6.6C10.4 5.1 8.4 4.4 4 4.4v13c4.4 0 6.4.7 8 2.2 1.6-1.5 3.6-2.2 8-2.2v-13c-4.4 0-6.4.7-8 2.2zM12 6.6v13',
  // 设计：调色板 + 三个色点
  design: 'M12 3.4c-4.8 0-8.6 3.5-8.6 7.9 0 2.5 1.2 4 3 4h1.8c1 0 1.8.8 1.8 1.8 0 .5-.2.9-.5 1.3-.3.4-.5.8-.5 1.2 0 1 .9 1.8 2 1.8 4.8 0 8.6-3.5 8.6-7.9S16.8 3.4 12 3.4zM7.6 9.6h.01M10.4 7.2h.01M14 7.2h.01M16.8 9.6h.01',
  // CG：立方体 + 三条棱
  cg: 'M12 3.2 20.4 7.6v8.8L12 20.8 3.6 16.4V7.6zM3.6 7.6 12 12l8.4-4.4M12 12v8.8',
  // 开发：代码括号 + 斜杠
  dev: 'M8.6 7.4 4.2 12l4.4 4.6M15.4 7.4 19.8 12l-4.4 4.6M13.6 4.6l-3.2 14.8',
  // 影音：圆圈 + 播放三角
  media: 'M12 3.4a8.6 8.6 0 1 1 0 17.2 8.6 8.6 0 0 1 0-17.2zM10.2 8.8l5.4 3.2-5.4 3.2z',
  // 游戏：手柄
  game: 'M7.4 8.4h9.2a4.6 4.6 0 0 1 4.5 5.6l-.5 2.4a2.3 2.3 0 0 1-4.2.8L15 15.4H9l-1.4 1.8a2.3 2.3 0 0 1-4.2-.8l-.5-2.4a4.6 4.6 0 0 1 4.5-5.6zM7.4 11.6v2.4M6.2 12.8h2.4M15.6 12.2h.01M17.6 13.8h.01',
  // 新媒体：喇叭
  media2: 'M4 10.2v3.6h3.4L12 17.4V6.6L7.4 10.2zM15.6 9.2a4.2 4.2 0 0 1 0 5.6M18.4 6.6a8 8 0 0 1 0 10.8',
  // 音乐 / 视频 / 图片等常见别名
  music: 'M9 18.2V6.4l10-2v11.6M9 18.2a2.6 2.6 0 1 1-5.2 0 2.6 2.6 0 0 1 5.2 0zM19 16a2.6 2.6 0 1 1-5.2 0 2.6 2.6 0 0 1 5.2 0z',
  video: 'M3.6 6.4h11.2v11.2H3.6zM14.8 10.4l5.6-3.2v9.6l-5.6-3.2z',
  photo: 'M3.8 5.4h16.4v13.2H3.8zM3.8 15.4l4.6-4.4 4 3.6 3.4-3 4.4 4M8.6 9.6h.01',
  news: 'M4 5.2h12.6v13.6H4zM16.6 9.2h3.4v9.6h-3.4zM7 8.6h6.6M7 11.6h6.6M7 14.6h4',
  tools: 'M14.8 6.2a3.8 3.8 0 0 0 4.8 4.8l-8 8a2.6 2.6 0 0 1-3.6-3.6zM6.2 4.4l2 2M4.4 6.2l2 2',
  shop: 'M4.4 8.4h15.2l-1.2 11.2H5.6zM8.4 8.4V6.6a3.6 3.6 0 0 1 7.2 0v1.8',
  book: 'M5 4.6h11a1.4 1.4 0 0 1 1.4 1.4v14H6.4A1.4 1.4 0 0 1 5 18.6zM5 18.6a1.4 1.4 0 0 1 1.4-1.4h11',
  life: 'M12 20.4S3.8 15.6 3.8 9.6a4.6 4.6 0 0 1 8.2-2.8 4.6 4.6 0 0 1 8.2 2.8c0 6-8.2 10.8-8.2 10.8z',
  work: 'M4 8.2h16v11.4H4zM9 8.2V6a1.4 1.4 0 0 1 1.4-1.4h3.2A1.4 1.4 0 0 1 15 6v2.2M4 12.6h16',
  sport: 'M12 3.6a8.4 8.4 0 1 1 0 16.8 8.4 8.4 0 0 1 0-16.8zM8.4 8.4l3.6 3.6 3.6-3.6M12 12v4.8',
  food: 'M6.4 3.8v7.6a2.4 2.4 0 0 0 4.8 0V3.8M8.8 3.8v17M17.4 3.8c-1.6 1.4-2.4 3.4-2.4 6 0 1.8.8 2.8 2.4 3v7.4',
};

/** 按页面名猜图标类型（中文名 + 英文 id 都能命中）。 */
function pickPageIcon(name: string, id: string): string | null {
  const n = (name || '').toLowerCase();
  const hay = `${n} ${(id || '').toLowerCase()}`;
  // 先按页面名里的关键词匹配，顺序即优先级
  const rules: Array<[RegExp, string]> = [
    [/首页|主页|home/, 'home'],
    [/\bai\b|人工智能|智能/, 'ai'],
    [/软件|工具|应用|software|app|tool/, 'software'],
    [/学习|教育|课程|study|learn|book/, 'study'],
    [/设计|创意|design/, 'design'],
    [/\bcg\b|三维|模型|cg/, 'cg'],
    [/开发|编程|代码|dev|code/, 'dev'],
    [/影音|视频|影视|media|video/, 'media'],
    [/音乐|music|歌/, 'music'],
    [/游戏|game|玩/, 'game'],
    [/新媒体|资讯|新闻|media|news/, 'news'],
    [/图片|相册|photo|图/, 'photo'],
    [/生活|life|日常/, 'life'],
    [/工作|办公|work|job/, 'work'],
    [/运动|sport|体育/, 'sport'],
    [/美食|food|吃/, 'food'],
    [/购物|商城|shop|买/, 'shop'],
  ];
  for (const [re, key] of rules) {
    if (re.test(hay)) return PAGE_ICONS[key];
  }
  return PAGE_ICONS[hay.trim()] || null;
}

export function NavSidebar({ minimalMode, onHoverChange }: { minimalMode?: boolean; onHoverChange?: (expanded: boolean, width: number) => void }) {
  const { links, currentGroup, setCurrentGroup } = useNavStore(useShallow((s) => ({ links: s.links, currentGroup: s.currentGroup, setCurrentGroup: s.setCurrentGroup })));
  const tc = useThemeColors();
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);
  const vp = useViewport();
  const groups = getSortedGroups(links);

  // ★ 2026-10-06 九轮整改：侧栏动画「太硬」。
  //   原来用的是 Tailwind `transition-all duration-300` + `duration-200`，
  //   cubic-bezier 是浏览器默认的 `ease`（0.25,0.1,0.25,1）——
  //   起步快、收尾急，鼠标扫过一列图标时像「啪」地跳，缺少惯性感。
  //
  // ★ 2026-12-18 Apple 化：曲线收敛到 HIG 的两条 ——
  //   位移用 0.32/0.72/0/1（起步克制、末端稳定，Apple 的 sheet/popover 曲线），
  //   颜色用 0.25/0.8/0.35/1。旧版 0.34/1.32 的过冲会让图标"弹一下"，
  //   在一条竖排 8 项的侧栏里连续触发，看起来像界面在抖。
  const EASE_WIDTH = 'cubic-bezier(0.32, 0.72, 0, 1)';
  const EASE_SOFT = 'cubic-bezier(0.25, 0.8, 0.35, 1)';
  // 时长：420 → 300ms。Apple 的侧栏收放不会让人"等动画"。
  const DUR_WIDTH = 300;
  const DUR_ICON = 180;

  // ★ 2026-10-05 侧栏宽度随视口收窄：平板竖屏 56px 会挤掉图标，
  // 窄屏直接压到 46px，展开态 80 → 68px。图标尺寸也一起缩。
  //
  // ★ 2026-10-06 第十二轮再收一档（用户反馈「平板和手机上适当宽度缩窄，图标缩小」）：
  //   手机  46 → 42（折叠）/ 68 → 62（展开）
  //   平板  50 → 46（折叠）/ 74 → 68（展开）
  //   桌面  56 → 56（折叠）/ 80 → 78（展开，桌面只微调）
  //   图标盒比例 0.72 → 0.68，线性图标比例 0.56 → 0.54（整体视觉更紧凑）。
  //   ⚠️ 侧栏宽度会通过 onHoverChange 回传，Nav 主内容的 paddingLeft 跟随，
  //      dock 的 left 也用它 —— 改这里三处会一起动，不要单独改某一项。
  const collapsedW = vp.narrow ? 42 : vp.compact ? 46 : 56;
  const expandedW = vp.narrow ? 62 : vp.compact ? 68 : 78;
  const curW = isExpanded ? expandedW : collapsedW;
  const iconBox = Math.round(curW * 0.68);
  const emojiSize = Math.round(iconBox * 0.5);
  const letterSize = Math.round(iconBox * 0.33);

  // Auto-collapse on mobile when group is selected
  useEffect(() => {
    if (window.innerWidth < 640 && currentGroup) {
      setIsExpanded(false);
    }
  }, [currentGroup]);

  // 用户 2026-09-03 反馈「动态居中」：同步通知 Nav 当前 sidebar 折叠/展开态，
  // 让主内容 paddingLeft 跟随，避免视觉上偏左。
  // ★ 2026-10-05：同时回传实际宽度（响应式后不再是固定 56/80）。
  useEffect(() => {
    onHoverChange?.(isExpanded, curW);
  }, [isExpanded, curW, onHoverChange]);

  if (groups.length === 0) return null;

  return (
    <div
      className="fixed left-0 top-0 z-30 flex h-full flex-col items-center py-3"
      style={{
        width: curW,
        background: tc.sidebarBg,
        // ★ 2026-12-18：saturate 1.25 → 1.8（Apple 材质靠提高饱和度让背后的
        //   壁纸颜色透出来，而不是靠加白）；右边线改 0.5px 内描边，
        //   去掉旧版那条 1px 白边 + 12px 白色外发光（浅色下像一道"雾墙"）。
        backdropFilter: 'blur(30px) saturate(180%)',
        WebkitBackdropFilter: 'blur(30px) saturate(180%)',
        boxShadow: `inset -0.5px 0 0 ${tc.sidebarBorder}`,
        opacity: minimalMode ? 0 : 1,
        transform: minimalMode ? 'translateX(-100%)' : 'translateX(0)',
        pointerEvents: minimalMode ? 'none' : 'auto',
        // ★ 2026-10-06：柔和缓动（见上方 EASE_WIDTH 注释）
        transition: `width ${DUR_WIDTH}ms ${EASE_WIDTH}, opacity ${DUR_WIDTH}ms ${EASE_WIDTH}, transform ${DUR_WIDTH}ms ${EASE_WIDTH}`,
      }}
      onMouseEnter={() => setIsExpanded(true)}
      onMouseLeave={() => setIsExpanded(false)}
    >
      <div
        className="flex flex-1 flex-col items-center"
        style={{
          overflowY: 'auto',
          overflowX: 'hidden',
          scrollbarWidth: 'none',
          // ★ 2026-10-05：项目多 + 视口矮时（平板横屏 820px 实测仍需滚动）
          // 底部页面会被截断。收紧上下留白与项目间距，让更多项目一屏可见；
          // 仍放不下时靠内部滚动兜底（不再显示滚动条，视觉更干净）。
          gap: vp.shortViewport ? 2 : vp.narrow ? 3 : 8,
          paddingTop: vp.shortViewport ? 6 : 32,
          paddingBottom: vp.shortViewport ? 6 : 32,
        }}
      >
        {groups.map((g) => {
          const isActive = currentGroup === g.id;
          const isHovered = hoveredId === g.id;
          // 优先级：绘制的线性图标 > emoji > 首字母
          // （用户反馈「左侧菜单图标目前是文字」——首字母辨认度太低）
          const pageIcon = pickPageIcon(g.name, g.id);
          const emoji = pageIcon ? null : extractLeadingEmoji(g.name);
          // 激活项用强调色（HIG：选中 = 淡底 + accent 前景），未激活用次级文字色
          const glyphColor = isActive ? tc.accent : tc.textSecondary;
          // 取剩下的第一个字符作为字母头像（如「🏠 首页」→「首」）
          const nameNoEmoji = (g.name || '?').replace(/^(?:[\p{Extended_Pictographic}][\uFE0F\u200D]?){1,3}[\p{Extended_Pictographic}]?\s*/u, '').trim();
          const letter = (nameNoEmoji.charAt(0) || '?').toUpperCase();
          return (
            <button
              key={g.id}
              onClick={() => setCurrentGroup(g.id)}
              onMouseEnter={() => setHoveredId(g.id)}
              onMouseLeave={() => setHoveredId(null)}
              title={g.name}
              className="group ap-press flex flex-col items-center rounded-lg"
              style={{
                // ⚠️ 必须 flexShrink:0：侧栏是 flex 列 + overflow-y:auto，
                // 项目总高超过一屏时 item 会被 flex 压缩 —— 表现就是文字底部被切掉
                // （字号降到 10px 后尤其明显）。压缩不该用来"塞进一屏"，要允许滚动。
                flexShrink: 0,
                paddingTop: vp.shortViewport ? 2 : 6,
                paddingBottom: vp.shortViewport ? 2 : 6,
                paddingLeft: 4,
                paddingRight: 4,
                background: 'transparent',
                // 选中不再放大整行（旧 scale(1.05) 会让相邻两行文字基线错位）
                transition: `background-color ${DUR_ICON}ms ${EASE_SOFT}`,
              }}
            >
              {/* 视觉（2026-12-18）：未激活 = 中性薄玻璃；激活 = accent 14% 淡底 +
                  accent 图标。Apple 的侧栏选中项不发光、不渐变、不缩放。 */}
              <div
                className="flex items-center justify-center"
                style={{
                  width: iconBox,
                  height: iconBox,
                  borderRadius: Math.round(iconBox * 0.3),
                  background: isActive
                    ? (tc.isDark ? 'rgba(10, 132, 255, 0.24)' : 'rgba(0, 113, 227, 0.12)')
                    : isHovered
                      ? (tc.isDark ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.72)')
                      : (tc.isDark ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.46)'),
                  boxShadow: `inset 0 0 0 0.5px ${
                    isActive
                      ? (tc.isDark ? 'rgba(10,132,255,0.45)' : 'rgba(0,113,227,0.20)')
                      : (tc.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.60)')
                  }`,
                  transition: `background-color ${DUR_ICON}ms ${EASE_SOFT}, box-shadow ${DUR_ICON}ms ${EASE_SOFT}`,
                }}
              >
                {pageIcon ? (
                  // 绘制的线性图标：未激活 72% 不透明度降噪，激活实心 accent
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke={glyphColor}
                    strokeWidth={1.8}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    style={{
                      width: Math.round(iconBox * 0.54),
                      height: Math.round(iconBox * 0.54),
                      opacity: isActive ? 1 : 0.78,
                    }}
                  >
                    <path d={pageIcon} />
                  </svg>
                ) : emoji ? (
                  <span
                    className="leading-none"
                    style={{
                      fontSize: emojiSize,
                      filter: isActive ? 'saturate(1.1)' : 'saturate(0.7) opacity(0.9)',
                    }}
                  >
                    {emoji}
                  </span>
                ) : (
                  <span
                    className="font-semibold"
                    style={{
                      fontSize: letterSize,
                      color: glyphColor,
                    }}
                  >
                    {letter}
                  </span>
                )}
              </div>
              <span
                className="truncate text-center"
                style={{
                  maxWidth: curW - 6,
                  marginTop: vp.shortViewport ? 1 : 4,
                  // ★ 2026-12-18：10px → 11–13px。10px 的中文在 1x 屏上会丢笔画
                  //   （系统字体在 10px 直接放弃细横），看起来像"被切了一半"，
                  //   这不是溢出，是字号太小；HIG 的侧栏标签最低 11px。
                  fontSize: Math.min(13, Math.max(11, Math.round(curW * 0.18))),
                  fontWeight: isActive ? 600 : 500,
                  // ⚠️ 行高不能贴 1.2：`.truncate` 带 overflow:hidden，
                  // 而中文 10px 的墨迹高度约 1.35em —— 行高 1.2 会把字底切掉。
                  lineHeight: 1.5,
                  color: isActive ? tc.accent : tc.textSecondary,
                  transition: `color ${DUR_ICON}ms ${EASE_SOFT}`,
                }}
              >
                {nameNoEmoji || g.name}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
