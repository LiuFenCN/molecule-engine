/**
 * 重建后收尾清理：
 * 1. 删除空壳垃圾「Mozilla Firefox 书签菜单」。
 * 2. 旧「未分类」（pid=首页id）按 URL 去重后处理：
 *    - URL 已在 base 任何位置存在 → 条目删除（历史导入的重复品）；
 *    - URL 是全新的 → 上提根级尾部（不丢数据）。
 *    容器删除。
 * 3. 首页根级 sort 重编为连续整数（保持重建顺序）。
 */
const fs = require('fs');
const p = 'F:/work/web/blogyinqin/public/navcathi/index/all.json';
const j = JSON.parse(fs.readFileSync(p, 'utf8'));
const links = j.data.link;
const HOME = '233A57D8-B5CD-4EC8-8E97-8CC6934E5E22';

// --- 1. 空壳垃圾 ---
const shell = links.filter((x) => x.pid === HOME && x.type === 'iconGroup' && x.name === 'Mozilla Firefox 书签菜单');
for (const s of shell) {
  const kids = links.filter((l) => l.pid === s.id);
  if (kids.length) { console.error('非空，跳过:', s.name); continue; }
  j.data.link = links.filter((l) => l.id !== s.id);
  console.log('删除空壳:', s.name);
}

// --- 2. 旧未分类 ---
const unc = links.find((x) => x.pid === HOME && x.type === 'iconGroup' && x.name === '未分类');
if (unc) {
  const kids = links.filter((l) => l.pid === unc.id);
  // 全库 URL 索引（未分类子项除外）
  const urlSeen = new Set();
  for (const x of links) {
    if (x.type === 'icon' && x.url && x.pid !== unc.id) urlSeen.add(x.url);
  }
  let removed = 0, lifted = 0;
  for (const k of kids) {
    if (k.type === 'icon' && k.url && urlSeen.has(k.url)) {
      j.data.link = j.data.link.filter((l) => l.id !== k.id);
      removed++;
    } else {
      if (k.url) urlSeen.add(k.url);
      k.pid = null;
      k.pageGroup = HOME;
      k.sort = 100000 + lifted; // 先放到尾部标记区
      lifted++;
    }
  }
  j.data.link = j.data.link.filter((l) => l.id !== unc.id);
  console.log(`未分类: 子项 ${kids.length} → 重复删除 ${removed}，新上提 ${lifted}`);
}

// --- 3. 首页根级 sort 重编 ---
const finalRoot = j.data.link
  .filter((x) => x.pageGroup === HOME && !x.pid && x.type !== 'pageGroup')
  .sort((a, b) => (a.sort || 0) - (b.sort || 0));
finalRoot.forEach((e, i) => { e.sort = i; });
fs.writeFileSync(p, JSON.stringify(j, null, 2));
console.log('首页根级总数:', finalRoot.length);
console.log('组成: 组件', finalRoot.filter((x) => x.type === 'component').length,
  '| 站点', finalRoot.filter((x) => x.type === 'icon').length,
  '| 文件夹', finalRoot.filter((x) => x.type === 'iconGroup').length);
// 校验
const ids = new Set(j.data.link.map((x) => x.id));
const orphans = j.data.link.filter((x) => x.pid && !ids.has(x.pid));
const rootUrls = finalRoot.filter((x) => x.type === 'icon' && x.url && !x.url.startsWith('tab:')).map((x) => x.url);
const dups = rootUrls.filter((u, i) => rootUrls.indexOf(u) !== i);
console.log('孤儿:', orphans.length, '| 根级重复URL:', dups.length, '| sort 连续:', finalRoot.every((x, i) => x.sort === i));
