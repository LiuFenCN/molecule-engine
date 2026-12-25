/**
 * ★ 2026-09-06：本地快照 + 回滚（用户批准的优化项 #1）。
 *
 * 设计原则（用户明确）：导航个性化数据只存浏览器 localStorage，服务端不保存
 * 任何用户个人数据。所以快照也只落 localStorage，随用户本地存亡。
 *
 * 在导入书签 / 执行去重 / 清空数据 / 恢复删除等「批量改动」前自动拍快照，
 * 最多保留 5 份（超出淘汰最旧），设置 → 数据管理 里可查看与一键恢复。
 */

const BACKUP_KEY = 'nav_backups';
export const MAX_BACKUPS = 5;

/** 纳入快照范围的 localStorage 键（个性化数据全集） */
export const SNAPSHOT_KEYS = [
  'nav_custom_icons',
  'nav_positions',
  'nav_tabbar',
  'nav_widget_toggles',
  'nav_icon_size',
  'nav_icon_radius',
] as const;

export interface NavSnapshot {
  ts: number;
  label: string;
  /** key → value（原样字符串；键不存在则为 null） */
  data: Record<string, string | null>;
}

function readAll(): NavSnapshot[] {
  try {
    const raw = JSON.parse(localStorage.getItem(BACKUP_KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function writeAll(list: NavSnapshot[]) {
  try {
    localStorage.setItem(BACKUP_KEY, JSON.stringify(list.slice(0, MAX_BACKUPS)));
  } catch {
    // localStorage 满：淘汰最旧的一半再试一次
    try {
      const keep = list.slice(0, Math.max(1, Math.floor(MAX_BACKUPS / 2)));
      localStorage.setItem(BACKUP_KEY, JSON.stringify(keep));
    } catch { /* 彻底失败则放弃（不阻断业务操作） */ }
  }
}

/**
 * 拍快照。在批量写 localStorage 的操作前调用。
 * 幂等保护：同 label 且距上次 <2s 时不重复拍（防止一次操作里多次触发）。
 */
export function createNavSnapshot(label: string): NavSnapshot | null {
  try {
    const list = readAll();
    const now = Date.now();
    const last = list[0];
    if (last && last.label === label && now - last.ts < 2000) return null;
    const data: Record<string, string | null> = {};
    for (const k of SNAPSHOT_KEYS) data[k] = localStorage.getItem(k);
    const snap: NavSnapshot = { ts: now, label, data };
    writeAll([snap, ...list]);
    return snap;
  } catch {
    return null;
  }
}

export function listNavSnapshots(): NavSnapshot[] {
  return readAll().sort((a, b) => b.ts - a.ts);
}

/** 删除某份快照 */
export function deleteNavSnapshot(ts: number): void {
  writeAll(readAll().filter((s) => s.ts !== ts));
}

/** 清空全部快照 */
export function clearNavSnapshots(): void {
  localStorage.removeItem(BACKUP_KEY);
}

/**
 * 恢复快照：把快照里的键值写回 localStorage（快照里没有的个性化键不动，
 * 但快照记录为 null 的键会被移除——即回到「拍摄时刻」的精确状态）。
 * 返回是否成功。调用方负责随后 location.reload()。
 */
export function restoreNavSnapshot(ts: number): boolean {
  const snap = readAll().find((s) => s.ts === ts);
  if (!snap) return false;
  try {
    for (const k of SNAPSHOT_KEYS) {
      const v = snap.data[k];
      if (v === null) localStorage.removeItem(k);
      else localStorage.setItem(k, v);
    }
    return true;
  } catch {
    return false;
  }
}

export function formatSnapshotTime(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
