import { useState, useEffect, useRef } from 'react';
import { getIconSrc, DEFAULT_ICON } from '@/lib/storage';

// 精心挑选的调色板（Tailwind 500 系，饱和度/明度统一，避免随机色相产生脏色）。
// 同一个 name 永远映射到同一种颜色，保证视觉稳定。
const AVATAR_PALETTE = [
  '#6366F1', '#8B5CF6', '#EC4899', '#F43F5E', '#F97316',
  '#F59E0B', '#10B981', '#14B8A6', '#06B6D4', '#3B82F6',
  '#64748B', '#0EA5E9',
];

function pickAvatarColor(name: string): string {
  let h = 0;
  const s = name || '';
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return AVATAR_PALETTE[h % AVATAR_PALETTE.length];
}

/**
 * ★ 2026-11-11 兜底链重写：**原有的两个公共镜像全部失效，已删除**。
 *
 * 实测（本机直连，2026-11-11）：
 *   - `icons.duckduckgo.com`  → 国内被墙，`<img>` 会**挂满 10s 超时**才 onError，
 *     期间图标位置一直空着，用户看到的就是「图标一直转/一片空白」。
 *   - `api.iowen.cn`          → 接口已下线，任何域名都返回 **404（479B 错误页）**。
 * 也就是说这两级不但救不回图标，反而把「主源失败」的收尾拖成 10 秒。
 *
 * 现在后端 `/api/favicon` 自己已带三层兜底（站内 HTML 声明 → 标准路径 →
 * icon.horse 聚合），可达性实测 icon.horse 200/0.7s。前端**不再堆镜像**，
 * 主源拿不到就立刻落字母头像 —— 秒出，不再干等。
 */
function getFallbackSources(_item: { src?: string; url?: string }): string[] {
  return [];
}

/**
 * Unified nav icon renderer.
 * - Resolves the real image via getIconSrc(), which falls back through:
 *     1. an explicit `src`,
 *     2. the backend `/api/favicon?domain=` proxy when a `url` exists
 *     3. NEW: public favicon mirrors (DuckDuckGo / iowen) on error
 *     4. letter avatar when every source failed
 */
export function NavIcon({
  item,
  className = '',
  imgClassName = '',
  letterClassName = '',
  radius,
  /** ★ 2026-10-06：未进入视口时不请求 src（只画玻璃占位）。翻页前由 NavIconGrid 预取。 */
  lazy = false,
}: {
  item: { src?: string; name?: string; name_en?: string; url?: string };
  className?: string;
  imgClassName?: string;
  letterClassName?: string;
  radius?: number;
  lazy?: boolean;
}) {
  // srcIdx：当前尝试的源在 chain 中的下标。
  // chain 顺序：主源(getIconSrc) → 公共镜像(DuckDuckGo / iowen) → 全失败才字母头像。
  // 之前 bug：currentSrc = fbSrc || primarySrc，主源被镜像抢先、永远用不上，
  // 导致后端 /api/favicon 代理白写、图标大面积取不到。
  const [errored, setErrored] = useState(false);
  const [srcIdx, setSrcIdx] = useState(0);
  const label = (item.name || item.name_en || '?').trim().charAt(0) || '?';
  const color = pickAvatarColor(item.name || '');

  const primarySrc = getIconSrc(item);
  const chain: string[] = [];
  if (primarySrc && primarySrc !== DEFAULT_ICON) chain.push(primarySrc);
  chain.push(...getFallbackSources(item));

  const currentSrc = !errored && srcIdx < chain.length ? chain[srcIdx] : undefined;

  // ★ 2026-10-06 九轮整改：懒加载。
  //   用户：「图标是不是可以只加载一部分，其他的在翻页快到达时在加载。」
  //   这里只做「**进入视口才请求**」这一半 —— 用 rootMargin 提前 200px 触发，
  //   滚到快看不见时就已经开始下载，视觉上察觉不到延迟。
  //   另一半「翻页前预取下一页」在 NavIconGrid 里做（它知道分页边界）。
  const holderRef = useRef<HTMLDivElement>(null);
  const [inView, setInView] = useState(!lazy);
  useEffect(() => {
    if (!lazy || inView) return;
    const el = holderRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => { if (e.isIntersecting) { setInView(true); io.disconnect(); } },
      // 提前 200px 开始加载，避免「滚到了才变清晰」的突兀感
      { rootMargin: '200px 0px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [lazy, inView]);

  // 未加载时：画一个同尺寸的玻璃占位（保留圆角/尺寸，布局不跳）
  if (lazy && !inView) {
    return (
      <div
        ref={holderRef}
        className={`h-full w-full ${className}`}
        style={{
          background: 'rgba(255,255,255,0.08)',
          ...(radius != null ? { borderRadius: radius } : {}),
        }}
      />
    );
  }

  const useLetter = !currentSrc;

  if (useLetter) {
    return (
      <div
        className={`flex items-center justify-center font-semibold select-none overflow-hidden ${className} ${letterClassName}`}
        style={{
          background: color,
          color: '#fff',
          ...(radius != null ? { borderRadius: radius } : {}),
        }}
      >
        {label}
      </div>
    );
  }

  // decoding=async：图片解码不占用主线程，首屏进图更快、翻页不卡帧
  return (
    <img
      src={currentSrc}
      alt={item.name}
      className={imgClassName}
      draggable={false}
      decoding="async"
      onError={() => {
        // 当前源失败 → 切到 chain 下一个；全部失败 → 字母头像
        if (srcIdx < chain.length - 1) setSrcIdx(srcIdx + 1);
        else setErrored(true);
      }}
      style={radius != null ? { borderRadius: radius } : undefined}
    />
  );
}
