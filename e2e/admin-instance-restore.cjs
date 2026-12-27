// 已初始化实例通过后台「备份 → 导入归档」覆盖恢复整实例快照的 UI 回归：
// 上传整实例快照 → 检查「覆盖当前实例」并重新预览 → 恢复 → 自动确认重启 → 轮询 boot_id 变化 →
// 重新登录并核对站点列表数量与快照一致；同时验证当前部署端口未被快照里的旧端口替换（页面仍可访问）。
// 用法：E2E_BASE=http://127.0.0.1:3014 E2E_ARCHIVE=/path/to/instance.zip node e2e/admin-instance-restore.cjs
const fs = require('fs');
const { BASE, OUT, launch, check, finish, adminLogin, openAdminPage } = require('./lib.cjs');

const ARCHIVE = process.env.E2E_ARCHIVE || process.argv[2];

(async () => {
  if (!ARCHIVE || !fs.existsSync(ARCHIVE)) {
    console.error('缺少 E2E_ARCHIVE（或命令行参数）指向整实例快照 .zip');
    process.exit(1);
  }
  const { browser, page, logs } = await launch();
  await adminLogin(page);
  await openAdminPage(page, '备份');
  const beforeBoot = await page.evaluate(async () => (await (await fetch('/api/setup/status')).json()).boot_id);

  const previewP = page.waitForResponse((r) => r.url().includes('/admin/site/preview/'), { timeout: 60000 });
  await page.locator('input[type="file"]').setInputFiles(ARCHIVE);
  const pvResp = await previewP;
  const pvJson = await pvResp.json().catch(() => ({}));
  const pv = pvJson.data || {};
  check(pvResp.status() === 200 && pv.kind === 'instance', '上传整实例快照预览识别为 instance');
  const expectedSites = (pv.sites || []).length;
  check(expectedSites > 0, `预览列出 ${expectedSites} 个站点`);

  const checkbox = page.locator('label:has-text("覆盖当前实例") input[type="checkbox"]');
  check(await checkbox.count() > 0, '存在「覆盖当前实例」复选框');
  const previewP2 = page.waitForResponse((r) => r.url().includes('/admin/site/preview/'), { timeout: 60000 });
  await checkbox.check();
  const pvResp2 = await previewP2;
  const pvJson2 = await pvResp2.json().catch(() => ({}));
  check(pvJson2?.data?.can_import === true, '勾选覆盖后 can_import=true');
  const warnings = (pvJson2?.data?.conflicts || []).filter((c) => c.severity === 'warning');
  check(warnings.length > 0, `返回覆盖恢复警告 ${warnings.length} 条`);
  await page.screenshot({ path: `${OUT}/admin-instance-restore-preview.png`, fullPage: true });

  const btn = page.getByRole('button', { name: '恢复整实例快照', exact: true });
  check(await btn.count() > 0, '恢复按钮文案为「恢复整实例快照」');
  const importP = page.waitForResponse((r) => r.url().includes('/admin/instance/import/'), { timeout: 180000 });
  await btn.click();
  const importResp = await importP;
  const importJson = await importResp.json().catch(() => ({}));
  if (importResp.status() !== 200 || importJson.success !== true) {
    console.log('import response:', importResp.status(), JSON.stringify(importJson));
  }
  check(importResp.status() === 200 && importJson.success === true && importJson.needs_restart === true, '整实例恢复请求成功并提示需要重启');
  await page.waitForTimeout(1000);
  await page.screenshot({ path: `${OUT}/admin-instance-restore-imported.png`, fullPage: true });

  // 等待自动重启完成（lib 已自动接受确认弹窗）
  const deadline = Date.now() + 60000;
  let afterBoot = null;
  while (Date.now() < deadline) {
    await page.waitForTimeout(1500);
    try {
      afterBoot = await page.evaluate(async () => (await (await fetch('/api/setup/status', { cache: 'no-store' })).json()).boot_id);
      if (afterBoot && afterBoot !== beforeBoot) break;
    } catch (e) { afterBoot = null; }
  }
  check(!!afterBoot && afterBoot !== beforeBoot, '恢复后引擎完成重启（boot_id 变化）');
  check(page.url().startsWith(BASE), `重启后仍监听当前部署地址与端口（${page.url()}）`);

  // 重启后会话失效，重新登录并核对站点列表
  await adminLogin(page);
  const sitesJson = await page.evaluate(async () => (await (await fetch('/admin/sites/list/', { credentials: 'include' })).json()));
  const sites = sitesJson.sites || sitesJson.data?.sites || [];
  check(sites.length === expectedSites, `重启后站点数量与快照一致（${sites.length}/${expectedSites}）`);
  const overview = await page.evaluate(async () => (await (await fetch('/admin/forum/overview/', { credentials: 'include' })).json()));
  check(overview.success === true && overview.data?.is_forum === true, '恢复后默认论坛站点运营接口正常');
  await browser.close();
  finish(logs);
})().catch((e) => { console.error('FAILED', e); process.exit(1); });