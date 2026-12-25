import { useState, useEffect, useCallback } from 'react';
import { Edit, Trash2, FolderInput, Copy, ExternalLink } from 'lucide-react';
import { useThemeColors } from '@/hooks/useTheme';
import { type NavItem } from '@/stores/navStore';
import { openExternalUrl } from '@/lib/storage';

interface IconContextMenuProps {
  item: NavItem | null;
  position: { x: number; y: number } | null;
  onClose: () => void;
  onEdit: (item: NavItem) => void;
  onDelete: (item: NavItem) => void;
  onMoveToFolder?: (item: NavItem, folderId: string) => void;
}

export function NavIconContextMenu({ item, position, onClose, onEdit, onDelete }: IconContextMenuProps) {
  const tc = useThemeColors();

  if (!item || !position) return null;

  const handleEdit = () => { onEdit(item); onClose(); };
  const handleDelete = () => { onDelete(item); onClose(); };
  const handleOpen = () => {
    if (item.url) openExternalUrl(item.url);
    onClose();
  };
  const handleCopyUrl = () => {
    if (item.url) navigator.clipboard.writeText(item.url);
    onClose();
  };

  return (
    <div
      className="fixed z-[80000] w-44 rounded-xl py-1 shadow-xl backdrop-blur-xl"
      style={{
        left: position.x,
        top: position.y,
        background: tc.glassBg,
        border: `1px solid ${tc.glassBorder}`,
        backdropFilter: 'blur(20px)',
        WebkitBackdropFilter: 'blur(20px)',
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {item.url && [
        { icon: ExternalLink, label: '打开链接', action: handleOpen },
        { icon: Copy, label: '复制链接', action: handleCopyUrl },
      ].map((menuItem) => (
        <button
          key={menuItem.label}
          onClick={menuItem.action}
          className="flex w-full items-center gap-2 px-3 py-2 text-sm transition-colors"
          style={{ color: tc.textPrimary }}
          onMouseEnter={(e) => e.currentTarget.style.background = tc.isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)'}
          onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
        >
          <menuItem.icon className="h-4 w-4" />
          {menuItem.label}
        </button>
      ))}
      <div className="my-1" style={{ borderTop: `1px solid ${tc.glassBorder}` }} />
      <button
        onClick={handleEdit}
        className="flex w-full items-center gap-2 px-3 py-2 text-sm transition-colors"
        style={{ color: tc.textPrimary }}
        onMouseEnter={(e) => e.currentTarget.style.background = tc.isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)'}
        onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
      >
        <Edit className="h-4 w-4" />
        编辑
      </button>
      <button
        onClick={handleDelete}
        className="flex w-full items-center gap-2 px-3 py-2 text-sm transition-colors"
        style={{ color: '#ef4444' }}
        onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(239,68,68,0.1)'}
        onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
      >
        <Trash2 className="h-4 w-4" />
        删除
      </button>
    </div>
  );
}
