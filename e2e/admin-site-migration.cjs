// 后台「备份与站点迁移」回归：
// 1. 整实例快照导出下载与预览（已初始化实例提示冲突、勾选覆盖后 can_import）；
// 2. 单站点包导出、选择文件自动预览、站点 ID 冲突提示；
// 3. 修改站点 ID/域名后重新预览通过并导入（拒绝自动重启确认），再点击「立即重启引擎」；
// 4. 重启后站点列表包含新站点。
// 环境变量：
//   E2E_SITE_ID      单站点导入目标 ID（默认 e2e-copy-<时间戳>）
//   E2E_SITE_DOMAIN  单站点导入目标域名（默认 <ID>.test）
//   E2E_ARCHIVE      可选：现成单站点归档路径；不传则从后台「下载站点数据包」导出
const fs = require('fs');
const path = require('path');
const { OUT, launch, check, finish, adminLogin, openAdminPage } = require('./lib.cjs');

async function waitForServer(page, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await page.waitForTimeout(1200);
    try {
      const ok = await page.evaluate(async () => {
        const r = await fetch('/api/setup/status', { cache: 'no-store' });
        return r.ok;
      });
      if (ok) return true;
    } catch (e) { /* 尚未恢复 */ }
  }
  return false;
}

function waitPreview(page, timeoutMs = 60000) {
  return page.waitForResponse((r) => r.url().includes('/admin/site/preview/'), { timeout: timeoutMs });
}

