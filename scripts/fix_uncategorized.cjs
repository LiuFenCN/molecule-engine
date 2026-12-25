// Fix: 移除 "未分类" 文件夹，把它的 13 个子项提升到首页根级。
// 用户原意：全站重新分类后不应该还留有 "未分类" 兜底容器。
// 这些子项已经在 pageGroup=首页 里，只是被套在 未分类 文件夹下。
// 最安全做法：保留它们的 pageGroup=首页，pid 清空（不嵌套），然后删空文件夹。
// 如果用户后续想把某些项分到其他页面，再手动调。

const fs = require('node:fs');
const path = require('node:path');

const ALL = path.join(__dirname, '..', 'public', 'navcathi', 'index', 'all.json');
const raw = fs.readFileSync(ALL, 'utf8');
const j = JSON.parse(raw);
const d = j.data;
const links = d.link || [];
const UNC_ID = 'UNC-BASE-3H2KXH0X';

// 备份
const ts = new Date().toISOString().replace(/[-:T.]/g, '').slice(0, 15);
const bak = ALL + '.bak_' + ts;
fs.writeFileSync(bak, raw);
console.log('备份:', bak);

const unc = links.find(l => l.id === UNC_ID);
if (!unc) { console.log('未分类 folder 不存在，无需处理'); process.exit(0); }
console.log('找到 未分类 folder:', unc.name, 'sort=' + unc.sort, 'pageGroup=' + unc.pageGroup);

const children = links.filter(l => l.pid === UNC_ID);
console.log('子项数量:', children.length);

// 提升子项：pid 清空，pageGroup 保持（已经是首页），sort 不变
children.forEach(c => {
  c.pid = null;
});
console.log('已把', children.length, '个子项的 pid 置 null（提升到首页根级）');

// 删除未分类 folder
const idx = links.indexOf(unc);
links.splice(idx, 1);
console.log('已删除 未分类 folder');

// 重新按 sort 排序每个 pageGroup 内的根级项（保险）
// 根级项 = pageGroup 匹配且 pid 为空/null
const pages = links.filter(l => l.type === 'pageGroup');
pages.forEach(pg => {
  const rootItems = links.filter(l => l.pageGroup === pg.id && !l.pid);
  rootItems.sort((a, b) => (a.sort || 0) - (b.sort || 0));
  rootItems.forEach((it, i) => { it.sort = i; });
});
console.log('已重排各页面根级项 sort');

fs.writeFileSync(ALL, JSON.stringify(j, null, 2));
console.log('保存:', ALL);

// 验证
const j2 = JSON.parse(fs.readFileSync(ALL, 'utf8'));
const unc2 = j2.data.link.find(l => l.id === UNC_ID);
const orphans = j2.data.link.filter(l => l.pid === UNC_ID);
console.log('\n验证:');
console.log('  未分类 folder 存在?', !!unc2);
console.log('  仍 pid=UNC_ID 的孤儿?', orphans.length);
const promoted = children.map(c => j2.data.link.find(l => l.id === c.id));
const stillNested = promoted.filter(c => c && c.pid);
console.log('  子项仍有 pid 的?', stillNested.length);
console.log('完成。');
