// 验证「后台删掉的站点不会因为 localStorage 覆盖残留而复活」
// 流程：注入一条指向已删站点的 customs 覆盖 → 刷新 → 断言页面上找不到它、
// 且 localStorage 里的这条残留已被清掉。
const path = require('path');
const root = 'D:/Users/79281/.workbuddy/binaries/node/workspace/node_modules';
const { chromium } = require(path.join(root, 'playwright'));
const EXE = 'D:/Users/79281/AppData/Local/ms-playwright/chromium-1208/chrome-win64/chrome.exe';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

const DEAD = {
  id: 'BC5D5FCD-62D8-4062-B12C-2C805A65828C',
  name: '火喵博客･日记本',
  url: 'https://joe.dorcandy.cn/',
  pageGroup: '233A57D8-B5CD-4EC8-8E97-8CC6934E5E22',
};

(async () => {
  const b = await chromium.launch({
    executablePath: EXE,
    args: [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--no-proxy-server',
      '--enable-unsafe-swiftshader',
      '--use-angle=swiftshader',
    ],
  });
  const p = await b.newPage({ viewport: { width: 1600, height: 900 }, userAgent: UA });
  const errs = [];
  p.on('console', (m) => {
    if (m.type() === 'error') errs.push(m.text());
  });
  p.on('pageerror', (e) => errs.push('PAGEERR ' + e.message));

  const url = process.env.NAV_URL || 'http://127.0.0.1:3017/nav';
  // 先打开一次拿到同源环境，再写 localStorage（模拟老用户本地残留）
  await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 40000 });
  await p.waitForTimeout(1500);

  await p.evaluate((dead) => {
    const raw = localStorage.getItem('nav_custom_icons');
    const cs = raw ? JSON.parse(raw) : {};
    // 老用户点过「移进文件夹/改名」后，服务端条目就会在 localStorage 留一条覆盖
    cs[dead.id] = { id: dead.id, name: dead.name, url: dead.url, type: 'icon', pageGroup: dead.pageGroup, custom: true };
    localStorage.setItem('nav_custom_icons', JSON.stringify(cs));
  }, DEAD);

  await p.reload({ waitUntil: 'domcontentloaded', timeout: 40000 });
  await p.waitForTimeout(9000);

  const out = await p.evaluate((dead) => {
    const body = document.body.innerText || '';
    const cs = JSON.parse(localStorage.getItem('nav_custom_icons') || '{}');
    const links = JSON.parse(localStorage.getItem('nav_links_snapshot') || '[]');
    return {
      nameOnPage: body.includes('火喵博客'),
      // 覆盖残留是否已被清除 / 打上 deleted
      residual: cs[dead.id] ? cs[dead.id] : null,
      customCount: Object.keys(cs).length,
      bodyLen: body.length,
      spinner: /加载中|loading/i.test(body.slice(0, 200)),
    };
  }, DEAD);

  await p.screenshot({ path: 'e2e/shots/nav_dead_relive_check.png' });
  console.log(JSON.stringify(out, null, 2));
  console.log('console errors:', errs.slice(0, 5).join(' | ') || 'none');
  await b.close();
})();
