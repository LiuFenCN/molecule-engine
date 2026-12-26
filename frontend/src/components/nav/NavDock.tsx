import { useState, useRef, useCallback } from 'react';
import { useNavStore, type NavItem } from '@/stores/navStore';
import { useShallow } from 'zustand/react/shallow';
import { useThemeColors } from '@/hooks/useTheme';
import { NavIcon } from './NavIcon';
import { useViewport, responsiveRadius } from '@/lib/responsive';
import { openExternalUrl } from '@/lib/storage';

interface NavDockProps {
  onWallpaperClick?: () => void;
  onSettingsClick?: () => void;
}

export function NavDock({ onWallpaperClick, onSettingsClick }: NavDockProps) {
  const { getTabbarItems, dockPosition } = useNavStore(useShallow((s) => ({ getTabbarItems: s.getTabbarItems, dockPosition: s.dockPosition })));
  const tc = useThemeColors();
  const vp = useViewport();
  const items = getTabbarItems();
  const [mousePos, setMousePos] = useState<{ x: number; y: number } | null>(null);
  const [tooltip, setTooltip] = useState<{ name: string; x: number; y: number } | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const isVertical = dockPosition === 'left' || dockPosition === 'right';
  // dock 间距也随视口收窄，窄屏 16px 的 gap 会让 dock 撑到屏幕两边
  const gap = Math.round(16 * (0.5 + (vp.scale - 0.62) * 0.7));
  // ★ 窄屏进一步压缩：手机 390px 宽扣掉侧栏后只剩 ~340px，
  //   6 个 44px 图标 + gap 根本放不下，会挤成两行。
  //   这里在 narrow 档把基准尺寸压到 ~30px，保证一行放得下。
  const sizeBase = vp.narrow ? 30 : 44 * (0.74 + (vp.scale - 0.62) * 0.42);
  const gapNarrow = vp.narrow ? Math.round(gap * 0.5) : gap;
  // ★ 第七轮（用户反馈「dock 四周空白区域太大了」截图实测）：
  //   第六轮把上下左右统一成 pad = gapNarrow（桌面 ≈12px），
  //   结果 dock 上下各留 12px、图标只有 40px —— 内边距比图标本身还大，
  //   看起来像「一圈空壳」。现在把 pad 压到 gap 的 ~45%（桌面 ≈5px）。
  //
  // ★ 2026-10-06 九轮整改：**底部空白不是 padding 造成的**。
  //   用户截图「图标下方空白明显太多，应该和上方一致」，浏览器实测
  //   （1400×900）：dock 高 52 / padding 5 / 图标 top=6、**bottom=11**。
  //   padding 四边确实都是 5，但按钮下方多出 5px。
  //   根因：`button` 是 inline-block（Tailwind preflight 只重置了 appearance，
  //   没改 display），它的父 `<div className="relative">` 是块级 inline 格式化上下文，
  //   行盒会按 `line-height` 在 baseline 之下留出 strut 空间（≈5px）。
  //   修法：给 button 显式 `display: block`（配lineHeight: 0 彻底消除行盒），
  //   这样上/下留白就真的相等了。
  const pad = Math.max(4, Math.round(gapNarrow * 0.45));
  // ★ 2026-10-16：放大图标所需的溢出空间。
  //   dock 本体改成 overflow:visible 后不裁切了，但外层滚动壳仍是
  //   overflow:auto（横向要能滚），它的裁切线在 padding box 上，
  //   所以要预留 padding 让放大的图标有地方长出去。
  //   0.15 ≈ scale 1.3 的单侧溢出比例，+4px 余量防亚像素截断。
  const growPad = Math.ceil(sizeBase * 0.15) + 4;

  const handleItemClick = (item: NavItem) => {
    if (!item.url) return;
    if (item.url === 'tab://wallpaper' || item.url === 'tab://background') {
      onWallpaperClick?.();
    } else if (item.url === 'tab://setting') {
      onSettingsClick?.();
    } else if (item.url.startsWith('/')) {
      window.location.href = item.url;
    } else if (item.url) {
      openExternalUrl(item.url);
    }
  };

  const getScale = useCallback((index: number) => {
    if (!mousePos || !barRef.current) return 1;
    const rect = barRef.current.getBoundingClientRect();
    if (isVertical) {
      const itemCenter = rect.top + (index + 0.5) * (rect.height / items.length);
      const dist = Math.abs(mousePos.y - itemCenter);
      const maxDist = 60;
      return dist > maxDist ? 1 : 1 + 0.3 * (1 - dist / maxDist);
    } else {
      const itemCenter = rect.left + (index + 0.5) * (rect.width / items.length);
      const dist = Math.abs(mousePos.x - itemCenter);
      const maxDist = 60;
      return dist > maxDist ? 1 : 1 + 0.3 * (1 - dist / maxDist);
    }
  }, [mousePos, items.length, isVertical]);

  return (
    <>
    {/* ★ 第七轮：显式隐藏 WebKit/Blink 的横向滚动条。
        scrollbarWidth:'none' 只对 Firefox 生效，Chrome/Edge 仍会画出
        一条约 15px 的滚动条槽 —— 那正是用户截图里「dock 四周空白过大」
        的一部分来源（底部凭空多出一条空白）。 */}
    <style>{`
      [data-dock-scroll]::-webkit-scrollbar { width: 0; height: 0; display: none; }
      [data-dock-scroll] { -ms-overflow-style: none; scrollbar-width: none; }
    `}</style>
    {/* ★ 2026-10-16 dock 图标 hover 放大被裁（用户截图：图标顶部平切）。
        根因：dock 本体同时设了 `overflowX:auto` + `overflowY:hidden`
        —— CSS 规范里 `auto` 与 `visible` 不能共存，横向 auto 会把纵向
        也强制成 auto，于是 transform:scale(1.3) 溢出上下边界的部分被裁掉。
        修法：**dock 本体一律 overflow:visible**（不裁切放大），
        横向滚动交给**外层滚动壳**，只有内容真的超宽时才出现滚动条。
        放大时给 button 抬 z-index（transform 会生成 stacking context，
        同级 hover 元素默认按 DOM 顺序叠放，会被后面的兄弟盖住）。 */}
    <div
      data-dock-scroll=""
      style={{
        maxWidth: isVertical ? undefined : 'min(94vw, 900px)',
        // ⚠️ 两个轴**都必须是非 visible 值**：CSS 规定 `visible` 与
        //   `auto/scroll/hidden` 互斥，写 `visible` 会被强制计算成 `auto`。
        //   所以横向 dock 是 auto+hidden，纵向 dock 是 hidden+auto ——
        //   不能为了「不裁切」写 visible，那样反而又裁了。
        //   裁切线在**padding box** 上，而 padding 就是 growPad
        //   （≥ scale 1.3 的单侧溢出量），所以放大图标不会被裁。
        overflowX: isVertical ? 'hidden' : 'auto',
        overflowY: isVertical ? 'auto' : 'hidden',
        // 四边统一预留放大空间（横向 dock 图标会向上/左右溢出，
        //   纵向 dock 会向右/左溢出，取并集最省事）
        padding: growPad,
        // 负 margin 抵掉多出来的 padding，保证 dock 的**视觉位置/贴边距离**不变
        margin: -growPad,
      }}
    >
    <div
      ref={barRef}
      onMouseMove={e => setMousePos({ x: e.clientX, y: e.clientY })}
      onMouseLeave={() => { setMousePos(null); setTooltip(null); }}
      className={isVertical ? 'flex flex-col items-center' : 'flex items-center justify-center'}
      style={{
        gap: `${gapNarrow}px`,
        // 上下左右统一 pad（第七轮压到 gap 的 45%，dock 不再是「空壳」）
        padding: `${pad}px`,
        // ★ 必须 visible：横向滚动已上移到外层壳，这里再 auto 会连带裁掉
        //   transform 放大溢出的上下部分（CSS 里 auto 与 visible 互斥）。
        overflow: 'visible',
        flexWrap: 'nowrap',
        scrollbarWidth: 'none',
        // ★ 2026-12-18 Apple 化：macOS Dock 的圆角是「胶囊级」（约高度的 40%），
        //   16px 在 64px 高的条上偏方；描边改 0.5px 内阴影，模糊加饱和。
        borderRadius: 24,
        background: tc.dockBg,
        backdropFilter: 'blur(30px) saturate(180%)',
        WebkitBackdropFilter: 'blur(30px) saturate(180%)',
        // ★ 2026-12-26：去掉外阴影。外层横向滚动壳的 overflow 会在 padding box
        //   处裁掉模糊阴影，留下一个淡淡的直角方框；只保留 0.5px 内描边。
        boxShadow: `inset 0 0 0 0.5px ${tc.dockBorder}`,
      }}
    >
      {items.map((item, index) => {
        const scale = getScale(index);
        // ★ 2026-10-05 dock 图标随视口缩放（此前固定 44px）：
        // 窄屏 44px 的 dock 几乎占满整行，且遮住下方站点图标。
        const baseSize = Math.round(sizeBase);
        const offset = (scale - 1) * (baseSize / 2);
        // ★ 第六轮：dock 图标圆角原写死rounded-xl(12px)，与主区域图标
        //   （responsiveRadius ≈ 22px @80px）不一致，同屏出现两种圆角很违和。
        //   改用同一套公式，圆角随 dock 图标尺寸等比缩放。
        const itemRadius = responsiveRadius(80, baseSize);
        return (
          <div
            key={item.id}
            className="relative"
            data-dock
            // ★ 2026-10-16：放大的图标要压在兄弟图标之上。
            //   transform 会生成 stacking context，hover 项若不加 z-index
            //   会按 DOM 顺序被后面的兄弟盖住（图标右下角被切掉一块）。
            style={{ zIndex: Math.round(scale * 100) }}
          >
            <button
              onClick={() => handleItemClick(item)}
              onMouseEnter={e => {
                const rect = e.currentTarget.getBoundingClientRect();
                setTooltip({ name: item.name, x: rect.left + rect.width / 2, y: rect.top - 8 });
              }}
              onMouseLeave={() => setTooltip(null)}
              className="group relative block shrink-0 transition-all duration-150 ease-out"
              data-dock={item.id}
              style={{
                // ★ 2026-10-06：显式 block + lineHeight:0 —— 消除 inline-block 的
                //   行盒 strut 间隙（这是「图标下方空白比上方多 5px」的真正根因）。
                display: 'block',
                lineHeight: 0,
                width: baseSize,
                height: baseSize,
                borderRadius: itemRadius,
                transform: `scale(${scale})`,
                transformOrigin: isVertical ? (dockPosition === 'left' ? 'right center' : 'left center') : 'bottom center',
                ...(isVertical ? { margin: `${offset}px 0` } : { marginBottom: offset, margin: `0 ${offset / 2}px` }),
              }}
            >
              <NavIcon
                item={item}
                className="h-full w-full text-lg"
                imgClassName="h-full w-full object-contain"
                radius={itemRadius}
              />
            </button>
          </div>
        );
      })}
      {tooltip && (
        <div
          className="pointer-events-none fixed z-[200] px-2.5 py-1 text-[11px] font-medium"
          style={{
            left: tooltip.x,
            top: tooltip.y,
            transform: 'translate(-50%, -100%)',
            borderRadius: 8,
            background: tc.isDark ? 'rgba(44,44,46,0.88)' : 'rgba(250,250,252,0.92)',
            color: tc.textPrimary,
            backdropFilter: 'blur(20px) saturate(180%)',
            WebkitBackdropFilter: 'blur(20px) saturate(180%)',
            boxShadow: `inset 0 0 0 0.5px ${tc.glassBorder}, var(--ap-shadow-1)`,
          }}
        >
          {tooltip.name}
        </div>
      )}
    </div>
    </div>
    </>
  );
}

export default NavDock;
