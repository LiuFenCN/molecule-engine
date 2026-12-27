// 验证后台「备份 → 重启引擎」按钮可以真正重启进程并恢复服务。
const { BASE, OUT, launch, check, finish, adminLogin, openAdminPage } = require('./lib.cjs');

(async () => {
  const { browser, page, logs } = await launch();
  await adminLogin(page);
  await openAdminPage(page, '备份');
  const before = await page.evaluate(async () => (await (await fetch('/api/setup/status')).json()).boot_id);
  console.log('boot before:', before);
  await page.getByRole('button', { name: '重启引擎', exact: true }).click();
  const deadline = Date.now() + 60000;
  let after = null;
  while (Date.now() < deadline) {
    await page.waitForTimeout(1500);
    try {
      after = await page.evaluate(async () => {
        const r = await fetch('/api/setup/status', { cache: 'no-store' });
        if (!r.ok) return null;
        return r.json();
      });
      if (after && after.boot_id && after.boot_id !== before) break;
    } catch (e) {
      after = null;
    }
  }
  check(!!after, '重启后 /api/setup/status 可访问');
  check(!!after && after.boot_id !== before, 'boot_id 已变化（进程确实重启）');
  await page.screenshot({ path: `${OUT}/admin-restart-ui.png`, fullPage: true });
  console.log('final url:', page.url(), 'boot after:', after && after.boot_id);
  await browser.close();
  finish(logs);
})().catch((e) => { console.error('FAILED', e); process.exit(1); });