import { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Check } from 'lucide-react';
import { useThemeColors } from '@/hooks/useTheme';

/**
 * ★ 2026-11-13 统一下拉。
 * 原生 <select> 展开后是操作系统弹层：灰色选中块、方角、系统滚动条，
 * 跟导航站的液态玻璃弹窗完全不搭，且 <option> 的样式几乎不可控。
 * 这里改成与右键菜单同源的玻璃浮层，全站共用一份。
 *
 * 关键约束：
 *  - 必须 createPortal 到 body：弹窗有 transform 动画，fixed 的 containing block
 *    会变成弹窗祖先，导致定位漂移（旧坑复发）。
 *  - 关闭挂 window 捕获阶段 + 只认左键，与右键菜单一致，页面里任何
 *    stopPropagation 的图层都拦不住。
 *  - Esc 只关下拉，不连带关掉外层弹窗（stopPropagation + isNavSelectOpen 双保险）。
 */
export interface NavSelectOption {
  value: string;
  label: string;
  /** 纯分组标题，不可选 */
  heading?: boolean;
}

interface NavSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: NavSelectOption[];
  /** 页面管理器里的小型下拉 */
  compact?: boolean;
  placeholder?: string;
  ariaLabel?: string;
}

let openCount = 0;
/** 供弹窗的 Esc / 外部点击处理判断「焦点是否在下拉里」 */
export function isNavSelectOpen() { return openCount > 0; }

const ROW_H = 34;
const HEAD_H = 24;

export function NavSelect({ value, onChange, options, compact, placeholder, ariaLabel }: NavSelectProps) {
  const tc = useThemeColors();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; maxHeight: number } | null>(null);
  const [active, setActive] = useState(0);
  const btnRef = useRef<HTMLButtonElement>(null);

  // effect 只依赖 open，避免每次渲染重新注册监听器（openCount 会抖动）
  const stateRef = useRef({ options, active, onChange });
  stateRef.current = { options, active, onChange };

  const place = () => {
    const el = btnRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const opts = stateRef.current.options;
    const desired = Math.min(opts.reduce((n, o) => n + (o.heading ? HEAD_H : ROW_H), 0) + 8, 260);
    // ★ 优先向下展开（用户预期），下方空间不足时压缩面板高度并内部滚动，
    // 而不是直接翻到上方盖住表单字段；只有下方实在太矮才向上。
    const below = window.innerHeight - r.bottom - 8;
    const above = r.top - 8;
    const useAbove = below < 120 && above > below;
    const h = Math.max(96, Math.min(desired, useAbove ? above : below));
    setPos({
      left: Math.max(8, Math.min(r.left, window.innerWidth - Math.max(r.width, 170) - 8)),
      top: useAbove ? Math.max(8, r.top - h - 6) : r.bottom + 6,
      width: r.width,
      maxHeight: h,
    });
  };

  useLayoutEffect(() => {
    if (!open) { setPos(null); return; }
    place();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, options.length]);

  useEffect(() => {
    if (!open) return;
    openCount++;
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const t = e.target;
      if (t instanceof Element && (t.closest('[data-nav-select]') || t.closest('[data-nav-select-trigger]'))) return;
      setOpen(false);
    };
    const onScroll = (e: Event) => {
      // 面板自身滚动不关，页面/弹窗滚动时关掉避免浮层漂移
      if (e.target instanceof Element && e.target.closest('[data-nav-select]')) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      const { options: opts, active: act, onChange: cb } = stateRef.current;
      const selectable = opts.map((o, i) => ({ o, i })).filter((x) => !x.o.heading);
      if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation(); setOpen(false); return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault(); e.stopPropagation();
        const cur = selectable.findIndex((s) => s.i === act);
        const next = cur < 0
          ? 0
          : (cur + (e.key === 'ArrowDown' ? 1 : -1) + selectable.length) % selectable.length;
        setActive(selectable[next]?.i ?? 0);
        return;
      }
      if (e.key === 'Enter' || e.key === ' ') {
        const o = opts[act];
        if (o && !o.heading) {
          e.preventDefault(); e.stopPropagation();
          cb(o.value); setOpen(false);
        }
        return;
      }
      if (e.key === 'Tab') setOpen(false);
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    window.addEventListener('keydown', onKey, true);
    return () => {
      openCount = Math.max(0, openCount - 1);
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  const toggle = () => {
    if (!open) {
      const i = options.findIndex((o) => !o.heading && o.value === value);
      setActive(i >= 0 ? i : Math.max(0, options.findIndex((o) => !o.heading)));
    }
    setOpen((v) => !v);
  };

  const current = options.find((o) => !o.heading && o.value === value);
  const label = current?.label || placeholder || '请选择';

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        data-nav-select-trigger=""
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={toggle}
        className={`flex w-full items-center justify-between gap-2 rounded-lg outline-none transition-colors ${compact ? 'px-2 py-1 text-[10px]' : 'px-3 py-2 text-sm'}`}
        style={{
          background: tc.inputBg,
          border: `1px solid ${open ? tc.accent : tc.inputBorder}`,
          color: tc.textPrimary,
        }}
      >
        <span className="truncate">{label}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
          style={{ color: tc.textMuted }}
        />
      </button>
      {open && pos && createPortal(
        <div
          data-nav-select=""
          role="listbox"
          className="lg-menu lg-surface fixed z-[9999999] rounded-xl py-1 shadow-2xl"
          style={{
            left: pos.left,
            top: pos.top,
            width: Math.max(pos.width, compact ? 130 : 170),
            maxHeight: pos.maxHeight,
            overflowY: 'auto',
            // 底色比弹窗略实：下拉是高层级浮层，若也用 glassBg(0.12)
            // 叠在弹窗上，壁纸的彩色图标会透上来把文字洗糊。
            // 仍保留 .lg-surface 的 blur + 高光 + 厚度，风格与右键菜单同源。
            background: tc.isDark ? 'rgba(26, 26, 36, 0.86)' : 'rgba(250, 250, 255, 0.90)',
            border: `1px solid ${tc.glassBorder}`,
            boxShadow: tc.shadowLg,
          }}
        >
          {options.map((o, i) => o.heading ? (
            <div key={`h${i}`} className="px-3 py-1.5 text-[11px]" style={{ color: tc.textMuted }}>{o.label}</div>
          ) : (
            <button
              key={`${o.value}-${i}`}
              type="button"
              role="option"
              aria-selected={o.value === value}
              data-nav-select-option=""
              className={`lg-select-option flex w-full items-center gap-2 px-3 text-left ${compact ? 'py-1.5 text-[11px]' : 'py-2 text-sm'} ${o.value === value ? 'lg-select-selected' : ''} ${i === active ? 'lg-select-active' : ''}`}
              style={{ color: o.value === value ? tc.accent : tc.textPrimary }}
              onMouseEnter={() => setActive(i)}
              onClick={() => { onChange(o.value); setOpen(false); }}
            >
              <span className="flex-1 truncate">{o.label}</span>
              {o.value === value && <Check className="h-3.5 w-3.5 shrink-0" />}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}
