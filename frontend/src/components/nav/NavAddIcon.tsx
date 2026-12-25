import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useNavStore } from '@/stores/navStore';
import { useShallow } from 'zustand/react/shallow';
import { useThemeColors } from '@/hooks/useTheme';
import { getCustomIcons, setCustomIcons, notifyChange, getTabbar } from '@/lib/storage';
import { NavSelect, type NavSelectOption } from './NavSelect';

// Extract origin from URL
function getOrigin(url: string): string | null {
  try {
    const u = new URL(url.startsWith('http') ? url : `https://${url}`);
    return u.origin;
  } catch {
    return null;
  }
}

// Get favicon URL from the website itself
function getFaviconUrl(url: string): string | null {
  const origin = getOrigin(url);
  if (!origin) return null;
  return `${origin}/favicon.ico`;
}

interface NavAddIconProps {
  open: boolean;
  onClose: () => void;
}

export function NavAddIcon({ open, onClose }: NavAddIconProps) {
  const { links, currentGroup } = useNavStore(useShallow((s) => ({ links: s.links, currentGroup: s.currentGroup })));
  const tc = useThemeColors();
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [icon, setIcon] = useState('');
  const [folder, setFolder] = useState('');
  const [iconPreview, setIconPreview] = useState('');
  const fetchTimer = useRef<ReturnType<typeof setTimeout>>();

  // Auto-fetch favicon when URL changes
  useEffect(() => {
    if (!url.trim()) { setIconPreview(''); return; }
    clearTimeout(fetchTimer.current);
    fetchTimer.current = setTimeout(() => {
      const favicon = getFaviconUrl(url);
      if (favicon) setIconPreview(favicon);
    }, 500);
    return () => clearTimeout(fetchTimer.current);
  }, [url]);

  if (!open) return null;

  // List ALL page groups + offer dock as a special target
  const folders = links.filter((l) => l.type === 'pageGroup');
  const DOCK_VALUE = '__dock__';
  // ★ 2026-11-13：原生 select 的两个分支合并成一份统一下拉
  const locationOptions: NavSelectOption[] = [
    { value: '', label: '不归入任何分组' },
    { value: DOCK_VALUE, label: '📌 底部 Dock 栏' },
    ...(folders.length
      ? [{ value: '__heading__', label: '──── 归入分组 ────', heading: true }, ...folders.map((f) => ({ value: f.id, label: f.name }))]
      : []),
  ];

  const handleSubmit = () => {
    if (!name.trim() || !url.trim()) {
      alert('请填写名称和网址');
      return;
    }

    const customs = getCustomIcons();
    const newId = `custom_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    // Auto-use favicon if no icon specified
    const finalIcon = icon.trim() || getFaviconUrl(url) || '';

    customs[newId] = {
      id: newId,
      name: name.trim(),
      url: url.trim(),
      src: finalIcon,
      type: 'icon',
      pageGroup: folder === DOCK_VALUE ? undefined : (folder || currentGroup),
      pid: undefined,
      sort: Date.now(),
      custom: true,
    };
    setCustomIcons(customs);

    // If user chose Dock, also push into tabbar localStorage
    if (folder === DOCK_VALUE) {
      const savedTabbar = getTabbar();
      const tabbar = savedTabbar || useNavStore.getState().tabbar || [];
      if (!tabbar.some((t: any) => t.id === newId)) {
        const newTabbar = [
          ...tabbar,
          { id: newId, name: name.trim(), url: url.trim(), src: finalIcon, type: 'icon', form: 'tabbar' },
        ];
        localStorage.setItem('nav_tabbar', JSON.stringify(newTabbar));
        useNavStore.setState({ tabbar: newTabbar });
      }
    }

    setName('');
    setUrl('');
    setIcon('');
    setFolder('');
    onClose();
    notifyChange();
  };

  return createPortal(
    <div className="fixed inset-0 z-[900000] flex items-center justify-center" onClick={onClose}>
      <div className="absolute inset-0" style={{ background: 'rgba(0,0,0,0.4)', backdropFilter: 'blur(8px)' }} />
      <div
        data-nav-modal=""
        className="relative w-[420px] max-w-[90vw] rounded-2xl p-6"
        style={{
          background: tc.glassBg,
          backdropFilter: 'blur(24px)',
          border: `1px solid ${tc.glassBorder}`,
          boxShadow: tc.shadowLg,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-5">
          <h3 className="text-lg font-semibold" style={{ color: tc.textPrimary }}>添加网址</h3>
          <button onClick={onClose} className="rounded-full p-1 transition-colors" style={{ color: tc.textMuted }}
            onMouseEnter={(e) => e.currentTarget.style.background = tc.isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)'}
            onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}>
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4">
          <style>{`.nav-add-input::placeholder { color: ${tc.textMuted}; }`}</style>
          <div>
            <label className="block text-sm mb-1.5" style={{ color: tc.textSecondary }}>网站名称 *</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：GitHub"
              className="nav-add-input w-full rounded-lg px-3 py-2 text-sm outline-none transition-colors"
              style={{
                background: tc.inputBg,
                border: `1px solid ${tc.inputBorder}`,
                color: tc.textPrimary,
              }}
            />
          </div>

          <div>
            <label className="block text-sm mb-1.5" style={{ color: tc.textSecondary }}>网站地址 *</label>
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://github.com"
              className="nav-add-input w-full rounded-lg px-3 py-2 text-sm outline-none transition-colors"
              style={{
                background: tc.inputBg,
                border: `1px solid ${tc.inputBorder}`,
                color: tc.textPrimary,
              }}
            />
          </div>

          <div>
            <label className="block text-sm mb-1.5" style={{ color: tc.textSecondary }}>图标（可选）</label>
            {iconPreview && !icon && (
              <div className="flex items-center gap-2 mb-2 p-2 rounded-lg" style={{ background: tc.inputBg, border: `1px solid ${tc.inputBorder}` }}>
                <img src={iconPreview} alt="" className="w-8 h-8 rounded" />
                <button type="button" onClick={() => { setIcon(iconPreview); setIconPreview(''); }}
                  className="text-xs px-3 py-1.5 rounded-lg font-medium" style={{ color: '#fff', background: tc.accent }}>
                  使用此图标
                </button>
              </div>
            )}
            <input
              type="text"
              value={icon}
              onChange={(e) => setIcon(e.target.value)}
              placeholder="留空自动获取网站图标"
              className="nav-add-input w-full rounded-lg px-3 py-2 text-sm outline-none transition-colors"
              style={{
                background: tc.inputBg,
                border: `1px solid ${tc.inputBorder}`,
                color: tc.textPrimary,
              }}
            />
          </div>

          <div>
            <label className="block text-sm mb-1.5" style={{ color: tc.textSecondary }}>页面归属（可选）</label>
            <NavSelect value={folder} onChange={setFolder} options={locationOptions} ariaLabel="页面归属" />
          </div>
        </div>

        <div className="flex gap-3 mt-6">
          <button
            onClick={onClose}
            className="flex-1 rounded-lg px-4 py-2.5 text-sm font-medium transition-colors"
            style={{
              background: tc.inputBg,
              border: `1px solid ${tc.inputBorder}`,
              color: tc.textSecondary,
            }}
          >
            取消
          </button>
          <button
            onClick={handleSubmit}
            className="flex-1 rounded-lg px-4 py-2.5 text-sm font-medium text-white transition-colors"
            style={{ background: tc.accent }}
          >
            添加
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
