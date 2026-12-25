import { useState, useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { useNavStore, type NavItem } from '@/stores/navStore';
import { useShallow } from 'zustand/react/shallow';
import { useThemeColors } from '@/hooks/useTheme';
import { getCustomIcons, setCustomIcons, notifyChange, getFolderDescendants, deleteNavFolder, getTabbar } from '@/lib/storage';
import { getSortedGroups } from '@/lib/storage';
import { NavSelect, isNavSelectOpen } from './NavSelect';

function getFaviconUrl(url: string): string | null {
  try { const u = new URL(url.startsWith('http') ? url : `https://${url}`); return `${u.origin}/favicon.ico`; } catch { return null; }
}

interface NavEditIconProps { open: boolean; item: NavItem | null; onClose: () => void; }

export function NavEditIcon({ open, item, onClose }: NavEditIconProps) {
  const { links, currentGroup, tabbar } = useNavStore(useShallow((s) => ({ links: s.links, currentGroup: s.currentGroup, tabbar: s.tabbar })));
  const tc = useThemeColors();
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [icon, setIcon] = useState('');
  const [location, setLocation] = useState(''); // 'dock' | pageGroup id
  const [iconPreview, setIconPreview] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  // ★ 2026-11-13：删文件夹时由用户选择「保留内部站点」还是「一并删除」，默认保留
  const [keepChildren, setKeepChildren] = useState(true);
  const fetchTimer = useRef<ReturnType<typeof setTimeout>>();
  const savedRef = useRef(false);

  const navGroups = getSortedGroups(links);
  const isFolder = item?.type === 'iconGroup';
  const isDockItem = item ? tabbar.some((t) => t.id === item.id) : false;
  const folderChildCount = isFolder && item
    ? getFolderDescendants(item.id, links, getCustomIcons()).length
    : 0;

  // Determine current location for the item
  const getItemLocation = (it: NavItem): string => {
    if (tabbar.some((t) => t.id === it.id)) return 'dock';
    return it.pageGroup || currentGroup;
  };

  useEffect(() => {
    if (item) {
      savedRef.current = false;
      setConfirmDelete(false);
      setKeepChildren(true);
      setName(item.name || '');
      setUrl(item.url || '');
      setIcon(item.src || '');
      setLocation(getItemLocation(item));
      setIconPreview('');
    }
  }, [item?.id]);

  // ★ 2026-11-12：点弹窗外的任意位置 / 按 Esc 立即关闭。
  // 挂 window 捕获阶段，页面里任何 stopPropagation 的图层都拦不住；
  // 不用 window.confirm（部分 WebView 会静默吞掉它）。
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const raw = e.target;
      // ★ 自定义下拉面板 portal 到 body，不在 [data-nav-modal] 里；
      // 不排除的话点选项会被当成「点了弹窗外」，弹窗直接关掉。
      if (raw instanceof Element && (raw.closest('[data-nav-modal]') || raw.closest('[data-nav-select]'))) return;
      onClose();
    };
    // 下拉打开时 Esc 只关下拉，不连带关掉整个编辑弹窗
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !isNavSelectOpen()) onClose(); };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  useEffect(() => {
    if (!url.trim() || icon.trim()) { setIconPreview(''); return; }
    clearTimeout(fetchTimer.current);
    fetchTimer.current = setTimeout(() => {
      const favicon = getFaviconUrl(url);
      if (favicon) setIconPreview(favicon);
    }, 500);
    return () => clearTimeout(fetchTimer.current);
  }, [url, icon]);

  if (!open || !item) return null;

  const handleSubmit = () => {
    // ★ 2026-11-12：文件夹没有网址（内容由子项九宫格构成），只校验名称。
    // 旧版无条件要求 url，导致「改文件夹归属页面」永远保存不了。
    if (!name.trim() || (!isFolder && !url.trim())) {
      alert(isFolder ? '请填写文件夹名称' : '请填写名称和网址');
      return;
    }
    if (savedRef.current) return;
    savedRef.current = true;

    const customs = getCustomIcons();
    const savedTabbar = getTabbar() || [];

    // 1. Handle dock membership（文件夹不能进 Dock —— 进去只会是个空壳）
    const currentlyInDock = savedTabbar.some((t: any) => t.id === item!.id);
    const wantDock = !isFolder && location === 'dock';

    if (wantDock && !currentlyInDock) {
      // Add to dock
      savedTabbar.push({ id: item!.id, name: name.trim(), url: url.trim(), src: icon.trim(), type: 'icon', form: 'tabbar' });
    } else if (!wantDock && currentlyInDock) {
      // Remove from dock
      const idx = savedTabbar.findIndex((t: any) => t.id === item!.id);
      if (idx >= 0) savedTabbar.splice(idx, 1);
    } else if (wantDock && currentlyInDock) {
      // Update dock entry
      const idx = savedTabbar.findIndex((t: any) => t.id === item!.id);
      if (idx >= 0) {
        savedTabbar[idx] = { ...savedTabbar[idx], name: name.trim(), url: url.trim(), src: icon.trim() };
      }
    }

    localStorage.setItem('nav_tabbar', JSON.stringify(savedTabbar));
    useNavStore.setState({ tabbar: savedTabbar });

    // 2. Update customs
    //    ★ 文件夹：只写 name / pageGroup / type，**不写空 url、不清 pid**。
    //    旧版把 url 覆盖成 '' 会污染基础数据，把 pid 清成 undefined 会让
    //    嵌套文件夹脱离父级；改归属页面时这两项都必须原样保留。
    if (isFolder) {
      customs[item!.id] = {
        ...customs[item!.id],
        id: item!.id,
        name: name.trim(),
        type: 'iconGroup',
        pageGroup: location,
        custom: true,
      };
    } else {
      customs[item!.id] = {
        ...customs[item!.id],
        id: item!.id,
        name: name.trim(),
        url: url.trim(),
        src: icon.trim(),
        pageGroup: wantDock ? undefined : location,
        pid: wantDock ? 'none' : undefined, // 'none' = explicitly no folder
        custom: true,
      };
    }
    setCustomIcons(customs);

    onClose();
    notifyChange();
  };

  const handleDelete = () => {
    // 二次确认改成内联两段式：window.confirm 在部分 WebView / 嵌套环境里
    // 会被静默吞掉，表现就是「点删除没反应」。
    if (!confirmDelete) { setConfirmDelete(true); return; }
    // ★ 2026-11-13：文件夹走共用逻辑，由复选框决定「保留 / 一并删除」，
    // 与右键菜单完全一致（不再固定把内部站点自动放外边）。
    if (isFolder) {
      const { tabbar: nextTabbar } = deleteNavFolder(item.id, links, keepChildren);
      if (nextTabbar) useNavStore.setState({ tabbar: nextTabbar });
    } else {
      const customs = getCustomIcons();
      customs[item.id] = { ...(customs[item.id] || {}), deleted: true };
      setCustomIcons(customs);
      const savedTabbar = getTabbar() || [];
      const newTabbar = savedTabbar.filter((t: any) => t.id !== item.id);
      localStorage.setItem('nav_tabbar', JSON.stringify(newTabbar));
      useNavStore.setState({ tabbar: newTabbar });
    }
    onClose();
    notifyChange();
  };

  return (
    <div className="fixed inset-0 z-[900000] flex items-center justify-center" onClick={onClose}>
      <div className="lg-fade absolute inset-0" style={{ background: 'rgba(0,0,0,0.4)', backdropFilter: 'blur(8px)' }} />
      <div data-nav-modal="" className="lg-modal lg-surface relative w-[420px] max-w-[90vw] rounded-2xl p-6" style={{ background: tc.glassBg, border: `1px solid ${tc.glassBorder}`, boxShadow: tc.shadowLg }} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-5">
          <h3 className="text-lg font-semibold" style={{ color: tc.textPrimary }}>{isFolder ? '编辑文件夹' : '编辑'}</h3>
          <button onClick={onClose} className="rounded-full p-1 transition-colors" style={{ color: tc.textMuted }} onMouseEnter={(e) => e.currentTarget.style.background = tc.isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)'} onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}>
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="space-y-4">
          <style>{`.nav-edit-input::placeholder { color: ${tc.textMuted}; }`}</style>
          <div>
            <label className="block text-sm mb-1.5" style={{ color: tc.textSecondary }}>名称 *</label>
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} className="nav-edit-input w-full rounded-lg px-3 py-2 text-sm outline-none transition-colors" style={{ background: tc.inputBg, border: `1px solid ${tc.inputBorder}`, color: tc.textPrimary }} />
          </div>
          {/* 文件夹没有网址、也不吃自定义图标（内容是子项九宫格）——整段隐藏 */}
          {!isFolder && (
            <>
              <div>
                <label className="block text-sm mb-1.5" style={{ color: tc.textSecondary }}>地址 *</label>
                <input type="url" value={url} onChange={(e) => setUrl(e.target.value)} className="nav-edit-input w-full rounded-lg px-3 py-2 text-sm outline-none transition-colors" style={{ background: tc.inputBg, border: `1px solid ${tc.inputBorder}`, color: tc.textPrimary }} />
              </div>
              <div>
                <label className="block text-sm mb-1.5" style={{ color: tc.textSecondary }}>图标</label>
                {iconPreview && !icon && (
                  <div className="flex items-center gap-2 mb-2 p-2 rounded-lg" style={{ background: tc.inputBg, border: `1px solid ${tc.inputBorder}` }}>
                    <img src={iconPreview} alt="" className="w-8 h-8 rounded" />
                    <button type="button" onClick={() => { setIcon(iconPreview); setIconPreview(''); }} className="text-xs px-3 py-1.5 rounded-lg font-medium" style={{ color: '#fff', background: tc.accent }}>使用此图标</button>
                  </div>
                )}
                <input type="text" value={icon} onChange={(e) => setIcon(e.target.value)} placeholder="留空自动获取" className="nav-edit-input w-full rounded-lg px-3 py-2 text-sm outline-none transition-colors" style={{ background: tc.inputBg, border: `1px solid ${tc.inputBorder}`, color: tc.textPrimary }} />
              </div>
            </>
          )}
          {isFolder && (
            <p className="text-xs rounded-lg px-3 py-2" style={{ color: tc.textMuted, background: tc.inputBg, border: `1px solid ${tc.inputBorder}` }}>
              文件夹本身没有网址，改名或切换「所属位置」后直接保存即可。
            </p>
          )}
          <div>
            <label className="block text-sm mb-1.5" style={{ color: tc.textSecondary }}>所属位置</label>
            <NavSelect
              value={location}
              onChange={setLocation}
              ariaLabel="所属位置"
              options={[
                ...(!isFolder ? [{ value: 'dock', label: 'Dock栏' }] : []),
                ...navGroups.map((g) => ({ value: g.id, label: g.name })),
              ]}
            />
          </div>
        </div>
        {/* ★ 2026-11-13：删文件夹时先问「是否保留内部站点」，不再默认自动上提 */}
        {confirmDelete && isFolder && folderChildCount > 0 && (
          <label
            className="flex items-start gap-2.5 mt-5 rounded-lg px-3 py-2.5 text-sm cursor-pointer select-none"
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
                  ? `文件夹内 ${folderChildCount} 项内容会移到上一级，不会丢失。`
                  : `文件夹内 ${folderChildCount} 项内容将一并删除，无法恢复。`}
              </span>
            </span>
          </label>
        )}
        <div className={`flex gap-3 ${confirmDelete && isFolder && folderChildCount > 0 ? 'mt-3' : 'mt-6'}`}>
          <button onClick={handleDelete} className="rounded-lg px-4 py-2.5 text-sm font-medium transition-colors" style={{ color: confirmDelete ? '#fff' : '#ef4444', background: confirmDelete ? '#ef4444' : tc.inputBg, border: `1px solid ${confirmDelete ? '#ef4444' : tc.inputBorder}` }}>
            {confirmDelete
              ? (isFolder && folderChildCount > 0
                ? (keepChildren ? '确认删除（保留内部）' : '确认全部删除')
                : '再点一次确认')
              : isFolder ? '删除文件夹' : '删除'}
          </button>
          <div className="flex-1" />
          <button onClick={onClose} className="rounded-lg px-4 py-2.5 text-sm font-medium transition-colors" style={{ background: tc.inputBg, border: `1px solid ${tc.inputBorder}`, color: tc.textSecondary }}>取消</button>
          <button onClick={handleSubmit} className="rounded-lg px-4 py-2.5 text-sm font-medium text-white transition-colors" style={{ background: tc.accent }}>保存</button>
        </div>
      </div>
    </div>
  );
}
