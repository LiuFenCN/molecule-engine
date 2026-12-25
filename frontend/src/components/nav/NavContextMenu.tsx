import { useState, useEffect } from 'react';
import { Plus, FolderPlus, Image, Settings, BookOpen } from 'lucide-react';
import { useThemeColors } from '@/hooks/useTheme';

// Global flag to suppress background menu when icon/dock menu shows
let _iconMenuSuppressed = false;
let _lastMouseDownTarget: HTMLElement | null = null;

export function suppressBackgroundMenu() { _iconMenuSuppressed = true; }

// Track mousedown target for contextmenu check
if (typeof document !== 'undefined') {
  document.addEventListener('mousedown', (e: MouseEvent) => {
    _lastMouseDownTarget = e.target as HTMLElement;
  }, true);
}

export function NavContextMenu() {
  const [visible, setVisible] = useState(false);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const tc = useThemeColors();

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      // Check suppress flag OR if last mousedown was on icon/dock
      if (_iconMenuSuppressed) { _iconMenuSuppressed = false; return; }
      if (_lastMouseDownTarget?.closest('[data-nav-icon]') || _lastMouseDownTarget?.closest('[data-dock]')) return;
      const target = e.target as HTMLElement;
      if (target.closest('[data-nav-icon]') || target.closest('[data-dock]')) return;
      let el: HTMLElement | null = target;
      while (el) {
        const z = parseInt(getComputedStyle(el).zIndex || '0', 10);
        if (z > 40) return;
        el = el.parentElement;
      }
      e.preventDefault();
      setPos({ x: Math.min(e.clientX, window.innerWidth - 180), y: Math.min(e.clientY, window.innerHeight - 200) });
      setVisible(true);
    };
    document.addEventListener('contextmenu', handler, true);
    const close = () => setVisible(false);
    document.addEventListener('click', close);
    return () => { document.removeEventListener('contextmenu', handler, true); document.removeEventListener('click', close); };
  }, []);

  const handleAction = (action: string) => {
    document.dispatchEvent(new CustomEvent('nav-action', { detail: action }));
    setVisible(false);
  };

  if (!visible) return null;

  return (
    <div
      className="fixed z-[80000] w-44 rounded-xl py-1 shadow-xl backdrop-blur-xl"
      style={{
        left: pos.x,
        top: pos.y,
        background: tc.glassBg,
        border: `1px solid ${tc.glassBorder}`,
      }}
    >
      {[
        { icon: Plus, label: '添加网址', action: 'addicon' },
        { icon: FolderPlus, label: '新文件夹', action: 'folder' },
        { icon: BookOpen, label: '页面管理', action: 'bookmark' },
        { icon: Image, label: '更换壁纸', action: 'wallpaper' },
        { icon: Settings, label: '设置', action: 'setting' },
      ].map((item) => (
        <button
          key={item.label}
          onClick={() => handleAction(item.action)}
          className="flex w-full items-center gap-2 px-3 py-2 text-sm transition-colors"
          style={{ color: tc.textPrimary }}
          onMouseEnter={(e) => e.currentTarget.style.background = tc.isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)'}
          onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
        >
          <item.icon className="h-4 w-4" />
          {item.label}
        </button>
      ))}
    </div>
  );
}
