/**
 * 彻底重建 base 首页数据 — 以 firefox.html 为唯一事实源。
 *
 * 背景（2026-09-07）：
 * - base all.json 被历史实验性导入污染：首页根级 ~55 个站点 sort 全 0、
 *   文件夹 sort 断裂散布（0-56 有洞），导致站点被挤散、用户"只看到文件夹"。
 * - UI 重新导入永远无效：全部 URL 已存在 → 跳过。
 *
 * 规则：
 * 1. Firefox 顶层容器 Mozilla Firefox / Firefox Nightly 资源 连子树跳过；
 *    place: 开头的智能书签跳过。
 * 2. 「书签工具栏」容器（导出里有两份，合并）的直接子级 = 首页根级：
 *    散落 <A> → 根级站点；<H3> → 根级文件夹（嵌套结构保留）。
 * 3. 条目复用：按 URL（站点）/ 名称（文件夹）匹配现有 首页 条目，原 id/src 保留；
 *    站点在首页其他文件夹里的 → 移出（Firefox 说是根级就是根级）；
 *    站点在 AI/工具/学习 页的 → 跳过（不跨页移动、不重复建）。
 * 4. 文件夹子级按 Firefox 子树重建 + 现有子项中 Firefox 没有的【保留追加】（不丢数据）。
 * 5. base 原生默认分类（音乐/视频/装机 等，Firefox 里没有）保留，排在组件之后、
 *    Firefox 内容之前。
 * 6. 首页根级 Firefox 排序 = 组件 → base 默认分类 → Firefox 导出顺序（站点/文件夹交错）。
 *    sort 全部重编为连续整数。
 * 7. AI/工具/学习 页与全部 component/pageGroup 不动。
 * 8. 落盘前自动备份；落盘后校验（无根级重复 URL、无孤儿）。
 */
const fs = require('fs');
const path = require('path');

const BASE_JSON = 'F:/work/web/blogyinqin/public/navcathi/index/all.json';
const FIREFOX_HTML = 'D:/Users/79281/Downloads/firefox.html';
const HOME = '233A57D8-B5CD-4EC8-8E97-8CC6934E5E22';
const SKIP_ROOTS = new Set(['Mozilla Firefox', 'Firefox Nightly 资源']);
const BASE_DEFAULT_FOLDERS = ['音乐', '视频', '动漫', '阅读', '下载', '漫画', '游戏', '常用工具', '装机'];

// ---------- 1. 解析 Firefox 书签 ----------
function parseFirefox(html) {
  // 逐行状态机：depth 跟踪 DL 嵌套，栈顶 = 当前容器
  const lines = html.split(/\r?\n/);
  // 树节点：{type:'folder', name, children} | {type:'site', name, url}
  const rootForest = []; // 顶层容器数组
  let stack = [];        // 当前打开的文件夹节点栈
  const curChildren = () => (stack.length ? stack[stack.length - 1].children : rootForest);
  for (const raw of lines) {
    const line = raw.trim();
    const h3 = line.match(/<H3[^>]*>([^<]+)<\/H3>/i);
    const a = line.match(/<A HREF="([^"]+)"[^>]*>([^<]*)<\/A>/i);
    if (h3) {
      const node = { type: 'folder', name: h3[1], children: [] };
      curChildren().push(node);
      // H3 与其 <DL> 之间可能同 行；先占栈，遇到 DL 开时再压？简化：H3 后下一个 DL 开才是其子级。
      // Firefox 导出格式固定为 <H3>…</H3>\n<DL><p>，我们在 DL 开时压栈一次。
      // → 用 pending 标记。
      stack.push(node); // H3 后必跟 DL（Netscape 格式），直接压栈，DL 开行忽略
      continue;
    }
    if (a) {
      const url = a[1];
      if (url.startsWith('place:')) continue;
      curChildren().push({ type: 'site', name: a[2].trim(), url: url.trim() });
      continue;
    }
    if (/<DL><p>/i.test(line)) continue; // 已随 H3 压栈
    if (/<\/DL>/i.test(line)) stack.pop();
  }
  return rootForest;
}

// 收集「书签工具栏」内容（合并两份），跳过 SKIP_ROOTS 子树
function collectToolbarContent(forest) {
  const out = [];
  for (const node of forest) {
    if (node.type !== 'folder') continue;
    if (SKIP_ROOTS.has(node.name)) continue;
    if (node.name === '书签工具栏') {
      out.push(...node.children);
    } else {
      // 顶层其他容器（理论上没有）——保守跳过
    }
  }
  return out;
}

