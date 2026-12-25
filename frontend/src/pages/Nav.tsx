import { useEffect, useState, useRef, useCallback, lazy, Suspense } from 'react';
import { useNavStore, type NavItem, type DockPosition, type ThemeMode } from '@/stores/navStore';
import { useShallow } from 'zustand/react/shallow';
import { folderPopupOpen } from '@/stores/folderPopup';
import { useTheme, useThemeColors } from '@/hooks/useTheme';
import { NavSearchBar } from '@/components/nav/NavSearchBar';
import { NavIconGrid } from '@/components/nav/NavIconGrid';
import { NavDock } from '@/components/nav/NavDock';
import { NavSidebar } from '@/components/nav/NavSidebar';
import { Calendar as WCalendar, Translate as WTranslate, HotSearch as WHotSearch, Todo as WTodo, Notepad as WNotepad } from '@/components/nav/NavWidgets';
// ★ 2026-09-06 优化项：重组件代码分割——设置面板/壁纸中心只在打开时才加载，首屏减重
const NavWallpaperCenter = lazy(() => import('@/components/nav/NavWallpaperCenter').then(m => ({ default: m.NavWallpaperCenter })));
const NavSettings = lazy(() => import('@/components/nav/NavSettings').then(m => ({ default: m.NavSettings })));
import { NavClock } from '@/components/nav/NavClock';
import { NavGlobalContextMenu } from '@/components/nav/NavGlobalContextMenu';
import { NavEditIcon } from '@/components/nav/NavEditIcon';
import { getIconSrc, getCustomIcons, getTabbar } from '@/lib/storage';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { ParticleBackground, WaveBackground, StarfieldBackground, MatrixBackground, AuroraBackground } from '@/components/nav/AnimatedWallpapers';
import { useViewport } from '@/lib/responsive';

// 日夜切换 / 设置按钮的线性图标（统一 18px、currentColor，避免 emoji 在各系统渲染成彩色表情）
function SunGlyph({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <circle cx="12" cy="12" r="4.2" />
      <path d="M12 2.6v2.2M12 19.2v2.2M2.6 12h2.2M19.2 12h2.2M5.4 5.4l1.6 1.6M17 17l1.6 1.6M18.6 5.4L17 7M7 17l-1.6 1.6" />
    </svg>
  );
}

function MoonGlyph({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 14.4A8.4 8.4 0 1 1 9.6 4a6.8 6.8 0 0 0 10.4 10.4z" />
    </svg>
  );
}

function AutoGlyph({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <circle cx="12" cy="12" r="8.4" />
      <path d="M12 3.6v8.4l6 3.2" />
    </svg>
  );
}

function GearGlyph({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="3.1" />
      <path d="M19.4 14.2a1.5 1.5 0 0 0 .3 1.7l.1.1a1.8 1.8 0 1 1-2.6 2.6l-.1-.1a1.5 1.5 0 0 0-1.7-.3 1.5 1.5 0 0 0-.9 1.4v.2a1.8 1.8 0 1 1-3.6 0v-.1a1.5 1.5 0 0 0-1-1.4 1.5 1.5 0 0 0-1.7.3l-.1.1a1.8 1.8 0 1 1-2.6-2.6l.1-.1a1.5 1.5 0 0 0 .3-1.7 1.5 1.5 0 0 0-1.4-.9H4.3a1.8 1.8 0 1 1 0-3.6h.2a1.5 1.5 0 0 0 1.4-1 1.5 1.5 0 0 0-.3-1.7l-.1-.1a1.8 1.8 0 1 1 2.6-2.6l.1.1a1.5 1.5 0 0 0 1.7.3h.1a1.5 1.5 0 0 0 .9-1.4V4.3a1.8 1.8 0 1 1 3.6 0v.2a1.5 1.5 0 0 0 .9 1.4 1.5 1.5 0 0 0 1.7-.3l.1-.1a1.8 1.8 0 1 1 2.6 2.6l-.1.1a1.5 1.5 0 0 0-.3 1.7v.1a1.5 1.5 0 0 0 1.4.9h.2a1.8 1.8 0 1 1 0 3.6h-.2a1.5 1.5 0 0 0-1.4.9z" />
    </svg>
  );
}

const GRID = 2.5;
function snap(v: number) { return Math.round(v / GRID) * GRID; }

const WIDGETS = [
  { id: 'calendar', w: 190, h: 195, C: WCalendar },
  { id: 'translate', w: 190, h: 195, C: WTranslate },
  // 实时热搜是唯一宽卡（340），窄屏放不下会挤掉其他组件 —— 见 visibleWidgets。
  { id: 'hotsearch', w: 340, h: 195, C: WHotSearch },
  { id: 'todo', w: 190, h: 195, C: WTodo },
  { id: 'notepad', w: 190, h: 195, C: WNotepad },
];

/**
 * ★ 2026-10-06 九轮整改：按视口决定显示哪几个组件。
 *
 * 用户要求：「小组件在平板和别的尺寸显示不完整的时候，能不能先剔除实时热搜，
 * 然后还剩四个，到手机那么窄，就两个两个显示，滑动预览。
 * 就是要保证当前显示的组件部分也是居中的。不然会导致左边或者右边缺一点。」
 *
 * 三档策略（数据驱动）：
 *  · 宽屏（≥1180）：5 个全显，一行放得下。
 *  · 平板（720~1180）：放不下 5 个 → **剔除最宽的「实时热搜」**，剩 4 个等宽卡。
 *  · 手机（<720）：只要一行放得下 2 个 → 卡片宽度不再按视口系数缩
 *    （原 narrow 系数 0.62 会把 190 压到 118px，内容全是省略号），
 *    改成 **卡片宽度 = (可用宽 - gap) / 2**，正好两个一行，
 *    超出的横向滑动预览。
 */
function visibleWidgets(
  vp: { width: number; scale: number; compact: boolean; narrow: boolean },
  toggles: Record<string, boolean | undefined>,
) {
  const enabled = WIDGETS.filter((w) => toggles[w.id] !== false);
  if (vp.narrow) return enabled.filter((w) => w.id !== 'hotsearch');
  if (vp.compact) return enabled.filter((w) => w.id !== 'hotsearch');
  return enabled;
}

/**
 * ★ 2026-10-05 widgets 尺寸随视口缩放。
 * 平板（≈700px 宽）下三个固定宽度组件（190+340+190 + gap）已经超出可视区，
 * 右侧「待办」被裁掉一半（用户截图）。这里按视口整体缩放，
 * 并在极窄屏进一步收窄，保证一行放得下。
 */
function widgetSize(vp: { scale: number; compact: boolean; narrow: boolean }) {
  // 基准系数提到 0.80：桌面 1920 下窄卡 ≈192px、hotsearch ≈343px，
  // 五张卡一行约 1160px —— 在 1920 屏上居中，两侧自然留白，
  // 不会再像 `1fr` 那样被拉成 5 张 380px 的「巨型卡片」（第七轮用户反馈）。
  const f = vp.narrow ? 0.62 : vp.compact ? 0.78 : 0.8 + (vp.scale - 0.62) * 0.55;
  return {
    w: (base: number) => Math.round(base * f),
    h: (base: number) => Math.round(base * (f * 0.94 + 0.06)),
  };
}

/**
 * ★ 2026-10-05 第七轮：组件改为 **单行横向滑动**。
 *
 * 第六轮用 CSS Grid（`auto-fit` + `minmax(190px,1fr)`），两个问题：
 *  ① `1fr` 会把卡片拉满整行 → 1920 屏上每张卡近 380px，用户反馈
 *     「组件这么宽干什么」，显得笨重、留白失控；
 *  ② Grid 放不下就自动换行 → 平板上第 5 张卡掉到第二行，
 *     用户反馈「超过一行就显示那个滑动啊，不要两行占地方」。
 *
 * 现在改成 flex 单行：
 *  · `flex-wrap: nowrap` —— 永不换行，绝不出现第二行；
 *  · 卡片宽度用**基准宽 × 视口系数**（size.w），不再 1fr拉伸；
 *  · 放不下时 `overflow-x: auto` 横向滑动（scroll-snap 吸附）；
 *  · `width: max-content` + `margin: 0 auto`，内容不满宽时仍居中。
 *
 * ⚠️ 坑：`justify-content: center` + `overflow-x: auto` 在内容超宽时
 *   会让左侧内容溢出到滚动区外**且滚不回来**。所以这里用
 *   `width: max-content; margin: 0 auto` 居中，而不是 justify-content。
 *
 * ★ 2026-10-06 九轮整改：手机档「两个两个显示 + 当前可见部分居中」。
 *
 * 用户原话：「到手机那么窄，就两个两个显示，滑动预览。就是要保证当前显示的
 * 组件部分也是居中的。不然会导致左边或者右边缺一点。」
 *
 * 这个需求用纯 CSS 很难做对：`margin: 0 auto` 在内容超宽时会退化为 0，
 * 第一张卡贴左边缘；滑到中间时左右各露半张，看起来「左边或右边缺一点」。
 *
 * 正确做法是**给容器加与首卡半宽等量的 padding**（scroll-snap 的经典技巧）：
 *   内层 padding-left = padding-right = (容器宽 - 首卡宽) / 2
 * 这样：
 *   · 不滚动时，内容仍然精确居中（左右 padding 抵消，等价于 auto 居中）；
 *   · 滑到最左时，首卡居中（左边留白 = 半卡宽），而不是被裁掉；
 *   · 滑到最右时，末卡同样居中；
 *   · scroll-snap-align: center 让每张卡吸附时都在正中。
 */
