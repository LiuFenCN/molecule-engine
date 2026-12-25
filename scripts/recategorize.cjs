/**
 * 全站数据重新分类（2026-09-08）
 *
 * 结构：页面（pageGroup，左侧一级） → 文件夹（iconGroup，二级） → 站点（icon）
 *      不嵌套；部分站点可作为根级散站单独存在（pid=null）。
 *
 * 用法：node scripts/recategorize.cjs [--dry]
 */
const fs = require('fs');
const path = require('path');

const DRY = process.argv.includes('--dry');
const ROOT = path.resolve(__dirname, '..');
const BASE = path.join(ROOT, 'public/navcathi/index/all.json');

// ---------- 页面定义（已有 ID 保留，新增用固定 UUID） ----------
const PAGES = {
  首页: '233A57D8-B5CD-4EC8-8E97-8CC6934E5E22',
  AI: '07CB687D-39A6-4774-9F15-ACD61E4D5CE0',
  软件: '845C3FA0-57F8-4157-A987-493165E3D7E4', // 原「工具」改名
  学习: 'F67FBE90-E841-4241-8144-8F39D5708005',
  设计: 'A1000001-0000-4000-8000-000000000001',
  CG: 'A1000002-0000-4000-8000-000000000002',
  开发: 'A1000003-0000-4000-8000-000000000003',
  影音: 'A1000004-0000-4000-8000-000000000004',
  游戏: 'A1000005-0000-4000-8000-000000000005',
  新媒体: 'A1000006-0000-4000-8000-000000000006',
};
const PAGE_ICON = {
  首页: '/navcathi/static/home.svg',
  AI: '/navcathi/static/computer.svg',
  软件: '/navcathi/static/work.svg',
  学习: '/navcathi/static/study.svg',
  设计: '/navcathi/static/study.svg',
  CG: '/navcathi/static/work.svg',
  开发: '/navcathi/static/work.svg',
  影音: '/navcathi/static/home.svg',
  游戏: '/navcathi/static/home.svg',
  新媒体: '/navcathi/static/work.svg',
};

// ---------- 现有文件夹 → 页面 ----------
const FOLDER_PAGE = {
  // 首页：高频日常
  常用工具: '首页', 装机: '首页', 音乐: '首页', 阅读: '首页', 稍后再看: '首页',
  // AI
  AI人工智能: 'AI', RAGFlow: 'AI', Ollama: 'AI', 人工智能: 'AI',
  // 设计
  搜索图片: '设计', 设计素材: '设计', 网页设计: '设计', 'web端菜单图标': '设计', 艺术分享: '设计',
  // CG
  搜索模型: 'CG', 动捕数据: 'CG', DAZ: 'CG', 软件: 'CG', 软件资源插件: 'CG', 专业软件官方文档: 'CG',
  // 开发
  网站搭建: '开发', 编程合集: '开发', unity: '开发', ue4: '开发', 游戏编辑器: '开发', 教程分享: '开发', 网站维护: '开发',
  // 影音
  视频: '影音', 看视频: '影音', 视频模板: '影音', 动漫: '影音', 漫画: '影音', 虚拟偶像: '影音', 下载: '影音',
  // 游戏
  游戏: '游戏', Game游戏: '游戏', MC我的世界: '游戏',
  // 软件
  硬件驱动: '软件', 驱动: '软件', 软件资源插件搜索: '软件', Linux下载: '软件',
  浏览器扩展: '软件', 云服务提供商: '软件', 'ASUS E-Service': '软件', 科学上网: '软件', 邮件: '软件', 卫星地图: '软件',
  // 学习
  搜书: '学习',
  // 新媒体
  新媒体工具: '新媒体', 自媒体发布: '新媒体', 自媒体发布平台: '新媒体', 站点收录: '新媒体', '六六的小站': '新媒体',
};

// ---------- 需要新建的文件夹 → 页面 ----------
const NEW_FOLDERS = [
  ['图标字体', '设计'], ['设计灵感', '设计'], ['配色工具', '设计'],
  ['设计工具', '设计'], ['服装参考', '设计'],
  ['影视下载', '影音'],
  ['生物医学', '学习'],
  ['在线小游戏', '游戏'],
];

