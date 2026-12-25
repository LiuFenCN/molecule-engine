import { useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Plus, Trash2, Edit2, Check, Folder, ChevronRight } from 'lucide-react';
import { useNavStore, type NavItem } from '@/stores/navStore';
import { useShallow } from 'zustand/react/shallow';
import { useThemeColors } from '@/hooks/useTheme';
import { getCustomIcons, getSortedGroups, notifyChange } from '@/lib/storage';
import { NavSelect } from './NavSelect';

interface NavPageManagerProps { open: boolean; onClose: () => void; }

export function NavPageManager({ open, onClose }: NavPageManagerProps) {
  const { links, currentGroup, setCurrentGroup } = useNavStore(useShallow((s) => ({ links: s.links, currentGroup: s.currentGroup, setCurrentGroup: s.setCurrentGroup })));
  const tc = useThemeColors();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [newGroupName, setNewGroupName] = useState('');
  const [showNewGroup, setShowNewGroup] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [expandedFolder, setExpandedFolder] = useState<string | null>(null);

  if (!open) return null;

  const customs = getCustomIcons();
  const groups = getSortedGroups(links);

  // Get all icons for current page
  const allIcons = links.filter(l => {
    if (l.type !== 'icon' || l.pageGroup !== currentGroup) return false;
    const c = customs[l.id];
    if (c?.deleted) return false;
    return true;
  });

  // Get folders for current page
  const folders = links.filter(l => {
    if (l.type !== 'iconGroup' || l.pageGroup !== currentGroup) return false;
    const c = customs[l.id];
    if (c?.deleted) return false;
    return true;
  });

  // Icons not in any folder
  const rootIcons = allIcons.filter(i => !i.pid && !customs[i.id]?.pid);

  const handleAddGroup = () => {
    if (!newGroupName.trim()) return;
    const newId = `group_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const cs = getCustomIcons();
    // 必须是 pageGroup（顶层级页面），不是 iconGroup（页面内文件夹）。
    // 旧实现误写 type:'iconGroup' + pageGroup:currentGroup，导致「添加页面」变成了「添加文件夹」。
    cs[newId] = { id: newId, name: newGroupName.trim(), type: 'pageGroup', sort: groups.length, custom: true };
    localStorage.setItem('nav_custom_icons', JSON.stringify(cs));
    const newLinks = [...links, cs[newId]];
    useNavStore.setState({ links: newLinks });
    // 首加首页：这是第一个 pageGroup 时，自动切到新页面，让用户能看到自己刚加的东西
    const totalPageGroups = newLinks.filter((l) => l.type === 'pageGroup').length;
    if (totalPageGroups === 1) {
      setCurrentGroup(newId);
    }
    setNewGroupName('');
    setShowNewGroup(false);
  };

  const handleDeleteGroup = (id: string) => {
    if (!confirm('确定删除此文件夹？文件夹内的图标也会被删除。')) return;
    const cs = getCustomIcons();
    cs[id] = { ...(cs[id] || {}), deleted: true };
    links.filter(l => l.pageGroup === currentGroup && (l.pid === id || customs[l.id]?.pid === id)).forEach(l => {
      cs[l.id] = { ...(cs[l.id] || {}), deleted: true };
    });
    localStorage.setItem('nav_custom_icons', JSON.stringify(cs));
    if (expandedFolder === id) setExpandedFolder(null);
    useNavStore.setState({ links: [...links] });
  };

  const handleRenameGroup = (id: string) => {
    if (!editName.trim()) return;
    const cs = getCustomIcons();
    cs[id] = { ...(cs[id] || {}), name: editName.trim() };
    localStorage.setItem('nav_custom_icons', JSON.stringify(cs));
    useNavStore.setState({ links: [...links] });
    setEditingId(null);
    setEditName('');
  };

  const toggleSelect = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const selectAll = () => {
    if (selectedIds.size === allIcons.length) setSelectedIds(new Set());
    else setSelectedIds(new Set(allIcons.map(i => i.id)));
  };

  const handleBatchDelete = () => {
    if (!confirm(`确定删除选中的 ${selectedIds.size} 个图标？`)) return;
    const cs = getCustomIcons();
    selectedIds.forEach(id => { cs[id] = { ...(cs[id] || {}), deleted: true }; });
    localStorage.setItem('nav_custom_icons', JSON.stringify(cs));
    setSelectedIds(new Set());
    useNavStore.setState({ links: [...links] });
    notifyChange();
  };

  const handleBatchMove = (targetGroupId: string) => {
    if (!targetGroupId || selectedIds.size === 0) return;
    const cs = getCustomIcons();
    selectedIds.forEach(id => { cs[id] = { ...(cs[id] || {}), id, pageGroup: targetGroupId, custom: true }; });
    localStorage.setItem('nav_custom_icons', JSON.stringify(cs));
    setSelectedIds(new Set());
    useNavStore.setState({ links: [...links] });
    notifyChange();
  };

  const getFolderIcons = (folderId: string) => {
    return allIcons.filter(i => i.pid === folderId || customs[i.id]?.pid === folderId);
  };

  return createPortal(
    <div className="fixed inset-0 z-[900000] flex items-center justify-center" onClick={onClose}>
      <div className="absolute inset-0" style={{ background: 'rgba(0,0,0,0.4)', backdropFilter: 'blur(8px)' }} />
      <div data-nav-modal="" className="relative flex w-[700px] max-w-[90vw] overflow-hidden rounded-2xl" style={{ height: '500px', background: tc.glassBg, backdropFilter: 'blur(24px)', border: `1px solid ${tc.glassBorder}`, boxShadow: tc.shadowLg }} onClick={e => e.stopPropagation()}>
        {/* Left: Groups */}
        <div className="w-40 shrink-0 border-r" style={{ borderColor: tc.glassBorder }}>
          <div className="p-3 border-b flex items-center justify-between" style={{ borderColor: tc.glassBorder }}>
            <span className="text-xs font-medium" style={{ color: tc.textSecondary }}>页面</span>
            {!showNewGroup && <button onClick={() => { setShowNewGroup(true); setNewGroupName('首页'); }} className="rounded p-1" style={{ color: tc.textMuted }}><Plus className="h-3.5 w-3.5" /></button>}
          </div>
          {showNewGroup && (
            <div className="p-2 flex gap-1 border-b" style={{ borderColor: tc.glassBorder }}>
              <input type="text" value={newGroupName} onChange={e => setNewGroupName(e.target.value)} placeholder="名称" className="flex-1 min-w-0 rounded px-2 py-1 text-xs outline-none" style={{ background: tc.inputBg, border: `1px solid ${tc.inputBorder}`, color: tc.textPrimary }} onKeyDown={e => { if (e.key === 'Enter') handleAddGroup(); if (e.key === 'Escape') { setShowNewGroup(false); setNewGroupName(''); } }} autoFocus />
              <button onClick={handleAddGroup} className="shrink-0 rounded px-1.5 py-1" style={{ color: tc.accent }}><Check className="h-3.5 w-3.5" /></button>
              <button onClick={() => { setShowNewGroup(false); setNewGroupName(''); }} className="shrink-0 rounded px-1.5 py-1" style={{ color: tc.textMuted }}><X className="h-3.5 w-3.5" /></button>
            </div>
          )}
          <div className="overflow-y-auto" style={{ height: 'calc(100% - 60px)' }}>
            {groups.map(g => (
              <div key={g.id} className="flex items-center gap-1 px-2 py-2 cursor-pointer transition-colors" style={{ background: currentGroup === g.id ? tc.glassHeader : 'transparent' }} onClick={() => { if (editingId !== g.id) { setCurrentGroup(g.id); setSelectedIds(new Set()); setExpandedFolder(null); } }}>
                {editingId === g.id ? (
                  <input type="text" value={editName} onChange={e => setEditName(e.target.value)} className="flex-1 min-w-0 rounded px-1 py-0.5 text-xs outline-none" style={{ background: tc.inputBg, border: `1px solid ${tc.inputBorder}`, color: tc.textPrimary }} onKeyDown={e => { if (e.key === 'Enter') handleRenameGroup(g.id); if (e.key === 'Escape') { setEditingId(null); setEditName(''); } }} autoFocus />
                ) : (
                  <span className="flex-1 text-xs truncate" style={{ color: tc.textPrimary }}>{g.name}</span>
                )}
                <div className="flex gap-0.5 shrink-0">
                  {editingId === g.id ? (
                    <button onClick={e => { e.stopPropagation(); handleRenameGroup(g.id); }} style={{ color: tc.accent }}><Check className="h-3 w-3" /></button>
                  ) : (
                    <>
                      <button onClick={e => { e.stopPropagation(); setEditingId(g.id); setEditName(g.name); }} style={{ color: tc.textMuted }}><Edit2 className="h-3 w-3" /></button>
                      <button onClick={e => { e.stopPropagation(); handleDeleteGroup(g.id); }} style={{ color: tc.textMuted }}><Trash2 className="h-3 w-3" /></button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
        {/* Right: Content */}
        <div className="flex-1 flex flex-col overflow-hidden min-w-0">
          <div className="flex items-center justify-between px-3 py-2 border-b" style={{ borderColor: tc.glassBorder }}>
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium" style={{ color: tc.textSecondary }}>{groups.find(g => g.id === currentGroup)?.name || '页面'}</span>
              {allIcons.length > 0 && <button onClick={selectAll} className="text-[10px] px-2 py-0.5 rounded" style={{ background: tc.glassHeader, color: tc.textMuted }}>{selectedIds.size === allIcons.length ? '取消全选' : '全选'}</button>}
            </div>
            <div className="flex items-center gap-2">
              {selectedIds.size > 0 && (
                <>
                  <span className="text-[10px]" style={{ color: tc.textMuted }}>已选{selectedIds.size}项</span>
                  <NavSelect
                    compact
                    value="__trigger__"
                    placeholder="移动到..."
                    ariaLabel="批量移动到页面"
                    options={groups.filter(g => g.id !== currentGroup).map(g => ({ value: g.id, label: g.name }))}
                    onChange={handleBatchMove}
                  />
                  <button onClick={handleBatchDelete} className="text-[10px] px-2 py-0.5 rounded" style={{ background: 'rgba(239,68,68,0.1)', color: '#ef4444' }}>删除</button>
                </>
              )}
              <button onClick={onClose} className="p-1 rounded-full" style={{ color: tc.textMuted }}><X className="h-4 w-4" /></button>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto p-3">
            {/* Folders */}
            {folders.length > 0 && (
              <div className="mb-3">
                <div className="text-[10px] mb-1.5" style={{ color: tc.textMuted }}>文件夹</div>
                {folders.map(folder => {
                  const folderIcons = getFolderIcons(folder.id);
                  const isExpanded = expandedFolder === folder.id;
                  return (
                    <div key={folder.id} className="rounded-lg mb-1.5 overflow-hidden" style={{ border: `1px solid ${tc.glassBorder}` }}>
                      <div className="flex items-center gap-2 px-2 py-1.5 cursor-pointer transition-colors" style={{ background: isExpanded ? tc.glassHeader : 'transparent' }} onClick={() => setExpandedFolder(isExpanded ? null : folder.id)}>
                        <Folder className="h-3.5 w-3.5 shrink-0" style={{ color: tc.textMuted }} />
                        <span className="text-[11px] flex-1 truncate" style={{ color: tc.textPrimary }}>{folder.name}</span>
                        <span className="text-[10px]" style={{ color: tc.textMuted }}>{folderIcons.length}</span>
                        <button onClick={(e) => { e.stopPropagation(); const allFolderIds = new Set(folderIcons.map(i => i.id)); const allSelected = folderIcons.every(i => selectedIds.has(i.id)); setSelectedIds(prev => { const next = new Set(prev); if (allSelected) { folderIcons.forEach(i => next.delete(i.id)); } else { folderIcons.forEach(i => next.add(i.id)); } return next; }); }} className="text-[9px] px-1 py-0.5 rounded" style={{ background: folderIcons.length > 0 && folderIcons.every(i => selectedIds.has(i.id)) ? 'rgba(59,130,246,0.2)' : tc.glassHeader, color: tc.textMuted }}>
                          {folderIcons.every(i => selectedIds.has(i.id)) ? '取消' : '全选'}
                        </button>
                        <ChevronRight className="h-3 w-3 transition-transform" style={{ color: tc.textMuted, transform: isExpanded ? 'rotate(90deg)' : 'rotate(0deg)' }} />
                      </div>
                      {isExpanded && (
                        <div className="grid grid-cols-5 gap-1.5 px-2 pb-2">
                          {folderIcons.map(icon => (
                            <div key={icon.id} className="relative flex flex-col items-center gap-0.5 p-1.5 rounded cursor-pointer transition-colors" style={{ background: selectedIds.has(icon.id) ? 'rgba(59,130,246,0.15)' : 'transparent', border: selectedIds.has(icon.id) ? '1px solid rgba(59,130,246,0.5)' : '1px solid transparent' }} onClick={() => toggleSelect(icon.id)}>
                              <img src={icon.src || `/navcathi/app/${(icon.name_en || icon.name || '').toLowerCase().replace(/\s+/g, '')}.webp`} alt={icon.name} className="w-8 h-8 rounded object-cover" onError={e => (e.currentTarget.style.display = 'none')} />
                              <span className="text-[9px] block w-full text-center line-clamp-1" style={{ color: tc.textPrimary }}>{icon.name}</span>
                              {selectedIds.has(icon.id) && <div className="absolute top-0.5 left-0.5 w-3.5 h-3.5 rounded-full flex items-center justify-center" style={{ background: tc.accent }}><Check className="h-2 w-2 text-white" /></div>}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {/* Root icons */}
            <div className="text-[10px] mb-1.5" style={{ color: tc.textMuted }}>图标 ({rootIcons.length})</div>
            <div className="grid grid-cols-5 gap-2">
              {rootIcons.map(icon => (
                <div key={icon.id} className="relative flex flex-col items-center gap-1 p-2 rounded-lg cursor-pointer transition-colors" style={{ background: selectedIds.has(icon.id) ? 'rgba(59,130,246,0.15)' : 'rgba(255,255,255,0.05)', border: selectedIds.has(icon.id) ? '1px solid rgba(59,130,246,0.5)' : '1px solid transparent' }} onClick={() => toggleSelect(icon.id)}>
                  <img src={icon.src || `/navcathi/app/${(icon.name_en || icon.name || '').toLowerCase().replace(/\s+/g, '')}.webp`} alt={icon.name} className="w-10 h-10 rounded-lg object-cover" onError={e => (e.currentTarget.style.display = 'none')} />
                  <span className="text-[10px] block w-full text-center line-clamp-1" style={{ color: tc.textPrimary }}>{icon.name}</span>
                  {selectedIds.has(icon.id) && <div className="absolute top-1 left-1 w-4 h-4 rounded-full flex items-center justify-center" style={{ background: tc.accent }}><Check className="h-2.5 w-2.5 text-white" /></div>}
                </div>
              ))}
            </div>
            {allIcons.length === 0 && <div className="text-center py-8 text-xs" style={{ color: tc.textMuted }}>暂无图标</div>}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