// ---------- 2. 载入 base ----------
const j = JSON.parse(fs.readFileSync(BASE_JSON, 'utf8'));
const links = j.data.link;
const backup = BASE_JSON.replace(/\.json$/, `.bak_${Date.now()}`);
fs.writeFileSync(backup, JSON.stringify(j, null, 2));
console.log('已备份 →', backup);

const homeEntries = links.filter((x) => x.pageGroup === HOME);
const components = homeEntries.filter((x) => x.type === 'component');
const pageGroups = links.filter((x) => x.type === 'pageGroup');

// 现有首页索引
const byUrlHome = new Map(); // url -> entry（首页内）
for (const x of homeEntries) {
  if (x.type === 'icon' && x.url && !x.url.startsWith('tab:')) {
    if (!byUrlHome.has(x.url)) byUrlHome.set(x.url, x);
  }
}
// 其他页（AI/工具/学习）的 URL 集合 —— 跨页不移动、不重复
const otherPgUrls = new Set();
for (const x of links) {
  if (x.pageGroup !== HOME && x.type === 'icon' && x.url) otherPgUrls.add(x.url);
}

// Firefox 站点 URL → 是否出现（含文件夹内，用于去重统计）
const ffUrlsAll = new Set();

// ---------- 3. 重建 ----------
// ★ 导出里「书签工具栏」有两份，先做同级去重：同名文件夹合并（递归）、同 URL 站点保留首个
function dedupeSiblings(items) {
  const folderByName = new Map();
  const sites = [];
  const seenUrls = new Set();
  for (const it of items) {
    if (it.type === 'folder') {
      if (!folderByName.has(it.name)) {
        folderByName.set(it.name, it);
      }
      // 同名文件夹的子级全部并进来（后面统一去重）
      folderByName.get(it.name).children.push(...it.children);
    } else {
      if (seenUrls.has(it.url)) continue;
      seenUrls.add(it.url);
      sites.push(it);
    }
  }
  const folders = [...folderByName.values()].map((f) => ({ ...f, children: dedupeSiblings(f.children) }));
  return [...sites, ...folders];
}

const usedEntries = new Set(); // 已被新结构占用的 entry id
const placedUrls = new Set();  // 新首页里已放的 URL（全局去重）

// 3.1 组件按原 sort 排
const sortedComponents = [...components].sort((a, b) => (a.sort || 0) - (b.sort || 0));
sortedComponents.forEach((c) => usedEntries.add(c.id));

// 3.2 base 默认分类文件夹
const defaultFolders = BASE_DEFAULT_FOLDERS
  .map((n) => homeEntries.find((x) => x.type === 'iconGroup' && x.name === n && !x.pid))
  .filter(Boolean);
defaultFolders.forEach((f) => usedEntries.add(f.id));
// 默认文件夹的子项标记为已用（它们留在原文件夹）
for (const f of defaultFolders) {
  for (const c of links.filter((l) => l.pid === f.id)) usedEntries.add(c.id);
}

// 3.3 Firefox 内容（同级去重后）
const ffContent = dedupeSiblings(collectToolbarContent(parseFirefox(fs.readFileSync(FIREFOX_HTML, 'utf8'))));
console.log('Firefox 书签工具栏内容:', ffContent.length, '个顶层项');
const ffFolders = ffContent.filter((x) => x.type === 'folder');
const ffSites = ffContent.filter((x) => x.type === 'site');
console.log('  文件夹', ffFolders.length, '| 散落站点', ffSites.length);

// 统计 FF 全部 URL（含嵌套）——用于「现有子项保留」判断
function collectUrls(node, set) {
  if (node.type === 'site') set.add(node.url);
  else for (const c of node.children) collectUrls(c, set);
}
for (const f of ffFolders) collectUrls(f, ffUrlsAll);
for (const s of ffSites) ffUrlsAll.add(s.url);

const newRoot = []; // 有序根级条目
const report = { movedToRoot: 0, skippedOtherPg: 0, skippedDup: 0, created: 0, folderReused: 0, folderCreated: 0 };

