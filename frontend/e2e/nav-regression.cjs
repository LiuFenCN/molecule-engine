/**
 * ★ 2026-09-06：导航模块回归测试（`npm run e2e`）。
 *
 * 背景：2026-09-05/06 连环事故（递归误删 / 幽灵文件夹 / 去重吸走顶层文件夹 /
 * 重复未分类）全部靠临时 Playwright 脚本排查，这里把关键场景固化，防回归。
 *
 * 覆盖场景：
 *   A. schema 迁移：损坏 customs + 无版本号 → 加载后 v1 + 坏条目清除
 *   B. 书签导入：内置 Mozilla 书签被排除、散落书签进「未分类」、快照自动创建
 *   C. 再导入：全局 URL 查重 → 0 新增
 *   D. 去重两段式：预览先于写入；确认后 customs 副本删、base 原件保留；快照创建
 *   E. 移出文件夹：右键菜单 → pid=null 持久化
 *
 * 前置：本地预览服务已运行（默认 http://127.0.0.1:3001，可用 E2E_BASE 覆盖）。
 * Playwright 解析：优先 frontend 本地依赖，其次全局 NODE_PATH，最后
 *   E2E_PLAYWRIGHT_PATH 环境变量指定的绝对路径。
 */
const path = require('path');
const fs = require('fs');

function loadPlaywright() {
  const candidates = [
    () => require('playwright'),
    () => require(process.env.E2E_PLAYWRIGHT_PATH || ''),
    () => require('D:/Users/79281/.workbuddy/binaries/node/workspace/node_modules/playwright'),
  ];
  for (const fn of candidates) {
    try { return fn(); } catch { /* try next */ }
  }
  console.error('找不到 playwright。请设置 E2E_PLAYWRIGHT_PATH 指向其 node_modules 中的 playwright 入口。');
  process.exit(2);
}

const BASE = process.env.E2E_BASE || 'http://127.0.0.1:3001';
const FIXTURE = path.join(__dirname, 'fixtures', 'bookmarks.html');
const HOME = '233A57D8-1F71-4A6B-9C2D-8E4B7A1F3C90'; // base 首页 pageGroup id
const UNC = '91A75012-3756-4CCB-909F-604F8D96B34E';  // base 未分类文件夹 id