// ---------- 「未分类」192 项归类规则（按顺序匹配 name + url） ----------
const UNCAT_RULES = [
  [/pixiv|名画|麦田艺术|wikiart|gallerix|博物馆|美术馆|艺术|USEUM|Ukiyo|文化图书馆|时光印记|posemaniacs/i, '设计', '艺术分享'],
  [/Lolita|汉服|和服|燕尾服|风衣|服装|哥特|废土|蒸汽朋克|中世纪|服饰/i, '设计', '服装参考'],
  [/font|icon|字体|IcoMoon|FindIcons|Iconfinder|Iconsfeed|Abstract Fonts|OnlineWebFonts|FONTS2U|Material|ion icons/i, '设计', '图标字体'],
  [/优设|Pinterest|UI中国|navnav|Site Inspire|SiteSee|Reeoo|FWA|Design Awards|Awwwards|Panda2|Niceties|Collect UI|nice design|设计中心|用户体验|ISUX|TGideas/i, '设计', '设计灵感'],
  [/色卡|色轮|colorhunt|grabient|webgradients|palettegenerator|色彩小偷|色敏|Dopely|cccolor|pppalette|palette|色/i, '设计', '配色工具'],
  [/懒人图库|tretars|优品PPT|papers|myphotopack|librestock|Freebie|贴图博物馆|texturelabs|素材/i, '设计', '搜索图片'],
  [/figma|svg|GIF|二维码|图片压缩|ProtoPie|file-converter|分割长图|显示器尺寸|设计尺寸|360文件夹|鬼畜虫子|图像编辑器/i, '设计', '设计工具'],
  [/影视|电影|动漫|番薯|Freeok|注视|Novipnoad|路漫漫|依依阁|savefrom|vidiget|downsub|Hdmoli|大米星球|Voflix|Libvio|Omim|KOYSO|奥德彪|MINI4K|N站|纪录片|弹幕|Y2mate|爱一帆|农民影视|555电影/i, '影音', '影视下载'],
  [/老游戏|DOS游戏|上游世界|游戏空间|SteamPY|贪吃蛇|星际乱战|在线开车|抽卡|风灵月影|云游戏|Gartic/i, '游戏', '在线小游戏'],
  [/光效模型|UnitySTR|Poly|Texture|Psdly|VFX|MetaHuman|newcger|lookae|九大妈|lexica|miku\./i, 'CG', '搜索模型'],
  [/Genecards|idrblab|Swisstarget|Pubchem|Venny|NIH|String|微生信|医学微视/i, '学习', '生物医学'],
  [/全历史|人格测试|终身教育|外译|示范文本|国家图书馆|工信部|政务服务/i, '学习', null],
  [/MSDN|Wordpress|Nullib|Vikinger|ue4_百度|TIOBE|想天工作台|Fedora/i, '开发', '编程合集'],
  [/emoji|思维导图|地图|环游世界|致美化|freeconvert|在线白板/i, '软件', '常用工具'],
  [/视频|音乐|听|FM|直播/i, '影音', null],
];

// ---------- 开始 ----------
const base = JSON.parse(fs.readFileSync(BASE, 'utf8'));
const items = base.data.link;
const before = items.length;

// 1) 页面条目：改名 + 新建
const pageByName = new Map();
for (const it of items) if (it.type === 'pageGroup') pageByName.set(it.name, it);
for (const [name, id] of Object.entries(PAGES)) {
  let p = pageByName.get(name);
  if (!p) {
    p = { name, id, type: 'pageGroup', src: PAGE_ICON[name] || '/navcathi/static/home.svg', sort: 0 };
    items.push(p);
    pageByName.set(name, p);
  }
  p.id = id; // 统一 ID（原「工具」改名「软件」，ID 沿用）
}
// 原「工具」页面若存在则改名
const oldTool = items.find((i) => i.type === 'pageGroup' && i.name === '工具');
if (oldTool) oldTool.name = '软件';
// 移除不在 PAGES 里的多余页面
for (let i = items.length - 1; i >= 0; i--) {
  const it = items[i];
  if (it.type === 'pageGroup' && !PAGES[it.name]) items.splice(i, 1);
}
// 页面 sort
Object.keys(PAGES).forEach((name, idx) => { pageByName.get(name).sort = idx; });

// 1.5) ★ 不嵌套：所有子文件夹（pid 非空的 iconGroup）提升为根级
let promoted = 0;
for (const it of items) {
  if (it.type === 'iconGroup' && it.pid) { it.pid = null; promoted++; }
}

// 2) 文件夹 → 页面
const folders = items.filter((i) => i.type === 'iconGroup');
const folderPageStat = {};
for (const f of folders) {
  const page = FOLDER_PAGE[f.name];
  if (page) {
    f.pageGroup = PAGES[page];
    folderPageStat[page] = (folderPageStat[page] || 0) + 1;
  }
}

// 2.1) ★ 子项 pageGroup 必须跟随父文件夹，否则文件夹搬走了、里面的站点还留在旧页面
const folderById = new Map(folders.map((f) => [f.id, f]));
for (const it of items) {
  if (!it.pid) continue;
  const parent = folderById.get(it.pid);
  if (parent && parent.pageGroup) it.pageGroup = parent.pageGroup;
}

