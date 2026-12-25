import { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useNavStore, type NavItem } from '@/stores/navStore';
import { folderPopupOpen } from '@/stores/folderPopup';
import { useThemeColors } from '@/hooks/useTheme';
import { getIconSrc, getCustomIcons, setCustomIcons, notifyChange, normalizeNavUrl, getDockUrls, getTabbar, getIconOrder, openExternalUrl } from '@/lib/storage';
import { NavIcon } from './NavIcon';
import { NavAddIcon } from './NavAddIcon';
import { NavPageManager } from './NavPageManager';
import { useViewport, responsiveIconSize, responsiveRadius } from '@/lib/responsive';

interface NavIconGridProps {
  onIconDragStart?: (e: React.MouseEvent, id: string, name: string, src: string, isFolder?: boolean) => void;
}

/**
 * 图标下方标签的统一样式。
 * ★ 2026-10-05：字号随图标尺寸连续缩放（此前固定 11px，在大屏偏小、
 * 小屏又占满一行），并加同色系描边 —— 壁纸明暗变化时标签不会糊在背景里。
 */
function labelStyle(iconSize: number, tc: ReturnType<typeof useThemeColors>): React.CSSProperties {
  // ★ 2026-12-18 Apple 化：
  //   旧版字号 = iconSize*0.145（80px 图标 → 11.6px），且带 0.6px 描边 —— 小字加描边
  //   会让笔画粘在一起，是"看起来糊"的真正原因。按 HIG 的 caption 规格重排：
  //   11–13px、字重 500、字距 0、**只用阴影**保证壁纸上的对比度，不描边。
  const fs = Math.max(11, Math.min(13, Math.round(iconSize * 0.155)));
  return {
    fontSize: `${fs}px`,
    fontWeight: 500,
    lineHeight: 1.3,
    letterSpacing: 0,
    color: tc.textPrimary,
    // 单层投影足够：Apple 的标签从不做"描边 + 光晕"三件套
    textShadow: tc.isDark
      ? '0 1px 2px rgba(0,0,0,0.70)'
      : '0 1px 2px rgba(255,255,255,0.80)',
  };
}

function FolderIcon({ item, onClick, onDragStart, size, radius }: { item: NavItem; onClick?: () => void; onDragStart?: (e: React.MouseEvent) => void; size?: number; radius?: number }) {
  // ★ 精确订阅：每个文件夹/图标都渲染一次，全量订阅会让任意一次 store.set
  // （时钟、拖拽坐标、壁纸亮度）把整屏图标全部重渲染。
  const links = useNavStore((s) => s.links);
  const editMode = useNavStore((s) => s.editMode);
  const tc = useThemeColors();
  const iconRadius = radius ?? useNavStore.getState().iconRadius;
  const customs = getCustomIcons();
  const savedTabbar = getTabbar() || [];
  const dockIds = new Set(savedTabbar.map((t: any) => t.id));
  // ★ 2026-09-07 dock 去重：dock 里已有的 URL，文件夹子项里同 URL 的不再显示
  const dockUrls = getDockUrls();
  const isDockDup = (l: any) => l?.url && /^https?:\/\//i.test(l.url) && dockUrls.has(normalizeNavUrl(l.url));
  // Get children: exclude dock items, deleted items, and items moved out of folder
  const children = links.filter(l => {
    // ★ 2026-09-06：与 FolderPopup 同样的防御——item.id 无效不匹配；
    // 只有 icon/iconGroup 才能是文件夹子项（组件/页面绝不该被吸进文件夹）。
    if (!item.id) return false;
    if (l.type !== 'icon' && l.type !== 'iconGroup') return false;
    if (dockIds.has(l.id)) return false; // Skip dock items
    if (isDockDup(l)) return false; // Skip dock URL duplicates
    const custom = customs[l.id];
    if (custom?.deleted) return false;
    if (custom && custom.pid !== undefined && custom.pid !== l.pid) return custom.pid === item.id;
    return l.pid === item.id;
  }).slice(0, 4);
  const w = size || 80;

  return (
    <div
      onClick={onClick}
      onMouseDown={(e) => {
        if (editMode) onDragStart?.(e);
      }}
      onContextMenu={(e) => e.preventDefault()}
      className="group cursor-pointer relative shrink-0"
      data-nav-icon={item.id}
      data-folder-id={item.id}
      title={item.name}
      style={editMode ? { cursor: 'grab', width: w } : { width: w }}
    >
      <div
        className="lg-tile ap-tile relative aspect-square w-full overflow-hidden"
        style={{
          background: tc.glassBg,
          // 描边交给 .lg-tile::before 的 0.5px 内阴影：
          // 1px border 在 2x 屏上是 2 物理像素，比 Apple 的分隔线粗一倍。
          borderRadius: iconRadius,
        }}
      >
        {children.length > 0 ? (
          <div className="absolute inset-0 grid grid-cols-2 grid-rows-2 gap-1.5 p-[14%]">
            {children.map(child => (
              <div key={child.id} className="relative overflow-hidden rounded-md">
                <NavIcon
                  item={child}
                  className="absolute inset-0 h-full w-full text-sm"
                  imgClassName="absolute inset-0 h-full w-full object-contain"
                  lazy
                />
              </div>
            ))}
          </div>
        ) : (
          // 空文件夹：放一个居中的文件夹图标，保证宽高恒定
          <div className="absolute inset-0 flex items-center justify-center text-2xl" style={{ color: tc.textMuted }}>
            📁
          </div>
        )}
      </div>
      <p
        className="mt-1.5 text-center truncate"
        style={labelStyle(w, tc)}
      >
        {item.name}
      </p>
    </div>
  );
}

