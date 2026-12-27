// 自动整实例快照回归：
// 备份页展示调度/保留策略 → 立即创建快照 → 列表出现 → 下载快照 → 删除快照；
// 设置页展示「快照保留份数 / 快照保留天数」配置项。
const { OUT, launch, check, finish, adminLogin, openAdminPage } = require('./lib.cjs');

(async () => {
  const { browser, page, logs } = await launch();
  await adminLogin(page);
  await openAdminPage(page, '备份');
  let text = await page.locator('body').innerText();
  check(text.includes('自动整实例快照'), '备份页存在「自动整实例快照」分区');
  check(/每 \d+ 小时自动备份|自动备份已关闭/.test(text), '显示自动备份调度状态');
  check(/保留 \d+ 份|保留不限/.test(text), '显示快照保留策略');

  const listResp = await page.evaluate(async () => {
    const r = await fetch('/admin/instance-snapshots/list/', { credentials: 'include' });
    return r.json();
  });
  check(listResp?.success === true && Array.isArray(listResp.snapshots), '快照列表接口返回正常');
  const beforeCount = (listResp.snapshots || []).length;

  const createP = page.waitForResponse((r) => r.url().includes('/admin/instance-snapshots/create/'), { timeout: 180000 });
  await page.getByRole('button', { name: '立即创建快照', exact: true }).click();
  const createResp = await createP;
  const createJson = await createResp.json().catch(() => ({}));
  check(createResp.status() === 200 && createJson.success === true, '立即创建快照成功');
  const filename = createJson?.data?.filename || '';
  check(!!filename, `返回快照文件名 ${filename}`);
  await page.waitForTimeout(900);
  text = await page.locator('body').innerText();
  check(filename && text.includes(filename), '新快照出现在列表');

  // 下载
  const dlP = page.waitForEvent('download', { timeout: 60000 });
  const row = page.locator('div', { hasText: filename }).filter({ has: page.getByRole('button', { name: '下载', exact: true }) }).last();
  await row.getByRole('button', { name: '下载', exact: true }).click();
  const dl = await dlP;
  const savePath = `${OUT}/snapshot-download.zip`;
  await dl.saveAs(savePath);
  const fs = require('fs');
  check(fs.statSync(savePath).size > 100, `快照可下载（${dl.suggestedFilename()}）`);

  // 删除
  const delP = page.waitForResponse((r) => r.url().includes('/admin/instance-snapshots/delete/'), { timeout: 60000 });
  await row.getByRole('button', { name: '删除', exact: true }).click();
  const delResp = await delP;
  const delJson = await delResp.json().catch(() => ({}));
  check(delResp.status() === 200 && delJson.success === true, '删除快照成功');
  await page.waitForTimeout(800);
  const after = await page.evaluate(async () => (await (await fetch('/admin/instance-snapshots/list/', { credentials: 'include' })).json()));
  check(!(after.snapshots || []).some((s) => s.filename === filename), '已删除快照不再出现在列表');
  check((after.snapshots || []).length === beforeCount, `快照数量恢复为 ${beforeCount}`);

  // 设置页保留策略字段
  await openAdminPage(page, '设置');
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: '定时任务', exact: false }).first().click();
  await page.waitForTimeout(500);
  text = await page.locator('body').innerText();
  check(text.includes('快照保留份数') && text.includes('快照保留天数'), '设置页展示快照保留策略字段');
  await page.screenshot({ path: `${OUT}/admin-snapshots.png`, fullPage: true });

  await browser.close();
  finish(logs);
})().catch((e) => { console.error('FAILED', e); process.exit(1); });