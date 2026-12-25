import { useState, useEffect } from 'react';
import { useThemeColors } from '@/hooks/useTheme';
import { useViewport } from '@/lib/responsive';

const TIANGAN = ['甲','乙','丙','丁','戊','己','庚','辛','壬','癸'];
const DIZHI = ['子','丑','寅','卯','辰','巳','午','未','申','酉','戌','亥'];
const WEEKDAYS = ['星期日','星期一','星期二','星期三','星期四','星期五','星期六'];
const LUNAR_MONTHS = ['正月','二月','三月','四月','五月','六月','七月','八月','九月','十月','冬月','腊月'];
const LUNAR_DAYS = ['初一','初二','初三','初四','初五','初六','初七','初八','初九','初十','十一','十二','十三','十四','十五','十六','十七','十八','十九','二十','廿一','廿二','廿三','廿四','廿五','廿六','廿七','廿八','廿九','三十'];

function lunarYearDays(y: number): number {
  const info = [19416,19168,42352,21717,53856,55632,91476,22176,39632,21970,19168,42422,42192,53840,119381,46400,54944,44450,38320,84343,18800,42160,46261,27216,27968,109396,11104,38256,21234,18800,25958,54432,59984,28309,23248,11104,100067,37600,116951,51536,54432,120998,46416,22176,107956,9680,37584,53938,43344,46423,27808,46416,86869,19872,42416,83315,21168,43432,59728,27296,44710,43856,19296,43748,42352,21088,62051,55632,23383,22176,38608,19925,19152,42192,54484,53840,54616,46400,46752,103846,38320,18864,43380,42160,45690,27216,27968,44870,43872,38256,19189,18800,25776,29859,59984,27480,23232,43872,38613,37600,51552,55636,54432,55888,30034,22176,43959,9680,37584,51893,43344,46240,47780,44368,21977,19360,42416,86390,21168,43312,31060,27296,44368,23378,19296,42726,42208,53856,60005,54576,23200,30371,38608,19195,19152,42192,118966,53840,54560,56645,46496,22224,21938,18864,42359,42160,43600,111189,27936,44448,84835,37744,18936,18800,25776,92326,59984,27424,108228,43744,37600,53987,51552,54615,54432,55888,23893,22176,42704,21972,21200,43448,43344,46240,46758,44368,21920,43940,42416,21168,45683,26928,29495,27296,44368,84821,19296,42352,21732,53600,59752,54560,55968,92838,22224,19168,43476,42192,53584,62034,54560];
  return info[y - 1900] || 0;
}

function leapMonth(y: number): number {
  return lunarYearDays(y) & 15;
}

function leapDays(y: number): number {
  return leapMonth(y) ? (lunarYearDays(y) & 65536 ? 30 : 29) : 0;
}

function monthDays(y: number, m: number): number {
  return (lunarYearDays(y) & (65536 >> m)) ? 30 : 29;
}

function getLunarInfo(date: Date): { month: string; day: string; ganZhi: string } {
  try {
    const base = new Date(1900, 0, 31);
    const obj = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    let offset = Math.round((obj.getTime() - base.getTime()) / 86400000);
    let year = 1900;
    for (; year < 2101 && offset > 0; year++) {
      const daysInYear = lunarYearDays(year);
      offset -= daysInYear;
    }
    if (offset < 0) { offset += lunarYearDays(year); year--; }

    const leap = leapMonth(year);
    let isLeap = false;
    let month = 1;
    for (let i = 1; i <= 13 && offset > 0; i++) {
      let days = leap > 0 && i === leap + 1 && !isLeap
        ? (--i, isLeap = true, leapDays(year))
        : monthDays(year, i);
      if (isLeap && i === leap + 1) isLeap = false;
      offset -= days;
      month = i;
    }
    if (offset < 0) { offset += daysInYear(year); month--; }
    month = Math.max(1, Math.min(12, month));
    const day = Math.max(1, Math.min(30, offset + 1));

    const gan = TIANGAN[(year - 4) % 10];
    const zhi = DIZHI[(year - 4) % 12];
    return { month: (isLeap ? '闰' : '') + LUNAR_MONTHS[month - 1], day: LUNAR_DAYS[day - 1], ganZhi: gan + zhi };
  } catch {
    return { month: '', day: '', ganZhi: '' };
  }
}

