// 论坛运营后台回归（需当前管理站点为 forum 模板）：
// 订单发货页概览、任务 CRUD、商品新建/上下架/删除、装扮新建/删除、商城设置保存与恢复、评价管理切换。
const { OUT, launch, check, finish, adminLogin, openAdminPage } = require('./lib.cjs');

const ts = Date.now().toString().slice(-6);
const questTitle = `E2E任务-${ts}`;
const questTitle2 = `E2E任务改-${ts}`;
const productName = `E2E商品-${ts}`;
const decorName = `E2E装扮-${ts}`;

async function overview(page) {
  return page.evaluate(async () => {
    const r = await fetch('/admin/forum/overview/', { credentials: 'include' });
    return r.json();
  });
}

(async () => {
  const { browser, page, logs } = await launch();
  await adminLogin(page);
  await openAdminPage(page, '论坛运营');
  let text = await page.locator('body').innerText();
  check(text.includes('论坛运营') && text.includes('订单发货、任务、商品、装扮与评价'), '论坛运营页加载');
  if (!text.includes('订单发货')) {
    check(false, '当前管理站点必须是 forum 模板（可先切换管理站点）');
    await browser.close();
    finish(logs);
    return;
  }
  check(text.includes('订单发货') && text.includes('任务配置') && text.includes('商城商品') && text.includes('装扮管理') && text.includes('评价管理') && text.includes('商城设置'), '6 个管理 tab 均存在');
  check(text.includes('待付款') && text.includes('待发货') && text.includes('已发货') && text.includes('已取消'), '订单状态统计卡片齐全');
  await page.screenshot({ path: `${OUT}/admin-forum-orders.png`, fullPage: true });

  // ---- 任务 CRUD ----
  await page.locator('button', { hasText: '任务配置' }).first().click();
  await page.waitForTimeout(500);
  await page.getByRole('button', { name: '+ 新建任务', exact: true }).click();
  await page.getByPlaceholder('例如：完成首次发帖').fill(questTitle);
  let saveP = page.waitForResponse((r) => r.url().includes('/admin/forum/quest/save/'), { timeout: 30000 });
  await page.getByRole('button', { name: '保存任务', exact: true }).click();
  let saveResp = await saveP;
  check(saveResp.status() === 200, '新建任务请求成功');
  await page.waitForTimeout(700);
  text = await page.locator('body').innerText();
  check(text.includes(questTitle), '新建任务出现在列表');
  let ov = await overview(page);
  let savedQuest = (ov.data?.quests || []).find((q) => q.title === questTitle);
  check(!!savedQuest, 'overview 返回新建任务');

  const row = page.locator('tr', { hasText: questTitle }).first();
  await row.getByRole('button', { name: '编辑', exact: true }).click();
  await page.getByPlaceholder('例如：完成首次发帖').fill(questTitle2);
  saveP = page.waitForResponse((r) => r.url().includes('/admin/forum/quest/save/'), { timeout: 30000 });
  await page.getByRole('button', { name: '保存任务', exact: true }).click();
  await saveP;
  await page.waitForTimeout(700);
  text = await page.locator('body').innerText();
  check(text.includes(questTitle2) && !text.includes(questTitle + '\n'), '编辑任务标题生效');

  const row2 = page.locator('tr', { hasText: questTitle2 }).first();
  const delP = page.waitForResponse((r) => r.url().includes('/admin/forum/quest/delete/'), { timeout: 30000 });
  await row2.getByRole('button', { name: '删除', exact: true }).click();
  const delResp = await delP;
  check(delResp.status() === 200, '删除任务请求成功');
  await page.waitForTimeout(700);
  ov = await overview(page);
  check(!(ov.data?.quests || []).some((q) => q.title === questTitle2), '任务已从 overview 移除');

  // ---- 商品 ----
  await page.locator('button', { hasText: '商城商品' }).first().click();
  await page.waitForTimeout(500);
  await page.getByRole('button', { name: '+ 新建商品', exact: true }).click();
  await page.getByPlaceholder('必填').fill(productName);
  await page.getByPlaceholder('例如：壁纸 / 模型 / 字体').fill('测试分类');
  saveP = page.waitForResponse((r) => r.url().includes('/admin/forum/product/save/'), { timeout: 30000 });
  await page.getByRole('button', { name: '保存商品', exact: true }).click();
  saveResp = await saveP;
  check(saveResp.status() === 200, '新建商品请求成功');
  await page.waitForTimeout(700);
  text = await page.locator('body').innerText();
  check(text.includes(productName) && text.includes('已上架'), '新建商品出现在列表且为上架状态');
  ov = await overview(page);
  let savedProduct = (ov.data?.products || []).find((p) => p.name === productName);
  check(!!savedProduct && savedProduct.active === true, 'overview 返回新商品且 active=true');

  // 卡片内下架 / 重新上架
  let card = page.locator('div.rounded-xl', { hasText: productName }).last();
  let toggleP = page.waitForResponse((r) => r.url().includes('/admin/forum/product/save/'), { timeout: 30000 });
  await card.getByRole('button', { name: '下架', exact: true }).click();
  await toggleP;
  await page.waitForTimeout(600);
  ov = await overview(page);
  savedProduct = (ov.data?.products || []).find((p) => p.name === productName);
  check(!!savedProduct && savedProduct.active === false, '商品下架后 active=false');
  card = page.locator('div.rounded-xl', { hasText: productName }).last();
  toggleP = page.waitForResponse((r) => r.url().includes('/admin/forum/product/save/'), { timeout: 30000 });
  await card.getByRole('button', { name: '上架', exact: true }).click();
  await toggleP;
  await page.waitForTimeout(600);
  ov = await overview(page);
  savedProduct = (ov.data?.products || []).find((p) => p.name === productName);
  check(!!savedProduct && savedProduct.active === true, '商品重新上架后 active=true');

  card = page.locator('div.rounded-xl', { hasText: productName }).last();
  const prodDelP = page.waitForResponse((r) => r.url().includes('/admin/forum/product/delete/'), { timeout: 30000 });
  await card.getByRole('button', { name: '删除', exact: true }).click();
  await prodDelP;
  await page.waitForTimeout(700);
  ov = await overview(page);
  check(!(ov.data?.products || []).some((p) => p.name === productName), '商品删除成功');

  // ---- 装扮 ----
  await page.locator('button', { hasText: '装扮管理' }).first().click();
  await page.waitForTimeout(500);
  await page.getByRole('button', { name: '+ 新建装扮', exact: true }).click();
  await page.locator('label:has-text("名称") input').fill(decorName);
  await page.locator('label:has-text("资源地址") input').fill('/forum-assets/e2e-test.png');
  await page.locator('label:has-text("价格") input').fill('5');
  saveP = page.waitForResponse((r) => r.url().includes('/admin/forum/decoration/save/'), { timeout: 30000 });
  await page.getByRole('button', { name: '保存装扮', exact: true }).click();
  saveResp = await saveP;
  check(saveResp.status() === 200, '新建装扮请求成功');
  await page.waitForTimeout(700);
  text = await page.locator('body').innerText();
  check(text.includes(decorName), '新建装扮出现在列表');
  ov = await overview(page);
  const savedDecor = (ov.data?.decorations || []).find((d) => d.name === decorName);
  check(!!savedDecor && savedDecor.type === 'avatar_frame' && Number(savedDecor.cost) === 5, 'overview 返回新装扮');

  card = page.locator('div.rounded-xl', { hasText: decorName }).last();
  const decorDelP = page.waitForResponse((r) => r.url().includes('/admin/forum/decoration/delete/'), { timeout: 30000 });
  await card.getByRole('button', { name: '删除', exact: true }).click();
  await decorDelP;
  await page.waitForTimeout(700);
  ov = await overview(page);
  check(!(ov.data?.decorations || []).some((d) => d.name === decorName), '装扮删除成功');

  // ---- 商城设置（保存后恢复原值）----
  await page.locator('button', { hasText: '商城设置' }).first().click();
  await page.waitForTimeout(500);
  ov = await overview(page);
  const originalNotice = ov.data?.settings?.notice || '';
  const originalPay = ov.data?.settings?.pay_name || '';
  const noticeBox = page.getByPlaceholder('付款时请在备注里填写订单号……');
  await noticeBox.fill(`E2E 商城公告 ${ts}`);
  const payInput = page.locator('label:has-text("收款人名称") input');
  await payInput.fill(`E2E收款人${ts}`);
  saveP = page.waitForResponse((r) => r.url().includes('/admin/forum/settings/save/'), { timeout: 30000 });
  await page.getByRole('button', { name: '保存设置', exact: true }).click();
  await saveP;
  await page.waitForTimeout(700);
  ov = await overview(page);
  check(ov.data?.settings?.notice === `E2E 商城公告 ${ts}` && ov.data?.settings?.pay_name === `E2E收款人${ts}`, '商城设置保存成功');
  // 恢复
  await noticeBox.fill(originalNotice);
  await payInput.fill(originalPay);
  saveP = page.waitForResponse((r) => r.url().includes('/admin/forum/settings/save/'), { timeout: 30000 });
  await page.getByRole('button', { name: '保存设置', exact: true }).click();
  await saveP;
  await page.waitForTimeout(500);

  // ---- 评价管理 ----
  await page.locator('button', { hasText: '评价管理' }).first().click();
  await page.waitForTimeout(500);
  text = await page.locator('body').innerText();
  check(text.includes('商城商品评价') && text.includes('站点评分'), '评价管理两个子 tab 存在');
  await page.locator('button', { hasText: '站点评分' }).first().click();
  await page.waitForTimeout(400);
  text = await page.locator('body').innerText();
  check(text.includes('删除') || text.includes('暂无站点评分'), '站点评分列表可切换查看');
  await page.screenshot({ path: `${OUT}/admin-forum-ops.png`, fullPage: true });

  await browser.close();
  finish(logs);
})().catch((e) => { console.error('FAILED', e); process.exit(1); });