function WidgetGrid({
  items, size, gap, onDragStart, editMode, forceNarrow,
}: {
  items: typeof WIDGETS;
  size: ReturnType<typeof widgetSize>;
  gap: number;
  onDragStart?: (id: string, e: React.MouseEvent) => void;
  editMode?: boolean;
  /** 手机档：卡片宽度按「两个一行」反推，而不是按视口系数缩小 */
  forceNarrow?: boolean;
}) {
  const railRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  /** 页码圆点用当前主题的textPrimary/textMuted，保证亮壁纸下也看得见 */
  const tc = useThemeColors();
  const [metrics, setMetrics] = useState({ railW: 0, edgePad: 0, narrowW: 0 });
  // ★2026-10-06 滑动页码圆点：可滑动时显示，不足一屏时隐藏。
  //   page = 内容总页数，curPage = 当前页（0基），由 scroll 事件驱动。
  const [dots, setDots] = useState({ page: 1, cur: 0 });
  if (items.length === 0) return null;

  // 量容器宽 → 算卡片宽与左右留白。
  //
  // ⚠️ 两种档位算法完全不同（2026-10-06 线上截图实测修）：
  //  · 手机档（forceNarrow）：**按「正好两个一行」算**。
  //    cardW = (railW - gap) / 2，edgePad = (railW - 2*cardW - gap) / 2。
  //    这样默认位置就是两张卡左右对称铺满，左不空右不裁。
  //    ⚠️ 之前这里错用了宽屏那套 `edgePad = (railW - cardW) / 2`（让**单张卡**居中），
  //    结果首卡右移 90px、第二卡被裁掉一半 —— 截图里就是「左边空一块、右边缺一点」。
  //  · 宽屏档：内容放得下就靠 `margin:0 auto` 居中、不留白；
  //    放不下才用 `edgePad = (railW - cardW) / 2`，配合 `scrollSnapAlign:center`
  //    让任意一张卡都能滚到正中。
  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    const calc = () => {
      const railW = rail.clientWidth;
      if (railW <= 0) return;
      if (forceNarrow) {
        const narrowW = Math.max(120, Math.floor((railW - gap) / 2));
        const edgePad = Math.max(0, Math.round((railW - (narrowW * 2 + gap)) / 2));
        setMetrics((m) =>
          m.edgePad === edgePad && m.railW === railW && m.narrowW === narrowW
            ? m : { railW, edgePad, narrowW });
        return;
      }
      // 内容不满容器宽时不需要留白（margin auto 已经居中）
      const total = items.reduce((sum, it) => sum + size.w(it.w), 0) + gap * (items.length - 1);
      const first = innerRef.current?.firstElementChild as HTMLElement | null;
      if (!first || total + 8 <= railW) {
        setMetrics((m) => (m.edgePad === 0 && m.railW === railW ? m : { railW, edgePad: 0, narrowW: 0 }));
        return;
      }
      const cardW = first.getBoundingClientRect().width;
      const edgePad = Math.max(0, Math.round((railW - cardW) / 2));
      setMetrics((m) =>
        (m.edgePad === edgePad && m.railW === railW) ? m : { railW, edgePad, narrowW: 0 });
    };
    calc();
    const ro = new ResizeObserver(calc);
    ro.observe(rail);
    return () => ro.disconnect();
  }, [items, size, gap, forceNarrow]);

  // ★ 2026-10-06 滑动页码圆点：监听滚动位置，算出总页数与当前页。
  //   总页数按「内容宽 / 容器宽」估算 —— 小卡片场景下这个比值就是卡片数，
  //   比 ceil(scrollWidth/clientWidth) 更贴合「用户看到几屏」的直觉。
  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    const update = () => {
      const max = rail.scrollWidth - rail.clientWidth;
      // 内容不足一屏 → 不可滑 → page=1，圆点会自动隐藏
      const page = max <= 4 ? 1 : Math.max(1, Math.round(rail.scrollWidth / rail.clientWidth));
      const ratio = max <= 0 ? 0 : rail.scrollLeft / max;
      const cur = Math.min(page - 1, Math.floor(ratio * page));
      setDots((d) => (d.page === page && d.cur === cur ? d : { page, cur }));
    };
    update();
    rail.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(rail);
    if (innerRef.current) ro.observe(innerRef.current);
    return () => {
      rail.removeEventListener('scroll', update);
      ro.disconnect();
    };
  }, [items]);

  const { railW, edgePad, narrowW } = metrics;
  // 手机档卡片宽已在上面按「两个一行」算好，这里直接用。
  const narrowCardW = forceNarrow && narrowW > 0 ? narrowW : 0;

  return (
    //★ 2026-10-06：可滑动时在下方显示页码圆点。
    //   放在 rail **外面** —— rail 内是横向滚动区，放进去会跟着一起滚走。
    //   不可滑动（内容不足一屏）时不渲染，避免多出一行没用的东西。
    <div className="w-full" data-widget-dots="">
      <div
        ref={railRef}
        data-widget-rail=""
        className="w-full"
        style={{
        overflowX: 'auto',
        overflowY: 'hidden',
        scrollSnapType: 'x proximity',
        // 隐藏滚动条但保留滚动能力（桌面端不显示条，触屏/平板可滑动）
        scrollbarWidth: 'none',
        msOverflowStyle: 'none',
        // ★ 2026-10-07 阴影已在 NavWidgets.tsx 里彻底移除（用户要求）。
        //   上一轮我把它误判为「阴影被 overflowY:hidden 裁切」，
        //   于是把 padding 从 6 撑到 18 去「容纳」阴影 —— 方向完全错了：
        //   用户看到的「组件下方一层东西」就是这圈阴影本身。
        //   现在 padding 回到 6，只为 hover 时 transform 抬升留一点余量。
        paddingTop: 6,
        paddingBottom: 6,
        WebkitOverflowScrolling: 'touch',
      }}
    >
      {/* 内层用 width:max-content + margin:0 auto 居中：
          放得下 → 整行居中；放不下 → 变宽并触发外层横向滚动。
          （不能用 justify-content:center，那会让左侧内容溢出且滚不回来）
          edgePad 让首/末卡也能吸附到正中（见上方注释）。 */}
      <div
        ref={innerRef}
        style={{
          display: 'flex',
          flexWrap: 'nowrap',
          gap: `${gap}px`,
          width: 'max-content',
          margin: '0 auto',
          paddingLeft: edgePad || undefined,
          paddingRight: edgePad || undefined,
        }}
      >
        {items.map(({ id, w, h, C }) => {
          // 手机档用反推宽度（正好两个一行），其余按视口系数
          const cw = narrowCardW || size.w(w);
          return (
          <div
            key={id}
            onMouseDown={editMode && onDragStart ? (e) => onDragStart(id, e) : undefined}
            style={{
              flex: '0 0 auto',
              width: cw,
              height: size.h(h),
              cursor: editMode ? 'grab' : undefined,
              // ★ center 而不是 start：吸附时该卡落在容器正中，
              //   滑动过程中不会「左边或右边缺一点」。
              scrollSnapAlign: 'center',
              minWidth: 0,
            }}
          >
            <div style={{ width: '100%', height: '100%' }}>
              <C />
            </div>
          </div>
          );
        })}
      </div>
      </div>
      {/* 页码圆点：仅在真正可滑动（page > 1）时出现。点击可直接跳页。 */}
      {dots.page > 1 && (
        <div
          data-widget-pagedots=""
          className="mt-1.5 flex items-center justify-center gap-1.5"
          style={{ paddingBottom: 2 }}
        >
          {Array.from({ length: dots.page }).map((_, i) => (
            <button
              key={i}
              onClick={() => {
                const rail = railRef.current;
                if (!rail) return;
                const max = rail.scrollWidth - rail.clientWidth;
                rail.scrollTo({ left: max <= 0 ? 0 : (max * i) / Math.max(1, dots.page - 1), behavior: 'smooth' });
              }}
              aria-label={`第 ${i + 1} 页`}
              style={{
                width: dots.cur === i ? 14 : 5,
                height: 5,
                borderRadius: 999,
                padding: 0,
                border: 'none',
                cursor: 'pointer',
                background: dots.cur === i ? tc.textPrimary : tc.textMuted,
                opacity: dots.cur === i ? 0.85 : 0.4,
                transition: 'width 0.22s cubic-bezier(0.22,1,0.36,1), background 0.22s, opacity 0.22s',
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function DockPosBar() {
  const { dockPosition, setDockPosition, editMode } = useNavStore(useShallow((s) => ({ dockPosition: s.dockPosition, setDockPosition: s.setDockPosition, editMode: s.editMode })));
  const tc = useThemeColors();
  if (!editMode) return null;
  const opts: [DockPosition, string][] = [['bottom', '底'], ['top', '顶'], ['left', '左'], ['right', '右']];
  return (
    <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-[60] flex gap-1 rounded-xl px-2 py-1.5"
      style={{ background: tc.dockBg, backdropFilter: 'blur(16px)', border: `1px solid ${tc.dockBorder}` }}>
      <span className="text-[10px] self-center mr-1" style={{ color: tc.textMuted }}>Dock:</span>
      {opts.map(([p, l]) => (
        <button key={p} onClick={() => setDockPosition(p)} className="px-2 py-1 rounded-lg text-[10px]"
          style={{ background: dockPosition === p ? tc.accent : 'transparent', color: dockPosition === p ? '#fff' : tc.textSecondary }}>{l}</button>
      ))}
    </div>
  );
}

export default function Nav() {
  // 精确订阅：原来 `useNavStore()` 全量订阅，搜索框每敲一个字 / 每次 setPosition 都会
  // 让整个导航页（含全部图标网格）重渲染。useShallow 只在所列字段变化时才重渲染。
  const { loadData, loaded, editMode, toggleEditMode, dockPosition, positions, setPosition, themeMode, setThemeMode, links, widgetToggles } = useNavStore(useShallow((s) => ({
    loadData: s.loadData, loaded: s.loaded, editMode: s.editMode, toggleEditMode: s.toggleEditMode,
    dockPosition: s.dockPosition, positions: s.positions, setPosition: s.setPosition,
    themeMode: s.themeMode, setThemeMode: s.setThemeMode, links: s.links, widgetToggles: s.widgetToggles,
  })));
  const tc = useThemeColors();
  // ★ 2026-12-18：默认（无壁纸）背景必须跟着日夜走。
  //   此前根容器只写了一套浅色渐变，切到夜间后 <html> 变 .dark、token 变白字，
  //   但背景还是近白色 → 时钟/图标名是白字压白底，整页几乎看不见。
  const navMode = useTheme();
  // 是否渲染底部 Dock（无 Dock 项时不渲染，避免空 Dock 占位与误触右键菜单）
  const hasDock = useNavStore((s) => s.getTabbarItems().length) > 0;
  const [wpOpen, setWpOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [editItem, setEditItem] = useState<NavItem | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  /** 壁纸持久化失败等需要用户知晓的提示（底部居中 toast） */
  const [wpToast, setWpToast] = useState('');
  // 默认启动模式：设置 → 组件管理 → 「默认启动模式」可选 简洁/多组件（nav_default_minimal）。
  // 点击时钟仍可临时切换（仅当前会话，不写回默认值）。
  const [manualMinimal, setManualMinimal] = useState(() => localStorage.getItem('nav_default_minimal') === 'simple');
  // 用户 2026-09-03 反馈：内容没「动态居中」—— 真因：NavSidebar 占左侧 56/80px，
  // 而主内容 data-nav-page-scroll 是 fixed inset-0 flex items-center（按全屏居中），
  // 视觉上偏左。跟随 sidebar 折叠/展开同步偏移，使内容居中于「可见区域」。
  // ★ 2026-10-06：初值改为按当前视口算，避免窄屏首帧用桌面宽度(56)
  //   导致主内容/dock 先偏右再跳一下（与 NavSidebar 的 collapsedW 保持一致）。
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    const w = typeof window === 'undefined' ? 1920 : window.innerWidth;
    return w < 720 ? 42 : w < 1180 ? 46 : 56;
  });
  const vp = useViewport();
  const ws = widgetSize(vp);
  // ★ 2026-10-06：按视口剔除组件（窄屏/平板先去掉最宽的「实时热搜」）
  const shownWidgets = visibleWidgets(vp, widgetToggles);
  const wpImgRef = useRef<HTMLImageElement>(null);
  const wpColorRef = useRef<HTMLDivElement>(null);
  const wpVideoRef = useRef<HTMLVideoElement>(null);
  const [effectType, setEffectType] = useState<string | null>(null);

  // Drag state
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragPos, setDragPos] = useState({ x: 0, y: 0 });
  const dragPosRef = useRef({ x: 0, y: 0 });
  const dragStart = useRef({ mx: 0, my: 0, px: 0, py: 0 });

  // Icon/folder drag state
  const [iconDrag, setIconDrag] = useState<{ id: string; name: string; src: string; isFolder?: boolean } | null>(null);
  const [iconDragPos, setIconDragPos] = useState({ x: 0, y: 0 });
  const iconDragPosRef = useRef({ x: 0, y: 0 });
  const iconDragStart = useRef({ mx: 0, my: 0, px: 0, py: 0 });

  useEffect(() => { loadData(); }, [loadData]);

  // Reload data when custom icons change
  useEffect(() => {
    const handler = () => { loadData(); };
    window.addEventListener('custom-icons-changed', handler);
    return () => window.removeEventListener('custom-icons-changed', handler);
  }, [loadData]);

  const applyWallpaper = () => {
    const wp = wpImgRef.current, wc = wpColorRef.current, wv = wpVideoRef.current;
    if (!wp || !wc) return false;
    const url = localStorage.getItem('nav_wallpaper') || '';
    const type = localStorage.getItem('nav_wallpaper_type') || 'image';
    if (!url) { wp.style.display = 'none'; wc.style.display = 'none'; if (wv) wv.style.display = 'none'; setEffectType(null); return true; }
    if (type === 'gradient') {
      wp.style.display = 'none'; wc.style.display = 'block';
      if (url.startsWith('animated:')) {
        wc.style.background = url.replace('animated:', '');
        wc.style.backgroundSize = '400% 400%';
        wc.style.animation = 'gradient-shift 8s ease infinite';
      } else {
        wc.style.background = url;
        wc.style.backgroundSize = '';
        wc.style.animation = '';
      }
      if (wv) { wv.style.display = 'none'; wv.pause(); }
      setEffectType(null);
      // Estimate brightness from gradient colors
      const hexMatch = url.match(/#[0-9a-fA-F]{6}/g);
      if (hexMatch && hexMatch.length >= 2) {
        let total = 0;
        for (const hex of hexMatch) {
          const r = parseInt(hex.slice(1, 3), 16) / 255;
          const g = parseInt(hex.slice(3, 5), 16) / 255;
          const b = parseInt(hex.slice(5, 7), 16) / 255;
          total += 0.299 * r + 0.587 * g + 0.114 * b;
        }
        const brightness = total / hexMatch.length;
        const { setWallpaperBrightness } = useNavStore.getState();
        setWallpaperBrightness(brightness);
      }
    } else if (type === 'effect') {
      const overlay = localStorage.getItem('nav_effect_overlay') !== 'false';
      if (overlay) {
        // Overlay mode: show effect on top, keep wallpaper's last state visible
        // Don't hide wp/wc/wv - they stay as they were
      } else {
        // Replace mode: hide everything, show only effect
        wc.style.display = 'none'; wp.style.display = 'none';
        if (wv) { wv.style.display = 'none'; wv.pause(); }
      }
      setEffectType(url.replace('effect:', ''));
    } else if (type === 'video') {
      wp.style.display = 'none'; wc.style.display = 'none';
      if (wv) {
        wv.style.display = 'block';
        wv.src = url;
        wv.play().catch(() => {});
      }
      setEffectType(null);
    } else {
      wc.style.display = 'none'; wp.style.display = 'block';
      // ★ 2026-10-06 首屏提速：Bing UHD 原图 **3.6MB / 12.4s**（实测），
      //   首屏等它铺满全屏非常慢。用户反馈「壁纸获取好慢」——这条路径是主因之一
      //   （壁纸中心列表是次要因素）。
      //   Bing 的 /th?id= 支持 w/h 服务端缩放，实测 `&w=1920&h=1080` 只要
      //   **134KB / ~1-6s**，而 1920×1080 已能铺满绝大多数桌面
      //   （1080p 及以下显示器按 100% 缩放时物理分辨率就是 1920）。
      //   先剥掉已有的 w/h 再拼，避免出现 `w=480&w=1920` 让 Bing 取错值。
      let renderUrl = url;
      if (url.includes('bing.com/th')) {
        renderUrl = `${url
          .replace(/([?&])w=\d+/g, '')
          .replace(/([?&])h=\d+/g, '')
          .replace(/[?&]$/, '')}&w=1920&h=1080`;
      }
      wp.src = renderUrl;
      if (wv) { wv.style.display = 'none'; wv.pause(); }
      setEffectType(null);
      // ★ 2026-10-06：亮度改由服务端 `/api/wallpaper-brightness` 计算。
      // 前端 canvas 无法采样跨域壁纸 —— 浏览器会把跨域图片的 canvas 标记为 tainted，
      // `getImageData()` 抛 SecurityError（首屏那个 <img> 就是跨域直连 Bing）。
      // 详见 detectWallpaperBrightness 内的完整说明（含 v1/v2/v3 演进）。
      // 亮度检测在服务端回源抓图，必须用**图床原地址**。
      // 动漫壁纸的 `url` 是本站代理地址（浏览器连不上 i.pixiv.re），
      // 拿代理地址去回源会变成「服务器 fetch 自己」。
      const brightnessUrl = localStorage.getItem('nav_wallpaper_origin') || url;
      detectWallpaperBrightness(brightnessUrl);
    }
    return true;
  };

  /**
   * 采样壁纸平均亮度并写入 store，用于文字色/玻璃透明度决策。
   * 失败时保守回退 0.5（中性），保证不会出现「白字压白底」的极端情况：
   * 即使采样失败，NavClock 的描边（paint-order）也能保证可读性。
   */
  const detectWallpaperBrightness = (url: string) => {
    // ★ 2026-10-06 缓存 key 升到 v4。
    //   v1 采样区=整图，v2 采样区=时钟矩形但**前端算**（结果恒为 0.5，无效），
    //   v3 = 服务端算（但对 data URL 场景是灾难，见下）。
    //   v4 = data URL 走本地 canvas + 缓存 key 用短哈希。
    //
    // ★★★ v4 修掉的真实故障（第十二轮实测）★★★：用户上传 7500×5000 / 5.17MB
    //   的图，压缩后 data URL 仍有 **399KB**。v3 犯了两个错：
    //   ① 把整个 data URL 拼进 GET query：
    //      `/api/wallpaper-brightness?url=data%3Aimage%2Fwebp%3Bbase64%2C...`
    //      实测该请求 URL 长 **424737 字符** → 服务端直接
    //      `431 Request Header Fields Too Large`，亮度永远算不出来。
    //   ② 把整个 data URL 当 localStorage 的 **key**：
    //      `nav_wp_bright_v3:data:image/webp;base64,...`（key 本身就 400KB）。
    //      加上 nav_custom_wallpapers + nav_wallpaper 各一份，
    //      **一张图吃掉 ~1.2MB / 5MB 配额**，传几张就满。
    //      而 setWallpaper 的 setItem 没有 try/catch → 配额满时抛异常，
    //      zustand 的 set() 不执行 → 点了「设为壁纸」**界面毫无反应**，
    //      这正是用户反馈的「上传了应用不了，还不晓得为啥」。
    //
    // 现在：data URL 完全不碰服务端也不碰长 key —— 本地 canvas 直接采样。
    //      data: URL 不涉及跨域，canvas **不会被污染**，
    //      getImageData() 能正常读到像素（这正是当初误以为「前端一定不行」的点）。
    const setBrightness = (b: number) => {
      try {
        useNavStore.getState().setWallpaperBrightness(b);
      } catch { /* ignore */ }
      try {
        localStorage.setItem(CACHE_KEY, b.toFixed(3));
      } catch { /* 配额满，忽略：亮度只是视觉优化，不该因此报错 */ }
    };

    // 缓存 key：非 data URL 用原地址（短、稳定、可跨会话复用）；
    // data URL 用短哈希（绝不能把 400KB 塞进 key）。
    const isData = url.startsWith('data:');
    let cacheKeySrc = url;
    if (isData) {
      // FNV-1a 32bit：够短（8 位十六进制）、够快、够散
      let h = 0x811c9dc5;
      for (let i = 0; i < url.length; i++) {
        h ^= url.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
      }
      cacheKeySrc = `data#${url.length.toString(36)}#${h.toString(36)}`;
    }
    // ★ 缓存 key 升到 v5。
    //   v5 = 采样区域从「整图」改为「时钟所在带」（与服务端一致）。
    //   v4 用整图 24×24 平均，被图标网格/组件卡片的深色污染，
    //   实测用户这张浅色壁纸因此被判成 0.499（暗壁纸）→ 白字压浅背景看不清。
    //   必须升版，否则旧值仍在localStorage 里命中，修复不生效。
    const CACHE_KEY = `nav_wp_bright_v5:${cacheKeySrc}`;

    // 已缓存 → 直接用，零计算/零网络请求
    try {
      const cached = localStorage.getItem(CACHE_KEY);
      if (cached !== null) {
        const v = Number(cached);
        if (!Number.isNaN(v)) { setBrightness(v); return; }
      }
    } catch { /* ignore */ }

    // ★ 本地壁纸（data URL）：直接前端采样，不发任何请求。
    //   这条路径同时解决了 431 和「白等一次网络往返」。
    if (isData) {
      const img = new Image();
      img.onload = () => {
        try {
          // ★ 2026-10-06 第十二轮补充：**只采样文字所在的区域**，与服务端
          //   `handle_wallpaper_brightness` 的算法严格一致（横向 25%~75%、
          //   纵向 6%~30%，即时钟/搜索框那条带）。
          //   之前这里用「整图缩到 24×24 再平均」，把图标网格的深色间隙
          //   和组件卡片的深玻璃一起算进去了 —— 实测用户这张壁纸：
          //     整图平均 0.499（判暗→ 白字，压浅色背景看不清）
          //     壁纸真实区域（枕头/被子）0.552、亮像素 44%（明显是浅色调）
          //   UI 元素不该影响「壁纸本身明暗」的判定。
          const W = img.naturalWidth || img.width;
          const H = img.naturalHeight || img.height;
          const sx = Math.floor(W * 0.25);
          const sy = Math.floor(H * 0.06);
          const sw = Math.max(1, Math.floor(W * 0.5));
          const sh = Math.max(1, Math.floor(H * 0.24));
          const cv = document.createElement('canvas');
          // 采样网格密度：横向 32 / 纵向按比例，够算平均又不耗时
          const N = 32;
          const nh = Math.max(8, Math.round((sh / sw) * N));
          cv.width = N; cv.height = nh;
          const ctx = cv.getContext('2d', { willReadFrequently: true });
          if (!ctx) { setBrightness(0.5); return; }
          ctx.drawImage(img, sx, sy, sw, sh, 0, 0, N, nh);
          const d = ctx.getImageData(0, 0, N, nh).data;
          let sum = 0;
          for (let i = 0; i < d.length; i += 4) {
            // 与服务端一致的 Rec.601 亮度权重
            sum += 0.299 * (d[i] / 255) + 0.587 * (d[i + 1] / 255) + 0.114 * (d[i + 2] / 255);
          }
          setBrightness(sum / (d.length / 4));
        } catch {
          setBrightness(0.5);
        }
      };
      img.onerror = () => setBrightness(0.5);
      img.src = url;
      return;
    }

    // ★★★2026-10-06 关键决策：在线壁纸亮度改由**服务端**计算 ★★★
    //
    // 前端 canvas 采样对**跨域**壁纸不可行 —— 浏览器有「污染」规则：
    // 用跨域图片（www.bing.com / i.pixiv.re）绘制 canvas 后，
    // `getImageData()` 直接抛 `SecurityError`。
    // 首屏那个 `<img>`（wpImgRef）恰恰是跨域直连 Bing，
    // 所以「采样已渲染元素」这条路也走不通 —— 线上实测确认：
    // 部署该优化后亮度仍是 0.5，因为 getImageData 抛异常。
    //
    // 服务端没有 canvas 污染限制：reqwest 取字节 → `image` crate 解码 → 算亮度。
    // 新接口 `/api/wallpaper-brightness` 服务端还会按 URL 缓存，
    // 同一张壁纸只算一次（实测缩略图 12KB，回源 ~0.5s）。
    // ⚠️ 这里只处理「短 URL」。若有人把超长地址塞进 query，
    //   服务端会返回 431 —— 前端已有 catch 兜底回退 0.5，不会白屏。
    fetch(`/api/wallpaper-brightness?url=${encodeURIComponent(url)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        const b = d && typeof d.brightness === 'number' ? d.brightness : 0.5;
        setBrightness(b);
      })
      .catch(() => setBrightness(0.5));
  };

  useEffect(() => { if (!applyWallpaper()) { const t = setTimeout(applyWallpaper, 100); return () => clearTimeout(t); } }, [loaded]);
  useEffect(() => { const u = useNavStore.subscribe((s, p) => { if (s.wallpaper !== p.wallpaper || s.wallpaperType !== p.wallpaperType) applyWallpaper(); }); return u; }, []);
  useEffect(() => {
    const h = (e: Event) => { const d = (e as CustomEvent).detail; if (d === 'wallpaper') setWpOpen(true); if (d === 'setting') setSettingsOpen(true); };
    document.addEventListener('nav-action', h); return () => document.removeEventListener('nav-action', h);
  }, []);
  // ★2026-10-06 第十二轮：壁纸已应用但 localStorage 写不进去时的用户提示。
  //   上一轮「上传了应用不了」的体验之所以糟糕，是因为**完全没有反馈**：
  //   点了没反应、日志也无从看到，用户只能猜。这里给一条明确的 toast。
  useEffect(() => {
    const h = () => {
      setWpToast('壁纸已应用，但浏览器存储空间不足，刷新后会恢复为上一张。请删除部分自定义壁纸。');
      const t = setTimeout(() => setWpToast(''), 6000);
      return () => clearTimeout(t);
    };
    window.addEventListener('nav-wallpaper-persist-failed', h);
    return () => window.removeEventListener('nav-wallpaper-persist-failed', h);
  }, []);
  useEffect(() => {
    const h = (e: Event) => { const item = (e as CustomEvent).detail as NavItem; setEditItem(item); setEditOpen(true); };
    window.addEventListener('nav-edit-icon', h); return () => window.removeEventListener('nav-edit-icon', h);
  }, []);
  // Keyboard hotkeys:
  //   Tab / Shift+Tab → cycle left sidebar pageGroup
  //   Ctrl/Cmd+E      → toggle edit layout
  //   Space           → focus search bar
  //   Esc             → close modals
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const tag = document.activeElement?.tagName || '';
      const inField = ['INPUT', 'TEXTAREA'].includes(tag);

      if (e.key === 'Escape') {
        setWpOpen(false); setSettingsOpen(false);
        document.dispatchEvent(new CustomEvent('nav-action', { detail: 'close-modals' }));
        if (dragId) setDragId(null);
        return;
      }
      if (e.key === 'e' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); toggleEditMode(); return; }
      if (e.key === ' ' && !inField) {
        e.preventDefault();
        document.dispatchEvent(new CustomEvent('nav-action', { detail: 'focus-search' }));
        return;
      }
      // Tab: cycle left sidebar pages. Always intercept — we want it to feel
      // snappy. Shift reverses direction.
      if (e.key === 'Tab' && !inField) {
        e.preventDefault();
        const { links: ls, currentGroup, setCurrentGroup: set } = useNavStore.getState();
        const groups = ls.filter((l) => l.type === 'pageGroup');
        if (groups.length < 2) return;
        const idx = groups.findIndex((g) => g.id === currentGroup);
        const next = e.shiftKey
          ? (idx <= 0 ? groups.length - 1 : idx - 1)
          : (idx < 0 || idx >= groups.length - 1 ? 0 : idx + 1);
        set(groups[next].id);
      }
    };
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  }, [toggleEditMode, dragId]);

  // Scroll wheel: cycle **site page** (icon pager in NavIconGrid),
  // not the sidebar pages. Sidebar pages now use Tab.
  //
  // 重要：target 不一定是 Element —— wheel 也可能在 `window`/`document` 上
  // 派发（例如 Playwright dispatch 到 window、或者某些内部合成事件）。
  // 原代码 `while (el) { getComputedStyle(el); el = el.parentElement }` 在
  // target = window 时直接抛 `Failed to execute 'getComputedStyle' on 'Window'`，
  // 把后续 e.preventDefault() 与派发 CustomEvent 全部跳过，表现为「滚轮没生效」。
  //
  // 例外：wheel 发生在带 `data-nav-site-scroll` 的容器内（即用户开启了"区域高度"
  // 设置 + 站点区出现纵向滚动条时），让浏览器默认滚动该容器，不再拦截切页。
  useEffect(() => {
    const handler = (e: WheelEvent) => {
      // 文件夹弹窗打开时，滚轮属于文件夹内页翻页（见 NavIconGrid FolderPopup），
      // 不再触发全局翻页。
      if (folderPopupOpen.current) return;
      // target 必须是 Element 才能用 parentElement；否则一律放行（让浏览器默认滚动）
      const target = e.target as unknown;
      if (!target || typeof (target as any).nodeType !== 'number') return;
      let el: HTMLElement | null = null;
      if ((target as any).nodeType === 1) {
        el = target as HTMLElement;
      } else if ((target as any).nodeType === 9 || (target as any).nodeType === 11) {
        el = (target as any).body as HTMLElement | null;
      }
      // Skip wheel events inside **真正的浮窗 / 弹窗**（z-index >= 1000）：
      //   - NavSettings / NavWallpaper / 等真正的 modal（z=900000）。
      //   - 这里的阈值改为 1000 而非 40，是因为：
      //     旧阈值 z>40 会误吞掉 dock 容器（z=50）、左下角圆形按钮（z=60）、
      //     用户反馈 5 轮「滚轮无法翻页」的真因之一：wheel 落在 dock 区域时
      //     handler 直接 return，根本走不到 dispatchEvent('nav-pager-cycle')。
      //   - dock / 左下角按钮 / pageScroll / 站点图标区都是「常驻 UI」，
      //     **必须支持滚轮切页**（用户 2026-09-03 反馈）。
      let cur: HTMLElement | null = el;
      let pageScroller: HTMLElement | null = null;
      while (cur && cur.nodeType === 1) {
        let z = 0;
        try {
          const cs = getComputedStyle(cur);
          z = parseInt(cs.zIndex || '0', 10);
        } catch { /* skip */ }
        // 真正的 modal：z >= 1000 ⇒ 完全跳过（弹窗自己处理 wheel）
        if (z >= 1000) return;
        // 记住整页滚动容器（内容超出一屏时让浏览器滚动它）
        if (cur.hasAttribute && cur.hasAttribute('data-nav-page-scroll')) {
          pageScroller = cur;
        }
        cur = cur.parentElement;
      }
      // Don't trigger from text inputs
      if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName || '')) return;
      // ⚠️ deltaMode 归一化（Firefox 关键坑，2026-08-05 第 5 轮）：
      // Firefox 鼠标滚轮事件常为 deltaMode=1（DOM_DELTA_LINE，行单位），此时
      // deltaY 只有 3 左右（每格 3 行）。旧代码 `Math.abs(deltaY) < 4` 直接把
      // 行模式滚轮全部拦截 → 用户 Firefox 里滚轮永远无效（Chromium/Playwright
      // 的 mouse.wheel 用 deltaMode=0 像素模式所以测不出来）。
      // 归一化：行 → 像素（1 行 ≈ 16px），页 → 视口高度。
      let dy = e.deltaY;
      if (e.deltaMode === 1) dy *= 16;               // DOM_DELTA_LINE
      else if (e.deltaMode === 2) dy *= window.innerHeight; // DOM_DELTA_PAGE
      // Require a deliberate vertical delta — ignore tiny trackpad jitter
      if (Math.abs(dy) < 1) return;
      // ⚠️ 整页滚动（2026-08-05 第 6 轮终版）：
      // 内容超出一屏时滚轮优先滚动整页（所有网站直觉，用户能看到被截断的内容）；
      // 滚到**底部**还往下滚 / 滚到**顶部**还往上滚 → 落空后继续切站点页。
      // 内容不超出一屏时直接切站点页。
      if (pageScroller && pageScroller.scrollHeight > pageScroller.clientHeight + 2) {
        const atBottom = pageScroller.scrollTop + pageScroller.clientHeight >= pageScroller.scrollHeight - 8;
        const atTop = pageScroller.scrollTop <= 8;
        if (dy > 0 && !atBottom) return;  // 向下滚且未到底 → 浏览器滚动
        if (dy < 0 && !atTop) return;     // 向上滚且未到顶 → 浏览器滚动
        // 到底/到顶还滚 → 落空，继续切页
      }
      // Dispatch pager cycle — the receiver (NavIconGrid) decides what to do
      window.dispatchEvent(new CustomEvent('nav-pager-cycle', {
        detail: { direction: dy > 0 ? 'next' : 'prev' },
      }));
      // Prevent page scroll when user clearly intended a vertical wheel gesture
      e.preventDefault();
    };
    window.addEventListener('wheel', handler, { passive: false });
    return () => window.removeEventListener('wheel', handler);
  }, []);

  // Drag: start
  const startDrag = (id: string, e: React.MouseEvent) => {
    if (!editMode) return;
    e.preventDefault();
    e.stopPropagation();
    // Use saved position if exists, otherwise calculate from DOM
    const saved = positions[id];
    let px: number, py: number;
    if (saved) {
      px = saved.x;
      py = saved.y;
    } else {
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      px = ((r.left + r.width / 2) / window.innerWidth) * 100;
      py = ((r.top + r.height / 2) / window.innerHeight) * 100;
    }
    dragStart.current = { mx: e.clientX, my: e.clientY, px, py };
    setDragId(id);
    setDragPos({ x: px, y: py });
    dragPosRef.current = { x: px, y: py };
  };

  // Drag: move & end
  useEffect(() => {
    if (!dragId) return;
    const onMove = (e: MouseEvent) => {
      const dx = e.clientX - dragStart.current.mx;
      const dy = e.clientY - dragStart.current.my;
      let nx = dragStart.current.px + (dx / window.innerWidth) * 100;
      let ny = dragStart.current.py + (dy / window.innerHeight) * 100;
      nx = Math.max(2, Math.min(95, snap(nx)));
      ny = Math.max(2, Math.min(92, snap(ny)));
      dragPosRef.current = { x: nx, y: ny };
      setDragPos({ x: nx, y: ny });
    };
    const onUp = () => {
      setPosition(dragId, dragPosRef.current);
      setDragId(null);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
  }, [dragId]);

  // Icon drag: start
  const startIconDrag = (e: React.MouseEvent, id: string, name: string, src: string, isFolder?: boolean) => {
    if (!editMode) return;
    e.preventDefault();
    e.stopPropagation();
    // Use saved position if exists, otherwise calculate from DOM
    const saved = positions[id];
    let px: number, py: number;
    if (saved) {
      px = saved.x;
      py = saved.y;
    } else {
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      px = ((r.left + r.width / 2) / window.innerWidth) * 100;
      py = ((r.top + r.height / 2) / window.innerHeight) * 100;
    }
    iconDragStart.current = { mx: e.clientX, my: e.clientY, px, py };
    setIconDrag({ id, name, src, isFolder });
    setIconDragPos({ x: px, y: py });
    iconDragPosRef.current = { x: px, y: py };
  };

  // Icon drag: move & end
  useEffect(() => {
    if (!iconDrag) return;
    const onMove = (e: MouseEvent) => {
      const dx = e.clientX - iconDragStart.current.mx;
      const dy = e.clientY - iconDragStart.current.my;
      let nx = iconDragStart.current.px + (dx / window.innerWidth) * 100;
      let ny = iconDragStart.current.py + (dy / window.innerHeight) * 100;
      nx = Math.max(2, Math.min(95, snap(nx)));
      ny = Math.max(2, Math.min(92, snap(ny)));
      iconDragPosRef.current = { x: nx, y: ny };
      setIconDragPos({ x: nx, y: ny });
    };
    const onUp = (e: MouseEvent) => {
      // Temporarily hide drag ghost to get element underneath
      const ghost = document.querySelector('[data-drag-ghost]');
      if (ghost) (ghost as HTMLElement).style.display = 'none';
      const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement;
      if (ghost) (ghost as HTMLElement).style.display = '';

      // Check if dropped on a folder
      const folderEl = el?.closest('[data-folder-id]');
      if (folderEl) {
        const folderId = folderEl.getAttribute('data-folder-id');
        if (folderId && folderId !== iconDrag.id) {
          const customs = getCustomIcons() as Record<string, any>;
          customs[iconDrag.id] = { ...(customs[iconDrag.id] || { id: iconDrag.id, custom: true }), pid: folderId };
          localStorage.setItem('nav_custom_icons', JSON.stringify(customs));
          useNavStore.setState({ links: [...useNavStore.getState().links] });
          setIconDrag(null);
          setTimeout(() => window.dispatchEvent(new Event('custom-icons-changed')), 50);
          return;
        }
      }
      // Check if dropped on dock
      const dockEl = el?.closest('[data-dock]');
      if (dockEl) {
        const customs = getCustomIcons() as Record<string, any>;
        const savedTabbar = getTabbar();
        const tabbar = savedTabbar || useNavStore.getState().tabbar;
        if (!tabbar.some((t: any) => t.id === iconDrag.id)) {
          const item = useNavStore.getState().links.find((l) => l.id === iconDrag.id) || customs[iconDrag.id];
          if (item) {
            const newTabbar = [...tabbar, { id: item.id, name: item.name, src: item.src, url: item.url, type: 'icon', form: 'tabbar' }];
            localStorage.setItem('nav_tabbar', JSON.stringify(newTabbar));
            useNavStore.setState({ tabbar: newTabbar });
          }
        }
        setIconDrag(null);
        return;
      }
      // Normal position save
      setPosition(iconDrag.id, iconDragPosRef.current);
      setIconDrag(null);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
  }, [iconDrag]);

  const resetLayout = () => {
    localStorage.removeItem('nav_positions');
    useNavStore.setState({ positions: {} });
  };

  // 自动简洁模式：所有小组件都被关闭 且 界面没有任何站点（图标 + Dock 项）时，
  // 自动只保留「时间 + 搜索框」。手动点击时钟仍可切换 manualMinimal，但自动条件优先级更高。
  const allWidgetsOff = WIDGETS.every((w) => widgetToggles[w.id] === false);
  const hasSites = links.some((l) => l.type === 'icon') || hasDock;
  const autoMinimal = allWidgetsOff && !hasSites;
  const minimalMode = autoMinimal || manualMinimal;

  if (!loaded) return (
    <div className="fixed inset-0 flex items-center justify-center" style={{ background: tc.isDark ? '#0a0a0f' : '#f5f5f7' }}>
      <LoadingSpinner size="lg" />
    </div>
  );

  const isDV = dockPosition === 'left' || dockPosition === 'right';
  // ★ 2026-10-05：浮动控件（编辑布局 / 日夜切换 / 设置 / dock）的统一边距与缩放。
  // 此前全是固定 top-4/right-4/bottom-20，在平板窄屏会挤到屏幕边缘并压住站点图标。
  const uiGap = Math.round(vp.narrow ? 12 : vp.compact ? 14 : 20);
  const uiF = 0.78 + (vp.scale - 0.62) * 0.34;   // 浮动控件缩放系数
  const themeBtn = Math.round(34 * uiF);
  const themeStackH = themeBtn * 3 + 8;
  const settingsBtn = Math.round(40 * uiF);

  // Render element: if has saved position, hide original and show at saved position
  const elem = (id: string, content: React.ReactNode) => {
    const pos = positions[id];
    const isDragging = dragId === id;
    // If has saved position (and not currently dragging), show at position
    if (pos && !isDragging) {
      return (
        <>
          <div style={{ visibility: 'hidden' }}>{content}</div>
          <div className="fixed z-10" style={{ left: `${pos.x}%`, top: `${pos.y}%`, transform: 'translate(-50%, -50%)' }}>{content}</div>
        </>
      );
    }
    // Normal flow (no saved position, or currently dragging)
    return <div style={isDragging ? { visibility: 'hidden' } : undefined}>{content}</div>;
  };

  return (
    <ErrorBoundary>
      {/* ★ 2026-10-05 默认背景重做（用户反馈「默认的蓝紫背景也丑，
          能不能背景直接也是一个通透的毛玻璃效果」）。
          旧值 `linear-gradient(135deg,#e0c3fc,#8ec5fc)` 是**高饱和实色渐变**，
          整屏蓝紫糊满，所有前景（时钟/图标/组件）都被染色，透不出玻璃感。
          新方案：低饱和近白基底 + 极淡色晕 + 整体 backdrop 模糊，
          视觉上是一层「磨砂玻璃」而不是一张彩色壁纸；
          壁纸一旦设置（wpColorRef 显隐）会被完全覆盖，不影响自定义壁纸。 */}
      {/* ★ 2026-11-12 右键菜单加固：根容器加稳定标记 data-nav-root。
          旧代码靠 `.fixed.inset-0.overflow-hidden` 这串 Tailwind class 精确匹配，
          只要哪天动了 className 整条右键链就静默失效 —— 表现就是
          「图标与空白处右键菜单同时不见了」。 */}
      <div
        className="fixed inset-0 overflow-hidden select-none"
        data-nav-root=""
        style={{
          // ★ 2026-12-18 Apple 化：默认背景从"蓝紫渐变壁纸"换成 Apple 产品页的
          //   近白基底（#fbfbfd → #f5f5f7 → #f2f2f7）+ 两处 10% 的极淡色晕。
          //   旧版 0.85/0.80 的紫蓝晕把整屏染成薰衣草色，玻璃的层次全被吃掉；
          //   现在色晕只作为"壁纸感"存在，前景靠材质而非背景色建立对比。
          background: navMode === 'dark'
            ? `
              radial-gradient(95% 70% at 16% 4%, rgba(10, 132, 255, 0.16) 0%, rgba(10, 132, 255, 0) 58%),
              radial-gradient(85% 65% at 88% 98%, rgba(94, 92, 230, 0.16) 0%, rgba(94, 92, 230, 0) 60%),
              linear-gradient(180deg, #0d0d10 0%, #16161a 54%, #0a0a0c 100%)
            `
            : `
              radial-gradient(95% 70% at 16% 4%, rgba(0, 113, 227, 0.10) 0%, rgba(0, 113, 227, 0) 58%),
              radial-gradient(85% 65% at 88% 98%, rgba(94, 92, 230, 0.10) 0%, rgba(94, 92, 230, 0) 60%),
              linear-gradient(180deg, #fbfbfd 0%, #f5f5f7 54%, #f2f2f7 100%)
            `,
          // ★ 2026-11-12 性能：原来整屏 backdrop-filter: blur(30px) 后面只有
          // body 纯色背景，没有任何内容可模糊 —— 纯浪费，却要每帧维护一个
          // 全屏 GPU 合成层。壁纸是本容器的子元素，不受 backdrop-filter 影响。
        }}
      >
        <style>{`@keyframes gradient-shift { 0% { background-position: 0% 50%; } 50% { background-position: 100% 50%; } 100% { background-position: 0% 50%; } }`}</style>
        <img ref={wpImgRef} className="fixed inset-0 z-0 h-full w-full object-cover" style={{ display: 'none' }} src="" alt="" />
        <div ref={wpColorRef} className="fixed inset-0 z-0 h-full w-full" style={{ display: 'none' }} />
        <video ref={wpVideoRef} className="fixed inset-0 z-0 h-full w-full object-cover" style={{ display: 'none' }} loop muted playsInline autoPlay />
        {effectType && (
          <div className="fixed inset-0 z-0" style={{ opacity: localStorage.getItem('nav_effect_overlay') !== 'false' ? 0.65 : 1 }}>
            {effectType === 'particles' && <ParticleBackground />}
            {effectType === 'wave' && <WaveBackground />}
            {effectType === 'starfield' && <StarfieldBackground />}
            {effectType === 'matrix' && <MatrixBackground />}
            {effectType === 'aurora' && <AuroraBackground />}
          </div>
        )}
        <NavSidebar minimalMode={minimalMode} onHoverChange={(_expanded, width) => setSidebarWidth(width)} />

        {editMode && <div className="fixed inset-0 z-[5] pointer-events-none" style={{ backgroundImage: 'linear-gradient(rgba(255,255,255,0.03) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.03) 1px, transparent 1px)', backgroundSize: '2.5% 2.5%' }} />}

        {/* Normal flow layout - always rendered, repositioned elements hidden via visibility:hidden
            ⚠️ 2026-08-05 第 6 轮终版：整页滚动。
            用户反馈 5 轮"滚轮无效"的真正原因：页面内容（时钟+搜索+widgets+图标区）
            超出一屏时，外层 fixed inset-0 overflow-hidden 锁死滚动，站点区又不滚动，
            图标被截断看不到，滚轮无处可滚也切不了页。
            方案：让这个 flex 容器成为整页滚动容器（flex-1 + overflow-y-auto + 隐藏滚动条），
            内容超出一屏时滚轮自然滚动（所有网站直觉）；内容不超出时 wheel handler 走切页。 */}
        <div
          data-nav-page-scroll=""
          className="absolute z-10 h-full overflow-y-auto flex flex-col items-center"
          style={{
            scrollbarWidth: 'none',
            msOverflowStyle: 'none',
            // ★ 第六轮（用户反馈「主区域整体向下一些 / 保持垂直居中」）：
            //   flex-col 默认 justify-content: flex-start，内容不足一屏时全部堆在顶部，
            //   下方留一大片空白（用户截图红框：时钟紧贴上边缘）。
            //
            //⚠️ 踩过的坑：先试了 `marginTop/Bottom: 'auto'` —— **完全无效**。
            //   原因：本容器是 `position: absolute`（脱离文档流），
            //   auto margin 需要父级 flex 容器才有「剩余空间」可分配，
            //   这里父级是 fixed inset-0 的普通块布局 → auto 解析为 0。
            //
            //   也不能用裸的 `center`：内容**超过**容器高度时，
            //   居中会让顶部溢出到滚动区之外且**滚不到**（上半截永远看不见）。
            //
            //   正解：`safe center` —— 内容溢出时自动退回 flex-start，
            //   不溢出时居中。两种情况都对。
            justifyContent: 'safe center',
            // 让内容居中于「可见区域 = 屏幕宽 - 左侧 sidebar」。
            // ⚠️ 必须 position: absolute（className 是 absolute），否则 relative 下
            //   left/right 只是视觉偏移、不改盒宽：容器仍占全屏宽, items-center 按全屏宽
            //   居中 + left:56 视觉右移 = 反而偏右 28px（1920 屏）。absolute + left:56 +
            //   right:0 让容器实际宽 = viewport - 56，items-center 居中于剩余区域。
            // ⚠️ 旧 v1 实现用 paddingLeft + 全屏 inset-0：items-center 按全屏宽居中，
            //   导致内容相对剩余区域视觉偏左 28px（1920 屏实测）。
            // ⚠️ 旧 v2 实现错用 relative + left:56：上面说明的问题，反而偏右 28px。
            left: sidebarWidth,
            right: 0,
            top: 0,
            bottom: 0,
            transition: 'left 0.3s cubic-bezier(0.4,0,0.2,1)',
          }}
        >
          {/* Clock */}
          <div onMouseDown={(e) => startDrag('clock', e)} onClick={(e) => { if (!editMode) { e.stopPropagation(); setManualMinimal(m => !m); } }}
            style={{ cursor: editMode ? 'grab' : 'pointer', transition: 'margin-top 0.5s cubic-bezier(0.4,0,0.2,1)', ...(editMode ? {} : minimalMode ? { marginTop: '25vh' } : {}) }}>
            {elem('clock', <NavClock />)}
          </div>

          {/* Search */}
          <div onMouseDown={(e) => startDrag('search', e)} style={editMode ? { cursor: 'grab' } : undefined}>
            {elem('search', <NavSearchBar />)}
          </div>

        {/* ⚠️ 重叠问题的根因（第五轮定位，第六轮保留此记录）：
            flex-wrap 换行 + **已保存的拖拽 % 坐标**（按更大视口算的百分比）双重叠加，
            hotsearch(340px) 与 todo/notepad(190px) 互相压盖。
            对策：非编辑模式忽略已保存坐标；编辑模式仍尊重用户拖的坐标。 */}
        {/* Widgets —— ★ 第六轮（2026-10-05）：改用 Grid 自适应多列。
            第五轮的「窄屏单位置横滑」被用户否掉（小屏希望一行至少两个），
            现在统一走WidgetGrid：列数由 minmax 交给浏览器算，
            宽组件跨两格，窄屏也能一行放下 2 个。
            非编辑模式仍**忽略已保存的拖拽 %坐标**（旧坐标按更大视口算，必然压盖）。 */}
        <div
          className="w-full px-4"
          style={{
            paddingTop: Math.round(14 * (0.6 + (vp.scale - 0.62) * 0.6)),
            paddingBottom: 8,
            opacity: minimalMode ? 0 : 1,
            pointerEvents: minimalMode ? 'none' : 'auto',
            transition: 'opacity 0.4s cubic-bezier(0.4,0,0.2,1)',
          }}
        >
          <WidgetGrid
            items={shownWidgets}
            size={ws}
            gap={Math.round(12 * (0.6 + (vp.scale - 0.62) * 0.6))}
            editMode={editMode}
            forceNarrow={vp.narrow}
            onDragStart={startDrag}
          />
        </div>

        {/* Icons */}
        <div
          className="flex items-start justify-center px-4 pb-16 w-full"
          style={{
            opacity: minimalMode ? 0 : 1,
            // 重要：只在 minimalMode 时设 transform，minimalMode=false 时不能写
            // `transform: translateY(0) scale(1)` 这个 identity transform。
            // CSS 规则：transform ≠ none 会让 fixed 子元素的 containing block
            // 变成这个 div，导致百分比 top/left 参照错误（之前 free-positioned
            // 的文件夹拖到 (300,300) 但显示在 (248, 549.75) 就是这个原因）。
            // 现在 NavIconGrid 的 free-positioned 已经 portal 到 document.body，
            // 这里仍然保持谨慎：minimalMode=false 时根本不写 transform 属性。
            ...(minimalMode ? { transform: 'translateY(20px) scale(0.95)' } : {}),
            pointerEvents: minimalMode ? 'none' : 'auto',
            transition: 'opacity 0.4s cubic-bezier(0.4,0,0.2,1) 0.05s, transform 0.4s cubic-bezier(0.4,0,0.2,1) 0.05s',
          }}
        >
          <NavIconGrid onIconDragStart={startIconDrag} />
        </div>
      </div>

      {/* Widget drag ghost */}
      {dragId && (
        <div className="fixed z-[200] pointer-events-none" style={{
          left: `${dragPos.x}%`, top: `${dragPos.y}%`, transform: 'translate(-50%, -50%)', opacity: 0.85,
        }}>
          {dragId === 'clock' && <NavClock />}
          {dragId === 'search' && <NavSearchBar />}
          {shownWidgets.map(({ id, w, h, C }) => dragId === id ? <div key={id} style={{ width: ws.w(w), height: ws.h(h) }}><C /></div> : null)}
        </div>
      )}

      {/* Icon/folder drag ghost */}
      {iconDrag && (
        <div data-drag-ghost className="fixed z-[200] pointer-events-none" style={{
          left: `${iconDragPos.x}%`, top: `${iconDragPos.y}%`, transform: 'translate(-50%, -50%)', opacity: 0.85,
        }}>
          <div className="ap-material-thick w-[80px] h-[80px] overflow-hidden flex items-center justify-center"
            style={{ borderRadius: 18, boxShadow: 'var(--ap-shadow-2)' }}>
            {iconDrag.isFolder ? (
              <div className="absolute inset-0 grid grid-cols-2 grid-rows-2 gap-1.5 p-[14%]">
                {links.filter((l) => l.pid === iconDrag.id).slice(0, 4).map((c) => (
                  <div key={c.id} className="relative overflow-hidden rounded-lg">
                    <img src={getIconSrc(c)} alt={c.name} className="absolute inset-0 h-full w-full object-cover"
                      onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }} />
                  </div>
                ))}
              </div>
            ) : (
              <img src={iconDrag.src} alt={iconDrag.name} className="w-full h-full object-cover rounded-2xl"
                onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }} />
            )}
          </div>
          <p className="mt-1 text-center text-[11px] text-white/90 drop-shadow-md truncate w-[80px]">{iconDrag.name}</p>
        </div>
      )}

      {/* Dock —— 仅在存在 Dock 项时渲染（默认空数据不显示）
          ★ 2026-10-05：底部 dock 位置随视口内缩，避免贴死屏幕边缘；
          左右 dock 则相应内缩，不与侧栏/右侧按钮组重叠。

          ★ 2026-10-06 九轮整改：**dock 与主体内容居中不一致**（用户反馈「可能是左侧菜单影响」）。
          根因就是左侧菜单：
            · 主体内容容器是 `left: sidebarWidth; right: 0`（第 ~830 行），
              items-center 让内容居中于「侧栏右侧的剩余区域」，
              中线 = sidebarWidth + (W - sidebarWidth)/2；
            · dock 却用 `left-1/2 -translate-x-1/2`，居中于**整个视口**，
              中线 = W/2。
          两者相差正好 `sidebarWidth / 2`（1400px 屏上 = 28px，1920 屏上 = 28px）。
          修法：底部/顶部 dock 的水平定位改成与主体同一套算法 ——
          `left: sidebarWidth; right: 0` + flex justify-center，
          这样侧栏收放时 dock 也跟着平滑对齐（CSS 变量统一一处计算）。 */}
      {hasDock && (
      <div
        data-dock
        className="fixed z-50 flex"
        style={
          dockPosition === 'top' || dockPosition === 'bottom'
            ? {
                // ★ 与主体内容同一套居中基准：侧栏右侧区域的水平中心
                left: sidebarWidth,
                right: 0,
                justifyContent: 'center',
                pointerEvents: 'none',
                [dockPosition === 'top' ? 'top' : 'bottom']: uiGap,
                // 与侧栏宽度变化同步（56 ↔ 80），避免 hover 侧栏时 dock 突然跳
                transition: 'left 0.42s cubic-bezier(0.22, 1, 0.36, 1)',
              }
            : {
                top: '50%',
                transform: 'translateY(-50%)',
                justifyContent: 'center',
                alignItems: 'center',
                [dockPosition === 'left' ? 'left' : 'right']: uiGap,
              }
        }
      >
        <div style={{ pointerEvents: 'auto' }}>
          <NavDock onWallpaperClick={() => setWpOpen(true)} onSettingsClick={() => setSettingsOpen(true)} />
        </div>
      </div>
      )}
      {/* Dock 空状态占位：导入后 dock 为空时显示一个轻量提示，引导用户添加 */}
      {!hasDock && loaded && links.length > 0 && (
        <div
          className={`fixed z-40 ${dockPosition === 'top' ? 'top-2 left-1/2 -translate-x-1/2' : dockPosition === 'bottom' ? 'bottom-2 left-1/2 -translate-x-1/2' : dockPosition === 'left' ? 'left-2 top-1/2 -translate-y-1/2' : 'right-2 top-1/2 -translate-y-1/2'}`}
          style={{
            opacity: minimalMode ? 0 : 0.85,
            transform: minimalMode ? 'translateY(10px)' : 'translateY(0)',
            pointerEvents: minimalMode ? 'none' : 'auto',
            transition: 'opacity 0.4s, transform 0.4s',
          }}
        >
          <button
            onClick={() => document.dispatchEvent(new CustomEvent('nav-action', { detail: 'addicon' }))}
            title="右键空白 → 添加网址 也可；这里点开后请选「📌 底部 Dock 栏」"
            className="ap-material-thin ap-press flex items-center gap-1.5 rounded-full px-3 py-1.5"
            style={{
              fontSize: 11,
              fontWeight: 500,
              color: tc.textSecondary,
              border: 'none',
            }}
          >
            <span>＋</span>
            <span>添加到 Dock</span>
          </button>
        </div>
      )}

      <button onClick={() => { toggleEditMode(); if (editMode) setTimeout(() => window.dispatchEvent(new Event('custom-icons-changed')), 50); }}
        className="ap-press fixed z-[60] rounded-full"
        style={{
          top: uiGap,
          right: uiGap,
          minHeight: Math.max(28, Math.round(32 * uiF)),
          paddingLeft: Math.round(14 * uiF),
          paddingRight: Math.round(14 * uiF),
          fontSize: 13,
          fontWeight: 500,
          letterSpacing: '-0.002em',
          opacity: minimalMode ? 0 : 1, transform: minimalMode ? 'translateY(-10px)' : 'translateY(0)', pointerEvents: minimalMode ? 'none' : 'auto',
          transition: 'opacity 240ms cubic-bezier(0.32,0.72,0,1), transform 240ms cubic-bezier(0.32,0.72,0,1), background-color 160ms linear, box-shadow 160ms linear',
          background: editMode ? tc.accent : tc.dockBg,
          backdropFilter: 'blur(30px) saturate(180%)',
          WebkitBackdropFilter: 'blur(30px) saturate(180%)',
          // 0.5px 内描边：Apple 的按钮边线永远是发丝线，不是 1px 实框
          boxShadow: `inset 0 0 0 0.5px ${editMode ? tc.accent : tc.glassBorder}, ${tc.shadow}`,
          color: editMode ? '#fff' : tc.textPrimary,
        }}>
        {editMode ? '完成' : '编辑布局'}
      </button>

      {editMode && (
        <div className="fixed z-[60] flex flex-col items-end gap-2" style={{ top: uiGap + Math.max(28, Math.round(32 * uiF)) + 8, right: uiGap }}>
          <div className="ap-material-thin rounded-lg px-3 py-2 text-[11px]" style={{ color: tc.textSecondary, borderRadius: 10 }}>
            拖拽组件到任意位置
          </div>
          <button onClick={resetLayout} className="ap-material-thin ap-press rounded-lg px-3 py-2 text-[11px]"
            style={{ color: tc.textSecondary, borderRadius: 10 }}>
            重置布局
          </button>
        </div>
      )}

      {/* 日夜切换 —— 2026-09-06：此前点了没反应（皮肤 token 没跟 themeMode），
          现已按 effectiveTheme 换肤；按钮改成 SVG 图标 + 胶囊容器，当前模式高亮。
          ★ 2026-10-05：位置/尺寸随视口缩放，窄屏不再压住站点图标。 */}
      <div className="fixed z-[60] flex flex-col items-center rounded-full"
        style={{
          right: uiGap,
          bottom: uiGap + settingsBtn + uiGap,
          gap: 2,
          padding: 4,
          opacity: minimalMode ? 0 : 1, transform: minimalMode ? 'translateX(10px)' : 'translateX(0)', pointerEvents: minimalMode ? 'none' : 'auto', transition: 'opacity 240ms cubic-bezier(0.32,0.72,0,1), transform 240ms cubic-bezier(0.32,0.72,0,1)',
          background: tc.dockBg, backdropFilter: 'blur(30px) saturate(180%)', WebkitBackdropFilter: 'blur(30px) saturate(180%)',
          boxShadow: `inset 0 0 0 0.5px ${tc.glassBorder}, ${tc.shadow}`,
        }}>
        {(['light', 'dark', 'auto'] as ThemeMode[]).map((m) => {
          const active = themeMode === m;
          const label = m === 'light' ? '浅色' : m === 'dark' ? '深色' : '自动（按时间）';
          return (
            <button key={m} onClick={() => setThemeMode(m)} aria-label={label} aria-pressed={active}
              className="flex items-center justify-center rounded-full"
              style={{
                width: themeBtn,
                height: themeBtn,
                background: active ? tc.accent : 'transparent',
                color: active ? '#fff' : tc.textSecondary,
                transition: 'background-color 160ms linear, color 160ms linear',
              }} title={label}>
              {m === 'light' ? <SunGlyph size={Math.round(themeBtn * 0.46)} /> : m === 'dark' ? <MoonGlyph size={Math.round(themeBtn * 0.46)} /> : <AutoGlyph size={Math.round(themeBtn * 0.46)} />}
            </button>
          );
        })}
      </div>

      {/* 左下角设置按钮 —— 用户要求放一个常驻入口，圆形（2026-09-03 反馈：dock 里那条线不要再放设置）
          2026-09-06：原来 left-4 正好压在 56px 侧边栏上（重叠且挡住侧栏），
          现改为侧边栏右侧 12px，并跟随侧栏展开/收起；emoji ⚙️ 换成 SVG 齿轮。 */}
      <button
        onClick={() => setSettingsOpen(true)}
        aria-label="打开设置"
        data-nav-settings-btn
        className="ap-press fixed z-[60] flex items-center justify-center rounded-full"
        style={{
          left: sidebarWidth + uiGap,
          bottom: uiGap,
          opacity: minimalMode ? 0 : 1,
          transform: minimalMode ? 'translateY(10px)' : 'translateY(0)',
          pointerEvents: minimalMode ? 'none' : 'auto',
          transition: 'opacity 240ms cubic-bezier(0.32,0.72,0,1), transform 240ms cubic-bezier(0.32,0.72,0,1)',
          width: settingsBtn,
          height: settingsBtn,
          background: tc.dockBg,
          backdropFilter: 'blur(30px) saturate(180%)',
          WebkitBackdropFilter: 'blur(30px) saturate(180%)',
          boxShadow: `inset 0 0 0 0.5px ${tc.glassBorder}, ${tc.shadowLg}`,
          color: tc.textPrimary,
        }}
        title="设置"
      >
        <GearGlyph size={Math.round(settingsBtn * 0.48)} />
      </button>

        <DockPosBar />
        <Suspense fallback={null}>
          <NavWallpaperCenter open={wpOpen} onClose={() => setWpOpen(false)} />
          <NavSettings open={settingsOpen} onClose={() => setSettingsOpen(false)} onOpenWallpaper={() => { setSettingsOpen(false); setWpOpen(true); }} />
        </Suspense>
        <NavGlobalContextMenu />
        <NavEditIcon open={editOpen} item={editItem} onClose={() => { setEditOpen(false); setEditItem(null); }} />

        {/* ★2026-10-06：壁纸持久化失败的明确提示（z 高于 dock，低于 modal） */}
        {wpToast && (
          <div
            role="status"
            className="fixed bottom-6 left-1/2 z-[800000] -translate-x-1/2 rounded-xl px-4 py-2.5 text-xs"
            style={{
              maxWidth: 'min(440px, 90vw)',
              background: tc.dockBg,
              backdropFilter: 'blur(16px)',
              WebkitBackdropFilter: 'blur(16px)',
              border: `1px solid ${tc.glassBorder}`,
              color: tc.textPrimary,
              boxShadow: tc.shadowLg,
              lineHeight: 1.6,
            }}
          >
            {wpToast}
          </div>
        )}
      </div>
    </ErrorBoundary>
  );
}
