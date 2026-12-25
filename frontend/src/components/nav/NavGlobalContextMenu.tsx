import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useNavStore, type NavItem } from '@/stores/navStore';
import { useThemeColors } from '@/hooks/useTheme';
import {
  getCustomIcons, setCustomIcons, getPositions, setPositions,
  getFolderDescendants, deleteNavFolder, notifyChange, getTabbar,
} from '@/lib/storage';
import { Plus, FolderPlus, BookOpen, Image, Settings } from 'lucide-react';

interface MenuState {
  x: number;
  y: number;
  type: 'icon' | 'dock' | 'background';
  id: string | null;
  item?: NavItem;
}

interface ConfirmState {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  /** 有值且 >0 时，弹窗显示「保留内部站点」复选框（文件夹删除专用） */
  folderChildCount?: number;
  /** 确认时把复选框的当前值传进来，避免闭包捕获旧 state */
  onConfirm: (opts: { keepChildren: boolean }) => void;
}

export function NavGlobalContextMenu() {
  const tc = useThemeColors();
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [confirmModal, setConfirmModal] = useState<ConfirmState | null>(null);
  // ★ 默认勾选 = 保留内部站点（不丢数据），与改动前的行为一致
  const [keepChildren, setKeepChildren] = useState(true);

  const openConfirm = (cfg: ConfirmState) => {
    setKeepChildren(true);
    setConfirmModal(cfg);
  };

  // 确认弹窗支持 Esc 关闭（右键菜单本身已支持）
  useEffect(() => {
    if (!confirmModal) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setConfirmModal(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirmModal]);

  // ★ 同步给 main.tsx 的「菜单是否开着」标志。只靠 document.querySelector
  // 会在右键手势的 pointerdown→contextmenu 之间遇到 React 卸载时序而漏判，
  // 表现为「右键点空白又弹一个菜单、关不掉」。
  useEffect(() => {
    (window as Window & { __navMenuOpen?: boolean }).__navMenuOpen = !!menu;
    return () => { (window as Window & { __navMenuOpen?: boolean }).__navMenuOpen = false; };
  }, [menu]);

  useEffect(() => {
    const openFromDetail = (detail: MenuState) => {
      const { x, y, type, id } = detail;

      let item: NavItem | undefined;
      if (type === 'icon' && id) {
        const links = useNavStore.getState().links;
        let customs: Record<string, NavItem> = {};
        try { customs = JSON.parse(localStorage.getItem('nav_custom_icons') || '{}'); } catch { /* 坏数据不拖垮菜单 */ }
        item = links.find((l) => l.id === id) || customs[id];
      } else if (type === 'dock' && id) {
        const tabbar = useNavStore.getState().tabbar;
        const links = useNavStore.getState().links;
        item = tabbar.find((l) => l.id === id) || links.find((l) => l.id === id);
      }

      setMenu({ x, y, type, id, item });
    };

    const handler = (e: Event) => openFromDetail((e as CustomEvent).detail as MenuState);

    // ★ 2026-11-12 兜底链：组件自己也在 window 捕获阶段听一次 contextmenu。
    // 主链（main.tsx 的全局广播）若被浏览器插件 / 异常 / 未来重构掐断，
    // 事件上既没有 __navCtxHandled 也没被 preventDefault，这里就直接自行解析
    // 目标类型并弹菜单 —— 不再出现「图标和空白处右键菜单一起消失」。
    const fallback = (e: MouseEvent) => {
      const ev = e as MouseEvent & { __navCtxHandled?: boolean };
      if (ev.__navCtxHandled || e.defaultPrevented) return;
      const raw = e.target;
      const target = (raw instanceof Element ? raw : document.body) as HTMLElement;
      if (target.closest('[data-nav-menu]')) return;
      const iconEl = target.closest('[data-nav-icon]');
      const dockEl = target.closest('[data-dock]');
      const navPage = target.closest('[data-nav-root]') || target.closest('.fixed.inset-0.overflow-hidden');
      if (!(iconEl || dockEl || navPage)) return;
      if (target.closest('input, textarea, [contenteditable="true"]')) return;

      const dockBtn = target.closest('button[data-dock]');
      const dockId = dockBtn?.getAttribute('data-dock') || null;
      const isRealDockItem = !!dockBtn && !!dockId;
      e.preventDefault();
      openFromDetail({
        x: e.clientX,
        y: e.clientY,
        type: iconEl ? 'icon' : isRealDockItem ? 'dock' : 'background',
        id: iconEl?.getAttribute('data-nav-icon') || (isRealDockItem ? dockId : null),
      });
    };

    // ★ 2026-11-12 二轮：关闭改为「指针按在菜单外」这一条唯一规则，
    // 且挂 window 捕获阶段 —— 页面里任何 stopPropagation 的组件、遮罩、
    // 拖拽层都拦不住它，点空白处必定消失。
    // 用 pointerdown 而非 click 的原因：
    //   ① 右键手势的 pointerdown 发生在菜单打开之前，不会被误判为关闭；
    //   ② 触摸板/远程桌面在右键后补发的 click 也不会再把刚开的菜单关掉
    //      （上一版用 180ms 保护窗压这个，代价是「点空白关不掉」）。
    const closeOnOutside = (e: PointerEvent) => {
      if (e.button !== 0) return; // 只认左键 / 触摸
      const raw = e.target;
      if (raw instanceof Element && raw.closest('[data-nav-menu]')) return;
      setMenu(null);
    };
    const closeAll = () => setMenu(null);
    window.addEventListener('nav-contextmenu', handler);
    window.addEventListener('nav-contextmenu-close', closeAll);
    window.addEventListener('contextmenu', fallback, true);
    window.addEventListener('pointerdown', closeOnOutside, true);
    // Use Escape to close
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(null); };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('nav-contextmenu', handler);
      window.removeEventListener('nav-contextmenu-close', closeAll);
      window.removeEventListener('contextmenu', fallback, true);
      window.removeEventListener('pointerdown', closeOnOutside, true);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  if (confirmModal) {
    return createPortal(
      <div
        className="fixed inset-0 z-[9999999] flex items-center justify-center"
        onClick={() => setConfirmModal(null)}
      >
        <div className="absolute inset-0" style={{ background: 'rgba(0,0,0,0.4)', backdropFilter: 'blur(8px)' }} />
        <div
          data-nav-confirm=""
          className="relative w-[360px] max-w-[90vw] rounded-2xl p-5 shadow-2xl"
          style={{ background: tc.glassBg, backdropFilter: 'blur(24px)', border: `1px solid ${tc.glassBorder}`, color: tc.textPrimary }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="text-base font-semibold mb-2">{confirmModal.title}</div>
          <div className="text-sm mb-4" style={{ color: tc.textSecondary }}>{confirmModal.message}</div>
          {/* ★ 2026-11-13：文件夹删除给两种选择，不再默认「自动把内部站点放外边」 */}
          {!!confirmModal.folderChildCount && (
            <label
              className="flex items-start gap-2.5 mb-5 rounded-lg px-3 py-2.5 text-sm cursor-pointer select-none"
              style={{ background: tc.inputBg, border: `1px solid ${tc.inputBorder}`, color: tc.textPrimary }}
            >
              <input
                type="checkbox"
                checked={keepChildren}
                onChange={(e) => setKeepChildren(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer"
                style={{ accentColor: tc.accent }}
              />
              <span className="leading-5">
                保留内部站点
                <span className="block text-xs mt-1" style={{ color: keepChildren ? tc.textMuted : '#ef4444' }}>
                  {keepChildren
                    ? `文件夹内 ${confirmModal.folderChildCount} 项内容会移到上一级，不会丢失。`
                    : `文件夹内 ${confirmModal.folderChildCount} 项内容将一并删除，无法恢复。`}
                </span>
              </span>
            </label>
          )}
          <div className="flex justify-end gap-2">
            <button
              onClick={() => setConfirmModal(null)}
              className="px-4 py-1.5 rounded-lg text-sm transition-colors"
              style={{ background: tc.glassHeader, color: tc.textPrimary, border: `1px solid ${tc.glassBorder}` }}
            >
              取消
            </button>
            <button
              onClick={() => { confirmModal.onConfirm({ keepChildren }); setConfirmModal(null); }}
              className="px-4 py-1.5 rounded-lg text-sm font-medium text-white transition-opacity hover:opacity-90"
              style={{ background: '#ef4444' }}
            >
              {confirmModal.confirmLabel}
            </button>
          </div>
        </div>
      </div>,
      document.body,
    );
  }

  if (!menu) return null;

  // ★ 2026-09-06：判断图标是否在文件夹内（pid 指向 iconGroup，父级可能在 base links
  //   或 customs 里——手建文件夹只存在于 customs）。在文件夹内才显示「移出文件夹」。
  const parentEntry = menu.item?.pid
    ? useNavStore.getState().links.find((l) => l.id === menu.item!.pid)
      || getCustomIcons()[menu.item.pid]
    : undefined;
  const inFolder = menu.type === 'icon' && !!menu.item?.pid && parentEntry?.type === 'iconGroup';

  // 按实际条目数算高度，别再用固定 200 —— 在屏幕底部右键会被无谓上移一大截
  const rows = menu.type === 'background' ? 5 : menu.type === 'dock' ? 2 : inFolder ? 3 : 2;
  const menuH = rows * 36 + 8;
  const clampX = Math.max(8, Math.min(menu.x, window.innerWidth - 180));
  const clampY = Math.max(8, Math.min(menu.y, window.innerHeight - menuH - 8));

  const handleAction = (action: string) => {
    if (action === 'addicon' || action === 'folder' || action === 'wallpaper' || action === 'setting' || action === 'bookmark') {
      document.dispatchEvent(new CustomEvent('nav-action', { detail: action }));
    } else if (action === 'edit' && menu.item) {
      window.dispatchEvent(new CustomEvent('nav-edit-icon', { detail: menu.item }));
    } else if (action === 'delete' && menu.id) {
      const isFolder = menu.item?.type === 'iconGroup';
      const links = useNavStore.getState().links;
      // ★ 2026-11-13：删文件夹前先数内部内容，弹窗据此给「保留 / 一并删除」两种选择。
      // 自定义 confirm modal — 避免嵌套 WebView 拦截 window.confirm 导致点了没反应。
      const childCount = isFolder
        ? getFolderDescendants(menu.id, links, getCustomIcons()).length
        : 0;
      openConfirm({
        title: isFolder ? '删除文件夹' : '删除图标',
        message: isFolder
          ? (childCount
            ? `「${menu.item?.name || '文件夹'}」内有 ${childCount} 项内容，请选择删除方式。`
            : '这是一个空文件夹，确定删除？')
          : '确定删除此图标？',
        confirmLabel: '删除',
        danger: true,
        folderChildCount: isFolder ? childCount : undefined,
        onConfirm: ({ keepChildren: keep }) => {
          if (isFolder) {
            const { tabbar } = deleteNavFolder(menu.id!, links, keep);
            if (tabbar) useNavStore.setState({ tabbar });
            notifyChange();
            return;
          }
          // 普通图标：沿用原有行为（仅标自身 deleted + 清自由定位）
          const customs = getCustomIcons() as Record<string, any>;
          customs[menu.id!] = { ...(customs[menu.id!] || {}), deleted: true };
          setCustomIcons(customs as any);
          const savedPos = getPositions();
          delete savedPos[menu.id!];
          setPositions(savedPos);
          notifyChange();
        },
      });
    } else if (action === 'remove-from-folder' && menu.id && menu.item) {
      // ★ 2026-09-06 新增：把文件夹内的站点快速移回主界面（首页末尾）。
      // 实现：pid 置 undefined（navStore 合并时 undefined 覆盖 base pid → 变成根级图标）、
      // sort 排到当前页根级图标最后、清掉自由定位，然后广播刷新。
      const customs = getCustomIcons() as Record<string, any>;
      const prev = customs[menu.id] || {};
      const links = useNavStore.getState().links;
      const pg = menu.item.pageGroup;
      let maxSort = 0;
      for (const l of links) {
        if (l.pageGroup === pg && !l.pid) maxSort = Math.max(maxSort, l.sort || 0);
      }
      for (const [, c] of Object.entries(customs)) {
        const ci = c as any;
        if (ci && !ci.deleted && ci.pageGroup === pg && !ci.pid) maxSort = Math.max(maxSort, ci.sort || 0);
      }
      // 注意：这里必须用 pid:null 而不是 undefined —— JSON.stringify 会丢弃 undefined
      // 键，localStorage 回读后 customs 条目没有 pid 键，navStore 合并时 base 的 pid
      // 会"复活"，图标就移不出去了。null 会被保留且 falsy（!l.pid 成立 → 根级图标）。
      customs[menu.id] = { ...prev, pid: null, sort: maxSort + 1 };
      localStorage.setItem('nav_custom_icons', JSON.stringify(customs));
      const savedPos = getPositions();
      delete savedPos[menu.id];
      localStorage.setItem('nav_positions', JSON.stringify(savedPos));
      setTimeout(() => window.dispatchEvent(new Event('custom-icons-changed')), 50);
    } else if (action === 'remove-dock' && menu.id) {
      // ★ 2026-09-08 修复「从Dock移除点了没反应」：dock 图标可能来自后端导入数据
      // （此时 localStorage nav_tabbar 为 null），旧代码 `if (savedTabbar)` 直接跳过，
      // 移除变成空操作。现在：以「localStorage 优先，否则 store 当前 tabbar」为基准
      // 过滤，并把结果写回 nav_tabbar（localStorage 优先级高于 API，刷新后仍生效），
      // 同时立即更新 store 让 UI 即时反馈，不等 loadData。
      const savedTabbar = getTabbar();
      const storeTabbar = useNavStore.getState().tabbar;
      const baseList = Array.isArray(savedTabbar) && savedTabbar.length ? savedTabbar : (Array.isArray(storeTabbar) ? storeTabbar : []);
      const newTabbar = baseList.filter((t: any) => t && t.id !== menu.id);
      localStorage.setItem('nav_tabbar', JSON.stringify(newTabbar));
      useNavStore.setState({ tabbar: newTabbar });
      setTimeout(() => window.dispatchEvent(new Event('custom-icons-changed')), 50);
    }
    setMenu(null);
  };

  return createPortal(
    <div
      data-nav-menu=""
      className="lg-menu lg-surface fixed z-[9999999] rounded-xl py-1 shadow-xl"
      style={{ left: clampX, top: clampY, background: tc.glassBg, border: `1px solid ${tc.glassBorder}` }}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
    >
      {menu.type === 'background' && (
        <>
          <MenuItem label="添加网址" icon={<Plus className="h-4 w-4" />} onClick={() => handleAction('addicon')} />
          <MenuItem label="新文件夹" icon={<FolderPlus className="h-4 w-4" />} onClick={() => handleAction('folder')} />
          <MenuItem label="页面管理" icon={<BookOpen className="h-4 w-4" />} onClick={() => handleAction('bookmark')} />
          <MenuItem label="更换壁纸" icon={<Image className="h-4 w-4" />} onClick={() => handleAction('wallpaper')} />
          <MenuItem label="设置" icon={<Settings className="h-4 w-4" />} onClick={() => handleAction('setting')} />
        </>
      )}
      {menu.type === 'icon' && (
        <>
          <MenuItem label="编辑" onClick={() => handleAction('edit')} />
          {inFolder && <MenuItem label="移出文件夹" onClick={() => handleAction('remove-from-folder')} />}
          <MenuItem label="删除" onClick={() => handleAction('delete')} danger />
        </>
      )}
      {menu.type === 'dock' && (
        <>
          <MenuItem label="编辑" onClick={() => handleAction('edit')} />
          <MenuItem label="从Dock移除" onClick={() => handleAction('remove-dock')} danger />
        </>
      )}
    </div>,
    document.body,
  );
}

function MenuItem({ label, icon, onClick, danger }: { label: string; icon?: React.ReactNode; onClick: () => void; danger?: boolean }) {
  const tc = useThemeColors();
  return (
    <button
      onClick={onClick}
      className="flex w-full items-center gap-2 px-4 py-2 text-sm transition-colors"
      style={{ color: danger ? '#ef4444' : tc.textPrimary }}
      onMouseEnter={(e) => e.currentTarget.style.background = tc.isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)'}
      onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
    >
      {icon}
      {label}
    </button>
  );
}