// 3) 新建文件夹
const newFolderIds = new Map();
for (const [name, page] of NEW_FOLDERS) {
  if (folders.some((f) => f.name === name)) continue;
  const id = `FL-${page}-${name}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  items.push({
    name, id, type: 'iconGroup', src: '', sort: 999,
    pageGroup: PAGES[page], pid: null, size: '1x1',
  });
  newFolderIds.set(`${page}/${name}`, id);
}

// 4) 组件 → 首页
for (const it of items) if (it.type === 'component') it.pageGroup = PAGES['首页'];

// 5) 未分类 192 项归类
const uncat = items.find((i) => i.type === 'iconGroup' && i.name === '未分类');
let moved = 0; const remain = [];
if (uncat) {
  const children = items.filter((c) => c.pid === uncat.id);
  for (const c of children) {
    const text = `${c.name} ${c.url || ''}`;
    let hit = null;
    for (const [re, page, folder] of UNCAT_RULES) {
      if (re.test(text)) { hit = [page, folder]; break; }
    }
    if (!hit) { remain.push(c.name); continue; }
    const [page, folder] = hit;
    c.pageGroup = PAGES[page];
    if (folder) {
      let target = items.find((f) => f.type === 'iconGroup' && f.name === folder);
      if (!target) {
        const id = newFolderIds.get(`${page}/${folder}`);
        target = items.find((f) => f.id === id);
      }
      if (target) { c.pid = target.id; moved++; }
    } else {
      c.pid = null; moved++; // 作为该页面的根级散站
    }
  }
}

// 6) 各页面根级散站：AI/学习/工具 tab 原有散站归位
const AI_HINT = /chatgpt|gemini|claude|mistral|豆包|deepseek|文心|kimi|通义|cursor|天工|coze|trae|讯飞|元宝|vidu|ima|可灵|即梦|万相|魔音|智文|gamma|智谱|agi|提示词|liblib|老师帮|ai|gpt/i;
for (const it of items) {
  if (it.type !== 'icon' || it.pid) continue;
  if (it.pageGroup === PAGES['AI']) continue;
  if (AI_HINT.test(`${it.name} ${it.url || ''}`) && it.pageGroup === PAGES['首页']) {
    // 首页里像 AI 工具的散站 → AI 页面
    it.pageGroup = PAGES['AI'];
  }
}

// 6.5) 清理空文件夹（含新建但没匹配到内容的）
const emptyRemoved = [];
for (let i = items.length - 1; i >= 0; i--) {
  const it = items[i];
  if (it.type !== 'iconGroup') continue;
  if (items.some((c) => c.pid === it.id)) continue;
  emptyRemoved.push(it.name);
  items.splice(i, 1);
}

// 7) sort 重编（按 pageGroup 分组）
const byGroup = new Map();
for (const it of items) {
  const g = it.pageGroup || '__root__';
  if (!byGroup.has(g)) byGroup.set(g, []);
  byGroup.get(g).push(it);
}
for (const [, arr] of byGroup) {
  arr.sort((a, b) => (a.sort || 0) - (b.sort || 0));
  arr.forEach((it, idx) => { it.sort = idx; });
}

// ---------- 报告 ----------
console.log('条目数:', before, '→', items.length);
console.log('\n=== 各页面构成 ===');
const stat = [];
for (const [name, id] of Object.entries(PAGES)) {
  const inPage = items.filter((i) => i.pageGroup === id && i.type !== 'pageGroup');
  const fs2 = inPage.filter((i) => i.type === 'iconGroup');
  const loose = inPage.filter((i) => i.type === 'icon' && !i.pid);
  const comps = inPage.filter((i) => i.type === 'component');
  const kids = inPage.filter((i) => i.pid);
  stat.push({ name, 文件夹: fs2.length, 散站: loose.length, 组件: comps.length, 子项: kids.length, 合计: inPage.length });
}
console.table(stat);
console.log('未分类剩余:', remain.length, remain.length ? '→ ' + remain.slice(0, 20).join(', ') : '');
console.log('删除的空文件夹:', emptyRemoved.length, emptyRemoved.join(', ') || '无');
console.log('\n=== 各页面文件夹 ===');
for (const [name, id] of Object.entries(PAGES)) {
  const fs2 = items.filter((i) => i.type === 'iconGroup' && i.pageGroup === id).sort((a, b) => (a.sort || 0) - (b.sort || 0));
  if (!fs2.length) continue;
  console.log('  [' + name + '] ' + fs2.map((f) => f.name + '(' + items.filter((c) => c.pid === f.id).length + ')').join(' '));
}
console.log('已从未分类归位:', moved);
console.log('提升为根级的子文件夹:', promoted);

if (DRY) {
  console.log('\n(dry-run，未写入)');
} else {
  const bak = `${BASE}.bak_${Date.now()}`;
  fs.copyFileSync(BASE, bak);
  fs.writeFileSync(BASE, JSON.stringify(base));
  console.log('\n已写入，备份:', path.basename(bak));
}
