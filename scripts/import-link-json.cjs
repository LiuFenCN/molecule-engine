/**
 * 从旧导航站导出的 link JSON 导入到当前 base all.json
 *
 * 用法：node scripts/import-link-json.cjs <link.json> [--dry]
 *
 * 规则（与前端导入保持一致）：
 *  1. 严格按 URL 全局查重：已存在的站点一律跳过，不制造重复。
 *  2. 跳过占位项：tab://addicon（添加标签）、tab://bookmark（书签管理）。
 *  3. 类型映射：旧版文件夹 = type:"component" + url:"iconGroup" → 新版 type:"iconGroup"。
 *  4. src 路径映射：/images/app/X → /navcathi/app/X，/static/X → /navcathi/static/X；
 *     映射后文件不存在则清空 src，让前端走 /api/favicon 代理。
 *  5. pageGroup 保留原值（旧/新 tab ID 一致）；pid 按「同名文件夹」映射到当前 base 的文件夹 ID。
 *  6. sort 追加到同 pageGroup 末尾，写回前重编为连续整数。
 *  7. 写回前自动备份 all.json。
 */
const fs = require('fs');
const path = require('path');

const SRC = process.argv[2];
const DRY = process.argv.includes('--dry');
if (!SRC) {
  console.error('用法: node scripts/import-link-json.cjs <link.json> [--dry]');
  process.exit(1);
}

const ROOT = path.resolve(__dirname, '..');
const BASE = path.join(ROOT, 'public/navcathi/index/all.json');
const PUBLIC = path.join(ROOT, 'public');

const normUrl = (u) => {
  try {
    return (u || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '');
  } catch {
    return '';
  }
};

/** 旧站本地图标路径 → 新站路径；不存在则返回 '' */
function mapSrc(src) {
  const s = (src || '').trim();
  if (!s) return '';
  if (/^https?:/i.test(s)) return s;
  let mapped = s;
  if (mapped.startsWith('/images/app/')) mapped = mapped.replace('/images/app/', '/navcathi/app/');
  else if (mapped.startsWith('/static/')) mapped = mapped.replace('/static/', '/navcathi/static/');
  else if (mapped.startsWith('/plugins/')) mapped = mapped.replace('/plugins/', '/navcathi/plugins/');
  else if (!mapped.startsWith('/navcathi/')) mapped = '/navcathi/app/' + mapped.replace(/^\/+/, '');
  return mapped;
}

const rawOld = JSON.parse(fs.readFileSync(SRC, 'utf8'));
const oldItems = rawOld.link || rawOld;
const base = JSON.parse(fs.readFileSync(BASE, 'utf8'));
const cur = base.data.link;

// ---- 已存在 URL 集合（含 dock，dock 里的也算已有） ----
const existingUrls = new Set();
for (const i of cur) if (i.url && i.type === 'icon') existingUrls.add(normUrl(i.url));
for (const t of base.data.tabbar || []) if (t.url) existingUrls.add(normUrl(t.url));

// ---- 旧文件夹名 → 当前 base 文件夹 ID ----
const folderIdByName = new Map();
for (const i of cur) if (i.type === 'iconGroup') folderIdByName.set(i.name, i.id);

// ---- 旧 pid → 旧文件夹对象 ----
const oldById = new Map(oldItems.map((i) => [i.id, i]));

const added = [];
const skipped = { exists: 0, placeholder: 0, noUrl: 0 };

for (const item of oldItems) {
  const url = (item.url || '').trim();
  // 文件夹（旧版 component+iconGroup）与组件：单独处理，本次只补缺失站点
  if (item.url === 'iconGroup') continue;
  if (item.type !== 'icon') continue;
  if (!url || !/^https?:\/\//i.test(url)) { skipped.noUrl++; continue; }
  if (/tab:\/\/(addicon|bookmark)/.test(url)) { skipped.placeholder++; continue; }
  const k = normUrl(url);
  if (!k || existingUrls.has(k)) { skipped.exists++; continue; }

  const src = mapSrc(item.src);
  const srcOk = src && !/^https?:/i.test(src) ? fs.existsSync(path.join(PUBLIC, src)) : true;

  const oldParent = item.pid ? oldById.get(item.pid) : null;
  const pid = oldParent ? folderIdByName.get(oldParent.name) || null : null;

  const rec = {
    ...item,
    type: 'icon',
    src: srcOk ? src : '',
    pid,
    pageGroup: item.pageGroup || null,
    sort: 9999,
  };
  delete rec.custom;
  added.push(rec);
  existingUrls.add(k); // 防止同一批内重复
}

// ---- 追加并整理 sort ----
let maxSort = 0;
for (const i of cur) if (typeof i.sort === 'number') maxSort = Math.max(maxSort, i.sort);
for (const r of added) r.sort = ++maxSort;
cur.push(...added);

// 同一 pageGroup 内按 sort 连续重编（保持相对顺序）
const byGroup = new Map();
for (const i of cur) {
  const g = i.pageGroup || '__root__';
  if (!byGroup.has(g)) byGroup.set(g, []);
  byGroup.get(g).push(i);
}
for (const [, arr] of byGroup) {
  arr.sort((a, b) => (a.sort || 0) - (b.sort || 0));
  arr.forEach((it, idx) => { it.sort = idx; });
}

console.log('旧文件条目:', oldItems.length, '| 当前 base:', cur.length - added.length);
console.log('新增站点:', added.length);
console.log('跳过 —— 已存在:', skipped.exists, '| 占位项(addicon/bookmark):', skipped.placeholder, '| 无有效URL:', skipped.noUrl);
console.log('--- 新增明细 ---');
for (const a of added) {
  const pg = oldItems.find((o) => o.id === (a.pageGroup || ''));
  console.log(`  ${a.name} | ${a.url} | tab: ${pg ? pg.name : '-'} | src: ${a.src || '(空，走 favicon 代理)'}`);
}

if (!DRY && added.length) {
  const bak = BASE + '.bak_' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '_' + Date.now();
  fs.copyFileSync(BASE, bak);
  fs.writeFileSync(BASE, JSON.stringify(base));
  console.log('\n已写入 base，备份:', path.basename(bak));
  console.log('写入后总条目:', cur.length);
} else {
  console.log(DRY ? '\n(dry-run，未写入)' : '\n无新增，未写入');
}
