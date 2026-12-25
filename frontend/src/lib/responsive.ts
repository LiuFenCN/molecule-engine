import { useEffect, useState } from 'react';

/**
 * 导航站全局响应式尺寸。
 *
 * ★ 2026-10-05 新增。此前所有尺寸都是写死的 Tailwind 固定值
 * （图标 80px、时钟 text-8xl、组件 190/340px、dock 44px），
 * 在平板（≈700×900）和笔记本（1440）之间出现两类问题：
 *   ① 图标 80px + 间距在窄屏一行放不下几个，且 dock 悬浮遮挡内容；
 *   ② 时钟 text-8xl（96px）在窄屏直接溢出、字重过细在浅色壁纸上糊掉。
 *
 * 做法：以视口短边/长边为基准算一个连续缩放系数 `scale`，
 * 各组件按 `scale` 派生自己的尺寸，而不是各处独立写断点，
 * 这样窗口连续缩放时不会「跳档」。
 */

export interface Viewport {
  /** 连续缩放系数，1 = 1920×1080 及以上 */
  scale: number;
  width: number;
  height: number;
  /** 视口较窄（平板竖屏 / 分屏）：侧栏收窄、间距压缩、图标变小 */
  compact: boolean;
  /** 视口很窄（手机）：进一步压缩 */
  narrow: boolean;
  /** 视口很矮（横屏平板 / 笔电半屏）：纵向节奏收紧 */
  shortViewport: boolean;
}

function read(): Viewport {
  const w = typeof window === 'undefined' ? 1920 : window.innerWidth;
  const h = typeof window === 'undefined' ? 1080 : window.innerHeight;

  // 以 1920×1080 为基准取两个方向的较小缩放，避免单轴极端拉长。
  // 上下限 [0.62, 1.25]：太小会让图标点不准，太大在 4K 上过度膨胀。
  const sx = w / 1920;
  const sy = h / 1080;
  // 用几何平均偏横向一点：宽度对图标排布影响更大。
  const raw = Math.sqrt(sx * sy) * 0.65 + sx * 0.35;
  const scale = Math.min(1.25, Math.max(0.62, Number(raw.toFixed(3))));

  return {
    scale,
    width: w,
    height: h,
    compact: w < 1180,
    narrow: w < 720,
    // ⚠️ 阈值取 860 而非 720：平板横屏实测 1180×820 时侧栏 10 项仍放不下
    // （lastItemVisible=false，需内部滚动）。820 < 860 才会走紧凑间距。
    shortViewport: h < 860,
  };
}

let cached: Viewport | null = null;
const listeners = new Set<() => void>();

function emit() {
  cached = read();
  listeners.forEach((l) => l());
}

/** 首屏立即拿到真实尺寸（避免首帧用默认值导致图标先大后小跳动）。 */
export function getViewportSnapshot(): Viewport {
  if (!cached) cached = read();
  return cached;
}

export function useViewport(): Viewport {
  const [vp, setVp] = useState<Viewport>(() => getViewportSnapshot());

  useEffect(() => {
    const onResize = () => {
      // 合并同一帧内的多次 resize（拖动窗口会连续触发），减少重渲染。
      if (typeof window === 'undefined') return;
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        const next = read();
        // 尺寸没变就不 setState，避免无谓重渲染拖慢平板
        setVp((prev) =>
          prev.scale === next.scale &&
          prev.width === next.width &&
          prev.height === next.height &&
          prev.compact === next.compact &&
          prev.narrow === next.narrow &&
          prev.shortViewport === next.shortViewport
            ? prev
            : next
        );
        cached = next;
      });
    };
    let rafId = 0;
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    // 首帧也校正一次（SSR/hydration 或窗口在挂载期间被移动的情况）
    onResize();
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, []);

  return vp;
}

/** 把用户设置的图标基准尺寸（localStorage，60–120）按视口缩放，并夹在可读区间内。 */
export function responsiveIconSize(base: number, vp: Viewport): number {
  const raw = base * (0.68 + (vp.scale - 0.62) * 0.5);
  return Math.round(Math.min(120, Math.max(44, raw)));
}

/**
 * 圆角也随尺寸缩放，保持视觉比例一致（小图标上 16px 圆角会显得过于圆润）。
 *
 * ★ 2026-10-05 第六轮：系数 0.2 → 0.28、上限 28 → 32。
 * 用户反馈「主区域的图标圆角看起来不够大」——实测桌面 80px 图标的圆角
 * 只有 16px（20%），视觉上偏「小圆角方块」，不够现代。
 * 0.28 让 80px 图标得到 22px 圆角（≈iOS 连续曲率观感），
 * 小图标按比例缩放后不会出现「圆得像胶囊」的失衡。
 */
export function responsiveRadius(base: number, size: number): number {
  const ratio = base / 80;
  return Math.round(Math.min(32, Math.max(6, size * 0.28 * ratio)));
}
