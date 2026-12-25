/**
 * 把首页根级的「非默认」散站移入 base 新建的「未分类」文件夹。
 *
 * 背景（用户 2026-09-07 反馈）：设计意图是
 *   - 外部导入的、不在文件夹中的散站 → 统一放「未分类」文件夹；
 *   - 首页根级只保留 base 默认的那部分图标（固定在页面上，不随文件夹翻页）。
 * 上一轮 rebuild-base-from-firefox.cjs 把 Firefox 散站全部铺到了根级，与意图相反。
 *
 * 「默认图标」判定：id 或 归一化 URL 命中 all.backup-20260804.json（所有导入之前
 * 的原始 base）的首页根级 icon 集合。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CUR = path.join(ROOT, 'public/navcathi/index/all.json');
const ORIG = path.join(ROOT, 'public/navcathi/index/all.backup-20260804.json');
const HOME = '233A57D8-B5CD-4EC8-8E97-8CC6934E5E22';
const UNC_NAME = '未分类';

const norm = (u) => (u || '').trim().replace(/\/+$/, '');

// ---------- 1. 原始默认根级 icon 集合 ----------
const orig = JSON.parse(fs.readFileSync(ORIG, 'utf8'));
const origLinks = orig.data.link;
const origRootIcons = origLinks.filter(
  (x) => x.type === 'icon' && !x.pid && (x.pageGroup === HOME || !x.pageGroup)
);
const defIds = new Set(origRootIcons.map((x) => x.id));
const defUrls = new Set(origRootIcons.map((x) => norm(x.url)));

// ---------- 2. 当前数据 ----------
const j = JSON.parse(fs.readFileSync(CUR, 'utf8'));
const links = j.data.link;

// 未分类文件夹（不存在则新建，挂首页根级尾部）
let unc = links.find((x) => x.type === 'iconGroup' && x.name === UNC_NAME && !x.pid);
let uncId;
if (unc) {
  uncId = unc.id;
} else {
  uncId = 'UNC-BASE-' + Math.random().toString(36).slice(2, 10).toUpperCase();
  unc = {
    id: uncId,
    name: UNC_NAME,
    type: 'iconGroup',
    pageGroup: HOME,
    pid: null,
    sort: 0, // 稍后重排时放到末尾
    src: '',
  };
  links.push(unc);
}

// ---------- 3. 分类移动 ----------
const rootIcons = links.filter(
  (x) => x.type === 'icon' && x.pageGroup === HOME && !x.pid && !defIds.has(x.id) && !defUrls.has(norm(x.url))
);
console.log('待移入未分类:', rootIcons.length);

// 未分类现有子项 sort 基数（保持已有子项在前）
let uncSort = links.filter((x) => x.pid === uncId).length;
for (const x of rootIcons) {
  x.pid = uncId;
  x.sort = uncSort++;
}

// ---------- 4. 首页根级 sort 重排（保持现有相对顺序，未分类文件夹放最后） ----------
const homeRoot = links.filter(
  (x) => x.pageGroup === HOME && !x.pid && x.type !== 'pageGroup'
);
// 组件（添加标签/书签管理等）保持原 sort 在最前
const comps = homeRoot.filter((x) => x.type === 'component');
const rest = homeRoot
  .filter((x) => x.type !== 'component' && x.id !== uncId)
  .sort((a, b) => (a.sort || 0) - (b.sort || 0));
const ordered = [...comps, ...rest, unc];
ordered.forEach((x, i) => (x.sort = i));
console.log('首页根级重排:', ordered.length, '条（组件', comps.length, '其余', rest.length, '+ 未分类 1）');

// ---------- 5. 校验 + 落盘 ----------
const ids = new Set(links.map((x) => x.id));
const orphans = links.filter((x) => x.pid && !ids.has(x.pid));
console.log('孤儿:', orphans.length);
const uncKids = links.filter((x) => x.pid === uncId);
console.log('未分类子项:', uncKids.length);
const remainRootIcons = links.filter((x) => x.type === 'icon' && x.pageGroup === HOME && !x.pid);
console.log('根级散站(默认):', remainRootIcons.length, remainRootIcons.map((x) => x.name).join(', '));

fs.writeFileSync(CUR, JSON.stringify(j, null, 2));
console.log('WROTE', CUR);