function daysInYear(y: number): number {
  const info = [19416,19168,42352,21717,53856,55632,91476,22176,39632,21970,19168,42422,42192,53840,119381,46400,54944,44450,38320,84343,18800,42160,46261,27216,27968,109396,11104,38256,21234,18800,25958,54432,59984,28309,23248,11104,100067,37600,116951,51536,54432,120998,46416,22176,107956,9680,37584,53938,43344,46423,27808,46416,86869,19872,42416,83315,21168,43432,59728,27296,44710,43856,19296,43748,42352,21088,62051,55632,23383,22176,38608,19925,19152,42192,54484,53840,54616,46400,46752,103846,38320,18864,43380,42160,45690,27216,27968,44870,43872,38256,19189,18800,25776,29859,59984,27480,23232,43872,38613,37600,51552,55636,54432,55888,30034,22176,43959,9680,37584,51893,43344,46240,47780,44368,21977,19360,42416,86390,21168,43312,31060,27296,44368,23378,19296,42726,42208,53856,60005,54576,23200,30371,38608,19195,19152,42192,118966,53840,54560,56645,46496,22224,21938,18864,42359,42160,43600,111189,27936,44448,84835,37744,18936,18800,25776,92326,59984,27424,108228,43744,37600,53987,51552,54615,54432,55888,23893,22176,42704,21972,21200,43448,43344,46240,46758,44368,21920,43940,42416,21168,45683,26928,29495,27296,44368,84821,19296,42352,21732,53600,59752,54560,55968,92838,22224,19168,43476,42192,53584,62034,54560];
  return info[y - 1900] || 0;
}