function placeSite(site) {
  if (placedUrls.has(site.url)) { report.skippedDup++; return; }
  if (otherPgUrls.has(site.url)) { report.skippedOtherPg++; return; }
  let entry = byUrlHome.get(site.url);
  if (!entry) {
    entry = {
      id: cryptoRandomId(), name: site.name || site.url, type: 'icon', src: '',
      url: site.url, sort: -1, pageGroup: HOME, pid: null,
    };
    links.push(entry);
    byUrlHome.set(site.url, entry);
    report.created++;
  } else if (usedEntries.has(entry.id)) {
    report.skippedDup++; return;
  }
  entry.pid = null;
  entry.pageGroup = HOME;
  usedEntries.add(entry.id);
  placedUrls.add(site.url);
  newRoot.push(entry);
  report.movedToRoot++;
}

function placeFolder(ffFolder, parentEntry) {
  // 找可复用的现有文件夹：根级同名（仅顶层用名称匹配）；嵌套用 父id+名称
  const existing = links.find((x) =>
    x.type === 'iconGroup' && x.name === ffFolder.name && x.pageGroup === HOME &&
    (parentEntry ? x.pid === parentEntry.id : !x.pid) && !usedEntries.has(x.id)
  );
  let entry = existing;
  if (entry) {
    if (!parentEntry) report.folderReused++;
  } else {
    entry = {
      id: cryptoRandomId(), name: ffFolder.name, type: 'iconGroup', src: '',
      sort: -1, pageGroup: HOME,
      ...(parentEntry ? { pid: parentEntry.id } : {}),
    };
    links.push(entry);
    if (!parentEntry) report.folderCreated++;
  }
  usedEntries.add(entry.id);

  // 子级：Firefox 子树重建 + 现有子项中 FF 没有的保留追加
  const childNewRootUrls = new Set();
  const orderedChildren = [];
  for (const child of ffFolder.children) {
    if (child.type === 'folder') {
      placeFolder(child, entry); // 嵌套：递归（其 entry.pid 已设）
      // 嵌套文件夹不进 orderedChildren 排序逻辑（下面统一按 links 重排时处理不了嵌套顺序，嵌套子级 sort 独立编）
    } else {
      if (childUrlsPlaced(entry, child, childNewRootUrls)) continue;
      const e = resolveChildSite(entry, child);
      if (e) { orderedChildren.push(e); childNewRootUrls.add(child.url); }
    }
  }
  // FF 没有的现有子项保留追加（防丢数据）
  const ffChildUrls = new Set(ffFolder.children.filter((c) => c.type === 'site').map((c) => c.url));
  for (const l of links) {
    if (l.pid !== entry.id || usedEntries.has(l.id)) continue;
    if (l.type !== 'icon' || !l.url || ffChildUrls.has(l.url)) continue;
    orderedChildren.push(l);
    usedEntries.add(l.id);
  }
  // 嵌套文件夹子级 sort：按 FF 顺序统一编（嵌套文件夹自己也排进去）
  const nestedFolderIds = ffFolder.children.filter((c) => c.type === 'folder')
    .map((c) => links.find((x) => x.type === 'iconGroup' && x.name === c.name && x.pid === entry.id))
    .filter(Boolean);
  const finalChildren = [...orderedChildren, ...nestedFolderIds];
  finalChildren.forEach((c, i) => { c.sort = i; });
  return entry;
}

// 子站点放置（文件夹内）：URL 去重（同文件夹内）、复用条目
function childUrlsPlaced(folderEntry, site, placedSet) {
  return placedSet.has(site.url) || otherPgUrls.has(site.url) && !byUrlHome.has(site.url);
}
function resolveChildSite(folderEntry, site) {
  if (otherPgUrls.has(site.url)) {
    // 其他页已有同 URL：若首页内没有另一份则跳过（不跨页搬）
    const inHome = byUrlHome.get(site.url);
    if (!inHome) return null;
    if (usedEntries.has(inHome.id)) return null;
    inHome.pid = folderEntry.id; inHome.pageGroup = HOME;
    usedEntries.add(inHome.id);
    return inHome;
  }
  let e = byUrlHome.get(site.url);
  if (!e) {
    e = { id: cryptoRandomId(), name: site.name || site.url, type: 'icon', src: '', url: site.url, sort: -1, pageGroup: HOME, pid: folderEntry.id };
    links.push(e); byUrlHome.set(site.url, e);
    report.created++;
  } else {
    if (usedEntries.has(e.id)) return null;
    e.pid = folderEntry.id; e.pageGroup = HOME;
  }
  usedEntries.add(e.id);
  return e;
}

