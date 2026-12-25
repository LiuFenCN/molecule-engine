/**
 * 极简 PNG 采样器：输出指定矩形区域的平均 RGB。
 *
 * 为什么要这个：调色调光时靠肉眼看截图判断「亮了还是暗了」非常容易自我欺骗
 * （显示器、缩放、周边颜色都会影响判断）。直接读像素值才是硬证据。
 *
 * 用法：
 *   node e2e/pngstat.cjs <png> [x,y,w,h] [x,y,w,h] ...
 *   不传矩形时输出整图 + 若干预设区域（地面/天空/珊瑚）的平均值。
 *
 * 只支持 8bit、非隔行的 RGB / RGBA PNG（Playwright 截图就是这个格式）。
 */
const fs = require('fs');
const zlib = require('zlib');

function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a png');
  let off = 8;
  let w = 0, h = 0, depth = 0, ctype = 0, interlace = 0;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      depth = data[8];
      ctype = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    off += 12 + len;
  }
  if (depth !== 8) throw new Error('only 8-bit supported, got ' + depth);
  if (interlace !== 0) throw new Error('interlaced not supported');
  const ch = ctype === 6 ? 4 : ctype === 2 ? 3 : 0;
  if (!ch) throw new Error('unsupported color type ' + ctype);

  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * ch;
  const out = Buffer.alloc(h * stride);
  let p = 0;
  for (let y = 0; y < h; y++) {
    const f = raw[p++];
    const row = raw.subarray(p, p + stride);
    p += stride;
    const cur = out.subarray(y * stride, (y + 1) * stride);
    const prev = y > 0 ? out.subarray((y - 1) * stride, y * stride) : null;
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? cur[i - ch] : 0;
      const b = prev ? prev[i] : 0;
      const c = prev && i >= ch ? prev[i - ch] : 0;
      let v = row[i];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const pp = a + b - c;
        const pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[i] = v & 255;
    }
  }
  return { w, h, ch, px: out };
}

function rectAvg(img, x, y, w, h) {
  let r = 0, g = 0, b = 0, n = 0;
  const x1 = Math.min(img.w, x + w), y1 = Math.min(img.h, y + h);
  for (let j = Math.max(0, y); j < y1; j++) {
    for (let i = Math.max(0, x); i < x1; i++) {
      const o = j * img.w * img.ch + i * img.ch;
      r += img.px[o]; g += img.px[o + 1]; b += img.px[o + 2]; n++;
    }
  }
  if (!n) return null;
  return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
}

const file = process.argv[2];
if (!file) {
  console.error('usage: node e2e/pngstat.cjs <png> [x,y,w,h] ...');
  process.exit(1);
}
const img = decodePng(fs.readFileSync(file));
console.log(`${file}   ${img.w}x${img.h}  ch=${img.ch}`);
console.log('  whole       ', rectAvg(img, 0, 0, img.w, img.h));

const args = process.argv.slice(3);
if (args.length) {
  for (const a of args) {
    const [x, y, w, h] = a.split(',').map(Number);
    console.log(`  [${x},${y} ${w}x${h}]`.padEnd(14), rectAvg(img, x, y, w, h));
  }
} else {
  // 1440x810 下的默认采样点：近景地面 / 中景珊瑚带 / 天空 / 巨行星
  const S = img.w / 1440;
  const boxes = {
    'near ground ': [520, 700, 400, 80],
    'mid ground  ': [300, 500, 300, 40],
    'sky top     ': [200, 8, 300, 30],
    'sky horizon ': [300, 330, 200, 20],
    'big planet  ': [1250, 90, 120, 90],
  };
  for (const [k, v] of Object.entries(boxes)) {
    console.log(`  ${k} `.padEnd(16), rectAvg(img, Math.round(v[0] * S), Math.round(v[1] * S), Math.round(v[2] * S), Math.round(v[3] * S)));
  }
}
