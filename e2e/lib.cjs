// 分子引擎 Playwright 回归脚本公共辅助。
// 环境变量：
//   E2E_BASE        被测实例地址，默认 http://127.0.0.1:3011
//   E2E_USER        管理员用户名，默认 liuliu
//   E2E_PASS        管理员密码，默认 TestPass123!
//   E2E_OUT         截图与下载输出目录，默认 <repo>/test-results/e2e
//   E2E_BROWSER     浏览器可执行文件，默认 Windows Edge
//   E2E_PLAYWRIGHT  playwright-core 模块路径（可选；也可直接安装依赖后 require）
//   E2E_HEADLESS    设为 0 时显示窗口，默认 headless
const fs = require('fs');
const path = require('path');

const BASE = (process.env.E2E_BASE || 'http://127.0.0.1:3011').replace(/\/+$/, '');
const USER = process.env.E2E_USER || 'liuliu';
const PASS = process.env.E2E_PASS || 'TestPass123!';
const OUT = process.env.E2E_OUT || path.join(__dirname, '..', 'test-results', 'e2e');
const EDGE = process.env.E2E_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const UA = process.env.E2E_UA || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0';

function loadPlaywright() {
  const candidates = [
    process.env.E2E_PLAYWRIGHT,
    'playwright-core',
    'playwright',
    'D:/Users/79281/.workbuddy/binaries/node/workspace/node_modules/.playwright-core-CrcMpe2i',
  ].filter(Boolean);
  let lastErr;
  for (const c of candidates) {
    try {
      return require(c);
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error('找不到 playwright-core，请设置 E2E_PLAYWRIGHT 或在项目中安装 playwright-core。原始错误: ' + lastErr);
}

function ensureOut() {
  fs.mkdirSync(OUT, { recursive: true });
}

async function launch(opts = {}) {
  ensureOut();
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({
    executablePath: EDGE,
    headless: process.env.E2E_HEADLESS !== '0',
    args: ['--no-sandbox', '--no-proxy-server'],
  });
  const ctx = await browser.newContext({
    viewport: opts.viewport || { width: 1440, height: 1000 },
    acceptDownloads: opts.acceptDownloads !== false,
    // 必须是桌面 Edge UA，否则 BotDetector 会把请求当成爬虫返回 403 空响应。
    userAgent: UA,
  });
  const page = await ctx.newPage();
  const logs = [];
  page.on('pageerror', (e) => logs.push('pageerror: ' + e));
  page.on('console', (m) => {
    if (m.type() === 'error') logs.push('console: ' + m.text());
  });
  page.on('dialog', async (d) => {
    console.log('dialog:', d.message().slice(0, 120));
    await d.accept().catch(() => {});
  });
  return { browser, ctx, page, logs };
}

let failed = 0;
function check(cond, msg) {
  if (cond) {
    console.log('PASS:', msg);
  } else {
    failed += 1;
    console.log('FAIL:', msg);
  }
}

function finish(logs) {
  if (logs && logs.length) console.log('browser logs:', JSON.stringify(logs.slice(0, 20)));
  if (failed > 0) {
    console.error(`FAILED: ${failed} 项检查未通过`);
    process.exit(1);
  }
}

async function adminLogin(page, base = BASE) {
  await page.goto(base + '/admin/', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(800);
  if (await page.locator('input[placeholder="输入用户名"]').count()) {
    await page.fill('input[placeholder="输入用户名"]', USER);
    await page.fill('input[placeholder="输入密码"]', PASS);
    await page.click('button[type="submit"]');
    await page.waitForTimeout(1800);
  }
  await page.waitForSelector('button:has-text("备份")', { timeout: 30000 });
}

async function openAdminPage(page, label) {
  await page.getByRole('button', { name: label, exact: true }).click();
  await page.waitForTimeout(1200);
}

async function apiJson(page, url, init) {
  return page.evaluate(async ({ url, init }) => {
    const r = await fetch(url, { credentials: 'include', ...(init || {}) });
    let body = null;
    try { body = await r.json(); } catch (e) { body = await r.text(); }
    return { status: r.status, body };
  }, { url, init });
}

module.exports = { BASE, USER, PASS, OUT, loadPlaywright, launch, check, finish, adminLogin, openAdminPage, apiJson };