(async () => {
  const { browser, page, logs } = await launch();
  await adminLogin(page);
  await openAdminPage(page, '备份');
  const bodyText = await page.locator('body').innerText();
  check(bodyText.includes('备份与站点迁移'), '进入备份与站点迁移页');
  check(bodyText.includes('整实例快照'), '存在整实例快照导出卡片');
  check(bodyText.includes('导入归档'), '存在导入归档卡片');

  // 1. 整实例导出下载
  const expPromise = page.waitForEvent('download', { timeout: 120000 });
  await page.getByRole('button', { name: '导出整实例快照', exact: true }).click();
  const expDownload = await expPromise;
  const instanceZip = path.join(OUT, 'instance-export.zip');
  await expDownload.saveAs(instanceZip);
  const instanceSize = fs.statSync(instanceZip).size;
  check(instanceSize > 100, `整实例快照下载成功（${expDownload.suggestedFilename()}，${instanceSize} bytes）`);

  // 2. 整实例快照预览
  const fileInput = page.locator('input[type="file"]');
  let previewP = waitPreview(page);
  await fileInput.setInputFiles(instanceZip);
  let previewResp = await previewP;
  let previewJson = await previewResp.json().catch(() => ({}));
  check(previewResp.status() === 200 && previewJson?.data?.kind === 'instance', '整实例快照预览识别为 instance');
  check(Array.isArray(previewJson?.data?.conflicts), '预览返回冲突列表');
  let previewText = await page.locator('body').innerText();
  check(previewJson?.data?.can_import === false && previewText.includes('当前实例已初始化'), '未勾选覆盖时提示已初始化并阻止导入');
  const replaceCheckbox = page.locator('label:has-text("覆盖当前实例") input[type="checkbox"]');
  check(await replaceCheckbox.count() > 0, '整实例预览显示「覆盖当前实例」复选框');

  previewP = waitPreview(page);
  await replaceCheckbox.check();
  previewResp = await previewP;
  previewJson = await previewResp.json().catch(() => ({}));
  check(previewJson?.data?.can_import === true, '勾选覆盖后预览判定 can_import=true');
  await page.screenshot({ path: `${OUT}/admin-backup-instance-preview.png`, fullPage: true });

  previewP = waitPreview(page);
  await replaceCheckbox.uncheck();
  await previewP;
  await page.waitForTimeout(400);

  // 3. 单站点包
  let archive = process.env.E2E_ARCHIVE;
  if (!archive) {
    const dlP = page.waitForEvent('download', { timeout: 120000 });
    await page.getByRole('button', { name: '下载站点数据包', exact: true }).click();
    const dl = await dlP;
    archive = path.join(OUT, 'site-export.zip');
    await dl.saveAs(archive);
  }
  check(fs.existsSync(archive) && fs.statSync(archive).size > 100, '单站点数据包可用');

  const siteId = process.env.E2E_SITE_ID || `e2ecopy${Date.now().toString().slice(-5)}`;
  const siteDomain = process.env.E2E_SITE_DOMAIN || `${siteId}.test`;
  previewP = waitPreview(page);
  await fileInput.setInputFiles(archive);
  previewResp = await previewP;
  previewJson = await previewResp.json().catch(() => ({}));
  check(previewResp.status() === 200 && previewJson?.data?.kind === 'site', '单站点包预览识别为 site');
  const idInput = page.locator('input[placeholder^="站点 ID"]');
  const domainInput = page.locator('input[placeholder^="域名"]');
  check(await idInput.count() > 0 && await domainInput.count() > 0, '单站点预览显示站点 ID/域名输入框');

  // 先填已存在的站点 ID，确认冲突提示
  await idInput.fill('forum');
  previewP = waitPreview(page);
  await idInput.blur();
  previewResp = await previewP;
  previewJson = await previewResp.json().catch(() => ({}));
  check(previewJson?.data?.can_import === false, '站点 ID 冲突时 can_import=false');
  const conflictText = await page.locator('body').innerText();
  check(conflictText.includes('已存在') || conflictText.includes('冲突'), '页面显示站点 ID 冲突提示');
  await page.screenshot({ path: `${OUT}/admin-backup-site-conflict.png`, fullPage: true });

  // 再填新的 ID/域名（每次失焦都会触发重新预览，依次等待避免请求重叠）
  await idInput.fill(siteId);
  await page.waitForTimeout(150);
  previewP = waitPreview(page);
  await idInput.blur();
  previewResp = await previewP;
  previewJson = await previewResp.json().catch(() => ({}));
  let canImport = previewJson?.data?.can_import === true;
  await page.waitForTimeout(400);
  await domainInput.fill(siteDomain);
  await page.waitForTimeout(150);
  previewP = waitPreview(page);
  await domainInput.blur();
  previewResp = await previewP;
  previewJson = await previewResp.json().catch(() => ({}));
  canImport = previewJson?.data?.can_import === true;
  if (!canImport) {
    await page.waitForTimeout(400);
    previewP = waitPreview(page);
    await page.getByRole('button', { name: '重新预览', exact: true }).click();
    previewResp = await previewP;
    previewJson = await previewResp.json().catch(() => ({}));
    canImport = previewJson?.data?.can_import === true;
  }
  check(canImport, `新站点 ID/域名预览通过（${siteId} / ${siteDomain}）`);
  await page.screenshot({ path: `${OUT}/admin-backup-site-preview.png`, fullPage: true });

  // 拒绝「现在立即重启吗？」，验证导入结果区和「立即重启引擎」按钮
  page.removeAllListeners('dialog');
  page.on('dialog', async (d) => { console.log('dialog (dismiss):', d.message().slice(0, 100)); await d.dismiss(); });
  const importP = page.waitForResponse((r) => r.url().includes('/admin/site/import/'), { timeout: 180000 });
  await page.getByRole('button', { name: '导入站点数据包', exact: true }).click();
  const importResp = await importP;
  const importJson = await importResp.json().catch(() => ({}));
  check(importResp.status() === 200 && (importJson.success === true || importJson.ok === true), '单站点导入成功');
  await page.waitForTimeout(800);
  const afterImport = await page.locator('body').innerText();
  check(afterImport.includes('已导入站点') && afterImport.includes('重启后生效'), '导入结果提示已导入站点并需重启生效');
  await page.screenshot({ path: `${OUT}/admin-backup-site-imported.png`, fullPage: true });

  const beforeBoot = await page.evaluate(async () => (await (await fetch('/api/setup/status')).json()).boot_id);
  const restartBtn = page.getByRole('button', { name: '立即重启引擎', exact: true });
  check(await restartBtn.count() > 0, '导入成功提示中出现「立即重启引擎」按钮');
  // 允许重启确认弹窗，点击后轮询直到 boot_id 变化
  page.removeAllListeners('dialog');
  page.on('dialog', async (d) => { console.log('dialog (accept):', d.message().slice(0, 100)); await d.accept().catch(() => {}); });
  if (await restartBtn.count()) {
    await restartBtn.click();
    const deadline = Date.now() + 60000;
    let afterBoot = null;
    while (Date.now() < deadline) {
      await page.waitForTimeout(1500);
      try {
        afterBoot = await page.evaluate(async () => (await (await fetch('/api/setup/status', { cache: 'no-store' })).json()).boot_id);
        if (afterBoot && afterBoot !== beforeBoot) break;
      } catch (e) { afterBoot = null; }
    }
    check(!!afterBoot && afterBoot !== beforeBoot, '重启后 boot_id 变化（引擎确实重启）');
  }
  // 重启后内存会话失效，重新登录再核对站点列表
  await adminLogin(page);
  const sites = await page.evaluate(async () => (await (await fetch('/admin/sites/list/', { credentials: 'include' })).json()));
  const siteList = sites.sites || sites.data?.sites || [];
  check(siteList.some((s) => s.id === siteId), `站点列表已包含 ${siteId}`);
  await browser.close();
  finish(logs);
})().catch((e) => { console.error('FAILED', e); process.exit(1); });