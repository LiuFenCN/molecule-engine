// 首次部署页 /setup 导入回归（需指向一个尚未初始化 setup_completed=false 的实例）：
// 选择归档 → 自动调用 /api/setup/preview 并显示站点/冲突/可导入结论 → 预览通过后才可点击导入 →
// 导入成功显示站点数据已导入/整实例快照已恢复 → 点击「立即重启引擎」→ 落到站点首页。
// 用法：
//   E2E_BASE=http://127.0.0.1:3014 E2E_ARCHIVE=D:/bt/e2e/forum-site.zip node e2e/setup-import.cjs
//   E2E_EXPECT_KIND=instance|site 可断言归档类型。
const fs = require('fs');
const path = require('path');
const { launch, check, finish, OUT } = require('./lib.cjs');

const BASE = (process.env.E2E_BASE || 'http://127.0.0.1:3011').replace(/\/+$/, '');
const ARCHIVE = process.env.E2E_ARCHIVE || process.argv[2];

(async () => {
  if (!ARCHIVE || !fs.existsSync(ARCHIVE)) {
    console.error('缺少 E2E_ARCHIVE（或命令行参数）指向要导入的 .zip 归档');
    process.exit(1);
  }
  const { browser, page, logs } = await launch({ viewport: { width: 1280, height: 1000 } });
  const r = await page.goto(BASE + '/setup', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(1000);
  check(r && r.status() === 200, '打开 /setup 页面');
  const status = await page.evaluate(async () => (await (await fetch('/api/setup/status')).json()));
  check(status.needs_setup === true && !status.setup_completed, '实例处于未初始化状态');

  await page.locator('#import-panel summary').click();
  const previewP = page.waitForResponse((res) => res.url().includes('/api/setup/preview'), { timeout: 60000 });
  await page.locator('#import-file').setInputFiles(ARCHIVE);
  const previewResp = await previewP;
  const previewJson = await previewResp.json().catch(() => ({}));
  const pv = previewJson?.data || {};
  check(previewResp.status() === 200 && previewJson.success === true, '选择文件后自动完成 /api/setup/preview');
  check(pv.kind === 'instance' || pv.kind === 'site', `预览识别归档类型：${pv.kind}`);
  if (process.env.E2E_EXPECT_KIND) {
    check(pv.kind === process.env.E2E_EXPECT_KIND, `归档类型符合预期 ${process.env.E2E_EXPECT_KIND}`);
  }
  await page.waitForTimeout(500);
  const previewText = await page.locator('#import-preview').innerText().catch(() => '');
  check(previewText.includes('预览通过：可以导入'), '页面展示预览通过结论');
  check((await page.locator('.import-preview-site').count()) === (pv.sites || []).length, '页面列出归档内站点');
  await page.screenshot({ path: path.join(OUT, 'setup-import-preview.png') });

  // 如果归档没有可恢复用户，需要填写管理员字段（沿用旧脚本的 admin_username/admin_password 字段）。
  const hasLocalUsers = pv.kind === 'instance' ? (pv.shared_users_count || 0) > 0 : (pv.shared_users_count || 0) > 0;
  if (!hasLocalUsers) {
    const adminUser = page.locator('#import-admin-username');
    const adminPass = page.locator('#import-admin-password');
    const adminEmail = page.locator('#import-admin-email');
    if (await adminUser.count()) await adminUser.fill(process.env.E2E_ADMIN_USER || 'admin');
    if (await adminEmail.count()) await adminEmail.fill(process.env.E2E_ADMIN_EMAIL || 'admin@example.com');
    if (await adminPass.count()) await adminPass.fill(process.env.E2E_ADMIN_PASS || 'AdminPass123!');
    await page.waitForTimeout(600);
    check(!(await page.locator('#import-btn').isDisabled()), '补全管理员信息后「导入并恢复」按钮可用');
  }
  if (await page.locator('#import-btn').isDisabled()) {
    check(false, '预览通过后导入按钮仍不可用（请检查管理员字段或冲突）');
    await browser.close();
    finish(logs);
    return;
  }

  const beforeBoot = status.boot_id;
  const importP = page.waitForResponse((res) => res.url().includes('/api/setup/import'), { timeout: 180000 });
  await page.locator('#import-btn').click();
  const importResp = await importP;
  const importJson = await importResp.json().catch(() => ({}));
  check(importResp.status() === 200 && importJson.success === true, '导入请求成功');
  check((importJson.kind || 'site') === pv.kind, '导入返回 kind 与预览一致');
  await page.waitForTimeout(1200);
  const view = await page.evaluate(() => ({
    successHidden: document.getElementById('view-success').hidden,
    title: (document.getElementById('success-title') || {}).textContent,
    lede: (document.getElementById('success-lede') || {}).innerText,
    footnote: (document.getElementById('success-footnote') || {}).innerText,
    restartVisible: !!(document.getElementById('restart-btn') && document.getElementById('restart-btn').offsetParent),
  }));
  check(view.successHidden === false, '展示导入成功结果页');
  check(pv.kind === 'instance' ? view.title.includes('整实例快照已恢复') : view.title.includes('站点数据已导入'), `成功页标题：${view.title}`);
  check(view.restartVisible, '成功页出现「立即重启引擎」按钮');
  if ((pv.shared_users_count || 0) > 0) {
    check(view.footnote.includes('已恢复原站点账号'), '成功页提示可用原站点管理员账号登录');
  }
  await page.screenshot({ path: path.join(OUT, 'setup-import-success.png') });

  await page.locator('#restart-btn').click();
  await page.waitForURL(BASE + '/', { timeout: 45000 }).catch((e) => console.log('waitForURL note:', e.message.slice(0, 120)));
  await page.waitForTimeout(1200);
  let after = null;
  try {
    after = await page.evaluate(async () => (await (await fetch('/api/setup/status')).json()));
  } catch (e) { /* ignore */ }
  check(!!after && after.needs_setup === false && after.pending_restart === false, '重启后实例已完成初始化且 pending_restart 清除');
  check(page.url() === BASE + '/', `重启后监听的仍是当前部署端口并落到站点首页（${page.url()}）`);
  const body = await page.locator('body').innerText();
  check(page.url() === BASE + '/' && body.length > 20, '重启后落到站点首页');
  await page.screenshot({ path: path.join(OUT, 'setup-import-restarted.png') });
  await browser.close();
  finish(logs);
})().catch((e) => { console.error('FAILED', e); process.exit(1); });