function SingleIcon({ item, onDragStart, size, radius, lazy }: { item: NavItem; onDragStart?: (e: React.MouseEvent) => void; size?: number; radius?: number; lazy?: boolean }) {
  const url = item.url || '';
  const editMode = useNavStore((s) => s.editMode);
  const tc = useThemeColors();
  const iconRadius = radius ?? useNavStore.getState().iconRadius;
  const w = size || 80;

  const handleClick = () => {
    if (editMode) return;
    if (url.startsWith('tab://')) {
      const action = url.replace('tab://', '');
      if (['wallpaper', 'setting', 'addicon', 'bookmark'].includes(action)) {
        document.dispatchEvent(new CustomEvent('nav-action', { detail: action }));
      }
    } else if (url === '/blog' || url.startsWith('/blog/')) {
      window.parent.postMessage({ type: 'portal-navigate', target: 'blog' }, '*');
    } else if (url === '/store' || url.startsWith('/store/')) {
      window.parent.postMessage({ type: 'portal-navigate', target: 'store' }, '*');
    } else if (url === '/nav' || url.startsWith('/nav')) {
      window.parent.postMessage({ type: 'portal-navigate', target: 'nav' }, '*');
    } else if (url.startsWith('/')) {
      window.location.href = url;
    } else if (url) {
      openExternalUrl(url);
    }
  };

  return (
    <div
      onClick={handleClick}
      onMouseDown={(e) => {
        if (editMode) onDragStart?.(e);
      }}
      onContextMenu={(e) => e.preventDefault()}
      className="group cursor-pointer relative"
      data-nav-icon={item.id}
      title={item.name}
      style={editMode ? { cursor: 'grab', width: w } : { width: w }}
    >
      <div
        className="lg-tile ap-tile relative aspect-square w-full overflow-hidden"
        style={{
          background: tc.glassBg,
          borderRadius: iconRadius,
        }}
      >
        <NavIcon
          item={item}
          className="absolute inset-0 h-full w-full text-2xl"
          imgClassName="absolute inset-0 h-full w-full object-contain"
          radius={iconRadius}
          lazy={lazy}
        />
      </div>
      <p
        className="mt-1.5 text-center line-clamp-1"
        style={labelStyle(w, tc)}
      >
        {item.name}
      </p>
    </div>
  );
}

