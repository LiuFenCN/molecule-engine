/**
 * ★ 2026-09-06：localStorage schema 版本化（用户批准的优化项 #2）。
 *
 * 背景：这轮连环事故（幽灵条目 / 损坏 pid / 重复文件夹）的根因是 localStorage
 * 里的数据形态随功能迭代漂移，旧数据没有迁移通道，只能靠 loadData 里打补丁。
 * 版本化后：nav_schema_version 记录数据形态版本，升级时按序跑迁移，
 * 迁移前自动拍快照（navSnapshot），出问题可回滚。
 *
 * 规则：
 *  - 修改 nav_* 键的数据形态时，NAV_SCHEMA_VERSION +1，并在 MIGRATIONS 里补
 *    对应版本的迁移函数（只处理「旧形态 → 新形态」，要幂等）。
 *  - loadData 启动时调用 migrateNavSchema()。
 */

import { createNavSnapshot } from './navSnapshot';

export const NAV_SCHEMA_VERSION = 1;

/** 每个版本一个迁移函数；键是目标版本号 */
const MIGRATIONS: Record<number, () => void> = {
  /**
   * v1（2026-09-06）：基线版本——规范化历史损坏数据。
   * 大部分清洗逻辑已在 loadData 里常驻（pid 自愈 / 幽灵合并 / 内置书签清理），
   * 这里只做一次性兜底：非对象条目清掉、nav_positions 非法值清掉。
   */
  1: () => {
    try {
      const raw = localStorage.getItem('nav_custom_icons');
      if (raw) {
        const obj = JSON.parse(raw);
        if (obj && typeof obj === 'object') {
          let changed = false;
          for (const k of Object.keys(obj)) {
            const c = obj[k];
            if (!c || typeof c !== 'object' || !c.name) {
              delete obj[k];
              changed = true;
            }
          }
          if (changed) localStorage.setItem('nav_custom_icons', JSON.stringify(obj));
        } else {
          localStorage.removeItem('nav_custom_icons');
        }
      }
      const posRaw = localStorage.getItem('nav_positions');
      if (posRaw) {
        try {
          const p = JSON.parse(posRaw);
          if (p && typeof p === 'object') {
            for (const k of Object.keys(p)) {
              const v = p[k];
              if (!v || typeof v.x !== 'number' || typeof v.y !== 'number' ||
                  !Number.isFinite(v.x) || !Number.isFinite(v.y)) {
                delete p[k];
              }
            }
            localStorage.setItem('nav_positions', JSON.stringify(p));
          } else {
            localStorage.removeItem('nav_positions');
          }
        } catch {
          localStorage.removeItem('nav_positions');
        }
      }
    } catch { /* 迁移失败不阻断加载，loadData 的常驻清洗会兜底 */ }
  },
};

/**
 * 按版本迁移到最新。迁移前自动拍快照（可回滚）。
 * 幂等：已到最新版本直接返回。
 */
export function migrateNavSchema(): void {
  try {
    let cur = parseInt(localStorage.getItem('nav_schema_version') || '0', 10);
    if (!Number.isFinite(cur) || cur < 0) cur = 0;
    if (cur >= NAV_SCHEMA_VERSION) return;
    // 迁移前拍快照：任何迁移写坏数据都可从 设置→数据管理 回滚
    createNavSnapshot(`schema 迁移 v${cur} → v${NAV_SCHEMA_VERSION}`);
    for (let v = cur + 1; v <= NAV_SCHEMA_VERSION; v++) {
      MIGRATIONS[v]?.();
    }
    localStorage.setItem('nav_schema_version', String(NAV_SCHEMA_VERSION));
  } catch { /* 绝不阻断加载 */ }
}