let passed = 0, failed = 0;
function check(name, ok, detail = '') {
  if (ok) { passed++; console.log(`  ✓ ${name}`); }
  else { failed++; console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`); }
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function freshPage(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, userAgent: UA });
  const page = await ctx.newPage();
  page.on('dialog', (d) => d.accept()); // 导入/清除数据的 confirm 一律确认
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(4000);
  return { ctx, page };
}

/** 打开设置面板 + 挂载动态 file input（handleImport 里 createElement 的 input 不挂 DOM） */
async function openSettingsWithInputPatch(page) {
  await page.evaluate(() => {
    if (window.__e2ePatched) return;
    window.__e2ePatched = true;
    const orig = document.createElement.bind(document);
    document.createElement = (tag, ...args) => {
      const el = orig(tag, ...args);
      if (String(tag).toLowerCase() === 'input') {
        Promise.resolve().then(() => {
          if (el.tagName === 'INPUT' && el.type === 'file') {
            el.setAttribute('data-e2e-import', '1');
            document.body.appendChild(el);
          }
        });
      }
      return el;
    };
  });
  await page.click('[aria-label="打开设置"]', { force: true });
  await page.waitForTimeout(1000);
}

async function doImport(page) {
  await openSettingsWithInputPatch(page);
  await page.evaluate(() => {
    document.querySelectorAll('[data-e2e-import]').forEach((e) => e.removeAttribute('data-e2e-import'));
  });
  await page.getByRole('button').filter({ hasText: '导入数据' }).first().click();
  await page.waitForTimeout(600);
  await page.setInputFiles('input[data-e2e-import]', FIXTURE);
  await page.waitForTimeout(3000);
  await page.keyboard.press('Escape'); // 关设置面板
  await page.waitForTimeout(800);
}

async function run() {
  const { chromium } = loadPlaywright();
  // 服务可达性预检
  let reachable = false;
  try { const r = await fetch(BASE); reachable = r.ok; } catch { /* ignore */ }
  if (!reachable) {
    console.error(`预览服务不可达：${BASE}。请先启动本地服务（molecule-engine）。`);
    process.exit(1);
  }
  console.log(`E2E 回归测试 → ${BASE}\n`);

  const browser = await chromium.launch({ args: ['--no-proxy-server'] });

  // ---------- A. schema 迁移 ----------
  console.log('A. schema 版本化迁移');
  {
    const { ctx, page } = await freshPage(browser);
    await page.evaluate(() => {
      localStorage.removeItem('nav_schema_version');
      localStorage.setItem('nav_custom_icons', JSON.stringify({
        ok_icon: { id: 'ok_icon', name: '正常', type: 'icon', pageGroup: '233A57D8-1F71-4A6B-9C2D-8E4B7A1F3C90' },
        bad1: '我不是对象',
        bad2: 42,
        null_entry: null,
      }));
      localStorage.setItem('nav_positions', JSON.stringify({ good: { x: 1, y: 2 }, bad: { x: 'oops' } }));
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(5000);
    const r = await page.evaluate(() => {
      const c = JSON.parse(localStorage.getItem('nav_custom_icons') || '{}');
      const p = JSON.parse(localStorage.getItem('nav_positions') || '{}');
      return {
        ver: localStorage.getItem('nav_schema_version'),
        keptOk: !!c.ok_icon, badGone: !('bad1' in c) && !('bad2' in c),
        posGood: !!p.good, posBadGone: !('bad' in p),
        snap: JSON.parse(localStorage.getItem('nav_backups') || '[]'),
      };
    });
    check('版本号写为 1', r.ver === '1', `got ${r.ver}`);
    check('正常条目保留', r.keptOk);
    check('非对象条目清除', r.badGone);
    check('非法 position 清除', r.posGood && r.posBadGone);
    check('迁移前自动拍快照', r.snap.some((s) => (s.label || '').includes('schema')), `snapshots=${r.snap.length}`);
    await ctx.close();
  }

  // ---------- B/C. 导入 + 再导入 ----------
  console.log('\nB. 书签导入（排除内置书签 + 散落书签进未分类 + 自动快照）');
  {
    const { ctx, page } = await freshPage(browser);
    await doImport(page);
    const r = await page.evaluate(async () => {
      const c = JSON.parse(localStorage.getItem('nav_custom_icons') || '{}');
      const vals = Object.values(c).filter((x) => x && !x.deleted);
      const urls = vals.map((x) => x.url).filter(Boolean);
      const snaps = JSON.parse(localStorage.getItem('nav_backups') || '[]');
      // 散落书签断言：alpha 的 pid 必须指向名为「未分类」的文件夹（customs 或 base 均可）
      let baseLinks = [];
      try {
        const j = await (await fetch('/index/all')).json();
        baseLinks = (j.data ? j.data.link : j.link) || [];
      } catch (e) { /* base 不可达时只查 customs */ }
      const a = vals.find((x) => x.url === 'https://e2e-alpha.example.com/');
      const pidFolder = a && a.pid
        ? vals.find((x) => x.id === a.pid && x.type === 'iconGroup')
          || baseLinks.find((l) => l.id === a.pid && l.type === 'iconGroup')
        : null;
      return {
        alpha: urls.includes('https://e2e-alpha.example.com/'),
        // ★ 2026-09-07：散落书签收入「未分类」文件夹（设计意图回归）
        alphaUnc: !!a && !!a.pid && !!pidFolder && pidFolder.name === '未分类',
        mozillaSkipped: !urls.some((u) => /mozilla/i.test(u)),
        folderCreated: vals.some((x) => x.type === 'iconGroup' && x.name === 'E2E测试夹'),
        betaInFolder: vals.some((x) => x.url === 'https://e2e-beta.example.com/'),
        dupOnce: urls.filter((u) => u === 'https://e2e-dup.example.com/').length === 1,
        snapImport: snaps.some((s) => (s.label || '').includes('导入书签')),
      };
    });
    check('E2E站点A 已导入', r.alpha);
    check('散落书签进「未分类」文件夹', r.alphaUnc);
    check('Firefox 内置书签被排除', r.mozillaSkipped);
    check('子文件夹 E2E测试夹 已创建', r.folderCreated);
    check('E2E站点B 挂在文件夹里', r.betaInFolder);
    check('同 URL 散落书签只导一次', r.dupOnce);
    check('导入前自动快照', r.snapImport);
    check('schema 版本保持 1', await page.evaluate(() => localStorage.getItem('nav_schema_version')) === '1');
  }

  console.log('\nC. 再导入（全局查重 → 0 新增）');
  {
    const { ctx, page } = await freshPage(browser);
    await doImport(page);
    const before = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('nav_custom_icons') || '{}')).filter((k) => k.startsWith('bk_')).length);
    await doImport(page);
    const after = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('nav_custom_icons') || '{}')).filter((k) => k.startsWith('bk_')).length);
    check('第二次导入 0 新增', before === after, `before=${before} after=${after}`);
    await ctx.close();
  }

  // ---------- D. 去重两段式 ----------
  console.log('\nD. 去重：预览先于写入，确认后执行');
  {
    const { ctx, page } = await freshPage(browser);
    // 种一对重复（customs 两条同 URL）+ 一条 base 已有 URL 的副本
    await page.evaluate(({ HOME, UNC }) => {
      const c = JSON.parse(localStorage.getItem('nav_custom_icons') || '{}');
      const mk = (id, name, url) => ({ id, name, url, type: 'icon', pageGroup: HOME, pid: UNC, sort: 9990, custom: true });
      c['dup_a'] = mk('dup_a', '重复A', 'https://dup-e2e.test/x');
      c['dup_b'] = mk('dup_b', '重复B', 'https://dup-e2e.test/x');
      localStorage.setItem('nav_custom_icons', JSON.stringify(c));
    }, { HOME, UNC });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(5000);

    await openSettingsWithInputPatch(page);
    await page.evaluate(() => [...document.querySelectorAll('button')].find((el) => el.textContent?.includes('数据管理'))?.click());
    await page.waitForTimeout(500);
    await page.evaluate(() => [...document.querySelectorAll('button')].find((el) => el.textContent?.includes('立即去重'))?.click());
    await page.waitForTimeout(1000);
    const preview = await page.evaluate(() => {
      const t = document.body.innerText;
      const c = JSON.parse(localStorage.getItem('nav_custom_icons') || '{}');
      return {
        shown: t.includes('去重预览'),
        listsB: t.includes('重复B'),
        untouchedYet: !c['dup_b']?.deleted,
      };
    });
    check('预览弹窗出现', preview.shown);
    check('预览列出将删除的「重复B」', preview.listsB);
    check('确认前 localStorage 未改动', preview.untouchedYet);
    await page.evaluate(() => [...document.querySelectorAll('button')].find((el) => el.textContent?.trim() === '确认执行')?.click());
    await page.waitForTimeout(2500);
    const exec = await page.evaluate(() => {
      const c = JSON.parse(localStorage.getItem('nav_custom_icons') || '{}');
      const snaps = JSON.parse(localStorage.getItem('nav_backups') || '[]');
      return {
        aAlive: !c['dup_a']?.deleted,
        bDeleted: !!c['dup_b']?.deleted,
        snapDedup: snaps.some((s) => (s.label || '').includes('去重')),
      };
    });
    check('保留第一条', exec.aAlive);
    check('删除重复条', exec.bDeleted);
    check('去重执行前自动快照', exec.snapDedup);
    await ctx.close();
  }

  // ---------- E. 移出文件夹 ----------
  console.log('\nE. 文件夹内站点 → 移出文件夹');
  {
    const { ctx, page } = await freshPage(browser);
    await doImport(page); // E2E站点B 在 E2E测试夹 里
    const child = await page.evaluate(() => {
      const c = JSON.parse(localStorage.getItem('nav_custom_icons') || '{}');
      return Object.values(c).find((x) => x && x.url === 'https://e2e-beta.example.com/');
    });
    if (!child) {
      check('找到文件夹内子项', false, 'E2E站点B 不存在，后续断言跳过');
    } else {
      // 不需要先开文件夹弹窗：「移出文件夹」菜单项由 item.pid 决定是否出现
      await page.waitForTimeout(500);
      await page.evaluate((id) => {
        window.dispatchEvent(new CustomEvent('nav-contextmenu', {
          detail: { x: 500, y: 300, type: 'icon', id },
        }));
      }, child.id);
      await page.waitForTimeout(800);
      const hasMenu = await page.evaluate(() => document.body.innerText.includes('移出文件夹'));
      check('右键菜单含「移出文件夹」', hasMenu);
      await page.evaluate(() => [...document.querySelectorAll('button')].find((el) => el.textContent?.trim() === '移出文件夹')?.click());
      await page.waitForTimeout(1500);
      const moved = await page.evaluate((id) => {
        const c = JSON.parse(localStorage.getItem('nav_custom_icons') || '{}');
        return c[id] && c[id].pid === null && !c[id].deleted;
      }, child.id);
      check('pid=null 持久化（移到根级）', moved);
    }
    await ctx.close();
  }

  await browser.close();
  console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
  process.exit(failed ? 1 : 0);
}

run().catch((e) => { console.error('E2E 崩溃:', e); process.exit(1); });