export function NavClock() {
  const [time, setTime] = useState(new Date());
  const style = localStorage.getItem('nav_clock_style') || 'digital';
  const tc = useThemeColors();
  const vp = useViewport();

  useEffect(() => {
    const timer = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const hh = time.getHours().toString().padStart(2, '0');
  const mm = time.getMinutes().toString().padStart(2, '0');
  const ss = time.getSeconds().toString().padStart(2, '0');
  const month = (time.getMonth() + 1).toString().padStart(2, '0');
  const day = time.getDate().toString().padStart(2, '0');
  const lunar = getLunarInfo(time);

  // ★ 2026-10-05 字号随视口连续缩放（此前固定 text-8xl=96px / text-6xl=60px，
  // 平板窄屏直接溢出屏幕）。这里用 clamp 同时兜住「小屏不溢出」和「大屏不过小」。
  const digitalSize = Math.round(56 + (vp.scale - 0.62) * 46);   // ≈56–100px
  const minimalSize = Math.round(38 + (vp.scale - 0.62) * 26);   // ≈38–64px
  const dateSize = vp.narrow ? 11 : vp.compact ? 12 : 13;

  // ★ 可读性：单一 textShadow 在浅色壁纸上会把细体数字「糊掉」。
  // ★ 第六轮：只在浅色字时描边（深色字被套白边反而更糊）。
  // ★ 第七轮（用户反馈「日期看不清」截图实测）：
  //   第六轮把深色字的 halo 也写成了黑色阴影 `rgba(0,0,0,0.18)` ——
  //   深字 + 黑影 = 对比度不增反降，日期行（14px 细体）直接糊进深色壁纸。
  //   正确做法是**方向相反**：
  //     · 浅色字（深壁纸）→ 黑影 + 深色描边
  //     · 深色字（亮壁纸）→ **白光晕**（不是黑影），并且**必须给描边**，
  //       因为深字压在中等亮度背景上只靠白光晕不够，还要 0.5px 深描边
  //       把字的轮廓「切」出来。
  //   日期行额外加 fontWeight 提高笔画密度（小字号细体最易糊）。
  const isLightGlyph = tc.isDark;   // 深色主题 = 浅色字，才需要深色描边
  const halo = isLightGlyph
    ? '0 1px 2px rgba(0,0,0,0.55), 0 0 12px rgba(0,0,0,0.35)'
    // 深色字 → 用白光晕（径向扩散），这是深字压亮/中亮背景的唯一有效增强
    : '0 1px 3px rgba(255,255,255,0.85), 0 0 10px rgba(255,255,255,0.6)';
  // 描边色随文字色取反：浅字描深、深字也描深但更细（0.5px）
  const stroke = isLightGlyph ? 'rgba(0,0,0,0.38)' : 'rgba(0,0,0,0.26)';
  const strokeWidth = isLightGlyph ? 0.6 : 0.4;

  // ★ 2026-12-18 Apple 化：
  //   ① 数字用 SF 的「大字号细体 + 紧字距」语言（weight 300 / -0.02em），
  //      旧版 200 太飘、0.06em 又像机械表盘，都不是 Apple 的排法；
  //      等宽数字由 .ap-display 的 font-feature-settings 保证，秒数跳动不抖宽。
  //   ② 日期行按 HIG 的 footnote（12–13px / 500）排，字距归零。
  //   ③ 描边/halo 保留（壁纸上没有它读不清），但减薄：
  //      细体字加 1px 描边会显得"胖且脏"，0.5–0.6px 刚好压住边缘。
  const clockTextStyle = (size: number, weight: number): React.CSSProperties => ({
    fontSize: `${size}px`,
    lineHeight: 1.04,
    fontWeight: weight,
    color: tc.textPrimary,
    textShadow: halo,
    WebkitTextStroke: `${strokeWidth}px ${stroke}`,
    paintOrder: 'stroke fill',
    fontVariantNumeric: 'tabular-nums',
    fontFeatureSettings: '"tnum" 1, "lnum" 1',
  });

  // 日期行：字号小 → 描边更细、字重 500，且始终带描边（否则压在壁纸纹理上会糊）
  const subTextStyle = (size: number, extra: React.CSSProperties = {}): React.CSSProperties => ({
    fontSize: `${size}px`,
    fontWeight: 500,
    letterSpacing: '0.01em',
    color: tc.textPrimary,
    opacity: 0.82,
    textShadow: halo,
    WebkitTextStroke: `${isLightGlyph ? 0.5 : 0.4}px ${stroke}`,
    paintOrder: 'stroke fill',
    ...extra,
  });

  if (style === 'minimal') {
    return (
      <div className="text-center select-none" style={{ paddingTop: 16 * vp.scale, paddingBottom: 4 * vp.scale }}>
        {/* 旧版冒号 animate-pulse 每秒闪一次，视觉噪音大；Apple 的时钟不闪。 */}
        <div style={{ ...clockTextStyle(minimalSize, 300), letterSpacing: '-0.01em' }}>
          {hh}:{mm}
        </div>
        <div className="mt-2" style={subTextStyle(dateSize, { letterSpacing: '0.06em' })}>
          {time.getFullYear()}.{month}.{day} {WEEKDAYS[time.getDay()]}
        </div>
      </div>
    );
  }


  if (style === 'analog') {
    const sec = time.getSeconds();
    const min = time.getMinutes();
    const hr = time.getHours() % 12;
    const secDeg = sec * 6;
    const minDeg = min * 6 + sec * 0.1;
    const hrDeg = hr * 30 + min * 0.5;
    const dial = Math.round(128 * (0.72 + (vp.scale - 0.62) * 0.46)); // ≈92–152px
    const tickR = dial / 2 - 12;
    const tickH = Math.max(4, dial * 0.062);
    return (
      <div className="text-center select-none flex flex-col items-center" style={{ paddingTop: 12 * vp.scale, paddingBottom: 4 * vp.scale }}>
        <div className="relative rounded-full" style={{ width: dial, height: dial, background: tc.glassBg, backdropFilter: 'blur(16px)', WebkitBackdropFilter: 'blur(16px)', border: `2px solid ${tc.glassBorder}`, boxShadow: tc.shadowLg }}>
          <div className="absolute rounded-full" style={{ inset: 8, border: `1px solid ${tc.glassBorder}` }} />
          {[...Array(12)].map((_, i) => (
            <div key={i} className="absolute" style={{ width: 2, height: tickH, background: tc.textMuted, top: '50%', left: '50%', transform: `translate(-50%, -50%) rotate(${i * 30}deg) translateY(-${tickR}px)` }} />
          ))}
          <div className="absolute top-1/2 left-1/2 origin-bottom rounded-full" style={{ width: 2, height: dial * 0.25, background: tc.textPrimary, transform: `translate(-50%, -100%) rotate(${hrDeg}deg)` }} />
          <div className="absolute top-1/2 left-1/2 origin-bottom rounded-full" style={{ width: 1.5, height: dial * 0.31, background: tc.textSecondary, transform: `translate(-50%, -100%) rotate(${minDeg}deg)` }} />
          <div className="absolute top-1/2 left-1/2 origin-bottom rounded-full" style={{ width: 1, height: dial * 0.34, background: '#ef4444', transform: `translate(-50%, -100%) rotate(${secDeg}deg)` }} />
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ width: dial * 0.06, height: dial * 0.06, background: tc.textPrimary }} />
        </div>
        <div className="mt-3" style={subTextStyle(dateSize)}>
          {month}月{day}日 {lunar.month}{lunar.day}
        </div>
      </div>
    );
  }

  return (
    <div className="text-center select-none" style={{ paddingTop: Math.round(28 * vp.scale), paddingBottom: Math.round(10 * vp.scale) }}>
      {/* 大字号细体 + 紧字距 = Apple 的时钟语言；halo 负责在照片壁纸上兜底可读性 */}
      <div style={{ ...clockTextStyle(digitalSize, 300), letterSpacing: '-0.02em' }}>
        {hh}:{mm}
        <span style={{ opacity: 0.55, fontSize: '0.62em', marginLeft: '0.08em' }}>{ss}</span>
      </div>
      <div className="mt-2" style={subTextStyle(dateSize, { letterSpacing: '0.02em' })}>
        {month}月{day}日 {WEEKDAYS[time.getDay()]} {lunar.month}{lunar.day} {lunar.ganZhi}
      </div>
    </div>
  );
}