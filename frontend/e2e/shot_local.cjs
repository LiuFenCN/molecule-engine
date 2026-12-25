// 验证「直接用 IP 打开本地预览」是否能触发星系首页（Host=127.0.0.1）。
// 用法：node e2e/shot_local.cjs [输出名] [等待ms] [宽] [高]
const path = require('path');
const fs = require('fs');
const root = 'D:/Users/79281/.workbuddy/binaries/node/workspace/node_modules';
const { chromium } = require(path.join(root, 'playwright'));
const EXE = 'D:/Users/79281/AppData/Local/ms-playwright/chromium-1208/chrome-win64/chrome.exe';
const OUT_DIR = path.join(__dirname, 'shots');
const out = process.argv[2] || 'home_local.png';
const waitMs = Number(process.argv[3] || 10000);
const W = Number(process.argv[4] || 1440);
const H = Number(process.argv[5] || 810);
(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const browser = await chromium.launch({
    executablePath: EXE,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--no-proxy-server',
      '--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  });
  const page = await browser.newPage({
    viewport: { width: W, height: H },
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  });
  const logs = [];
  page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
  await page.goto(`http://127.0.0.1:3017/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  // 等真实角色 GLB 绑定完成（window.__galaxyCharReady），最多 40s；超时也不报错，截当前帧
  let charReady = false;
  try {
    await page.waitForFunction(() => window.__galaxyCharReady === true, { timeout: 40000 });
    charReady = true;
  } catch (_) {}
  await page.waitForTimeout(1500); // 多等几帧确保渲染稳定
  console.log('charReady (GLB 已绑定):', charReady);
  const info = await page.evaluate(() => {
    const canvas = document.querySelector('canvas.gx-canvas');
    return {
      url: location.href,
      host: location.hostname,
      hasGalaxyCanvas: !!canvas,
      canvasSize: canvas ? `${canvas.width}x${canvas.height}` : '-',
      hasGxSkin: document.documentElement.classList.contains('gx-skin'),
      heroText: document.querySelector('.gx-hero-title')?.textContent || '(无星系标题→走的不是星系分支)',
      title: document.title,
    };
  });
  await page.screenshot({ path: path.join(OUT_DIR, out), type: 'png' });
  await browser.close();
  console.log(JSON.stringify(info, null, 2));
  if (logs.length) console.log('--- console ---\n' + logs.slice(0, 10).join('\n'));
})();
