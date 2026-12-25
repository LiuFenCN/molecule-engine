/**
 * 首页视觉自检：无头 Chromium（SwiftShader）渲染 blog.cathi.cn 首页并截图。
 *
 * 用法（必须先跑 npm run build + 本地 molecule-engine serve --port 3017）：
 *   node e2e/shot.cjs [输出文件名] [等待毫秒] [宽度] [高度]
 *
 * 关键点：
 *  - 用 --host-resolver-rules 把 blog.cathi.cn 指到 127.0.0.1，
 *    这样前端才会走 blog 分支（站点皮肤 + GalaxyHome），且后端 Host 头正确。
 *  - 无头 Chromium 默认没有 GPU，必须开 SwiftShader 才有 WebGL。
 */
const path = require('path');
const fs = require('fs');
const root = 'D:/Users/79281/.workbuddy/binaries/node/workspace/node_modules';
const { chromium } = require(path.join(root, 'playwright'));

const EXE = 'D:/Users/79281/AppData/Local/ms-playwright/chromium-1208/chrome-win64/chrome.exe';
const OUT_DIR = path.join(__dirname, 'shots');
const out = process.argv[2] || 'home.png';
const waitMs = Number(process.argv[3] || 9000);
const W = Number(process.argv[4] || 1440);
const H = Number(process.argv[5] || 810);

(async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const browser = await chromium.launch({
    executablePath: EXE,
    args: [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      // ⚠️ 本机装了一个系统代理（127.0.0.1:11981），Chromium 会跟着走，
      // 于是 blog.cathi.cn 被代理转发到真实站点 → 拿到错误响应码。
      // 自检必须强制直连。
      '--no-proxy-server',
      '--enable-unsafe-swiftshader',
      '--use-angle=swiftshader',
      '--host-resolver-rules=MAP blog.cathi.cn 127.0.0.1, MAP link.cathi.cn 127.0.0.1',
    ],
  });
  const page = await browser.newPage({
    viewport: { width: W, height: H },
    deviceScaleFactor: 1,
    // ⚠️ 后端把 headless UA 挡掉了（403）。自检必须伪装成普通 Chrome。
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  });
  const logs = [];
  page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));

  const query = process.argv[6] ? `?${process.argv[6]}` : '';
  await page.goto(`http://blog.cathi.cn:3017/${query}`, {
    waitUntil: 'domcontentloaded',
    timeout: 30000,
  });
  await page.waitForTimeout(Math.round(waitMs / 2));

  // 可选：先拖一下视角（模拟用户拖拽环视），用来看别的机位
  const drag = process.argv[7]; // 形如 "0,-220"
  if (drag) {
    const [dx, dy] = drag.split(',').map(Number);
    await page.mouse.move(W / 2, H / 2);
    await page.mouse.down();
    for (let i = 1; i <= 12; i++) {
      await page.mouse.move(W / 2 + (dx * i) / 12, H / 2 + (dy * i) / 12);
      await page.waitForTimeout(30);
    }
    await page.mouse.up();
    await page.waitForTimeout(1200);
  }

  await page.waitForTimeout(Math.round(waitMs / 2));

  const info = await page.evaluate(() => {
    const canvas = document.querySelector('canvas.gx-canvas');
    const rects = [...document.querySelectorAll('.gx-marker')].map((b) => {
      const dot = b.querySelector('.gx-marker-dot').getBoundingClientRect();
      return {
        label: b.textContent.trim().slice(0, 13),
        dot: `${Math.round(dot.left + dot.width / 2)},${Math.round(dot.top + dot.height / 2)}`,
        opacity: getComputedStyle(b).opacity,
      };
    });
    return {
      url: location.href,
      hasCanvas: !!canvas,
      canvasSize: canvas ? `${canvas.width}x${canvas.height}` : '-',
      heroText: document.querySelector('.gx-hero-title')?.textContent || '',
      markers: rects,
      title: document.title,
      gpu: (() => {
        const c = document.createElement('canvas');
        const gl = c.getContext('webgl2') || c.getContext('webgl');
        if (!gl) return 'no-webgl';
        const ext = gl.getExtension('EXT_texture_filter_anisotropic');
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        return {
          renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
          aniso: ext ? gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT) : 'unsupported',
        };
      })(),
    };
  });

  const file = path.join(OUT_DIR, out);
  await page.screenshot({ path: file, type: 'png' });

  // 顺手把 ?texdump=1 导出的程序化贴图落盘，方便单独判断「贴图本身对不对」
  const dumpData = await page.evaluate(() => window.__texdump || null);
  if (dumpData) {
    for (const [name, dataUrl] of Object.entries(dumpData)) {
      fs.writeFileSync(
        path.join(OUT_DIR, `tex-${name}.png`),
        Buffer.from(String(dataUrl).split(',')[1], 'base64')
      );
      console.log('tex ->', `tex-${name}.png`);
    }
  }

  await browser.close();

  console.log(JSON.stringify(info, null, 2));
  console.log('shot ->', file);
  if (logs.length) console.log('--- console ---\n' + logs.slice(0, 25).join('\n'));
})();