function FolderPopup({ item, onClose }: { item: NavItem; onClose: () => void }) {
  const links = useNavStore((s) => s.links);
  const tc = useThemeColors();
  const customs = getCustomIcons();
  const savedTabbar = getTabbar() || [];
  const dockIds = new Set(savedTabbar.map((t: any) => t.id));
  // ★ 2026-09-07 dock 去重：弹窗里同样排除 dock 已有 URL 的重复项
  const dockUrlsPopup = getDockUrls();
  const isDockDupPopup = (l: any) => l?.url && /^https?:\/\//i.test(l.url) && dockUrlsPopup.has(normalizeNavUrl(l.url));
  const children = links.filter(l => {
    // ★ 2026-09-06 三层防御：
    // (1) item.id 无效时绝不能匹配——l.pid===null/undefined 会把所有根级条目
    //     （组件/页面/顶层文件夹）错误吸进弹窗（用户截图里的 29 个怪条目）。
    // (2) 文件夹子项只可能是站点图标或子文件夹；pageGroup/component（首页/AI/
    //     日历/番茄钟…）永远不该出现在文件夹弹窗里。
    if (!item.id) return false;
    if (l.type !== 'icon' && l.type !== 'iconGroup') return false;
    if (dockIds.has(l.id)) return false;
    if (isDockDupPopup(l)) return false;
    const custom = customs[l.id];
    if (custom?.deleted) return false;
    if (custom && custom.pid !== undefined && custom.pid !== l.pid) return custom.pid === item.id;
    return l.pid === item.id;
  });
  const [visible, setVisible] = useState(false);
  // 文件夹内分页（每页 20 个，避免 35+ 项溢出屏幕）
  const [page, setPage] = useState(1);
  const PER_PAGE = 20;
  const totalPages = Math.max(1, Math.ceil(children.length / PER_PAGE));
  const safePage = Math.min(page, totalPages);
  const pagedChildren = children.slice((safePage - 1) * PER_PAGE, safePage * PER_PAGE);

  useEffect(() => {
    requestAnimationFrame(() => setVisible(true));
  }, []);

  const handleClose = useCallback(() => {
    setVisible(false);
    // 与 CSS 里 150ms 的退出过渡对齐；原来 200ms 让「点关闭」明显拖沓
    setTimeout(onClose, 130);
  }, [onClose]);

  // ESC to close
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') handleClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleClose]);

  // ★ 2026-11-12：点弹窗外任意位置立刻关闭（window 捕获阶段，不受页面里
  // 任何 stopPropagation / 拖拽层影响）。旧版只在遮罩的 onClick 里关，
  // 空白区被别的图层盖住时就会出现「点空白处菜单关不掉」。
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const raw = e.target;
      if (raw instanceof Element && raw.closest('[data-folder-popup]')) return;
      handleClose();
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [handleClose]);

  // Lock body scroll while open
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, []);

  // 文件夹打开时，滚轮 = 翻文件夹内页（用户 2026-09-05 明确要求：
  // 「打开文件夹时，滚轮代表在文件夹翻页，而不是全局翻页」）。
  // 1) 设置共享标志 folderPopupOpen.current，让 Nav.tsx 的全局滚轮 handler
  //    在文件夹打开期间直接 return，不再触发全局翻页。
  // 2) 本组件在 window 上监听 wheel，内部切 page（多页时），单页时仅消费事件。
  useEffect(() => {
    folderPopupOpen.current = true;
    return () => { folderPopupOpen.current = false; };
  }, []);

  useEffect(() => {
    if (totalPages <= 1) return;
    const onWheel = (e: WheelEvent) => {
      // 消费事件：阻止整页滚动 + 阻止 Nav.tsx 全局翻页（全局 handler 已因
      // folderPopupOpen 标志 return，这里再 preventDefault 防页面抖动）。
      e.preventDefault();
      let dy = e.deltaY;
      if (e.deltaMode === 1) dy *= 16;               // Firefox 行模式 → 像素
      else if (e.deltaMode === 2) dy *= window.innerHeight; // 页模式
      if (Math.abs(dy) < 1) return;
      setPage((p) => (dy > 0 ? Math.min(totalPages, p + 1) : Math.max(1, p - 1)));
    };
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => window.removeEventListener('wheel', onWheel);
  }, [totalPages]);

  // Render via portal so `position: fixed` is relative to the viewport
  // (avoids being trapped by ancestor `transform`, which was making the popup
  // only cover the lower half of the screen and breaking backdrop clicks).
  const popup = (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center px-4"
      onMouseDown={(e) => { if (e.target === e.currentTarget) handleClose(); }}
    >
      {/* lg-fade 入场动画用 fill-mode both，一直挂着会锁住 opacity:1，
          关闭时 inline 的 opacity:0 赢不了 animation → 遮罩不淡出直接消失。
          退出时摘掉动画 class，让 100ms 的 transition 接管。 */}
      <div
        className={`absolute inset-0 transition-opacity duration-100 ${visible ? 'lg-fade' : ''}`}
        style={{
          background: 'rgba(0,0,0,0.4)',
          opacity: visible ? 1 : 0,
        }}
        onClick={handleClose}
      />
      {/* ★ 入场用 spring 动画；退出时移除该 class，让 inline 的
          opacity/transform 过渡接管（否则 animation fill-mode 会锁住终值）。 */}
      <div
        data-folder-popup=""
        className={`relative z-10 flex flex-col rounded-2xl p-6 shadow-2xl ${visible ? 'lg-folder-panel lg-surface' : ''}`}
        style={{
          // 只过渡 opacity/transform：用 transition-all 会把 backdrop-filter 也
          // 卷进去插值，每帧重新采样整块背景，是打开时掉帧的隐形开销。
          transition: 'opacity 100ms ease-out, transform 100ms ease-out',
          // 背景跟随主题玻璃拟态（用户反馈：上一轮改成实色 rgba(20,20,30,0.98)
          // 在 dark 模式下太黑。改回 tc.glassBg 半透明玻璃，与站点卡片一致）。
          // 模糊交给 .lg-surface（blur20 + saturate），这里不再重复写一层 24px，
          // 少一次大面积背景采样 = 打开更快。
          background: tc.glassBg,
          border: `1px solid ${tc.glassBorder}`,
          boxShadow: tc.shadowLg,
          opacity: visible ? 1 : 0,
          transform: visible ? 'scale(1) translateY(0)' : 'scale(0.95) translateY(10px)',
          width: 'min(720px, 92vw)',
          maxHeight: '80vh',
        }}
        onClick={e => e.stopPropagation()}
      >
        <button
          onClick={handleClose}
          aria-label="关闭"
          className="absolute top-3 right-3 z-20 w-7 h-7 rounded-full flex items-center justify-center transition-colors hover:opacity-80"
          style={{ background: tc.glassHeader, color: tc.textSecondary, border: `1px solid ${tc.glassBorder}` }}
        >
          ✕
        </button>
        <h3 className="mb-1 text-center text-lg font-semibold drop-shadow-sm" style={{ color: tc.textPrimary }}>
          {item.name}
        </h3>
        <p className="mb-3 text-center text-[11px]" style={{ color: tc.textMuted }}>
          共 {children.length} 个站点{children.length > PER_PAGE ? ` · 第 ${safePage}/${totalPages} 页` : ''}{children.length > PER_PAGE ? ' · 滚轮翻页' : ''}
        </p>
        {children.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12" style={{ color: tc.textMuted }}>
            <div className="text-3xl mb-2">📂</div>
            <div className="text-sm">这个文件夹是空的</div>
          </div>
        ) : (
          <>
            {/* ⚠️ 已分页：去掉 flex-1 overflow-y-auto（不再溢出滚动 —— 用户反馈
                "分页了显示下拉条干啥"），让分页器作为唯一翻页手段。 */}
            <div className="flex-1">
              <div className="grid grid-cols-5 gap-4">
                {pagedChildren.map((child, i) => (
                  <div
                    key={child.id}
                    onClick={() => {
                      if (child.url) openExternalUrl(child.url);
                      handleClose();
                    }}
                    className="lg-stagger-item flex flex-col items-center cursor-pointer rounded-xl p-2 transition-all duration-150 hover:scale-105"
                    style={{ animationDelay: `${Math.min(i, 7) * 14}ms` }}
                    data-nav-icon={child.id}
                    onMouseEnter={e => (e.currentTarget.style.background = tc.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.04)')}
                    onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                  >
                    <div
                      className="w-[60px] h-[60px] rounded-2xl overflow-hidden"
                      style={{ background: tc.glassBg, border: `1px solid ${tc.glassBorder}` }}
                    >
                      <NavIcon
                        item={child}
                        className="w-full h-full text-lg"
                        imgClassName="w-full h-full object-contain"
                      />
                    </div>
                    <span className="mt-1.5 text-[11px] truncate w-full text-center" style={{ color: tc.textPrimary }}>
                      {child.name}
                    </span>
                  </div>
                ))}
              </div>
            </div>
            {totalPages > 1 && (
              <div
                className="mt-4 flex items-center justify-center gap-2 text-[11px]"
                style={{ color: tc.textSecondary }}
              >
                <button
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={safePage === 1}
                  className="px-2.5 py-1 rounded-md transition-opacity disabled:opacity-30"
                  style={{ background: tc.glassHeader, border: `1px solid ${tc.glassBorder}` }}
                  aria-label="上一页"
                >
                  ◀
                </button>
                <span className="px-3 min-w-[80px] text-center" style={{ color: tc.textPrimary }}>
                  {safePage} / {totalPages} 页
                </span>
                <button
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={safePage === totalPages}
                  className="px-2.5 py-1 rounded-md transition-opacity disabled:opacity-30"
                  style={{ background: tc.glassHeader, border: `1px solid ${tc.glassBorder}` }}
                  aria-label="下一页"
                >
                  ▶
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );

  return createPortal(popup, document.body);
}

export function NavIconGrid({ onIconDragStart }: NavIconGridProps) {
  const links = useNavStore((s) => s.links);
  const currentGroup = useNavStore((s) => s.currentGroup);
  const editMode = useNavStore((s) => s.editMode);
  const positions = useNavStore((s) => s.positions);
  const tc = useThemeColors();
  const vp = useViewport();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showAddIcon, setShowAddIcon] = useState(false);
  const [showPageManager, setShowPageManager] = useState(false);
  // ★ 2026-09-07 设计意图（用户重申）：翻页只翻**文件夹**；根级散站（base 默认
  // 图标 + 各 tab 自己的固定图标）固定显示在页面上、不随文件夹翻页。
  // 历史：曾改成"文件夹+散站混排单一 pager"（为修「两个翻页 UI」），但那会把
  // 散站也卷进翻页——用户明确散站是固定不翻的。两个翻页 UI 的正确解法是
  // 「散站根本不参与分页」，而不是「合并成一套分页」。
  const [page, setPage] = useState(1);

  // Reset page index when current group changes
  useEffect(() => { setPage(1); }, [currentGroup]);

  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail === 'addicon') setShowAddIcon(true);
      if (detail === 'bookmark') setShowPageManager(true);
      if (detail === 'close-modals') { setShowAddIcon(false); setShowPageManager(false); }
      if (detail === 'folder') {
        // Create new folder in current group
        const name = prompt('请输入文件夹名称：');
        if (!name?.trim()) return;
        const newId = `folder_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const customs = getCustomIcons() as Record<string, any>;
        customs[newId] = { id: newId, name: name.trim(), type: 'iconGroup', pageGroup: currentGroup, sort: 999, custom: true };
        localStorage.setItem('nav_custom_icons', JSON.stringify(customs));
        useNavStore.setState({ links: [...useNavStore.getState().links, customs[newId]] });
      }
    };
    document.addEventListener('nav-action', handler);
    return () => document.removeEventListener('nav-action', handler);
  }, [currentGroup]);

  const customIcons = getCustomIcons();
  const savedTabbar = getTabbar() || [];
  const dockIds = new Set(savedTabbar.map((t: any) => t.id));
  // ★ 2026-09-07 dock 参与去重且最高优先（用户：「dock栏有的，就不需要显示到
  // 别的地方了」）。渲染层按归一化 URL 排除 dock 重复项——不管重复条目来自
  // overlay customs、旧导入还是 base，dock 里的版本优先保留展示。
  const dockUrlSet = getDockUrls();
  const isDockUrlDup = (item: { url?: string }) =>
    !!item.url && /^https?:\/\//i.test(item.url) && dockUrlSet.has(normalizeNavUrl(item.url));

  const groups = links
    .filter(item => {
      // ★ 2026-09-06：必须有有效 id/name。幽灵条目（无 id 的 customs 残留）会渲染成
      // 「幽灵文件夹」，点开后 item.id=null/undefined 会把所有根级条目错误匹配成子项
      // （用户看到的「未分类里出现 首页/日历/番茄钟…」就是它）。
      if (!item.id || !item.name) return false;
      if (customIcons[item.id]?.deleted) return false; // 排除已删除（用户 2026-09-05 反馈：右键删文件夹只清空子项，文件夹还在；groups 过滤器没读 customs.deleted 是真因）
      // ★ 2026-09-07：根级网格只显示 pid 为空的文件夹（customs 覆盖优先）。
      // 旧版漏了这条 —— Firefox 导出的嵌套结构（Game游戏>MC我的世界 等 13+ 个
      // 嵌套文件夹）整批涌上根级，把站点挤出屏幕（用户反馈"只有文件夹、
      // 最后一页也是文件夹"的真因）。嵌套文件夹只在父级 FolderPopup 里展示。
      const custom = customIcons[item.id];
      const effPid = custom && custom.pid !== undefined ? custom.pid : item.pid;
      if (effPid) return false;
      const hasChildren = links.some(l => l.pid === item.id);
      return (item.type === 'iconGroup' || hasChildren) && item.pageGroup === currentGroup;
    })
    .sort((a, b) => (a.sort || 0) - (b.sort || 0));

  // 排序权重只读一次：原实现写在 sort 比较器里，n 个图标会触发 O(n log n) 次
  // JSON.parse（nav_icon_order 可能上百 KB），每次重渲染都卡主线程。
  const iconOrder = getIconOrder();
  const icons = links
    .filter(item => {
      if (dockIds.has(item.id)) return false; // Skip dock items
      if (isDockUrlDup(item)) return false; // ★ dock 已有该 URL → 别处不再显示
      const custom = customIcons[item.id];
      if (custom?.deleted) return false;
      if (custom && custom.pid !== undefined && custom.pid !== item.pid) {
        return item.type === 'icon' && item.pageGroup === currentGroup && !custom.pid;
      }
      return item.type === 'icon' && item.pageGroup === currentGroup && !item.pid;
    })
    .filter(item => !links.some(l => {
      const custom = customIcons[l.id];
      if (custom?.deleted) return false;
      const pid = custom && custom.pid !== undefined ? custom.pid : l.pid;
      return pid === item.id;
    }))
    .filter(item => !customIcons[item.id]?.deleted)
    .sort((a, b) => (iconOrder[a.id] ?? (a.sort || 0)) - (iconOrder[b.id] ?? (b.sort || 0)));

  const FOLDERS_PER_PAGE = 12;
  // ★ 2026-10-05 图标尺寸随视口缩放（此前固定 80px，平板上一行放不下几个、
  // dock 还压住最后一行）。基准值仍来自用户设置（设置面板里的滑块），
  // 这里只做视口系数的连续缩放，两边语义不冲突。
  // 自由定位的图标/文件夹（被拖到 positions 里的）不算进分页，照旧 fixed 渲染
  const withPosIcons = icons.filter((i) => !!positions[i.id]);
  const noPosIcons = icons.filter((i) => !positions[i.id]);
  // 文件夹也支持自由定位 —— 否则拖文件夹的 setPosition 写了但 grid 照样渲染，
  // 用户视觉上看到「拖到了新位置但松手就回原位」，即「文件夹拖拽有问题」。
  const withPosFolders = groups.filter((g) => !!positions[g.id]);
  const noPosFolders = groups.filter((g) => !positions[g.id]);
  const iconSize = responsiveIconSize(useNavStore.getState().iconSize, vp);
  const iconRadius = responsiveRadius(useNavStore.getState().iconRadius, iconSize);
  // 间距也跟着缩，且窄屏收得更紧。
  // ★ 2026-12-18：12 → 16（图标 80px 时，HIG 的 app 网格间距约为图标的 1/5）。
  const gap = Math.round(16 * (0.6 + (vp.scale - 0.62) * 0.6));
  // 底部分页/翻页时给 dock 留出空间（dock 悬浮在 bottom，窄屏更容易压住内容）
  const bottomPad = vp.narrow ? 84 : 72;

  // 文件夹分页 —— 唯一参与翻页的内容
  const folderTotalPages = Math.max(1, Math.ceil(noPosFolders.length / FOLDERS_PER_PAGE));
  const safeFolderPage = Math.min(page, folderTotalPages);
  const pagedGroups =
    noPosFolders.length === 0
      ? []
      : noPosFolders.slice((safeFolderPage - 1) * FOLDERS_PER_PAGE, safeFolderPage * FOLDERS_PER_PAGE);

  // 滚轮切页（Nav.tsx 派发的 nav-pager-cycle 事件）—— 只翻文件夹页
  useEffect(() => {
    const handler = (e: Event) => {
      const direction = (e as CustomEvent).detail?.direction;
      const tpTotal = Math.max(1, Math.ceil(noPosFolders.length / FOLDERS_PER_PAGE));
      if (direction === 'next') {
        setPage((p) => (p < tpTotal ? Math.min(tpTotal, p + 1) : p));
      } else if (direction === 'prev') {
        setPage((p) => (p > 1 ? Math.max(1, p - 1) : p));
      }
    };
    window.addEventListener('nav-pager-cycle', handler);
    return () => window.removeEventListener('nav-pager-cycle', handler);
  }, [noPosFolders.length]);

  // ★ 2026-10-06 九轮整改：翻页预取。
  //   用户：「图标是不是可以只加载一部分，其他的在翻页快到达时在加载。」
  //
  //   两层配合：
  //   ① NavIcon 的 `lazy`（IntersectionObserver + rootMargin 200px）
  //      → 同一页里视口外的图标不请求，翻下去时才加载；
  //   ② 这里在**当前页是第一页/最后一页时预热下一批**的 favicon ——
  //      用 `new Image().src = ...` 只走 HTTP 缓存预热，不产生 DOM。
  //      用户滚轮翻页时图已在缓存里，切换是瞬时的。
  //
  //   为什么用 new Image() 而不是渲染下一批的 NavIcon：
  //   渲染出来会占布局（下一批不该在当前页可见）、还要维护翻页状态；
  //   预热只关心「进缓存」，这正是我们想要的。
  useEffect(() => {
    const tpTotal = Math.max(1, Math.ceil(noPosFolders.length / FOLDERS_PER_PAGE));
    // 只在**即将翻页**时预取：不是首页就预下一批，不是末页就预上一批
    const targets: number[] = [];
    if (safeFolderPage < tpTotal) targets.push(safeFolderPage + 1);
    if (safeFolderPage > 1) targets.push(safeFolderPage - 1);
    if (targets.length === 0) return;

    const urls: string[] = [];
    for (const tp of targets) {
      for (const f of noPosFolders.slice((tp - 1) * FOLDERS_PER_PAGE, tp * FOLDERS_PER_PAGE)) {
        const u = getIconSrc(f);
        if (u && u !== '') urls.push(u);
      }
    }
    if (urls.length === 0) return;

    // 下一帧再发起，避免和当前页渲染抢主线程
    const raf = requestAnimationFrame(() => {
      for (const u of urls) {
        const img = new Image();
        img.src = u;
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [safeFolderPage, noPosFolders]);

  const handleDragStart = (e: React.MouseEvent, id: string, name: string, src: string, isFolder?: boolean) => {
    onIconDragStart?.(e, id, name, src, isFolder);
  };

  // 把固定定位的图标/文件夹渲染成 fixed 容器 —— 不进入 grid 布局，不占空间。
  // ⚠️ 必须用 createPortal 渲染到 document.body，原因：
  // 父链上有站点图标区容器（Nav.tsx 中带 `transform: translateY(0) scale(1)`，
  // 即使 minimalMode=false 也是 identity transform ≠ none），
  // CSS 规则下 fixed 元素的 containing block 会变成这个 transform 祖先而不是 viewport，
  // 导致百分比 left/top 参照错误，文件被拖到位置 (300,300) 实际显示在 (248, 549.75)。
  // 用 portal 渲染到 body 即可绕开所有 transform/filter 祖先。
  const renderFreePositioned = (id: string, element: React.ReactNode, w: number) => {
    const pos = positions[id];
    if (!pos) return null;
    return createPortal(
      <div
        key={`fixed-${id}`}
        style={{
          position: 'fixed',
          left: `${pos.x}%`,
          top: `${pos.y}%`,
          width: w,
          transform: 'translate(-50%, -50%)',
          zIndex: 10,
        }}
      >
        {element}
      </div>,
      document.body
    );
  };

  // 当前页文件夹网格（分页）+ 固定散站网格 + 唯一 pager（只属于文件夹）。
  // ★ 2026-09-07：散站固定显示、不随文件夹翻页（用户重申的设计意图）；
  // 「两个翻页 UI」的正确解法是散站不参与分页，而不是把两者塞进同一套分页。
  const hasGridFolders = pagedGroups.length > 0;
  const hasGridIcons = noPosIcons.length > 0;
  const hasAnyFree = withPosFolders.length > 0 || withPosIcons.length > 0;

  return (
    <div className="flex-1 flex items-start justify-center px-4 pt-4" style={{ paddingBottom: bottomPad }}>
      <div className="flex flex-col items-center" style={{ maxWidth: Math.round(1200 * vp.scale), width: '100%', gap: Math.round(20 * (0.6 + (vp.scale - 0.62) * 0.6)) }}>
        {/* 当前页文件夹网格。
            ★ 2026-09-08 v3：folder row 用 flex flex-wrap + justify-center（内容紧凑 + 整行居中）。
            之前 v2 grid `repeat(N, 1fr)` 等宽列让 5 folder 排成 5×256px cell，folder 80px 居中 → 
            folder 之间 gap 176px 看起来"断开不挨着"（用户截图反馈）。
            之前 v1 flex+wrap+justify-center 在 3 folder 时整行 ~348px 居中，但用户说"为啥不挨着"——
            现在改 flex + max-width 跟随内容宽 + justify-center，
            这样 5 folder 一行 ~520px 居中（folder 之间 gap 12px 紧凑），folder 看起来"挨着"。 */}
        {hasGridFolders && (
          <div
            className="flex flex-wrap justify-center items-start w-full"
            style={{ gap: `${gap}px` }}
          >
            {pagedGroups.map((item) => (
              <div key={item.id} className="relative">
                <FolderIcon
                  item={item}
                  size={iconSize}
                  radius={iconRadius}
                  onClick={() => !editMode && setSelectedId(selectedId === item.id ? null : item.id)}
                  onDragStart={e => handleDragStart(e, item.id, item.name, getIconSrc(item), true)}
                />
                {selectedId === item.id && (
                  <FolderPopup item={item} onClose={() => setSelectedId(null)} />
                )}
              </div>
            ))}
          </div>
        )}

        {/* ★ 2026-09-07：翻页指示器在「文件夹网格」和「散站固定行」中间
            （用户截图圈注：pager 不该吊在散站下面，它是文件夹分页的一部分，
            视觉上应紧跟文件夹区）。 */}
        {folderTotalPages > 1 && (
          <PagerChip
            page={safeFolderPage}
            totalPages={folderTotalPages}
            total={noPosFolders.length}
            unit="文件夹"
            onPrev={() => setPage((p) => Math.max(1, p - 1))}
            onNext={() => setPage((p) => Math.min(folderTotalPages, p + 1))}
          />
        )}

        {/* 根级散站 —— 固定显示在页面上，不随文件夹翻页；每个 tab 显示各自的散站。
            ★ 2026-09-08 v3：flex flex-wrap justify-center（与 folder grid 一致），
            icons 之间 gap 12px 紧凑 + 整行在容器内居中。
            grid 1fr 等宽列让单 icon 在 160px cell 居中显得"散开不挨着"（用户截图反馈）。 */}
        {hasGridIcons && (
          <div
            className="flex flex-wrap justify-center items-start w-full"
            style={{ gap: `${gap}px` }}
          >
            {noPosIcons.map((icon) => (
              <div key={icon.id} className="relative">
                <SingleIcon
                  item={icon}
                  size={iconSize}
                  radius={iconRadius}
                  lazy
                  onDragStart={e => handleDragStart(e, icon.id, icon.name, getIconSrc(icon))}
                />
              </div>
            ))}
          </div>
        )}

        {/* 自由定位的文件夹 —— 之前完全没渲染，导致 setPosition 后视觉上没移动。
            现在和图标一致：fix 定位到 viewport 坐标，不参与 grid 布局也不参与分页。
            ⚠️ 必须 portal 到 document.body，避开 Nav.tsx 中站点图标区容器的 identity transform。 */}
        {withPosFolders.map(group =>
          renderFreePositioned(
            group.id,
            <div className="relative">
              <FolderIcon
                item={group}
                size={iconSize}
                radius={iconRadius}
                onClick={() => !editMode && setSelectedId(selectedId === group.id ? null : group.id)}
                onDragStart={e => handleDragStart(e, group.id, group.name, getIconSrc(group), true)}
              />
              {selectedId === group.id && (
                <FolderPopup item={group} onClose={() => setSelectedId(null)} />
              )}
            </div>,
            iconSize
          )
        )}

        {/* 自由定位的图标：fixed 渲染到 viewport 坐标，不参与 grid 布局也不参与分页 */}
        {withPosIcons.map(icon =>
          renderFreePositioned(
            icon.id,
            <SingleIcon
              item={icon}
              size={iconSize}
              radius={iconRadius}
              onDragStart={e => handleDragStart(e, icon.id, icon.name, getIconSrc(icon))}
            />,
            iconSize
          )
        )}

        {/* 没有任何内容时给点提示 */}
        {!hasGridFolders && !hasGridIcons && !hasAnyFree && (
          <div
            className="rounded-xl px-6 py-10 text-center"
            style={{ color: tc.textMuted, background: tc.glassBg, border: `1px dashed ${tc.glassBorder}` }}
          >
            <div className="text-3xl mb-2">📭</div>
            <div className="text-sm">当前页面还没有图标</div>
            <div className="text-xs mt-1" style={{ color: tc.textSecondary }}>
              右键空白处 → 「添加网址」或「页面管理」开始整理
            </div>
          </div>
        )}
      </div>
      <NavAddIcon open={showAddIcon} onClose={() => setShowAddIcon(false)} />
      <NavPageManager open={showPageManager} onClose={() => setShowPageManager(false)} />
    </div>
  );
}

/**
 * 通用分页指示器 —— 只保留圆点（小横条）。
 * - 去掉左右 ◀ ▶ 按钮。
 * - 当前页圆点自动加宽成「小横条」（width 16px vs 其他 6px），与截图样式一致。
 * - 圆点本身可点击跳转：内部直接按 (step > 0 ? onNext : onPrev) 多次调用，
 *   父组件分别提供 setFolderPage / setIconPage 即可，事件隔离、不污染全局。
 * - totalPages<=1 时不渲染。
 */
function PagerChip({
  page,
  totalPages,
  onPrev,
  onNext,
}: {
  page: number;
  totalPages: number;
  total?: number;       // 兼容旧调用，渲染时不再使用
  unit?: string;        // 兼容旧调用，渲染时不再使用
  hint?: string;        // 兼容旧调用，渲染时不再使用
  onPrev: () => void;
  onNext: () => void;
}) {
  const tc = useThemeColors();
  if (totalPages <= 1) return null;

  // 计算要渲染的"页号序列"（已去重，必要时插省略号）。
  // 旧实现按 [page-3, page-2, ...] clamp，会出现连续重复页号导致
  // 多个"亮条"高亮（用户反馈"我在第一页怎么亮的这么多"）。
  // 新实现：始终渲染 1, lastPage, page±2, page±1, page，然后
  // 相邻差 >1 的位置插 … 省略号；totalPages <= 7 时直接全列。
  type Cell = number | 'ellipsis';
  let cells: Cell[];
  if (totalPages <= 7) {
    cells = Array.from({ length: totalPages }, (_, i) => i + 1);
  } else {
    const set = new Set<number>([1, totalPages, page]);
    for (const delta of [-2, -1, 1, 2]) {
      const p = page + delta;
      if (p >= 1 && p <= totalPages) set.add(p);
    }
    const sorted = Array.from(set).sort((a, b) => a - b);
    cells = [];
    let prev = 0;
    for (const p of sorted) {
      if (prev && p - prev > 1) cells.push('ellipsis');
      cells.push(p);
      prev = p;
    }
  }

  return (
    <div
      className="ap-material-thin flex items-center gap-1.5 rounded-full px-3 py-1.5"
      style={{
        // 分页器是"次要控件"：thin material + 无投影，避免在图标区下方形成第二个焦点
        boxShadow: `inset 0 0 0 0.5px ${tc.glassBorder}`,
      }}
    >
      {cells.map((cell, i) =>
        cell === 'ellipsis' ? (
          <span
            key={`e-${i}`}
            className="select-none text-[10px] leading-none px-0.5"
            style={{ color: tc.textMuted }}
            aria-hidden
          >
            …
          </span>
        ) : (
          <button
            key={cell}
            data-pager-dot={cell}
            onClick={(e) => {
              e.stopPropagation();
              const step = cell - page;
              for (let k = 0; k < Math.abs(step); k++) {
                if (step > 0) onNext();
                else if (step < 0) onPrev();
              }
            }}
            className="h-1.5 rounded-full transition-all"
            style={{
              width: cell === page ? 18 : 6,
              // 未选中点用 tertiary label（HIG 的 page control 就是"淡点 + 实条"）
              background: cell === page ? tc.accent : tc.textMuted,
              opacity: cell === page ? 1 : 0.45,
              transition: 'width 200ms cubic-bezier(0.32,0.72,0,1), opacity 160ms linear',
            }}
            aria-label={`第 ${cell} 页`}
            title={`第 ${cell} 页`}
          />
        )
      )}
    </div>
  );
}