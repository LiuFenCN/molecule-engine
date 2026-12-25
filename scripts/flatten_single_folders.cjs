#!/usr/bin/env node
/**
 * 删除全站只有 1 个子项的文件夹（iconGroup），把唯一子项提升为同 page 散站。
 * 规则：
 *  - 子项原地保留
 *  - 子项 pid 置 null（脱离文件夹）
 *  - 子项 sort 用原 folder 的 sort（视觉上顶替 folder 位置）
 *  - 子项 pageGroup 已是 folder 同 page，无需动
 *  - 自动备份 all.json
 */
const fs = require("fs");
const path = require("path");

const FILE = path.join(__dirname, "..", "public", "navcathi", "index", "all.json");
const BACKUP_DIR = path.dirname(FILE);

// 备份
const ts = new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
const backupName = `all.bak_${ts}_before_flatten_singles`;
const backupPath = path.join(BACKUP_DIR, `${backupName}.json`);
fs.copyFileSync(FILE, backupPath);
console.log("[backup]", backupPath);

const j = JSON.parse(fs.readFileSync(FILE, "utf8"));
const d = j.data || j;
const links = d.link || [];

const childMap = new Map();
for (const l of links) {
  if (l.pid && l.type === "icon") {
    if (!childMap.has(l.pid)) childMap.set(l.pid, []);
    childMap.get(l.pid).push(l);
  }
}

const removed = [];
const promoted = [];
const newLinks = links.filter((l) => {
  if (l.type !== "iconGroup") return true;
  const kids = childMap.get(l.id) || [];
  if (kids.length !== 1) return true;
  const k = kids[0];
  // 提升子项
  k.pid = null;
  k.sort = l.sort;
  removed.push({ id: l.id, name: l.name, pageGroup: l.pageGroup });
  promoted.push({ id: k.id, name: k.name, pageGroup: k.pageGroup, sort: k.sort });
  return false; // 丢弃 folder
});

d.link = newLinks;

// 数据写入（紧凑，单行 JSON）
fs.writeFileSync(FILE, JSON.stringify(j));

// 统计 + 报告
const folders = newLinks.filter((l) => l.type === "iconGroup");
const icons = newLinks.filter((l) => l.type === "icon");
console.log(`[flatten] 删 ${removed.length} 个 1-child folder → 升 ${promoted.length} 个图标`);
console.log("  folders now:", folders.length, "icons now:", icons.length);
console.log("\n[removed]");
removed.forEach((r) => console.log("  -", r.name, "→ promoted:", promoted.find((p) => p.id !== r.id && p.pageGroup === r.pageGroup)?.name || "?"));

// 验证完整性
const pages = newLinks.filter((l) => l.type === "pageGroup");
const pageIds = new Set(pages.map((p) => p.id));
const folderIds = new Set(folders.map((f) => f.id));
let prob = 0;
for (const it of [...icons, ...folders]) {
  if (it.pageGroup && !pageIds.has(it.pageGroup)) {
    prob++;
    console.log("! BAD_PG:", it.name);
  }
}
for (const it of [...folders]) {
  if (it.pid && !folderIds.has(it.pid)) {
    prob++;
    console.log("! ORPHAN_PID:", it.name);
  }
}
console.log("\n[verify] total problems:", prob);