// 3.4 按导出顺序放根级：站点/文件夹交错
for (const item of ffContent) {
  if (item.type === 'site') placeSite(item);
  else {
    const e = placeFolder(item, null);
    if (!newRoot.includes(e)) newRoot.push(e);
  }
}

// 3.5 首页根级落单者：FF 没有的现有根级站点（排除 tab: 特殊项与已用）追加到尾部
const specialRoot = [];
for (const l of homeEntries) {
  if (l.type !== 'icon' || usedEntries.has(l.id)) continue;
  if (l.pid) continue;
  if ((l.url || '').startsWith('tab:')) { specialRoot.push(l); usedEntries.add(l.id); continue; }
  // 旧垃圾根级站点：保留追加（数据安全），排在最后
  newRoot.push(l);
  usedEntries.add(l.id);
}
// FF 没有的根级文件夹（非 base 默认、非 FF）——理论上没有，兜底追加
for (const l of homeEntries) {
  if (l.type !== 'iconGroup' || usedEntries.has(l.id) || l.pid) continue;
  newRoot.push(l);
  usedEntries.add(l.id);
}

// 3.6 重组根级 sort：组件 → 书签管理/添加标签等特殊 → base 默认文件夹 → FF 内容 → 落单者
const finalRoot = [
  ...sortedComponents,
  ...specialRoot,
  ...defaultFolders,
  ...newRoot,
];
finalRoot.forEach((e, i) => { e.sort = i; });

// 3.7 根级条目 pageGroup/pid 兜底
for (const e of finalRoot) {
  e.pageGroup = HOME;
  if (e.type === 'icon') e.pid = null;
  else if (e.type === 'iconGroup' && !('pid' in e && e.pid)) { /* 默认文件夹无 pid 字段，保持 */ }
}

// 3.8 孤儿清理：pid 指向不存在条目的 → 上提根级尾部
const allIds = new Set(links.map((x) => x.id));
let orphans = 0;
for (const l of links) {
  if (l.type === 'icon' && l.pid && !allIds.has(l.pid)) {
    l.pid = null; l.pageGroup = HOME; orphans++;
    finalRoot.push(l);
  }
}
finalRoot.forEach((e, i) => { if (e.type !== 'component') e.sort = Math.max(e.sort, 0); });
// 重新统一编 sort（组件已在前面编过，这里再整体确保连续）
finalRoot.forEach((e, i) => { e.sort = i; });

// ---------- 4. 校验 ----------
const rootUrlsFinal = finalRoot.filter((x) => x.type === 'icon' && x.url && !x.url.startsWith('tab:')).map((x) => x.url);
const dupRoot = rootUrlsFinal.filter((u, i) => rootUrlsFinal.indexOf(u) !== i);
const homeRootFinal = links.filter((x) => x.pageGroup === HOME && !x.pid && x.type !== 'pageGroup');
console.log('\n=== 重建报告 ===');
console.log(JSON.stringify(report, null, 2));
console.log('首页根级总数:', finalRoot.length,
  '| 组件', sortedComponents.length,
  '| 特殊', specialRoot.length,
  '| 默认夹', defaultFolders.length,
  '| FF+落单', newRoot.length);
console.log('根级站点', homeRootFinal.filter((x) => x.type === 'icon').length,
  '| 根级文件夹', homeRootFinal.filter((x) => x.type === 'iconGroup').length);
console.log('根级重复 URL:', dupRoot.length ? dupRoot.slice(0, 5) : '无');
console.log('孤儿上提:', orphans);
if (dupRoot.length) {
  console.error('存在重复 URL，中止落盘');
  process.exit(1);
}

// ---------- 5. 落盘 ----------
fs.writeFileSync(BASE_JSON, JSON.stringify(j, null, 2));
console.log('\n已写回', BASE_JSON);
console.log('首页根级前 30 项预览:');
finalRoot.slice(0, 30).forEach((e, i) => console.log(` [${e.sort}] ${e.type === 'iconGroup' ? '夹' : e.type === 'component' ? '件' : '站'} ${e.name}`));

function cryptoRandomId() {
  const h = '0123456789ABCDEF';
  let s = '';
  for (let i = 0; i < 8; i++) s += h[Math.floor(Math.random() * 16)];
  return (s + '-1F71-4A6B-9C2D-' + s.split('').reverse().join('') + s.slice(0, 4)).toUpperCase();
}
