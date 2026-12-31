(function () {
  'use strict';

  const site = window.__SITE__ || {};
  const siteTitle = (site.title || '同好社区').trim() || '同好社区';

  const homeView = document.getElementById('home-view');
  const detailView = document.getElementById('detail-view');
  const economyView = document.getElementById('economy-view');
  const notFoundView = document.getElementById('not-found');
  const feedList = document.getElementById('feed-list');
  const feedHeading = document.getElementById('feed-heading');
  const feedCount = document.getElementById('feed-count');
  const pagerEl = document.getElementById('pager');
  const tagTreeEl = document.getElementById('tag-tree');
  const popularTagsEl = document.getElementById('popular-tags');
  const hotListEl = document.getElementById('hot-list');
  const detailHotEl = document.getElementById('detail-hot-list');
  const topicCardEl = document.getElementById('topic-card');
  const postListEl = document.getElementById('post-list');
  const topicInfoEl = document.getElementById('topic-info');
  const topicActionsEl = document.getElementById('topic-actions');
  const replyBoxEl = document.getElementById('reply-box');
  const searchForm = document.getElementById('search-form');
  const searchInput = document.getElementById('search-input');
  const allTagsBtn = document.getElementById('all-tags-btn');
  const followedTagsBtn = document.getElementById('followed-tags-btn');
  const followedTagsCount = document.getElementById('followed-tags-count');
  const feedFollowBtn = document.getElementById('feed-follow-btn');
  const hotNewsCard = document.getElementById('hot-news-card');
  const hotNewsList = document.getElementById('hot-news-list');
  const hotNewsUpdated = document.getElementById('hot-news-updated');
  const recentUsersCard = document.getElementById('recent-users-card');
  const recentUsersList = document.getElementById('recent-users-list');
  const sortTabsEl = document.getElementById('sort-tabs');
  const modalRoot = document.getElementById('modal-root');
  const modalTitle = document.getElementById('modal-title');
  const modalBody = document.getElementById('modal-body');
  const modalClose = document.getElementById('modal-close');
  const toastEl = document.getElementById('toast');

  const state = {
    tagTree: [],
    overview: null,
    activeTag: null,
    activeTagName: '',
    followedOnly: false,
    tagFollows: [],
    sort: 'latest',
    sortTouched: false,
    q: '',
    page: 1,
    pageSize: 10,
    total: 0,
    feedSeq: 0,
    me: null,
    currentDetail: null,
    currentDetailId: null,
    unreadCount: 0,
    notifications: [],
    reports: [],
    economyPage: '',
    allShopProducts: [],
    shopCategory: 'all',
    shopQuery: '',
    shopSettings: null,
    shopCart: {},
    siteSettings: null,
    adminOrderStatus: '',
    replyTarget: null,
    emojiCache: null,
  };

  const decorState = { loaded: false, promise: null, items: [], map: {} };

  // 帖子类型模板与连载/图集元信息标签
  const POST_TYPE_CONFIG = {
    standard: { icon: '💬', label: '讨论', desc: '普通话题与讨论' },
    article: { icon: '📝', label: '专栏', desc: '封面 + 摘要 + 目录的长文' },
    serial: { icon: '📚', label: '连载', desc: '漫画 / 小说 / 文章分章连载' },
    gallery: { icon: '🖼️', label: '图集', desc: '多图网格 / 瀑布流 / 大图' },
    review: { icon: '⭐', label: '评测', desc: '关联条目 + 评分评价区' },
  };
  const SERIAL_KIND_LABELS = { comic: '漫画', novel: '小说', article: '连载文章' };
  const SERIAL_KIND_ICONS = { comic: '🖼️', novel: '📖', article: '✍️' };
  const SERIAL_STATUS_LABELS = { ongoing: '连载中', completed: '已完结', paused: '暂停更新' };
  const GALLERY_LAYOUT_LABELS = { grid: '网格', masonry: '瀑布流', single: '单列大图' };
  function postTypeMeta(d) {
    if (d && d.meta && typeof d.meta === 'object' && !Array.isArray(d.meta)) return d.meta;
    return {};
  }
  function postTypeOf(d) {
    const t = d && typeof d.post_type === 'string' ? d.post_type : '';
    return POST_TYPE_CONFIG[t] ? t : 'standard';
  }
  function postTypeLabel(d) {
    const t = postTypeOf(d);
    const cfg = POST_TYPE_CONFIG[t];
    if (t === 'serial') {
      const m = postTypeMeta(d);
      return (SERIAL_KIND_ICONS[m.work_kind] || '📚') + ' ' + (SERIAL_KIND_LABELS[m.work_kind] || '连载');
    }
    return cfg.icon + ' ' + cfg.label;
  }

  function safeStorageGet(key) {
    try { return window.localStorage.getItem(key); } catch (e) { return null; }
  }
  function safeStorageSet(key, value) {
    try {
      if (value === null || value === undefined) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, value);
    } catch (e) { /* ignore */ }
  }

  function applyTheme(theme) {
    const t = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', t);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t === 'dark' ? '#15191d' : '#f5f0ea');
    document.querySelectorAll('[data-action="toggle-theme"]').forEach(function (node) {
      // 按钮文案表示「点一下会切到哪个主题」
      const label = t === 'dark' ? '☀ 浅色' : '☾ 深色';
      const tip = t === 'dark' ? '切换到浅色主题' : '切换到深色主题';
      node.textContent = label;
      node.title = tip;
      node.setAttribute('aria-label', tip);
    });
  }
  function initTheme() {
    const saved = safeStorageGet('forum_theme');
    if (saved === 'dark' || saved === 'light') {
      applyTheme(saved);
      return;
    }
    // 与旧站 cathi-auto-theme 一致：未手动切换过时，7:00-19:00 日间、其余时间夜间。
    const hour = new Date().getHours();
    applyTheme(hour >= 19 || hour < 7 ? 'dark' : 'light');
  }
  function toggleTheme() {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    safeStorageSet('forum_theme', next);
    applyTheme(next);
  }
  // 通知开屏加载动画：首次路由（首页/详情/功能页）渲染完成后再撤掉遮罩
  function markBootReady() {
    document.documentElement.setAttribute('data-cathi-ready', '1');
  }
  function settleBoot(result) {
    if (result && typeof result.then === 'function') {
      result.then(markBootReady, markBootReady);
    } else {
      markBootReady();
    }
    return result;
  }

  /* ---------------- 节日 / 二十四节气氛围装饰（自研，?festival=key 预览 / off 关闭） ---------------- */
  const FESTIVALS = {
    spring:    { name: '春节',   emoji: '🧧', accent: '#d8392c', particles: ['🧧', '✨', '🌸'] },
    lantern:   { name: '元宵节', emoji: '🏮', accent: '#e8453c', particles: ['🏮', '✨', '🏮'] },
    dragon:    { name: '端午节', emoji: '🐉', accent: '#1f9e6e', particles: ['🐉', '🌿', '✨'] },
    qixi:      { name: '七夕',   emoji: '🌹', accent: '#d44a8e', particles: ['🌹', '💫', '✨'] },
    midautumn: { name: '中秋节', emoji: '🌕', accent: '#e8b84b', particles: ['🍂', '✨', '🌙'], moon: true },
    chongyang: { name: '重阳节', emoji: '🌼', accent: '#c98a2b', particles: ['🌼', '🍂', '✨'] },
    newyear:   { name: '元旦',   emoji: '🎉', accent: '#276bb0', particles: ['❄', '✨', '🎉'] },
    valentine: { name: '情人节', emoji: '💕', accent: '#e35d8a', particles: ['💕', '✨', '💕'] },
    labor:     { name: '劳动节', emoji: '🔧', accent: '#2f7d3a', particles: ['🔧', '🌿', '✨'] },
    national:  { name: '国庆节', emoji: '🎆', accent: '#de2910', particles: ['🎆', '✨', '🌟'] },
    halloween: { name: '万圣节', emoji: '🎃', accent: '#ff7518', particles: ['🎃', '🦇', '✨'] },
    christmas: { name: '圣诞节', emoji: '🎄', accent: '#0a7d3c', particles: ['❄', '✨', '🎄'] }
  };
  const SOLAR_TERMS = {
    xiaohan:    { name: '小寒', emoji: '❄️', accent: '#4c7da6', particles: ['❄️', '🌨️', '✨'] },
    dahan:      { name: '大寒', emoji: '🧊', accent: '#3f6f96', particles: ['❄️', '🧊', '✨'] },
    lichun:     { name: '立春', emoji: '🌱', accent: '#4f9d68', particles: ['🌱', '🌸', '✨'] },
    yushui:     { name: '雨水', emoji: '🌧️', accent: '#4a8fa8', particles: ['🌧️', '💧', '🌿'] },
    jingzhe:    { name: '惊蛰', emoji: '🦋', accent: '#6aa84f', particles: ['🌿', '🦋', '✨'] },
    chunfen:    { name: '春分', emoji: '🌸', accent: '#d97a98', particles: ['🌸', '🌿', '✨'] },
    qingming:   { name: '清明', emoji: '🌿', accent: '#5c9b7a', particles: ['🌿', '🍃', '🌧️'] },
    guyu:       { name: '谷雨', emoji: '🌾', accent: '#7a9e4f', particles: ['🌾', '🌧️', '🌿'] },
    lixia:      { name: '立夏', emoji: '☀️', accent: '#2f9e7d', particles: ['🌿', '☀️', '✨'] },
    xiaoman:    { name: '小满', emoji: '🌾', accent: '#6a9e4f', particles: ['🌾', '🌿', '✨'] },
    mangzhong:  { name: '芒种', emoji: '🌾', accent: '#d9a441', particles: ['🌾', '🌿', '☀️'] },
    xiazhi:     { name: '夏至', emoji: '☀️', accent: '#e08a3a', particles: ['☀️', '🌿', '✨'] },
    xiaoshu:    { name: '小暑', emoji: '🍉', accent: '#e0664a', particles: ['🍉', '☀️', '✨'] },
    dashu:      { name: '大暑', emoji: '🌻', accent: '#d9822b', particles: ['🌻', '☀️', '✨'] },
    liqiu:      { name: '立秋', emoji: '🍃', accent: '#b8863b', particles: ['🍃', '🍂', '✨'] },
    chushu:     { name: '处暑', emoji: '🌾', accent: '#b39a52', particles: ['🌾', '🍃', '✨'] },
    bailu:      { name: '白露', emoji: '💧', accent: '#6fa3b8', particles: ['💧', '🌾', '✨'] },
    qiufen:     { name: '秋分', emoji: '🍂', accent: '#c47a3a', particles: ['🍂', '🌾', '✨'] },
    hanlu:      { name: '寒露', emoji: '🍁', accent: '#b85c3a', particles: ['🍁', '🍂', '✨'] },
    shuangjiang:{ name: '霜降', emoji: '🌫️', accent: '#8b8fa8', particles: ['🌫️', '🍂', '✨'] },
    lidong:     { name: '立冬', emoji: '🍲', accent: '#6f7fa8', particles: ['🍂', '❄️', '✨'] },
    xiaoxue:    { name: '小雪', emoji: '🌨️', accent: '#6b8fb5', particles: ['❄️', '🌨️', '✨'] },
    daxue:      { name: '大雪', emoji: '❄️', accent: '#4f7fac', particles: ['❄️', '🌨️', '✨'] },
    dongzhi:    { name: '冬至', emoji: '🥟', accent: '#d97b4a', particles: ['🥟', '❄️', '✨'] }
  };
  const SOLAR_TERM_KEYS = [
    'xiaohan', 'dahan', 'lichun', 'yushui', 'jingzhe', 'chunfen',
    'qingming', 'guyu', 'lixia', 'xiaoman', 'mangzhong', 'xiazhi',
    'xiaoshu', 'dashu', 'liqiu', 'chushu', 'bailu', 'qiufen',
    'hanlu', 'shuangjiang', 'lidong', 'xiaoxue', 'daxue', 'dongzhi'
  ];
  const SOLAR_TERM_INFO = [
    0, 21208, 42467, 63836, 85337, 107014, 128867, 150921, 173149, 195551, 218072, 240693,
    263343, 285989, 308563, 331033, 353350, 375494, 397447, 419210, 440795, 462224, 483532, 504758
  ];
  const FESTIVAL_LUNAR_DATES = {
    '2024-2-10': 'spring', '2024-2-24': 'lantern', '2024-6-10': 'dragon', '2024-8-10': 'qixi', '2024-9-17': 'midautumn', '2024-10-11': 'chongyang',
    '2025-1-29': 'spring', '2025-2-12': 'lantern', '2025-5-31': 'dragon', '2025-8-29': 'qixi', '2025-10-6': 'midautumn', '2025-10-29': 'chongyang',
    '2026-2-17': 'spring', '2026-3-3': 'lantern', '2026-6-19': 'dragon', '2026-8-19': 'qixi', '2026-9-25': 'midautumn', '2026-10-18': 'chongyang',
    '2027-2-6': 'spring', '2027-2-20': 'lantern', '2027-6-9': 'dragon', '2027-8-8': 'qixi', '2027-9-15': 'midautumn', '2027-10-8': 'chongyang',
    '2028-1-26': 'spring', '2028-2-9': 'lantern', '2028-5-28': 'dragon', '2028-8-26': 'qixi', '2028-10-3': 'midautumn', '2028-10-26': 'chongyang',
    '2029-2-13': 'spring', '2029-2-27': 'lantern', '2029-6-16': 'dragon', '2029-8-16': 'qixi', '2029-9-22': 'midautumn', '2029-10-16': 'chongyang',
    '2030-2-3': 'spring', '2030-2-17': 'lantern', '2030-6-5': 'dragon', '2030-8-5': 'qixi', '2030-9-12': 'midautumn', '2030-10-5': 'chongyang',
    '2031-1-23': 'spring', '2031-2-6': 'lantern', '2031-6-24': 'dragon', '2031-8-24': 'qixi', '2031-10-1': 'midautumn', '2031-10-24': 'chongyang',
    '2032-2-11': 'spring', '2032-2-25': 'lantern', '2032-6-12': 'dragon', '2032-8-12': 'qixi', '2032-9-19': 'midautumn', '2032-10-12': 'chongyang',
    '2033-1-31': 'spring', '2033-2-14': 'lantern', '2033-6-1': 'dragon', '2033-8-1': 'qixi', '2033-9-8': 'midautumn', '2033-10-1': 'chongyang',
    '2034-2-19': 'spring', '2034-3-5': 'lantern', '2034-6-20': 'dragon', '2034-8-20': 'qixi', '2034-9-27': 'midautumn', '2034-10-20': 'chongyang',
    '2035-2-8': 'spring', '2035-2-22': 'lantern', '2035-6-10': 'dragon', '2035-8-10': 'qixi', '2035-9-16': 'midautumn', '2035-10-9': 'chongyang'
  };
  const FESTIVAL_GREGORIAN = {
    newyear: [1, 1],
    valentine: [2, 14],
    labor: [5, 1],
    national: [10, 1],
    halloween: [10, 31],
    christmas: [12, 25]
  };
  let festivalDecorMode = 'auto';
  let festivalDecorKey = '';

  function detectFestival(date) {
    const key = date.getFullYear() + '-' + (date.getMonth() + 1) + '-' + date.getDate();
    if (FESTIVAL_LUNAR_DATES[key]) return FESTIVAL_LUNAR_DATES[key];
    const month = date.getMonth() + 1;
    const day = date.getDate();
    let hit = null;
    Object.keys(FESTIVAL_GREGORIAN).forEach(function (id) {
      if (hit) return;
      const md = FESTIVAL_GREGORIAN[id];
      if (md[0] === month && md[1] === day) hit = id;
    });
    return hit;
  }

  // 经典二十四节气日期公式（1900-2100 足够准确，误差最多 1 天）。
  function solarTermDay(year, idx) {
    const ms = 31556925974.7 * (year - 1900) + SOLAR_TERM_INFO[idx] * 60000 + Date.UTC(1900, 0, 6, 2, 5);
    return new Date(ms).getUTCDate();
  }

  function detectSolarTerm(date) {
    const year = date.getFullYear();
    if (year < 1900 || year > 2100) return null;
    const idx = (date.getMonth()) * 2;
    const day = date.getDate();
    if (day === solarTermDay(year, idx)) return SOLAR_TERM_KEYS[idx];
    if (day === solarTermDay(year, idx + 1)) return SOLAR_TERM_KEYS[idx + 1];
    return null;
  }

  function resolveFestivalKey(date, mode) {
    const m = mode || 'auto';
    if (m === 'off') return null;
    const festival = detectFestival(date);
    const term = detectSolarTerm(date);
    if (m === 'festival') return festival;
    if (m === 'terms') return term;
    // 自动模式：同一天既有节日又有节气时，节日优先。
    return festival || term;
  }

  function removeFestivalDecor() {
    const existing = document.querySelector('.festival-decor');
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
    document.documentElement.removeAttribute('data-festival');
    document.documentElement.removeAttribute('data-festival-kind');
    festivalDecorKey = '';
  }

  function initFestivalDecor(mode) {
    try {
      if (typeof mode === 'string' && mode) festivalDecorMode = mode;
      const forced = new URLSearchParams(location.search).get('festival');
      if (forced === 'off') {
        removeFestivalDecor();
        return;
      }
      let id = '';
      if (forced && (FESTIVALS[forced] || SOLAR_TERMS[forced])) {
        id = forced;
      } else {
        id = resolveFestivalKey(new Date(), festivalDecorMode) || '';
      }
      if (!id) {
        removeFestivalDecor();
        return;
      }
      // 同一装饰已渲染时无需重建，避免多次拉 overview 时闪烁。
      if (festivalDecorKey === id && document.querySelector('.festival-decor')) return;
      removeFestivalDecor();
      festivalDecorKey = id;
      const isTerm = !!SOLAR_TERMS[id];
      const f = isTerm ? SOLAR_TERMS[id] : FESTIVALS[id];
      const hex = f.accent.replace('#', '');
      const rgb = parseInt(hex.substr(0, 2), 16) + ',' + parseInt(hex.substr(2, 2), 16) + ',' + parseInt(hex.substr(4, 2), 16);
      const layer = document.createElement('div');
      layer.className = 'festival-decor ' + (isTerm ? 'festival-decor--term' : 'festival-decor--festival');
      layer.setAttribute('aria-hidden', 'true');
      layer.style.setProperty('--fest-accent', f.accent);
      layer.style.setProperty('--fest-glow', 'rgba(' + rgb + ', 0.16)');
      layer.style.setProperty('--fest-glow-soft', 'rgba(' + rgb + ', 0.07)');
      document.documentElement.setAttribute('data-festival', id);
      document.documentElement.setAttribute('data-festival-kind', isTerm ? 'term' : 'festival');

      const wash = document.createElement('div');
      wash.className = 'festival-wash';
      layer.appendChild(wash);

      if (f.moon) {
        const moon = document.createElement('div');
        moon.className = 'festival-moon';
        layer.appendChild(moon);
      }

      const particles = document.createElement('div');
      particles.className = 'festival-particles';
      for (let i = 0; i < 16; i++) {
        const p = document.createElement('span');
        p.className = 'festival-particle';
        p.textContent = f.particles[i % f.particles.length];
        p.style.setProperty('--x', ((i * 37 + 11) % 100) + '%');
        p.style.setProperty('--delay', ((i * 0.73) % 1 * 12).toFixed(2) + 's');
        p.style.setProperty('--dur', (10 + (i % 5) * 2.2).toFixed(1) + 's');
        p.style.setProperty('--size', (14 + (i % 4) * 5) + 'px');
        p.style.setProperty('--drift', ((i % 2 ? 1 : -1) * (20 + (i * 7) % 50)) + 'px');
        particles.appendChild(p);
      }
      layer.appendChild(particles);

      if (isTerm) {
        const mark = document.createElement('div');
        mark.className = 'festival-term-mark';
        mark.textContent = f.name;
        layer.appendChild(mark);
      }

      const badge = document.createElement('div');
      badge.className = 'festival-badge';
      const dot = document.createElement('span');
      dot.className = 'festival-badge-dot';
      badge.appendChild(dot);
      badge.appendChild(document.createTextNode(f.emoji + ' ' + f.name + (isTerm ? ' · 节气' : '')));
      layer.appendChild(badge);
      document.body.appendChild(layer);
    } catch (e) { /* 装饰失败不影响论坛功能 */ }
  }
  try {
    const savedCart = JSON.parse(safeStorageGet('forum_shop_cart') || '{}');
    if (savedCart && typeof savedCart === 'object') state.shopCart = savedCart;
  } catch (e) { state.shopCart = {}; }

  function levelTier(level) {
    const lv = Number(level) || 1;
    if (lv >= 50) return { icon: '💎', name: '传奇', tier: 5 };
    if (lv >= 30) return { icon: '👑', name: '宗师', tier: 4 };
    if (lv >= 20) return { icon: '⭐', name: '精英', tier: 3 };
    if (lv >= 10) return { icon: '🌳', name: '资深', tier: 2 };
    if (lv >= 5) return { icon: '🌿', name: '活跃', tier: 1 };
    return { icon: '🌱', name: '新人', tier: 0 };
  }

  function equippedDecorMeta(user, slot) {
    const id = Number(user && user.equipped && user.equipped[slot]) || 0;
    const d = id ? decorState.map[id] : null;
    return d ? { id: id, name: d.name || '', asset: d.asset || '', rarity: d.rarity || 'common' } : null;
  }

  // 旧站称号：head_accessory 槽位实际承载的是称号（如「彩虹守护者」），跟随昵称显示为文字徽章。
  function appendTitleBadge(node, user) {
    const meta = equippedDecorMeta(user, 'head_accessory');
    if (!meta || !meta.name) return;
    const badge = el('span', 'title-badge tb-' + meta.id + ' rarity-' + meta.rarity, meta.name);
    badge.title = '称号：' + meta.name;
    node.appendChild(document.createTextNode(' '));
    node.appendChild(badge);
  }

  function setNameWithTitle(node, text, user) {
    clear(node);
    node.appendChild(document.createTextNode(text || ''));
    appendTitleBadge(node, user);
  }

  // 名片装扮（name_card）是个人信息卡片的背景，不显示在昵称后面。
  function applyNameCardBackground(node, user) {
    if (!node) return;
    const meta = equippedDecorMeta(user, 'name_card');
    node.classList.toggle('has-name-card-bg', !!meta);
    if (meta) {
      node.dataset.nameCard = String(meta.id);
      node.dataset.nameCardName = meta.name;
    } else {
      delete node.dataset.nameCard;
      delete node.dataset.nameCardName;
    }
  }

  function applyAvatarDecor(node, user) {
    Array.from(node.classList).forEach(function (c) {
      if (/^av[fmh]-/.test(c) || c === 'has-frame' || c === 'has-accessory') node.classList.remove(c);
    });
    const eq = (user && user.equipped) || {};
    const frameId = Number(eq.avatar_frame) || 0;
    if (frameId) {
      node.classList.add('avf-' + frameId, 'has-frame');
    }
  }

  /* ---------------- 基础工具 ---------------- */
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function firstChar(name) {
    const arr = Array.from(String(name || '').trim());
    return arr.length ? arr[0].toUpperCase() : '?';
  }

  function setAvatar(node, user) {
    clear(node);
    const u = user || {};
    const name = u.display_name || u.username || '访';
    let url = typeof u.avatar_url === 'string' ? u.avatar_url.trim() : '';
    if (/^[A-Za-z0-9._-]+\.(png|jpe?g|gif|webp)$/i.test(url)) {
      url = '/forum-avatars/' + encodeURIComponent(url);
    }
    if (/^https?:\/\//i.test(url) || /^\/forum-avatars\//.test(url)) {
      const img = document.createElement('img');
      img.alt = '';
      img.loading = 'lazy';
      img.referrerPolicy = 'no-referrer';
      img.src = url;
      img.addEventListener('error', function () {
        img.remove();
        node.textContent = firstChar(name);
      });
      node.appendChild(img);
    } else {
      node.textContent = firstChar(name);
    }
    applyAvatarDecor(node, u);
  }

  function makeAvatar(user, cls) {
    const node = el('span', 'avatar ' + (cls || ''));
    setAvatar(node, user);
    return node;
  }

  function parseDate(iso) {
    if (!iso) return null;
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function formatFull(iso) {
    const d = parseDate(iso);
    if (!d) return '';
    const pad = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function formatRelative(iso) {
    const d = parseDate(iso);
    if (!d) return '时间未知';
    const diff = Math.floor((Date.now() - d.getTime()) / 1000);
    if (diff < 60) return '刚刚';
    if (diff < 3600) return Math.floor(diff / 60) + ' 分钟前';
    if (diff < 86400) return Math.floor(diff / 3600) + ' 小时前';
    if (diff < 86400 * 30) return Math.floor(diff / 86400) + ' 天前';
    return formatFull(iso).slice(0, 10);
  }

  function timeEl(iso, prefix) {
    const span = el('span', '', (prefix || '') + formatRelative(iso));
    span.title = formatFull(iso);
    return span;
  }

  function compactNumber(n) {
    const v = Number(n) || 0;
    if (v >= 10000) return (v / 10000).toFixed(1).replace(/\.0$/, '') + 'w';
    return String(v);
  }

  function replyCountOf(d) {
    if (!d) return 0;
    if (typeof d.reply_count === 'number') return Math.max(d.reply_count, 0);
    return Math.max((Number(d.comment_count) || 0) - 1, 0);
  }

  const TAG_PALETTE = ['#4ade80', '#38bdf8', '#f472b6', '#fbbf24', '#a78bfa', '#fb7185', '#2dd4bf', '#f97316'];

  function tagColor(tag) {
    const raw = String((tag && tag.color) || '').trim();
    if (/^#[0-9a-f]{3,8}$/i.test(raw)) return raw;
    if (/^rgba?\([\d\s,.%]+\)$/i.test(raw)) return raw;
    const id = Number(tag && tag.id) || 0;
    return TAG_PALETTE[Math.abs(id) % TAG_PALETTE.length];
  }

  function getCookie(name) {
    const m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : '';
  }

  async function apiRequest(method, path, body) {
    const headers = { Accept: 'application/json' };
    const opts = { method: method, headers: headers, credentials: 'same-origin' };
    if (method !== 'GET' && method !== 'HEAD') {
      const csrf = getCookie('csrf_token');
      if (csrf) headers['X-CSRF-Token'] = csrf;
    }
    if (body !== undefined && body !== null) {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(path, opts);
    const txt = await res.text();
    let data = null;
    try { data = txt ? JSON.parse(txt) : null; } catch (e) { data = null; }
    if (!res.ok) {
      const err = new Error((data && data.error) || ('请求失败（HTTP ' + res.status + '）'));
      err.status = res.status;
      throw err;
    }
    if (!data || data.ok !== true) throw new Error((data && data.error) || '返回数据异常');
    return data;
  }

  function api(path) {
    return apiRequest('GET', path);
  }

  function showToast(message, isError) {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.className = 'toast' + (isError ? ' toast-error' : '');
    toastEl.hidden = false;
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(function () { toastEl.hidden = true; }, 2800);
  }

  /* ---------------- 站点品牌 ---------------- */
  function applySite() {
    const title = siteTitle;
    const desc = (site.description || '').trim() || '聊作品、串门子、求同好。所有发帖都在这儿，不用跳走。';
    document.title = title + ' · 社区论坛';
    document.getElementById('brand-name').textContent = title;
    document.getElementById('brand-sub').textContent = 'COMMUNITY';
    document.getElementById('brand-mark').textContent = firstChar(title);
    document.getElementById('hero-title').textContent = title;
    document.getElementById('hero-desc').textContent = desc;
  }

  /* ---------------- 后台可自定义的站点设置（由 /api/forum/overview 下发） ---------------- */
  const SITE_SETTING_DEFAULTS = {
    show_topbar: '1',
    topbar_brand: '猫HI 同好志 · 第 01 期',
    topbar_mid: '2026 秋季特辑 / 爱好者与他们的造物',
    topbar_right: '定价：免费 · 用爱发电',
    show_ticker: '1',
    show_hero: '1',
    hero_eyebrow: 'COMMUNITY · OPEN',
    hero_desc: '',
    show_hero_stats: '1',
    show_popular_bar: '1',
    show_hot_card: '1',
    show_hot_news_card: '1',
    show_recent_users_card: '1',
    feed_page_size: '10',
    feed_default_sort: 'latest',
    announcement_enabled: '0',
    announcement_text: '',
    announcement_link: '',
    announcement_closable: '1',
    festival_mode: 'auto',
    footer_note: '开放社区'
  };
  const SITE_ANNOUNCEMENT_DISMISS_KEY = 'forum_announcement_dismissed_v1';
  function siteSettingOn(key) {
    const merged = Object.assign({}, SITE_SETTING_DEFAULTS, state.siteSettings || {});
    const v = merged[key];
    return !(v === '0' || v === 'false' || v === 'off');
  }
  function applyForumSettings(incoming) {
    if (incoming && typeof incoming === 'object') {
      state.siteSettings = Object.assign({}, SITE_SETTING_DEFAULTS, incoming);
    }
    const s = Object.assign({}, SITE_SETTING_DEFAULTS, state.siteSettings || {});
    const flag = function (key) {
      const v = s[key];
      return !(v === '0' || v === 'false' || v === 'off');
    };

    const topbar = document.querySelector('.topbar');
    if (topbar) topbar.hidden = !flag('show_topbar');
    const brand = document.getElementById('topbar-brand');
    if (brand) {
      brand.textContent = s.topbar_brand || SITE_SETTING_DEFAULTS.topbar_brand;
      brand.hidden = !brand.textContent;
    }
    const mid = document.querySelector('.topbar-mid');
    if (mid) {
      mid.textContent = s.topbar_mid || '';
      mid.hidden = !mid.textContent;
    }
    const right = document.querySelector('.topbar-right');
    if (right) {
      right.textContent = s.topbar_right || '';
      right.hidden = !right.textContent;
    }
    const ticker = document.querySelector('.ticker');
    if (ticker) ticker.hidden = !flag('show_ticker');

    const hero = document.querySelector('.hero');
    if (hero) hero.hidden = !flag('show_hero');
    const eyebrow = document.getElementById('hero-eyebrow');
    if (eyebrow) eyebrow.textContent = s.hero_eyebrow || SITE_SETTING_DEFAULTS.hero_eyebrow;
    const heroDesc = document.getElementById('hero-desc');
    if (heroDesc) {
      const fallback = (state.overview && state.overview.site && state.overview.site.description)
        || (site.description || '').trim()
        || '聊作品、串门子、求同好。所有发帖都在这儿，不用跳走。';
      heroDesc.textContent = (s.hero_desc || '').trim() || fallback;
    }
    const statStrip = document.getElementById('stat-strip');
    if (statStrip) statStrip.hidden = !flag('show_hero_stats');
    const popularBar = document.querySelector('.popular-bar');
    if (popularBar) popularBar.hidden = !flag('show_popular_bar');
    const showHot = flag('show_hot_card');
    document.querySelectorAll('.hot-card:not(.news-card)').forEach(function (card) {
      card.hidden = !showHot;
    });
    if (!flag('show_hot_news_card') && hotNewsCard) hotNewsCard.hidden = true;
    if (!flag('show_recent_users_card') && recentUsersCard) recentUsersCard.hidden = true;

    const parsedPageSize = parseInt(s.feed_page_size, 10);
    const pageSize = Math.max(5, Math.min(50, isNaN(parsedPageSize) ? 10 : parsedPageSize));
    state.pageSize = pageSize;

    const allowedSorts = ['latest', 'newest', 'hot'];
    const defaultSort = allowedSorts.indexOf(s.feed_default_sort) >= 0 ? s.feed_default_sort : 'latest';
    if (!state.sortTouched) {
      state.sort = defaultSort;
    }
    document.querySelectorAll('.sort-tab').forEach(function (btn) {
      btn.classList.toggle('is-active', (btn.dataset.sort || 'latest') === state.sort);
    });

    const annBox = document.getElementById('site-announcement');
    if (annBox) {
      const annText = (s.announcement_text || '').trim();
      const annLink = (s.announcement_link || '').trim();
      const annSig = annText + '|' + annLink;
      const closable = flag('announcement_closable');
      const dismissed = closable && safeStorageGet(SITE_ANNOUNCEMENT_DISMISS_KEY) === annSig;
      const showAnn = flag('announcement_enabled') && !!annText && !dismissed;
      annBox.hidden = !showAnn;
      if (showAnn) {
        document.getElementById('site-announcement-text').textContent = annText;
        const linkEl = document.getElementById('site-announcement-link');
        if (linkEl) {
          const linkValid = !!annLink && (annLink.charAt(0) === '/' ? annLink.charAt(1) !== '/' : /^https?:\/\//.test(annLink));
          if (linkValid) {
            linkEl.href = annLink;
            linkEl.hidden = false;
            linkEl.target = annLink.charAt(0) === '/' ? '_self' : '_blank';
            linkEl.rel = 'noopener noreferrer';
          } else {
            linkEl.hidden = true;
            linkEl.removeAttribute('href');
          }
        }
        const closeEl = document.getElementById('site-announcement-close');
        if (closeEl) closeEl.hidden = !closable;
        annBox.dataset.dismissSig = annSig;
      }
    }

    const footerState = document.getElementById('footer-state');
    if (footerState) {
      const note = (s.footer_note || '').trim();
      footerState.textContent = note;
      footerState.hidden = !note;
    }

    const fm = ['auto', 'festival', 'terms', 'off'].indexOf(s.festival_mode) >= 0 ? s.festival_mode : 'auto';
    initFestivalDecor(fm);
  }

  /* ---------------- 登录态与用户卡 ---------------- */
  function isAuthed() {
    return !!(state.me && state.me.authenticated && state.me.user);
  }

  function canModerate() {
    return !!(isAuthed() && state.me.user.can_moderate);
  }

  function currentForumUserId() {
    return isAuthed() && state.me.forum_user ? state.me.forum_user.id : 0;
  }

  async function loadMe() {
    try {
      const results = await Promise.all([
        api('/api/forum/me'),
        ensureDecorationsLoaded().catch(function () { return decorState; }),
      ]);
      state.me = results[0];
      state.tagFollows = (state.me && Array.isArray(state.me.tag_follows))
        ? state.me.tag_follows.map(Number)
        : [];
    } catch (e) {
      state.tagFollows = [];
      state.me = {
        ok: true,
        authenticated: false,
        user: null,
        forum_user: null,
        stats: { discussions: 0, posts: 0 },
        economy: null,
        tag_follows: [],
        register_enabled: false,
      };
    }
    applyAuthUI();
    return state.me;
  }

  function applyAuthUI() {
    const authed = isAuthed();
    document.querySelectorAll('[data-auth-required]').forEach(function (node) {
      node.hidden = !authed;
    });
    const modUser = !!(authed && state.me.user && state.me.user.can_moderate);
    document.querySelectorAll('[data-mod-required]').forEach(function (node) {
      node.hidden = !modUser;
    });
    document.querySelectorAll('a[data-nav]').forEach(function (node) {
      const key = node.dataset.nav;
      let active = false;
      if (key === 'home') active = location.pathname === '/' || location.pathname === '/index.html';
      else if (key === 'quests') active = location.pathname === '/quests';
      else if (key === 'dress') active = location.pathname === '/dress';
      else if (key === 'shop') active = /^\/shop\/?$/.test(location.pathname);
      else if (key === 'orders') active = /^\/orders\/?$/.test(location.pathname);
      else if (key === 'favorites') active = /^\/favorites\/?$/.test(location.pathname);
      else if (key === 'learn') active = /^\/learn(?:\/|$)/.test(location.pathname);
      else if (key === 'reviews') active = /^\/reviews(?:\/|$)/.test(location.pathname);
      if (node.classList.contains('rail-link')) {
        node.classList.toggle('is-active', active);
      } else if (active) node.classList.add('pill-active');
      else if (node.classList.contains('pill')) node.classList.remove('pill-active');
    });
    document.querySelectorAll('[data-action="login"]').forEach(function (node) {
      // 用户卡/弹窗内的按钮由各自渲染逻辑处理，这里只管头部与移动条
      if (node.closest('.modal') || node.closest('#me-actions')) return;
      node.hidden = authed;
    });
    document.querySelectorAll('[data-action="register"]').forEach(function (node) {
      if (node.closest('.modal') || node.closest('#me-actions')) return;
      node.hidden = authed || !(state.me && state.me.register_enabled);
    });
    document.querySelectorAll('[data-action="logout"], [data-action="new-topic"]:not(.guest-action)').forEach(function (node) {
      node.hidden = !authed;
    });
    document.querySelectorAll('[data-action="me"]').forEach(function (node) {
      node.hidden = !authed;
      if (authed) {
        node.textContent = (state.me.forum_user && (state.me.forum_user.display_name || state.me.forum_user.username)) || state.me.user.display_name || state.me.user.username;
      }
    });
    document.querySelectorAll('[data-action="notifications"]').forEach(function (node) {
      node.hidden = !authed;
    });
    document.querySelectorAll('[data-action="reports"]').forEach(function (node) {
      node.hidden = !modUser;
    });
    if (authed) {
      refreshUnread();
    } else {
      updateNotifBadge(0);
    }
    syncTagFollowUI();

    const meAvatar = document.getElementById('me-avatar');
    const meName = document.getElementById('me-name');
    const meSub = document.getElementById('me-sub');
    const meLevel = document.getElementById('me-level');
    const meActions = document.getElementById('me-actions');
    if (!meAvatar || !meName || !meSub || !meLevel || !meActions) return;

    clear(meActions);
    const meCard = meAvatar.closest('.user-card');
    if (authed) {
      const fu = state.me.forum_user || {};
      const u = state.me.user || {};
      setAvatar(meAvatar, fu);
      setNameWithTitle(meName, fu.display_name || u.display_name || u.username, fu);
      applyNameCardBackground(meCard, fu);
      meSub.textContent = '@' + (fu.username || u.username) + ' · ' + (u.role_label || u.role || '成员');
      const ecoStats = (state.me.economy && state.me.economy.stats) || {};
      const lv = Number(ecoStats.level) || Number(fu.level) || 0;
      meLevel.textContent = lv > 0 ? ('Lv.' + lv) : '成员';
      const btnNew = el('button', 'btn btn-primary btn-sm', '＋ 发布新话题');
      btnNew.type = 'button';
      btnNew.dataset.action = 'new-topic';
      const btnProfile = el('button', 'btn btn-ghost btn-sm', '个人资料');
      btnProfile.type = 'button';
      btnProfile.dataset.action = 'profile';
      const btnAccount = el('a', 'btn btn-ghost btn-sm', '账号中心');
      btnAccount.href = '/account';
      btnAccount.title = '统一账号：资料、密码与各站点入口';
      const btnOut = el('button', 'btn btn-ghost btn-sm', '退出登录');
      btnOut.type = 'button';
      btnOut.dataset.action = 'logout';
      meActions.appendChild(btnNew);
      meActions.appendChild(btnProfile);
      meActions.appendChild(btnAccount);
      meActions.appendChild(btnOut);
    } else {
      clear(meAvatar);
      meAvatar.className = 'avatar avatar-lg';
      meAvatar.textContent = '访';
      setNameWithTitle(meName, '游客', null);
      applyNameCardBackground(meCard, null);
      const loginMode = (state.me && state.me.login_mode) || 'open';
      meSub.textContent = loginMode === 'admin_only'
        ? '本站仅站主（管理员）可登录'
        : '登录后发帖、回复与互动';
      meLevel.textContent = '游客';
      const btnLogin = el('button', 'btn btn-primary btn-sm', '登录');
      btnLogin.type = 'button';
      btnLogin.dataset.action = 'login';
      meActions.appendChild(btnLogin);
      if (state.me && state.me.register_enabled) {
        const btnReg = el('button', 'btn btn-ghost btn-sm', '注册');
        btnReg.type = 'button';
        btnReg.dataset.action = 'register';
        meActions.appendChild(btnReg);
      }
    }
    renderMeStats();
    renderMeEconomy();
  }

  function ensureDecorationsLoaded(force) {
    if (decorState.loaded && !force) return Promise.resolve(decorState);
    if (decorState.promise && !force) return decorState.promise;
    decorState.promise = api('/api/forum/decorations').then(function (data) {
      decorState.items = data.items || [];
      decorState.map = {};
      decorState.items.forEach(function (d) { decorState.map[Number(d.id)] = d; });
      decorState.loaded = true;
      decorState.promise = null;
      return decorState;
    }).catch(function () {
      decorState.promise = null;
      return decorState;
    });
    return decorState.promise;
  }

  function renderMeEconomy() {
    const box = document.getElementById('me-economy');
    if (!box) return;
    clear(box);
    if (!isAuthed()) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    const eco = (state.me && state.me.economy) || {};
    const stats = eco.stats || { exp: 0, level: 1, points: 0, exp_to_next: 100 };
    const tier = levelTier(stats.level || 1);
    const row = el('div', 'me-eco-row');
    row.appendChild(el('span', 'me-coin', '🐱 ' + (Number(stats.points) || 0) + ' 猫猫币'));
    row.appendChild(el('span', 'me-tier', tier.icon + ' ' + tier.name + ' Lv.' + (Number(stats.level) || 1)));
    box.appendChild(row);
    const expWrap = el('div', 'me-exp');
    const expTop = el('div', 'me-exp-top');
    expTop.appendChild(el('span', '', '经验值'));
    expTop.appendChild(el('span', '', (Number(stats.exp) || 0) + ' / ' + (Number(stats.exp_to_next) || 100) + ' EXP'));
    expWrap.appendChild(expTop);
    const track = el('div', 'me-exp-track');
    const fill = el('div', 'me-exp-fill');
    const next = Number(stats.exp_to_next) || 100;
    const pct = Math.max(0, Math.min(100, ((Number(stats.exp) || 0) / next) * 100));
    fill.style.width = pct.toFixed(1) + '%';
    track.appendChild(fill);
    expWrap.appendChild(track);
    box.appendChild(expWrap);
    const links = el('div', 'me-eco-links');
    [['/quests', '任务中心'], ['/dress', '装扮中心'], ['/shop', '猫猫币商城'], ['/orders', '我的订单']].forEach(function (pair) {
      const a = el('a', 'me-eco-link', pair[1]);
      a.href = pair[0];
      a.dataset.nav = pair[0].replace(/^\//, '');
      links.appendChild(a);
    });
    box.appendChild(links);
  }

  function renderMeStats() {
    const community = (state.overview && state.overview.stats) || {};
    const mine = (state.me && state.me.stats) || {};
    const dEl = document.getElementById('me-discussions');
    const pEl = document.getElementById('me-posts');
    const uEl = document.getElementById('me-users');
    if (!dEl || !pEl || !uEl) return;
    if (isAuthed()) {
      dEl.textContent = compactNumber(mine.discussions || 0);
      pEl.textContent = compactNumber(mine.posts || 0);
    } else {
      dEl.textContent = compactNumber(community.discussions || 0);
      pEl.textContent = compactNumber(community.posts || 0);
    }
    uEl.textContent = compactNumber(community.users || 0);
  }

  /* ---------------- 点赞 / 通知 / 举报（P2） ---------------- */
  function updateNotifBadge(count) {
    state.unreadCount = Math.max(0, Number(count) || 0);
    const text = state.unreadCount > 99 ? '99+' : String(state.unreadCount);
    document.querySelectorAll('[data-notif-badge]').forEach(function (badge) {
      badge.textContent = text;
      badge.hidden = !state.unreadCount;
    });
  }

  async function refreshUnread() {
    if (!isAuthed()) {
      updateNotifBadge(0);
      return;
    }
    try {
      const data = await api('/api/forum/notifications?limit=1');
      updateNotifBadge(data.unread_count || 0);
    } catch (e) { /* 通知拉取失败不影响主流程 */ }
  }

  function renderNotifications(box) {
    clear(box);
    const items = state.notifications || [];
    const head = el('div', 'notif-head');
    head.appendChild(el('span', 'muted small', items.length ? ('共 ' + items.length + ' 条通知') : ''));
    if (items.length) {
      const readAll = el('button', 'btn btn-ghost btn-sm', '全部标为已读');
      readAll.type = 'button';
      readAll.id = 'notif-read-all';
      readAll.addEventListener('click', async function () {
        readAll.disabled = true;
        try {
          await apiRequest('POST', '/api/forum/notifications/read-all', {});
          state.notifications.forEach(function (n) { n.is_read = true; });
          updateNotifBadge(0);
          renderNotifications(box);
          showToast('已全部标为已读');
        } catch (e) {
          readAll.disabled = false;
          showToast(e.message || '操作失败', true);
        }
      });
      head.appendChild(readAll);
    }
    box.appendChild(head);
    if (!items.length) {
      box.appendChild(el('div', 'state small', '暂时还没有通知。有人 @ 你或回复你的话题时会出现在这里。'));
      return;
    }
    const list = el('div', 'notif-list');
    items.forEach(function (n) {
      const row = el('button', 'notif-item' + (n.is_read ? '' : ' is-unread'));
      row.type = 'button';
      const actorName = (n.actor && (n.actor.display_name || n.actor.username)) || '有人';
      const msg = el('div', 'notif-msg');
      msg.appendChild(el('strong', '', actorName));
      msg.appendChild(document.createTextNode(' ' + (n.message || '')));
      row.appendChild(msg);
      const kindText = n.kind === 'mention' ? '@ 提及' : (n.kind === 'reply' ? '回复通知' : (n.kind === 'tag_topic' ? '版块提醒' : (n.kind === 'like' ? '点赞通知' : (n.kind === 'level_updated' ? '等级提升' : (n.kind === 'quest_done' ? '任务完成' : '通知')))));
      row.appendChild(el('div', 'notif-meta', kindText + ' · ' + formatRelative(n.created_at)));
      row.addEventListener('click', async function () {
        try {
          if (!n.is_read) {
            await apiRequest('POST', '/api/forum/notifications/' + n.id + '/read', {});
            n.is_read = true;
            updateNotifBadge(state.unreadCount - 1);
          }
        } catch (e) { /* 已读失败不阻塞跳转 */ }
        closeModal();
        if (n.discussion_id) location.href = '/d/' + n.discussion_id;
      });
      list.appendChild(row);
    });
    box.appendChild(list);
  }

  async function openNotificationsModal() {
    const box = el('div', 'notif-panel');
    box.appendChild(el('div', 'state small', '正在加载通知…'));
    openModal('通知中心', box);
    try {
      const data = await api('/api/forum/notifications?limit=30');
      state.notifications = data.items || [];
      updateNotifBadge(data.unread_count || 0);
    } catch (e) {
      clear(box);
      box.appendChild(el('p', 'form-error', e.message || '通知加载失败'));
      return;
    }
    renderNotifications(box);
  }

  function openReportModal(targetType, targetId, label) {
    if (!isAuthed()) {
      openAuthModal('login', '登录后才能举报内容');
      return;
    }
    const form = el('form', 'modal-form');
    const err = el('div', 'form-error');
    err.hidden = true;
    form.appendChild(err);
    const select = el('select', 'form-input');
    select.name = 'reason';
    ['垃圾广告', '人身攻击 / 引战', '色情低俗', '侵权抄袭', '其他'].forEach(function (reason) {
      const opt = document.createElement('option');
      opt.value = reason;
      opt.textContent = reason;
      select.appendChild(opt);
    });
    form.appendChild(makeField('举报原因', select, '举报对象：' + (label || ('#' + targetId))));
    const detail = makeTextarea('detail', '补充说明（可选）', '', 3);
    detail.maxLength = 500;
    form.appendChild(makeField('补充说明（可选）', detail));
    const submit = modalFormButtons(form, '提交举报');
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      formError(form, '');
      submit.disabled = true;
      submit.textContent = '提交中…';
      try {
        await apiRequest('POST', '/api/forum/reports', {
          target_type: targetType,
          target_id: Number(targetId),
          reason: select.value,
          detail: detail.value.trim(),
        });
        closeModal();
        showToast('举报已提交，等待版主处理');
      } catch (e2) {
        formError(form, e2.message || '提交失败');
        submit.disabled = false;
        submit.textContent = '提交举报';
      }
    });
    openModal('举报内容', form);
  }

  function renderReports(box) {
    clear(box);
    const items = state.reports || [];
    box.appendChild(el('div', 'muted small report-summary', items.length ? ('待处理 ' + items.length + ' 条举报') : ''));
    if (!items.length) {
      box.appendChild(el('div', 'state small', '当前没有待处理的举报。'));
      return;
    }
    const list = el('div', 'report-list');
    items.forEach(function (r) {
      const card = el('div', 'report-item');
      const head = el('div', 'report-head');
      head.appendChild(el('strong', '', r.target_type === 'discussion' ? '话题举报' : '回复举报'));
      head.appendChild(el('span', 'badge badge-lock', r.reason || '未说明'));
      card.appendChild(head);
      const link = el('a', 'report-target', r.target_title || ('#' + r.target_id));
      link.href = '/d/' + (r.discussion_id || r.target_id);
      link.target = '_blank';
      link.rel = 'noopener';
      card.appendChild(link);
      if (r.target_excerpt) card.appendChild(el('p', 'report-excerpt', r.target_excerpt));
      if (r.detail) card.appendChild(el('p', 'report-detail', '补充说明：' + r.detail));
      const reporter = (r.reporter && (r.reporter.display_name || r.reporter.username)) || '匿名';
      card.appendChild(el('div', 'report-meta', '举报人：' + reporter + ' · ' + formatRelative(r.created_at)));
      const actions = el('div', 'report-actions');
      const del = el('button', 'btn btn-danger btn-sm', '删除内容并处理');
      del.type = 'button';
      del.addEventListener('click', async function () {
        del.disabled = true;
        try {
          await apiRequest('POST', '/api/forum/reports/' + r.id + '/resolve', { action: 'resolved', delete_target: true });
          state.reports = state.reports.filter(function (x) { return x.id !== r.id; });
          showToast('内容已删除，举报已处理');
          renderReports(box);
          if (state.currentDetailId && String(r.discussion_id || '') === String(state.currentDetailId)) {
            await loadDetail(state.currentDetailId);
          }
        } catch (e) {
          del.disabled = false;
          showToast(e.message || '操作失败', true);
        }
      });
      const ignore = el('button', 'btn btn-ghost btn-sm', '忽略举报');
      ignore.type = 'button';
      ignore.addEventListener('click', async function () {
        ignore.disabled = true;
        try {
          await apiRequest('POST', '/api/forum/reports/' + r.id + '/resolve', { action: 'dismissed', delete_target: false });
          state.reports = state.reports.filter(function (x) { return x.id !== r.id; });
          showToast('已忽略该举报');
          renderReports(box);
        } catch (e) {
          ignore.disabled = false;
          showToast(e.message || '操作失败', true);
        }
      });
      actions.appendChild(del);
      actions.appendChild(ignore);
      card.appendChild(actions);
      list.appendChild(card);
    });
    box.appendChild(list);
  }

  async function openReportsModal() {
    if (!canModerate()) {
      showToast('需要版主权限', true);
      return;
    }
    const box = el('div', 'report-panel');
    box.appendChild(el('div', 'state small', '正在加载举报队列…'));
    openModal('举报处理队列', box);
    try {
      const data = await api('/api/forum/reports?limit=50');
      state.reports = data.items || [];
    } catch (e) {
      clear(box);
      box.appendChild(el('p', 'form-error', e.message || '举报队列加载失败'));
      return;
    }
    renderReports(box);
  }

  async function toggleDiscussionVote(id, btn) {
    if (!isAuthed()) {
      openAuthModal('login', '登录后即可点赞');
      return;
    }
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const res = await apiRequest('POST', '/api/forum/discussions/' + id + '/vote', {});
      if (state.currentDetail && state.currentDetail.discussion) {
        state.currentDetail.discussion.voted = !!res.voted;
        state.currentDetail.discussion.votes = Number(res.votes) || 0;
        renderTopicInfo(state.currentDetail.discussion);
      }
      btn.classList.toggle('is-voted', !!res.voted);
      btn.textContent = (res.voted ? '♥ 已赞 ' : '♡ 赞 ') + (Number(res.votes) || 0);
      btn.setAttribute('aria-pressed', res.voted ? 'true' : 'false');
    } catch (e) {
      showToast(e.message || '操作失败', true);
    }
    btn.disabled = false;
  }

  async function togglePostVote(post, btn) {
    if (!isAuthed()) {
      openAuthModal('login', '登录后即可点赞');
      return;
    }
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const res = await apiRequest('POST', '/api/forum/posts/' + post.id + '/vote', {});
      post.voted = !!res.voted;
      post.votes = Number(res.votes) || 0;
      btn.classList.toggle('is-voted', !!res.voted);
      btn.textContent = (res.voted ? '♥ 已赞 ' : '♡ 赞 ') + (Number(res.votes) || 0);
      btn.setAttribute('aria-pressed', res.voted ? 'true' : 'false');
    } catch (e) {
      showToast(e.message || '操作失败', true);
    }
    btn.disabled = false;
  }

  /* ---------------- 弹窗 ---------------- */
  function openModal(title, bodyNode) {
    modalTitle.textContent = title;
    clear(modalBody);
    modalBody.appendChild(bodyNode);
    modalRoot.hidden = false;
    document.body.classList.add('modal-open');
    const focusable = modalBody.querySelector('input:not([type=checkbox]), textarea, button');
    if (focusable) { try { focusable.focus(); } catch (e) { /* noop */ } }
  }

  function closeModal() {
    modalRoot.hidden = true;
    document.body.classList.remove('modal-open');
    clear(modalBody);
  }

  function formError(form, message) {
    const box = form.querySelector('.form-error');
    if (!box) return;
    box.textContent = message || '';
    box.hidden = !message;
  }

  function makeInput(name, type, placeholder, value) {
    const input = el('input', 'form-input');
    input.type = type || 'text';
    input.name = name;
    input.placeholder = placeholder || '';
    input.autocomplete = name === 'password' ? 'current-password' : 'off';
    if (value !== undefined && value !== null) input.value = value;
    return input;
  }

  function makeField(label, control, hint) {
    const wrap = el('label', 'form-field');
    wrap.appendChild(el('span', 'form-label', label));
    wrap.appendChild(control);
    if (hint) wrap.appendChild(el('span', 'form-hint', hint));
    return wrap;
  }

  function makeTextarea(name, placeholder, value, rows) {
    const area = el('textarea', 'form-textarea');
    area.name = name;
    area.placeholder = placeholder || '';
    area.rows = rows || 8;
    if (value !== undefined && value !== null) area.value = value;
    return area;
  }

  function modalFormButtons(form, submitText, onCancel) {
    const row = el('div', 'form-actions');
    const cancel = el('button', 'btn btn-ghost btn-sm', '取消');
    cancel.type = 'button';
    cancel.addEventListener('click', function () { if (onCancel) onCancel(); else closeModal(); });
    const submit = el('button', 'btn btn-primary btn-sm', submitText);
    submit.type = 'submit';
    row.appendChild(cancel);
    row.appendChild(submit);
    form.appendChild(row);
    return submit;
  }

  function openConfirmModal(title, message, okText, onOk) {
    const wrap = el('div', 'confirm-box');
    wrap.appendChild(el('p', 'confirm-text', message));
    const actions = el('div', 'form-actions');
    const cancel = el('button', 'btn btn-ghost btn-sm', '取消');
    cancel.type = 'button';
    cancel.addEventListener('click', closeModal);
    const ok = el('button', 'btn btn-danger btn-sm', okText || '确认');
    ok.type = 'button';
    ok.addEventListener('click', async function () {
      ok.disabled = true;
      try { await onOk(); } catch (err) { ok.disabled = false; showToast(err.message || '操作失败', true); }
    });
    actions.appendChild(cancel);
    actions.appendChild(ok);
    wrap.appendChild(actions);
    openModal(title, wrap);
  }

  /* ---------------- 登录 / 注册 ---------------- */
  function openAuthModal(mode, hint) {
    if (!state.me) {
      // 还没拿到 csrf Cookie 时先补一次 me
      loadMe().then(function () { openAuthModal(mode, hint); });
      return;
    }
    if (mode === 'register' && !state.me.register_enabled) {
      showToast('本站暂未开放注册', true);
      mode = 'login';
    }
    const isLogin = mode !== 'register';
    const form = el('form', 'modal-form');
    const err = el('div', 'form-error');
    err.hidden = true;
    form.appendChild(err);
    if (hint) form.appendChild(el('p', 'form-hint form-hint-top', hint));
    if (isLogin && state.me.login_mode === 'admin_only') {
      form.appendChild(el('p', 'form-hint form-hint-top', '本站仅站主（管理员）可登录。'));
    }
    const username = makeInput('username', 'text', isLogin ? '用户名 / 邮箱' : '用户名');
    username.autocomplete = 'username';
    form.appendChild(makeField('用户名', username));
    let email = null;
    let emailCode = null;
    let sendCodeBtn = null;
    let cooldownTimer = null;
    let verificationId = '';
    if (!isLogin) {
      email = makeInput('email', 'email', 'you@example.com');
      email.autocomplete = 'email';
      form.appendChild(makeField('邮箱', email, '用于接收验证码与找回账号，不会公开展示'));
      if (state.me.email_verification_required) {
        const codeField = el('div', 'form-field');
        codeField.appendChild(el('span', 'form-label', '邮箱验证码'));
        const codeRow = el('div', 'auth-code-row');
        emailCode = makeInput('email_code', 'text', '6 位验证码');
        emailCode.inputMode = 'numeric';
        emailCode.maxLength = 6;
        emailCode.autocomplete = 'one-time-code';
        sendCodeBtn = el('button', 'btn btn-ghost btn-sm', '发送验证码');
        sendCodeBtn.type = 'button';
        sendCodeBtn.addEventListener('click', async function () {
          const to = String(email.value || '').trim();
          if (!to || to.indexOf('@') < 0) { formError(form, '请先填写邮箱'); return; }
          formError(form, '');
          sendCodeBtn.disabled = true;
          sendCodeBtn.textContent = '发送中…';
          try {
            const res = await apiRequest('POST', '/api/send-email-code', { email: to });
            verificationId = res.verification_id || '';
            showToast('验证码已发送，请查收邮箱（5 分钟内有效）');
            let left = 60;
            sendCodeBtn.textContent = left + 's 后重发';
            cooldownTimer = setInterval(function () {
              left -= 1;
              if (left <= 0) {
                clearInterval(cooldownTimer); cooldownTimer = null;
                sendCodeBtn.disabled = false; sendCodeBtn.textContent = '重新发送';
              } else {
                sendCodeBtn.textContent = left + 's 后重发';
              }
            }, 1000);
          } catch (eSend) {
            sendCodeBtn.disabled = false; sendCodeBtn.textContent = '发送验证码';
            formError(form, eSend.message || '验证码发送失败');
          }
        });
        codeRow.appendChild(emailCode);
        codeRow.appendChild(sendCodeBtn);
        codeField.appendChild(codeRow);
        codeField.appendChild(el('span', 'form-hint', '需验证邮箱归属，验证码 5 分钟内有效'));
        form.appendChild(codeField);
      }
      const displayName = makeInput('display_name', 'text', '留空则使用用户名');
      form.appendChild(makeField('昵称（可选）', displayName));
    }
    const password = makeInput('password', 'password', isLogin ? '密码' : '至少 8 位');
    if (!isLogin) password.autocomplete = 'new-password';
    form.appendChild(makeField('密码', password, isLogin ? '' : '长度 8–128 位'));
    const submit = modalFormButtons(form, isLogin ? '登录' : '注册并登录');

    const canSwitch = isLogin ? !!state.me.register_enabled : true;
    if (canSwitch) {
      const switchRow = el('div', 'form-switch');
      switchRow.appendChild(el('span', 'muted small', isLogin ? '还没有账号？' : '已经有账号了？'));
      const switchBtn = el('button', 'link-btn', isLogin ? '去注册' : '去登录');
      switchBtn.type = 'button';
      switchBtn.addEventListener('click', function () { openAuthModal(isLogin ? 'register' : 'login', hint); });
      switchRow.appendChild(switchBtn);
      form.appendChild(switchRow);
    }

    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      formError(form, '');
      const data = new FormData(form);
      const payload = {
        username: String(data.get('username') || '').trim(),
        password: String(data.get('password') || ''),
      };
      if (!payload.username || !payload.password) {
        formError(form, '请填写用户名和密码');
        return;
      }
      if (!isLogin) {
        payload.email = String(data.get('email') || '').trim();
        payload.display_name = String(data.get('display_name') || '').trim();
        if (!payload.email) { formError(form, '请填写邮箱'); return; }
        if (payload.password.length < 8) { formError(form, '密码至少 8 位'); return; }
        if (state.me.email_verification_required) {
          const codeVal = String(data.get('email_code') || '').trim();
          if (!verificationId || codeVal.length !== 6) {
            formError(form, '请先获取并填写 6 位邮箱验证码');
            return;
          }
          payload.verification_id = verificationId;
          payload.email_code = codeVal;
        }
      }
      submit.disabled = true;
      submit.textContent = isLogin ? '登录中…' : '注册中…';
      try {
        await apiRequest('POST', isLogin ? '/api/auth/login' : '/api/auth/register', payload);
        await loadMe();
        closeModal();
        showToast(isLogin ? '登录成功，欢迎回来' : '注册成功，已自动登录');
        await refreshAfterAuthChange();
      } catch (e2) {
        formError(form, e2.message || '操作失败');
        submit.disabled = false;
        submit.textContent = isLogin ? '登录' : '注册并登录';
      }
    });
    openModal(isLogin ? '登录社区' : '加入社区', form);
  }

  /* ---------------- 个人资料 / 头像 / 修改密码（P2-3） ---------------- */
  async function uploadAvatarFile(file) {
    if (!file) return '';
    if (!/^image\/(jpeg|png|webp|gif)$/i.test(file.type || '')) {
      throw new Error('仅支持 JPG / PNG / WebP / GIF 图片');
    }
    if (file.size > 2 * 1024 * 1024) throw new Error('头像文件不能超过 2MB');
    const fd = new FormData();
    fd.append('file', file);
    const headers = { Accept: 'application/json' };
    const csrf = getCookie('csrf_token');
    if (csrf) headers['X-CSRF-Token'] = csrf;
    const res = await fetch('/api/forum/me/avatar', {
      method: 'POST',
      headers: headers,
      credentials: 'same-origin',
      body: fd,
    });
    const txt = await res.text();
    let data = null;
    try { data = txt ? JSON.parse(txt) : null; } catch (e) { data = null; }
    if (!res.ok || !data || data.ok !== true) {
      throw new Error((data && data.error) || ('头像上传失败（HTTP ' + res.status + '）'));
    }
    return data.avatar_url || '';
  }

  function openProfileModal() {
    if (!isAuthed()) {
      openAuthModal('login', '登录后可编辑个人资料');
      return;
    }
    const u = state.me.user || {};
    const fu = state.me.forum_user || {};
    const form = el('form', 'modal-form');
    const err = el('div', 'form-error');
    err.hidden = true;
    form.appendChild(err);

    const head = el('div', 'profile-head');
    const preview = el('div', 'avatar avatar-lg profile-avatar');
    const headInfo = el('div', 'profile-head-info');
    const uploadBtn = el('button', 'btn btn-ghost btn-sm profile-upload-btn', '上传新头像');
    uploadBtn.type = 'button';
    const uploadHint = el('span', 'form-hint', 'JPG / PNG / WebP / GIF，2MB 内，自动裁剪为 256×256');
    const fileInput = el('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/jpeg,image/png,image/webp,image/gif';
    fileInput.hidden = true;
    headInfo.appendChild(uploadBtn);
    headInfo.appendChild(uploadHint);
    head.appendChild(preview);
    head.appendChild(headInfo);
    head.appendChild(fileInput);
    form.appendChild(head);

    const displayName = makeInput('display_name', 'text', '展示给其他同好的昵称', fu.display_name || u.display_name || u.username || '');
    displayName.maxLength = 32;
    form.appendChild(makeField('昵称', displayName));
    const bio = makeTextarea('bio', '介绍一下自己（可选）', fu.bio || '', 3);
    bio.maxLength = 200;
    form.appendChild(makeField('个人简介', bio, '最多 200 个字符，会展示在话题和回复旁'));
    const avatarUrl = makeInput('avatar_url', 'text', 'https://… 或留空使用首字母头像', u.avatar_url || fu.avatar_url || '');
    form.appendChild(makeField('头像链接', avatarUrl, '也可以直接上传本地图片；清空则使用昵称首字母头像'));

    function refreshPreview() {
      const url = avatarUrl.value.trim();
      setAvatar(preview, {
        display_name: displayName.value.trim() || u.username || '我',
        avatar_url: (/^https?:\/\//i.test(url) || /^\/forum-avatars\//.test(url)) ? url : '',
      });
    }
    refreshPreview();
    displayName.addEventListener('input', refreshPreview);
    avatarUrl.addEventListener('input', refreshPreview);

    uploadBtn.addEventListener('click', function () { fileInput.click(); });
    fileInput.addEventListener('change', async function () {
      const file = fileInput.files && fileInput.files[0];
      fileInput.value = '';
      if (!file) return;
      uploadBtn.disabled = true;
      uploadBtn.textContent = '上传中…';
      formError(form, '');
      try {
        const url = await uploadAvatarFile(file);
        if (url) {
          avatarUrl.value = url;
          refreshPreview();
          await loadMe();
          showToast('头像已更新');
        }
      } catch (e) {
        formError(form, e.message || '头像上传失败');
      }
      uploadBtn.disabled = false;
      uploadBtn.textContent = '上传新头像';
    });

    const divider = el('hr', 'profile-divider');
    form.appendChild(divider);
    const footer = el('div', 'profile-footer');
    footer.appendChild(el('span', 'form-hint', '想更换登录密码？'));
    const pwdBtn = el('button', 'link-btn', '修改密码');
    pwdBtn.type = 'button';
    pwdBtn.addEventListener('click', openPasswordModal);
    footer.appendChild(pwdBtn);
    form.appendChild(footer);
    const submit = modalFormButtons(form, '保存资料');

    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      formError(form, '');
      const payload = {
        display_name: displayName.value.trim(),
        bio: bio.value.trim(),
        avatar_url: avatarUrl.value.trim(),
      };
      if (!payload.display_name) { formError(form, '昵称不能为空'); return; }
      if (Array.from(payload.display_name).length > 32) { formError(form, '昵称不能超过 32 个字符'); return; }
      submit.disabled = true;
      submit.textContent = '保存中…';
      try {
        await apiRequest('POST', '/api/forum/me/profile', payload);
        await loadMe();
        closeModal();
        showToast('个人资料已保存');
        if (state.currentDetailId) {
          await loadDetail(state.currentDetailId);
        } else if (!homeView.hidden) {
          await loadFeed();
        }
      } catch (e2) {
        formError(form, e2.message || '保存失败');
        submit.disabled = false;
        submit.textContent = '保存资料';
      }
    });
    openModal('个人资料', form);
  }

  function openPasswordModal() {
    if (!isAuthed()) {
      openAuthModal('login');
      return;
    }
    const form = el('form', 'modal-form');
    const err = el('div', 'form-error');
    err.hidden = true;
    form.appendChild(err);
    const current = makeInput('current_password', 'password', '当前密码');
    current.autocomplete = 'current-password';
    form.appendChild(makeField('当前密码', current));
    const next = makeInput('new_password', 'password', '至少 8 位');
    next.autocomplete = 'new-password';
    form.appendChild(makeField('新密码', next, '长度 8–128 位'));
    const confirm = makeInput('confirm_password', 'password', '再输入一次新密码');
    confirm.autocomplete = 'new-password';
    form.appendChild(makeField('确认新密码', confirm));
    const submit = modalFormButtons(form, '修改密码');
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      formError(form, '');
      if (!current.value) { formError(form, '请输入当前密码'); return; }
      if (next.value.length < 8) { formError(form, '新密码至少 8 位'); return; }
      if (next.value !== confirm.value) { formError(form, '两次输入的新密码不一致'); return; }
      submit.disabled = true;
      submit.textContent = '提交中…';
      try {
        await apiRequest('POST', '/api/forum/me/password', {
          current_password: current.value,
          new_password: next.value,
        });
        closeModal();
        showToast('密码已修改，下次登录请使用新密码');
      } catch (e2) {
        formError(form, e2.message || '修改失败');
        submit.disabled = false;
        submit.textContent = '修改密码';
      }
    });
    openModal('修改密码', form);
  }

  async function doLogout() {
    try {
      await apiRequest('POST', '/api/auth/logout', {});
    } catch (e) { /* 已退出也按退出处理 */ }
    await loadMe();
    showToast('已退出登录');
    await refreshAfterAuthChange();
  }

  async function refreshAfterAuthChange() {
    if (state.economyPage) {
      await loadEconomyPage(state.economyPage);
    } else if (state.currentDetailId) {
      await loadDetail(state.currentDetailId);
    } else {
      applyAuthUI();
    }
  }

  /* ---------------- 标签选择器 ---------------- */
  function flattenLeafTags() {
    const out = [];
    function walk(nodes, path) {
      (nodes || []).forEach(function (t) {
        const nextPath = path.concat([t.name]);
        if ((t.children || []).length) {
          walk(t.children, nextPath);
        } else {
          out.push({ tag: t, group: path.join(' / ') || '全部版块' });
        }
      });
    }
    walk(state.tagTree, []);
    return out;
  }

  function buildTagPicker(selectedIds) {
    const selected = new Set((selectedIds || []).map(Number));
    const box = el('div', 'tag-picker');
    function render() {
      clear(box);
      const leaves = flattenLeafTags();
      if (!leaves.length) {
        box.appendChild(el('div', 'muted small', '版块尚未加载，请刷新页面重试'));
        return;
      }
      const groups = new Map();
      leaves.forEach(function (item) {
        if (!groups.has(item.group)) groups.set(item.group, []);
        groups.get(item.group).push(item.tag);
      });
      groups.forEach(function (tags, groupName) {
        const groupEl = el('div', 'tag-picker-group');
        groupEl.appendChild(el('div', 'tag-picker-title', groupName));
        const chips = el('div', 'tag-picker-chips');
        tags.forEach(function (t) {
          const label = el('label', 'tag-option');
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.value = String(t.id);
          cb.checked = selected.has(Number(t.id));
          cb.addEventListener('change', function () {
            if (cb.checked) {
              if (selected.size >= 5) {
                cb.checked = false;
                showToast('最多选择 5 个版块', true);
                return;
              }
              selected.add(Number(t.id));
            } else {
              selected.delete(Number(t.id));
            }
            label.classList.toggle('is-checked', cb.checked);
          });
          label.classList.toggle('is-checked', cb.checked);
          label.appendChild(cb);
          const dot = el('span', 'tag-dot', firstChar(t.name));
          dot.style.background = tagColor(t);
          label.appendChild(dot);
          label.appendChild(el('span', '', t.name));
          if (t.description) label.title = t.description;
          chips.appendChild(label);
        });
        groupEl.appendChild(chips);
        box.appendChild(groupEl);
      });
    }
    render();
    return {
      node: box,
      selected: function () { return Array.from(selected); },
      refresh: render,
      addSelected: function (id) { selected.add(Number(id)); render(); },
    };
  }

  async function reloadTagTree() {
    const res = await api('/api/forum/tags');
    state.tagTree = res.tags || [];
    renderTagTree(state.tagTree);
    try {
      const ov = await api('/api/forum/overview');
      if (ov.popular_tags) renderPopularTags(ov.popular_tags);
      if (ov.stats) renderStats(ov.stats, ov.hot || []);
      applyForumSettings(ov.settings || {});
      if (state.overview) state.overview.tags = state.tagTree;
    } catch (e) { /* 侧栏统计刷新失败不影响版块树 */ }
  }

  async function quickCreateTag(raw, picker) {
    const name = String(raw || '').trim();
    if (!name) {
      showToast('请输入版块名，例如：技术 / 编程', true);
      return;
    }
    try {
      const res = await apiRequest('POST', '/api/forum/tags', { name: name });
      await reloadTagTree();
      if (picker) {
        if (picker.refresh) picker.refresh();
        if (res.tag && res.tag.id) picker.addSelected(res.tag.id);
      }
      showToast('版块「' + ((res.tag && res.tag.name) || name) + '」已就绪并选中');
    } catch (e) {
      showToast(e.message || '新建版块失败', true);
    }
  }

  function makeQuickTagCreateRow(picker) {
    if (!canModerate()) return null;
    const row = el('div', 'quick-tag-row');
    const input = makeInput('quick_tag', 'text', '快速新建版块：父/子/孙（最多 3 级）');
    const btn = el('button', 'btn btn-ghost btn-sm', '＋ 新建并选中');
    btn.type = 'button';
    let busy = false;
    async function submit() {
      if (busy) return;
      busy = true;
      btn.disabled = true;
      try { await quickCreateTag(input.value, picker); input.value = ''; }
      finally { busy = false; btn.disabled = false; }
    }
    btn.addEventListener('click', submit);
    input.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        submit();
      }
    });
    row.appendChild(input);
    row.appendChild(btn);
    return row;
  }

  async function openTagManagerModal() {
    if (!canModerate()) {
      showToast('仅管理员或编辑可以管理版块', true);
      return;
    }
    openModal('版块管理', el('div', 'state small', '正在加载版块…'));
    try {
      const res = await api('/api/forum/tags');
      renderTagManager(res.tags || []);
    } catch (e) {
      openModal('版块管理', el('div', 'state small', e.message || '版块加载失败'));
    }
  }

  function renderTagManager(tags) {
    const box = el('div', 'tag-manage');
    let total = 0;
    function countAll(list) {
      (list || []).forEach(function (t) {
        total++;
        if (t.children && t.children.length) countAll(t.children);
      });
    }
    countAll(tags);
    const top = el('div', 'tag-manage-top');
    const note = el('div', 'tag-manage-note');
    note.appendChild(el('strong', '', '版块管理'));
    note.appendChild(el('span', 'muted small', ' 共 ' + total + ' 个版块，最多 3 级；删除版块会移除话题与该版块的关联。'));
    top.appendChild(note);
    const addRoot = el('button', 'btn btn-primary btn-sm', '＋ 新建一级版块');
    addRoot.type = 'button';
    addRoot.addEventListener('click', function () { openTagEditorModal(null, null); });
    top.appendChild(addRoot);
    box.appendChild(top);

    const list = el('div', 'tag-manage-list');
    if (!tags.length) {
      list.appendChild(el('div', 'state small', '还没有版块，先新建一个吧。'));
    }
    function walk(nodes, depth) {
      (nodes || []).forEach(function (t) {
        const row = el('div', 'tag-manage-row');
        row.style.paddingLeft = (10 + depth * 20) + 'px';
        const dot = el('span', 'tag-dot', firstChar(t.name));
        dot.style.background = tagColor(t);
        row.appendChild(dot);
        const info = el('span', 'tag-manage-info');
        info.appendChild(el('strong', '', t.name));
        const meta = ['#' + t.id];
        if (depth === 0) meta.push('一级');
        else if (depth === 1) meta.push('二级');
        else meta.push('三级');
        meta.push((Number(t.discussion_count) || 0) + ' 个话题');
        info.appendChild(el('span', 'muted small', meta.join(' · ')));
        row.appendChild(info);
        const ops = el('div', 'tag-manage-ops');
        if (depth < 2) {
          const addChild = el('button', 'btn-mini', '＋ 子版块');
          addChild.type = 'button';
          addChild.addEventListener('click', function () { openTagEditorModal(null, t); });
          ops.appendChild(addChild);
        }
        const editBtn = el('button', 'btn-mini', '编辑');
        editBtn.type = 'button';
        editBtn.addEventListener('click', function () { openTagEditorModal(t, null); });
        ops.appendChild(editBtn);
        const delBtn = el('button', 'btn-mini btn-mini-danger', '删除');
        delBtn.type = 'button';
        delBtn.addEventListener('click', function () {
          openConfirmModal('删除版块', '确定删除版块「' + t.name + '」吗？' + ((t.children || []).length ? '请先删除它的子版块。' : '删除后，该版块下的话题将不再归属此版块（话题本身保留）。'), '确认删除', async function () {
            try {
              await apiRequest('DELETE', '/api/forum/tags/' + t.id);
              closeModal();
              if (state.activeTag === t.id) {
                state.activeTag = null;
                state.activeTagName = '';
              }
              await reloadTagTree();
              showToast('已删除版块「' + t.name + '」');
              if (!state.economyPage && !state.currentDetailId) loadFeed();
              await openTagManagerModal();
            } catch (e) {
              showToast(e.message || '删除版块失败', true);
              throw e;
            }
          });
        });
        ops.appendChild(delBtn);
        row.appendChild(ops);
        list.appendChild(row);
        if (t.children && t.children.length) walk(t.children, depth + 1);
      });
    }
    walk(tags, 0);
    box.appendChild(list);
    openModal('版块管理', box);
  }

  function openTagEditorModal(tag, parent) {
    const isEdit = !!tag;
    const form = el('form', 'modal-form');
    const err = el('div', 'form-error');
    err.hidden = true;
    form.appendChild(err);
    if (parent) form.appendChild(el('p', 'form-hint form-hint-top', '新建「' + parent.name + '」的子版块'));
    else if (isEdit && tag.parent_id) form.appendChild(el('p', 'form-hint form-hint-top', '编辑版块 #' + tag.id));
    else if (isEdit) form.appendChild(el('p', 'form-hint form-hint-top', '编辑一级版块 #' + tag.id));
    else form.appendChild(el('p', 'form-hint form-hint-top', '新建一级版块（如需一次建多级，可在名称里用 / 分隔）'));
    const nameInput = makeInput('name', 'text', isEdit ? '版块名称' : (parent ? '子版块名称' : '版块名称，例如：技术 / 编程'), isEdit ? (tag.name || '') : '');
    nameInput.maxLength = 30;
    form.appendChild(makeField('版块名称', nameInput));
    let colorInput = null;
    if (isEdit) {
      const colorRow = el('div', 'tag-color-row');
      colorInput = document.createElement('input');
      colorInput.type = 'color';
      colorInput.name = 'color';
      const c = /^#[0-9a-fA-F]{6}$/.test(tag.color || '') ? tag.color : '#e7662e';
      colorInput.value = c;
      colorRow.appendChild(colorInput);
      colorRow.appendChild(el('span', 'muted small', '版块主题色'));
      form.appendChild(makeField('主题色', colorRow));
    }
    const submit = modalFormButtons(form, isEdit ? '保存修改' : '创建版块');
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      formError(form, '');
      const name = nameInput.value.trim();
      if (!name) { formError(form, '请输入版块名称'); return; }
      submit.disabled = true;
      submit.textContent = isEdit ? '保存中…' : '创建中…';
      try {
        if (isEdit) {
          await apiRequest('PATCH', '/api/forum/tags/' + tag.id, { name: name, color: colorInput ? colorInput.value : undefined });
          showToast('版块已更新');
        } else {
          const payload = { name: name };
          if (parent) payload.parent_id = parent.id;
          const res = await apiRequest('POST', '/api/forum/tags', payload);
          showToast('已新建版块「' + ((res.tag && res.tag.name) || name) + '」');
        }
        await reloadTagTree();
        await openTagManagerModal();
        if (!state.economyPage && !state.currentDetailId) loadFeed();
      } catch (e2) {
        formError(form, e2.message || '保存失败');
        submit.disabled = false;
        submit.textContent = isEdit ? '保存修改' : '创建版块';
      }
    });
    openModal(isEdit ? '编辑版块' : '新建版块', form);
  }

  /* ---------------- 帖子类型模板：图集 / 连载 / 长文 / 评价测评 ---------------- */
  async function uploadPostImageFile(file) {
    if (!file) throw new Error('未选择图片');
    if (!/^image\/(jpeg|png|webp|gif)$/i.test(file.type || '')) {
      throw new Error('仅支持 JPG / PNG / WebP / GIF 图片');
    }
    if (file.size > 5 * 1024 * 1024) throw new Error('单张图片不能超过 5MB');
    const fd = new FormData();
    fd.append('file', file, file.name || 'image.png');
    const headers = { Accept: 'application/json' };
    const csrf = getCookie('csrf_token');
    if (csrf) headers['X-CSRF-Token'] = csrf;
    const res = await fetch('/api/forum/images/upload', {
      method: 'POST',
      headers: headers,
      credentials: 'same-origin',
      body: fd,
    });
    const txt = await res.text();
    let data = null;
    try { data = txt ? JSON.parse(txt) : null; } catch (e) { data = null; }
    if (!res.ok || !data || data.ok !== true) {
      throw new Error((data && data.error) || ('图片上传失败（HTTP ' + res.status + '）'));
    }
    return data.url || '';
  }

  function makeImageInsertTool(textarea) {
    const bar = el('div', 'composer-tools post-image-tools');
    const btn = el('button', 'btn btn-ghost btn-sm', '🖼 插入图片');
    btn.type = 'button';
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/jpeg,image/png,image/webp,image/gif';
    input.multiple = true;
    input.hidden = true;
    bar.appendChild(btn);
    bar.appendChild(input);
    bar.appendChild(el('span', 'muted small', '可一次选多张，插入为 Markdown 图片（单张 ≤ 5MB）'));
    btn.addEventListener('click', function () { input.click(); });
    input.addEventListener('change', async function () {
      const files = Array.prototype.slice.call(input.files || []);
      input.value = '';
      if (!files.length) return;
      btn.disabled = true;
      btn.textContent = '上传中…';
      let added = 0;
      for (let i = 0; i < files.length; i++) {
        try {
          const url = await uploadPostImageFile(files[i]);
          if (url) {
            const alt = (files[i].name || '图片').replace(/\.[^.]+$/, '').slice(0, 40);
            const md = '\n\n![' + alt + '](' + url + ')\n\n';
            textarea.value = (textarea.value || '').replace(/\s*$/, '') + md;
            added++;
          }
        } catch (e) {
          showToast(e.message || '图片上传失败', true);
        }
      }
      if (added) showToast('已插入 ' + added + ' 张图片');
      btn.disabled = false;
      btn.textContent = '🖼 插入图片';
    });
    return bar;
  }

  function makeCoverField(initial) {
    const row = el('div', 'cover-field-row');
    const input = makeInput('cover', 'text', '图片地址或点击右侧上传封面', initial || '');
    input.maxLength = 500;
    const btn = el('button', 'btn btn-ghost btn-sm', '上传封面');
    btn.type = 'button';
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/jpeg,image/png,image/webp,image/gif';
    fileInput.hidden = true;
    row.appendChild(input);
    row.appendChild(btn);
    row.appendChild(fileInput);
    btn.addEventListener('click', function () { fileInput.click(); });
    fileInput.addEventListener('change', async function () {
      const file = fileInput.files && fileInput.files[0];
      fileInput.value = '';
      if (!file) return;
      btn.disabled = true;
      btn.textContent = '上传中…';
      try {
        input.value = await uploadPostImageFile(file);
        showToast('封面已上传');
      } catch (e) {
        showToast(e.message || '封面上传失败', true);
      }
      btn.disabled = false;
      btn.textContent = '上传封面';
    });
    return { field: makeField('封面（可选）', row, '建议横向封面图；也可直接填图片链接'), input: input };
  }

  function buildGalleryEditor() {
    const box = el('div', 'gallery-editor');
    const items = [];
    const toolbar = el('div', 'gallery-editor-toolbar');
    const addBtn = el('button', 'btn btn-ghost btn-sm', '＋ 添加图片');
    addBtn.type = 'button';
    const hint = el('span', 'muted small', '支持一次选多张或直接拖入图片，最多 40 张，单张 ≤ 5MB');
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/jpeg,image/png,image/webp,image/gif';
    input.multiple = true;
    input.hidden = true;
    toolbar.appendChild(addBtn);
    toolbar.appendChild(hint);
    toolbar.appendChild(input);
    const grid = el('div', 'gallery-editor-grid');
    box.appendChild(toolbar);
    box.appendChild(grid);

    function render() {
      clear(grid);
      if (!items.length) {
        grid.appendChild(el('div', 'gallery-empty muted small', '还没有图片，点击「添加图片」或把图片拖到这里'));
        return;
      }
      items.forEach(function (it, idx) {
        const card = el('div', 'gallery-edit-item');
        const thumb = el('div', 'gallery-edit-thumb');
        if (it.uploading) {
          thumb.classList.add('is-uploading');
          thumb.textContent = '上传中…';
        } else {
          const img = document.createElement('img');
          img.src = it.url;
          img.alt = it.caption || ('图片 ' + (idx + 1));
          img.loading = 'lazy';
          thumb.appendChild(img);
        }
        card.appendChild(thumb);
        const cap = makeInput('caption_' + idx, 'text', '图片说明（可选）', it.caption || '');
        cap.maxLength = 160;
        cap.addEventListener('input', function () { it.caption = cap.value; });
        card.appendChild(cap);
        const ops = el('div', 'gallery-edit-ops');
        const up = el('button', 'btn btn-ghost btn-sm', '↑');
        up.type = 'button'; up.title = '前移'; up.disabled = idx === 0;
        up.addEventListener('click', function () { const t = items[idx - 1]; items[idx - 1] = items[idx]; items[idx] = t; render(); });
        const down = el('button', 'btn btn-ghost btn-sm', '↓');
        down.type = 'button'; down.title = '后移'; down.disabled = idx === items.length - 1;
        down.addEventListener('click', function () { const t = items[idx + 1]; items[idx + 1] = items[idx]; items[idx] = t; render(); });
        const del = el('button', 'btn btn-ghost btn-sm', '删除');
        del.type = 'button'; del.disabled = !!it.uploading;
        del.addEventListener('click', function () { items.splice(idx, 1); render(); });
        ops.appendChild(up); ops.appendChild(down); ops.appendChild(del);
        card.appendChild(ops);
        grid.appendChild(card);
      });
    }

    async function addFiles(fileList) {
      const files = Array.prototype.slice.call(fileList || []);
      if (!files.length) return;
      const room = 40 - items.length;
      if (room <= 0) { showToast('图集最多 40 张图片', true); return; }
      if (files.length > room) {
        showToast('图集最多 40 张图片，已忽略超出的图片', true);
        files.length = room;
      }
      for (let i = 0; i < files.length; i++) {
        const item = { url: '', caption: '', uploading: true, name: files[i].name || '' };
        items.push(item);
        render();
        try {
          item.url = await uploadPostImageFile(files[i]);
          item.uploading = false;
        } catch (e) {
          const pos = items.indexOf(item);
          if (pos >= 0) items.splice(pos, 1);
          showToast(e.message || '图片上传失败', true);
        }
        render();
      }
    }

    addBtn.addEventListener('click', function () { input.click(); });
    input.addEventListener('change', function () {
      const files = Array.prototype.slice.call(input.files || []);
      input.value = '';
      addFiles(files);
    });
    box.addEventListener('dragover', function (ev) { ev.preventDefault(); box.classList.add('is-dragover'); });
    box.addEventListener('dragleave', function () { box.classList.remove('is-dragover'); });
    box.addEventListener('drop', function (ev) {
      ev.preventDefault();
      box.classList.remove('is-dragover');
      if (ev.dataTransfer && ev.dataTransfer.files) addFiles(ev.dataTransfer.files);
    });
    render();
    return {
      node: box,
      getImages: function () { return items.filter(function (x) { return !!x.url; }).map(function (x) { return { url: x.url, caption: (x.caption || '').trim() }; }); },
      isUploading: function () { return items.some(function (x) { return !!x.uploading; }); },
    };
  }

  function buildSubjectPicker() {
    const wrap = el('div', 'subject-picker');
    const select = document.createElement('select');
    select.className = 'form-input';
    select.name = 'review_subject_id';
    const none = document.createElement('option');
    none.value = '';
    none.textContent = '不关联（普通话题）';
    select.appendChild(none);
    const hint = el('span', 'form-hint', '正在加载评价条目…');
    wrap.appendChild(select);
    wrap.appendChild(hint);
    let loaded = false;
    async function load() {
      if (loaded) return;
      try {
        const res = await api('/api/forum/reviews/subjects?sort=count');
        const items = res.items || [];
        (REVIEW_TYPE_KEYS || []).forEach(function (key) {
          const list = items.filter(function (s) { return s.type === key; });
          if (!list.length) return;
          const cfg = REVIEW_TYPE_CONFIG[key];
          const group = document.createElement('optgroup');
          group.label = (cfg.icon || '') + ' ' + (cfg.label || key);
          list.forEach(function (s) {
            const opt = document.createElement('option');
            opt.value = String(s.id);
            opt.textContent = (s.title || '未命名条目') + (Number(s.score) > 0 ? '（' + Number(s.score).toFixed(1) + ' 分 · ' + (s.rating_count || 0) + ' 条评价）' : '（暂无评分）');
            group.appendChild(opt);
          });
          select.appendChild(group);
        });
        hint.textContent = items.length
          ? '已载入 ' + items.length + ' 个评价条目；选中后话题页内嵌该条目的评分与评价区'
          : '评价中心还没有条目，可以先发布普通话题';
        loaded = true;
      } catch (e) {
        hint.textContent = '评价条目加载失败：' + (e.message || '请稍后重试');
      }
    }
    load();
    return { node: wrap, getValue: function () { return Number(select.value) || 0; }, load: load };
  }

  function openComposerModal(preTagId) {
    const form = el('form', 'modal-form composer-form');
    const err = el('div', 'form-error');
    err.hidden = true;
    form.appendChild(err);
    const titleInput = makeInput('title', 'text', '一句话说清你想聊什么');
    titleInput.maxLength = 100;
    form.appendChild(makeField('标题', titleInput));

    // 帖子类型模板选择器
    const typeWrap = el('div', 'post-type-picker');
    const typeButtons = {};
    let currentType = 'standard';
    Object.keys(POST_TYPE_CONFIG).forEach(function (key) {
      const cfg = POST_TYPE_CONFIG[key];
      const b = el('button', 'post-type-option' + (key === 'standard' ? ' is-active' : ''));
      b.type = 'button';
      b.dataset.type = key;
      b.appendChild(el('span', 'post-type-icon', cfg.icon));
      const txt = el('span', 'post-type-text');
      txt.appendChild(el('strong', '', cfg.label));
      txt.appendChild(el('span', '', cfg.desc));
      b.appendChild(txt);
      b.addEventListener('click', function () { selectType(key); });
      typeButtons[key] = b;
      typeWrap.appendChild(b);
    });
    form.appendChild(makeField('帖子类型', typeWrap, '不同类型使用不同模板：普通讨论、长文专栏、连载作品、图集、评价测评'));

    const typeFields = el('div', 'composer-type-fields');
    form.appendChild(typeFields);

    const subjectPicker = buildSubjectPicker();
    form.appendChild(makeField('关联评价条目（可选）', subjectPicker.node, '例如相关游戏话题可以关联到该游戏，话题页内嵌评分与评价区；评价测评帖必选'));

    const picker = buildTagPicker(preTagId ? [preTagId] : []);
    form.appendChild(makeField('发布到版块（必选 1–5 个）', picker.node));
    const quickRow = makeQuickTagCreateRow(picker);
    if (quickRow) form.appendChild(quickRow);

    const contentArea = makeTextarea('content', '写下正文… 支持 Markdown：**加粗**、列表、链接、代码块', '', 10);
    const contentField = makeField('正文', contentArea, 'Markdown 语法；原始 HTML 不会被执行');
    form.appendChild(contentField);
    form.appendChild(makeImageInsertTool(contentArea));

    // P2-5：在正文里插入内嵌投票 [poll=ID]
    const pollTools = el('div', 'composer-tools');
    const pollToggle = el('button', 'btn btn-ghost btn-sm', '📊 插入投票');
    pollToggle.type = 'button';
    pollTools.appendChild(pollToggle);
    pollTools.appendChild(el('span', 'muted small', '创建后可插入正文，读者直接点选项投票'));
    form.appendChild(pollTools);
    const pollBuilder = el('div', 'poll-builder');
    pollBuilder.hidden = true;
    const pollQ = makeInput('poll_question', 'text', '投票题目，例如：你最想先看哪篇教程？');
    pollBuilder.appendChild(makeField('投票题目', pollQ));
    const pollOpts = makeTextarea('poll_options', '每行一个选项（2-20 个）', '', 4);
    pollBuilder.appendChild(makeField('选项', pollOpts));
    const pollBuildRow = el('div', 'form-actions');
    const pollCreateBtn = el('button', 'btn btn-primary btn-sm', '创建并插入正文');
    pollCreateBtn.type = 'button';
    pollBuildRow.appendChild(pollCreateBtn);
    pollBuilder.appendChild(pollBuildRow);
    form.appendChild(pollBuilder);
    pollToggle.addEventListener('click', function () { pollBuilder.hidden = !pollBuilder.hidden; });
    pollCreateBtn.addEventListener('click', async function () {
      const question = pollQ.value.trim();
      const options = pollOpts.value.split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
      if (!question) { showToast('请填写投票题目', true); return; }
      if (options.length < 2 || options.length > 20) { showToast('投票需要 2-20 个选项', true); return; }
      pollCreateBtn.disabled = true;
      pollCreateBtn.textContent = '创建中…';
      try {
        const res = await apiRequest('POST', '/api/forum/polls', { question: question, options: options });
        const marker = '\n\n[poll=' + res.poll.id + ']\n\n';
        contentArea.value = (contentArea.value || '').replace(/\s*$/, '') + marker;
        pollBuilder.hidden = true;
        pollQ.value = '';
        pollOpts.value = '';
        showToast('投票已插入正文（#' + res.poll.id + '）');
      } catch (e) {
        showToast(e.message || '创建投票失败', true);
      }
      pollCreateBtn.disabled = false;
      pollCreateBtn.textContent = '创建并插入正文';
    });

    const typeState = {};
    function reselectStyle(select) {
      if (select) select.className = 'form-input';
      return select;
    }
    function makeTypeSelect(options) {
      const s = document.createElement('select');
      s.className = 'form-input';
      options.forEach(function (pair) {
        const o = document.createElement('option');
        o.value = pair[0];
        o.textContent = pair[1];
        s.appendChild(o);
      });
      return s;
    }

    function selectType(key) {
      if (!POST_TYPE_CONFIG[key]) key = 'standard';
      currentType = key;
      Object.keys(typeButtons).forEach(function (k) { typeButtons[k].classList.toggle('is-active', k === key); });
      clear(typeFields);
      typeState.cover = null;
      typeState.gallery = null;
      typeState.subjectRequired = key === 'review';
      const labelEl = contentField.querySelector('.form-label');
      const hintEl = contentField.querySelector('.form-hint');
      if (key === 'article') {
        labelEl.textContent = '文章正文';
        hintEl.textContent = '支持 Markdown 标题、引用、代码块；系统会自动根据二级/三级标题生成目录';
        typeState.subtitle = makeInput('subtitle', 'text', '副标题（可选）');
        typeState.subtitle.maxLength = 120;
        typeFields.appendChild(makeField('副标题（可选）', typeState.subtitle));
        typeState.summary = makeTextarea('summary', '用一两句话概括这篇文章（可选）', '', 2);
        typeState.summary.maxLength = 500;
        typeFields.appendChild(makeField('文章摘要（可选）', typeState.summary, '显示在标题下方，方便读者快速了解内容'));
        const cover = makeCoverField('');
        typeState.cover = cover.input;
        typeFields.appendChild(cover.field);
      } else if (key === 'serial') {
        labelEl.textContent = '第一章正文 / 漫画页';
        hintEl.textContent = '支持 Markdown 与多图上传；发布后作者可在作品页继续发布新章节';
        const row = el('div', 'form-grid-2');
        typeState.workKind = makeTypeSelect([['article', '连载文章'], ['comic', '连载漫画'], ['novel', '小说 / 轻小说']]);
        row.appendChild(makeField('作品形态', typeState.workKind));
        typeState.status = makeTypeSelect([['ongoing', '连载中'], ['completed', '已完结'], ['paused', '暂停更新']]);
        row.appendChild(makeField('连载状态', typeState.status));
        typeFields.appendChild(row);
        typeState.chapterTitle = makeInput('chapter_title', 'text', '第一章标题，例如：第 1 话 相遇', '第 1 章');
        typeState.chapterTitle.maxLength = 100;
        typeFields.appendChild(makeField('第一章标题', typeState.chapterTitle));
        typeState.schedule = makeInput('schedule', 'text', '更新节奏，例如：每周三、周五更新');
        typeState.schedule.maxLength = 80;
        typeFields.appendChild(makeField('更新节奏（可选）', typeState.schedule));
        typeState.summary = makeTextarea('summary', '介绍这部作品的题材、看点与阅读提示（可选）', '', 3);
        typeState.summary.maxLength = 1000;
        typeFields.appendChild(makeField('作品简介（可选）', typeState.summary));
        const cover = makeCoverField('');
        typeState.cover = cover.input;
        typeFields.appendChild(cover.field);
        typeFields.appendChild(el('p', 'composer-type-tip muted small', '漫画章节：可在正文里用「🖼 插入图片」批量上传画页，Reader 会按顺序展示。'));
      } else if (key === 'gallery') {
        labelEl.textContent = '前言 / 说明（可选）';
        hintEl.textContent = '可写拍摄地点、设备、创作说明；图片在下方单独管理，会以图集布局展示';
        typeState.gallery = buildGalleryEditor();
        typeFields.appendChild(makeField('图集图片（必选）', typeState.gallery.node, '支持拖拽上传与排序，点击图片可在话题页全屏查看'));
        typeState.layout = makeTypeSelect([['grid', '网格（等宽缩略图）'], ['masonry', '瀑布流（保留不同比例）'], ['single', '单列大图（沉浸浏览）']]);
        typeFields.appendChild(makeField('展示布局', typeState.layout));
      } else if (key === 'review') {
        labelEl.textContent = '评测正文';
        hintEl.textContent = '支持 Markdown；读者可以在话题页直接看到评分区并写评价';
        typeState.summary = makeInput('summary', 'text', '一句话结论，例如：美术惊艳，但后期节奏偏慢');
        typeState.summary.maxLength = 240;
        typeFields.appendChild(makeField('一句话结论（可选）', typeState.summary));
        const row = el('div', 'form-grid-2');
        typeState.pros = makeTextarea('pros', '优点，每行一条（可选）', '', 3);
        row.appendChild(makeField('优点（可选）', typeState.pros));
        typeState.cons = makeTextarea('cons', '缺点，每行一条（可选）', '', 3);
        row.appendChild(makeField('缺点（可选）', typeState.cons));
        typeFields.appendChild(row);
        typeState.recommend = makeInput('recommend', 'text', '适合谁玩 / 谁适合买（可选）');
        typeState.recommend.maxLength = 120;
        typeFields.appendChild(makeField('适合人群（可选）', typeState.recommend));
        typeFields.appendChild(el('p', 'composer-type-tip muted small', '请在上方「关联评价条目」里选择对应的游戏/影视/硬件等条目，话题页会内嵌该条目的综合评分、维度均分与评价列表。'));
      } else {
        labelEl.textContent = '正文';
        hintEl.textContent = 'Markdown 语法；原始 HTML 不会被执行';
      }
    }
    selectType('standard');

    const submit = modalFormButtons(form, '发布话题');

    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      formError(form, '');
      const title = titleInput.value.trim();
      const content = contentArea.value.trim();
      const tagIds = picker.selected();
      const subjectId = subjectPicker.getValue();
      if (title.length < 2) { formError(form, '标题至少需要 2 个字'); return; }
      if (!tagIds.length) { formError(form, '请至少选择一个版块'); return; }
      if (currentType === 'review' && !subjectId) { formError(form, '评价测评帖需要关联一个评价条目'); return; }
      let meta = {};
      let finalContent = content;
      if (currentType === 'article') {
        meta = {
          subtitle: (typeState.subtitle && typeState.subtitle.value.trim()) || '',
          summary: (typeState.summary && typeState.summary.value.trim()) || '',
          cover: (typeState.cover && typeState.cover.value.trim()) || '',
        };
      } else if (currentType === 'serial') {
        meta = {
          work_kind: (typeState.workKind && typeState.workKind.value) || 'article',
          status: (typeState.status && typeState.status.value) || 'ongoing',
          chapter_title: (typeState.chapterTitle && typeState.chapterTitle.value.trim()) || '第 1 章',
          schedule: (typeState.schedule && typeState.schedule.value.trim()) || '',
          summary: (typeState.summary && typeState.summary.value.trim()) || '',
          cover: (typeState.cover && typeState.cover.value.trim()) || '',
        };
      } else if (currentType === 'gallery') {
        if (!typeState.gallery) { formError(form, '图集配置初始化失败'); return; }
        if (typeState.gallery.isUploading()) { formError(form, '图片还在上传中，请稍候再发布'); return; }
        const images = typeState.gallery.getImages();
        if (!images.length) { formError(form, '图集至少需要上传一张图片'); return; }
        meta = { layout: (typeState.layout && typeState.layout.value) || 'grid', images: images };
        if (!finalContent) finalContent = '共 ' + images.length + ' 张图片';
      } else if (currentType === 'review') {
        const splitLines = function (v) { return String(v || '').split(/\r?\n/).map(function (x) { return x.trim(); }).filter(Boolean).slice(0, 8); };
        meta = {
          summary: (typeState.summary && typeState.summary.value.trim()) || '',
          pros: splitLines(typeState.pros && typeState.pros.value),
          cons: splitLines(typeState.cons && typeState.cons.value),
          recommend: (typeState.recommend && typeState.recommend.value.trim()) || '',
        };
      }
      if (!finalContent) { formError(form, '正文不能为空'); return; }
      submit.disabled = true;
      submit.textContent = '发布中…';
      try {
        const payload = {
          title: title,
          content: finalContent,
          tag_ids: tagIds,
          post_type: currentType,
          meta: meta,
          review_subject_id: subjectId || null,
        };
        const res = await apiRequest('POST', '/api/forum/discussions', payload);
        closeModal();
        showToast('话题已发布');
        location.href = '/d/' + res.id;
      } catch (e2) {
        formError(form, e2.message || '发布失败');
        submit.disabled = false;
        submit.textContent = '发布话题';
      }
    });
    openModal('发布新话题', form);
  }

  /* ---------------- 首页 ---------------- */
  function setTickerText(text) {
    document.querySelectorAll('.ticker-copy').forEach(function (node) { node.textContent = text; });
  }

  function renderStats(stats, hot) {
    const s = stats || {};
    document.getElementById('stat-discussions').textContent = compactNumber(s.discussions || 0);
    document.getElementById('stat-tags').textContent = compactNumber(s.leaf_tags || s.tags || 0);
    document.getElementById('stat-users').textContent = compactNumber(s.users || 0);
    const parts = ['共 ' + (s.discussions || 0) + ' 个话题', (s.posts || 0) + ' 条回复', (s.users || 0) + ' 位同好'];
    (hot || []).map(function (h) { return (h.title || '').trim(); }).filter(Boolean).slice(0, 10).forEach(function (title) {
      parts.push(title);
    });
    parts.push('欢迎来到 ' + siteTitle);
    setTickerText(parts.join('   ·   '));
    const footer = document.getElementById('footer-state');
    if (footer) {
      const note = ((state.siteSettings && state.siteSettings.footer_note) || '开放社区').trim();
      footer.textContent = (note ? note + ' · ' : '') + '共 ' + (s.discussions || 0) + ' 个话题';
    }
    renderMeStats();
  }

  function renderPopularTags(tags) {
    clear(popularTagsEl);
    const list = (tags || []).slice(0, 10);
    if (!list.length) {
      popularTagsEl.appendChild(el('span', 'muted small', '暂无标签'));
      return;
    }
    list.forEach(function (t) {
      const btn = el('button', 'pop-tag');
      btn.type = 'button';
      btn.appendChild(el('span', '', t.name));
      btn.appendChild(el('b', '', compactNumber(t.discussion_count || 0)));
      btn.addEventListener('click', function () { selectTag(t.id, t.name); });
      popularTagsEl.appendChild(btn);
    });
  }

  function isTagFollowed(tagId) {
    return state.tagFollows.map(Number).indexOf(Number(tagId)) >= 0;
  }

  async function toggleTagFollow(tagId, tagName) {
    if (!isAuthed()) {
      openAuthModal('login', '登录后即可关注版块');
      return;
    }
    try {
      const res = await apiRequest('POST', '/api/forum/tags/' + tagId + '/follow', {});
      const id = Number(tagId);
      if (res.following) {
        if (!isTagFollowed(id)) state.tagFollows.push(id);
      } else {
        state.tagFollows = state.tagFollows.filter(function (x) { return Number(x) !== id; });
      }
      showToast((res.following ? '已关注版块「' : '已取消关注版块「') + (tagName || '') + '」');
      syncTagFollowUI();
      if (state.followedOnly) loadFeed();
    } catch (e) {
      showToast(e.message || '关注版块失败', true);
    }
  }

  function syncTagFollowUI() {
    const authed = isAuthed();
    if (followedTagsBtn) followedTagsBtn.hidden = !authed;
    if (followedTagsCount) followedTagsCount.textContent = state.tagFollows.length ? String(state.tagFollows.length) : '';
    document.querySelectorAll('.tag-follow-btn').forEach(function (btn) {
      const id = Number(btn.dataset.tagId);
      const on = isTagFollowed(id);
      btn.textContent = on ? '★' : '☆';
      btn.classList.toggle('is-following', on);
      btn.title = on ? '取消关注版块' : '关注版块';
      btn.setAttribute('aria-label', on ? '取消关注版块' : '关注版块');
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (feedFollowBtn) {
      const show = !state.followedOnly && state.activeTag !== null;
      feedFollowBtn.hidden = !show;
      if (show) {
        const on = isTagFollowed(state.activeTag);
        feedFollowBtn.textContent = on ? '★ 已关注版块' : '☆ 关注版块';
        feedFollowBtn.classList.toggle('is-following', on);
        feedFollowBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
      }
    }
  }

  function makeTagRow(t, isChild) {
    const btn = el('div', 'tag-row' + (state.activeTag === t.id ? ' is-active' : ''));
    btn.tabIndex = 0;
    btn.setAttribute('role', 'button');
    btn.dataset.tagId = String(t.id);
    if (!isChild && (t.children || []).length) {
      btn.appendChild(el('span', 'tag-caret', '▾'));
    }
    const dot = el('span', 'tag-dot', firstChar(t.name));
    dot.style.background = tagColor(t);
    btn.appendChild(dot);
    btn.appendChild(el('span', 'tag-name', t.name));
    btn.appendChild(el('span', 'tag-count', compactNumber(t.discussion_count || 0)));
    const followBtn = el('button', 'tag-follow-btn', isTagFollowed(t.id) ? '★' : '☆');
    followBtn.type = 'button';
    followBtn.dataset.tagId = String(t.id);
    followBtn.addEventListener('click', function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      toggleTagFollow(t.id, t.name);
    });
    btn.appendChild(followBtn);
    btn.title = t.description ? (t.name + ' · ' + t.description) : t.name;
    btn.addEventListener('click', function () { selectTag(t.id, t.name); });
    btn.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        selectTag(t.id, t.name);
      }
    });
    return btn;
  }

  function renderTagTree(tags) {
    clear(tagTreeEl);
    state.tagTree = tags || [];
    if (!state.tagTree.length) {
      tagTreeEl.appendChild(el('div', 'state small', '暂无版块'));
      return;
    }
    state.tagTree.forEach(function (t) {
      const group = el('div', 'tag-group is-collapsed');
      const row = makeTagRow(t, false);
      group.appendChild(row);
      const children = t.children || [];
      if (children.length) {
        const box = el('div', 'tag-children');
        function appendLevel(nodes, parentBox, depth) {
          (nodes || []).forEach(function (c) {
            parentBox.appendChild(makeTagRow(c, true));
            if (c.children && c.children.length) {
              const sub = el('div', 'tag-children tag-children-deep');
              appendLevel(c.children, sub, depth + 1);
              parentBox.appendChild(sub);
            }
          });
        }
        appendLevel(children, box, 1);
        group.appendChild(box);
        const caret = row.querySelector('.tag-caret');
        const syncCaret = function () {
          if (caret) caret.textContent = group.classList.contains('is-collapsed') ? '▸' : '▾';
        };
        const setCollapsed = function (collapsed) {
          group.classList.toggle('is-collapsed', !!collapsed);
          syncCaret();
        };
        // 根版块默认收起，避免首屏版块树过长；点箭头展开，点整行筛选话题时也顺手展开
        syncCaret();
        if (caret) {
          caret.addEventListener('click', function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
            setCollapsed(!group.classList.contains('is-collapsed'));
          });
        }
        row.addEventListener('click', function () { setCollapsed(false); });
        row.addEventListener('keydown', function (ev) {
          if (ev.key === 'ArrowRight') { ev.preventDefault(); ev.stopPropagation(); setCollapsed(false); }
          else if (ev.key === 'ArrowLeft') { ev.preventDefault(); ev.stopPropagation(); setCollapsed(true); }
        });
      }
      tagTreeEl.appendChild(group);
    });
    syncTagFollowUI();
  }

  function updateActiveTagUI() {
    allTagsBtn.classList.toggle('is-active', !state.followedOnly && state.activeTag === null);
    if (followedTagsBtn) followedTagsBtn.classList.toggle('is-active', state.followedOnly);
    tagTreeEl.querySelectorAll('.tag-row').forEach(function (row) {
      const active = !state.followedOnly && Number(row.dataset.tagId) === state.activeTag;
      row.classList.toggle('is-active', active);
      if (active) {
        const group = row.closest('.tag-group');
        if (group && group.classList.contains('is-collapsed')) {
          group.classList.remove('is-collapsed');
          const caret = group.querySelector('.tag-caret');
          if (caret) caret.textContent = '▾';
        }
      }
    });
    feedHeading.textContent = state.followedOnly ? '我关注的版块' : (state.activeTag === null ? (state.q ? '搜索结果' : '全部话题') : state.activeTagName);
    syncTagFollowUI();
  }

  async function toggleFeedLike(d, btn) {
    if (!isAuthed()) {
      openAuthModal('login', '登录后即可点赞');
      return;
    }
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const res = await apiRequest('POST', '/api/forum/discussions/' + d.id + '/vote', {});
      d.voted = !!res.voted;
      d.votes = Number(res.votes) || 0;
      btn.classList.toggle('is-active', d.voted);
      btn.textContent = (d.voted ? '♥ ' : '♡ ') + compactNumber(d.votes) + ' 赞';
      btn.setAttribute('aria-pressed', d.voted ? 'true' : 'false');
      if (state.currentDetail && state.currentDetail.discussion && Number(state.currentDetail.discussion.id) === Number(d.id)) {
        state.currentDetail.discussion.voted = d.voted;
        state.currentDetail.discussion.votes = d.votes;
        if (!detailView.hidden) renderTopicInfo(state.currentDetail.discussion);
      }
    } catch (e) {
      showToast(e.message || '操作失败', true);
    }
    btn.disabled = false;
  }

  async function toggleFeedBookmark(d, btn) {
    if (!isAuthed()) {
      openAuthModal('login', '登录后即可收藏话题');
      return;
    }
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      const res = await apiRequest('POST', '/api/forum/discussions/' + d.id + '/bookmark', {});
      d.bookmarked = !!res.bookmarked;
      btn.classList.toggle('is-active', d.bookmarked);
      btn.textContent = d.bookmarked ? '★ 已收藏' : '☆ 收藏';
      btn.setAttribute('aria-pressed', d.bookmarked ? 'true' : 'false');
      if (state.currentDetail && state.currentDetail.discussion && Number(state.currentDetail.discussion.id) === Number(d.id)) {
        state.currentDetail.bookmarked = d.bookmarked;
      }
      showToast(d.bookmarked ? '已收藏话题' : '已取消收藏');
    } catch (e) {
      showToast(e.message || '操作失败', true);
    }
    btn.disabled = false;
  }

  async function copyShareText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try { await navigator.clipboard.writeText(text); return true; } catch (e) { /* fall through */ }
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    return ok;
  }

  async function shareDiscussion(d) {
    if (!d || !d.id) return;
    const url = location.origin + '/d/' + d.id;
    const ok = await copyShareText(url);
    showToast(ok ? '话题链接已复制，可以分享给朋友了' : '复制失败，请从地址栏复制链接', !ok);
  }

  function openTipModal(d) {
    if (!d || !d.id) return;
    if (!isAuthed()) {
      openAuthModal('login', '登录后即可给帖子投币');
      return;
    }
    const wrap = el('div', 'tip-modal');
    wrap.appendChild(el('p', 'tip-modal-title', '给「' + (d.title || '这个话题') + '」投币'));
    const meId = currentForumUserId();
    if (meId && d.user && Number(d.user.id) === Number(meId)) {
      wrap.appendChild(el('p', 'muted small', '不能给自己的帖子投币哦。'));
      openModal('投币', wrap);
      return;
    }
    wrap.appendChild(el('p', 'muted small', '投币会从你的猫猫币余额扣除，直接转给作者；每条帖子每天最多投 3 次。'));
    const group = el('div', 'tip-actions');
    [1, 3, 5].forEach(function (amount) {
      const b = el('button', 'tip-btn', '投 ' + amount + ' 🐱');
      b.type = 'button';
      b.addEventListener('click', async function () {
        group.querySelectorAll('button').forEach(function (x) { x.disabled = true; });
        try {
          const res = await apiRequest('POST', '/api/forum/shop/tip', { discussionId: d.id, amount: amount });
          showToast('投币成功！作者收到 ' + res.amount + ' 枚，你还有 ' + res.left + ' 猫猫币');
          closeModal();
          await loadMe();
        } catch (e) {
          showToast(e.message || '投币失败', true);
          group.querySelectorAll('button').forEach(function (x) { x.disabled = false; });
        }
      });
      group.appendChild(b);
    });
    wrap.appendChild(group);
    openModal('给帖子投币', wrap);
  }

  function buildFeedCard(d) {
    const card = el('article', 'card feed-card');

    const top = el('div', 'feed-top');
    top.appendChild(makeAvatar(d.user, ''));
    const author = el('div', 'feed-author');
    const userName = (d.user && (d.user.display_name || d.user.username)) || '匿名同好';
    const authorName = el('strong', '', userName);
    appendTitleBadge(authorName, d.user);
    author.appendChild(authorName);
    const sub = [];
    if (d.user && d.user.username) sub.push('@' + d.user.username);
    sub.push(formatRelative(d.created_at));
    const subSpan = el('span', '', sub.join(' · '));
    subSpan.title = formatFull(d.created_at);
    author.appendChild(subSpan);
    top.appendChild(author);

    const tags = el('div', 'feed-tags');
    const ptype = postTypeOf(d);
    if (ptype !== 'standard') {
      const ptBadge = el('span', 'post-type-badge pt-' + ptype, postTypeLabel(d));
      tags.appendChild(ptBadge);
      const pm = postTypeMeta(d);
      if (ptype === 'serial') {
        tags.appendChild(el('span', 'post-type-sub', SERIAL_STATUS_LABELS[pm.status] || '连载中'));
      } else if (ptype === 'gallery' && Array.isArray(pm.images)) {
        tags.appendChild(el('span', 'post-type-sub', pm.images.length + ' 图'));
      }
    }
    if (d.is_sticky) tags.appendChild(el('span', 'badge badge-pin', '置顶'));
    if (d.tag_sticky) tags.appendChild(el('span', 'badge badge-sub-pin', '版内置顶'));
    if (d.is_locked) tags.appendChild(el('span', 'badge badge-lock', '已锁定'));
    if (d.has_best_answer) tags.appendChild(el('span', 'badge badge-best', '最佳答案'));
    (d.tags || []).slice(0, 2).forEach(function (t) {
      tags.appendChild(el('span', 'tag-chip', t.name));
    });
    top.appendChild(tags);
    card.appendChild(top);

    const title = el('a', 'feed-title', d.title || '未命名话题');
    title.href = '/d/' + d.id;
    card.appendChild(title);

    if (d.excerpt) {
      const ex = cleanExcerpt(d.excerpt);
      if (ex) card.appendChild(el('p', 'feed-excerpt', ex));
    }

    const footer = el('div', 'feed-footer');
    footer.appendChild(el('span', 'metric', '💬 ' + compactNumber(replyCountOf(d)) + ' 回复'));
    const likeBtn = el('button', 'metric feed-act-btn feed-like-btn' + (d.voted ? ' is-active' : ''), (d.voted ? '♥ ' : '♡ ') + compactNumber(d.votes || 0) + ' 赞');
    likeBtn.type = 'button';
    likeBtn.setAttribute('aria-pressed', d.voted ? 'true' : 'false');
    likeBtn.addEventListener('click', function (ev) { ev.preventDefault(); ev.stopPropagation(); toggleFeedLike(d, likeBtn); });
    footer.appendChild(likeBtn);
    const bmBtn = el('button', 'metric feed-act-btn feed-bm-btn' + (d.bookmarked ? ' is-active' : ''), d.bookmarked ? '★ 已收藏' : '☆ 收藏');
    bmBtn.type = 'button';
    bmBtn.setAttribute('aria-pressed', d.bookmarked ? 'true' : 'false');
    bmBtn.addEventListener('click', function (ev) { ev.preventDefault(); ev.stopPropagation(); toggleFeedBookmark(d, bmBtn); });
    footer.appendChild(bmBtn);
    const tipBtn = el('button', 'metric feed-act-btn feed-tip-btn', '🐱 投币');
    tipBtn.type = 'button';
    tipBtn.addEventListener('click', function (ev) { ev.preventDefault(); ev.stopPropagation(); openTipModal(d); });
    footer.appendChild(tipBtn);
    const collectBtn = el('button', 'metric feed-act-btn feed-collect-btn', '归类');
    collectBtn.type = 'button';
    collectBtn.addEventListener('click', function (ev) { ev.preventDefault(); ev.stopPropagation(); openAddToCollectionModal(d.id, d.title); });
    footer.appendChild(collectBtn);
    const shareBtn = el('button', 'metric feed-act-btn feed-share-btn', '分享');
    shareBtn.type = 'button';
    shareBtn.addEventListener('click', function (ev) { ev.preventDefault(); ev.stopPropagation(); shareDiscussion(d); });
    footer.appendChild(shareBtn);
    if (d.views > 0) footer.appendChild(el('span', 'metric', '◉ ' + compactNumber(d.views) + ' 浏览'));
    const lastUser = d.last_user && (d.last_user.display_name || d.last_user.username);
    const last = el('span', 'last-reply');
    last.appendChild(document.createTextNode('最后回复 '));
    last.appendChild(timeEl(d.last_posted_at));
    if (lastUser) last.appendChild(document.createTextNode(' · ' + lastUser));
    footer.appendChild(last);
    card.appendChild(footer);

    return card;
  }

  function renderPager() {
    clear(pagerEl);
    const pageSize = Math.max(1, state.pageSize);
    const totalPages = Math.max(1, Math.ceil((state.total || 0) / pageSize));
    if (totalPages <= 1) return;
    const prev = el('button', '', '← 上一页');
    prev.type = 'button';
    prev.disabled = state.page <= 1;
    prev.addEventListener('click', function () { gotoPage(state.page - 1); });
    const info = el('span', 'page-info', '第 ' + state.page + ' / ' + totalPages + ' 页');
    const next = el('button', '', '下一页 →');
    next.type = 'button';
    next.disabled = state.page >= totalPages;
    next.addEventListener('click', function () { gotoPage(state.page + 1); });
    pagerEl.appendChild(prev);
    pagerEl.appendChild(info);
    pagerEl.appendChild(next);
  }

  function gotoPage(page) {
    if (page < 1) return;
    state.page = page;
    loadFeed();
    const feed = document.getElementById('feed');
    if (feed && feed.scrollIntoView) feed.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function syncHomeUrl() {
    if (detailView.hidden === false) return;
    const params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.activeTag !== null) params.set('tag', String(state.activeTag));
    const qs = params.toString();
    const next = '/' + (qs ? '?' + qs : '');
    if (location.pathname + location.search !== next) {
      try { history.replaceState({ forum: true }, '', next); } catch (e) { /* noop */ }
    }
  }

  async function loadFeed() {
    const seq = ++state.feedSeq;
    updateActiveTagUI();
    clear(pagerEl);
    clear(feedList);
    feedList.appendChild(el('div', 'state', '正在加载话题…'));
    const params = new URLSearchParams();
    params.set('page', String(Math.max(1, state.page)));
    params.set('limit', String(state.pageSize));
    params.set('sort', state.sort);
    if (state.followedOnly) params.set('followed', '1');
    if (state.activeTag !== null) params.set('tag', String(state.activeTag));
    if (state.q) params.set('q', state.q);

    try {
      const data = await api('/api/forum/discussions?' + params.toString());
      if (seq !== state.feedSeq) return;
      state.total = data.total || 0;
      state.pageSize = data.page_size || state.pageSize;
      state.page = data.page || state.page;
      feedCount.textContent = state.total ? ('共 ' + state.total + ' 个话题') : '';
      clear(feedList);
      const items = data.items || [];
      if (!items.length) {
        const box = el('div', 'state');
        box.appendChild(el('div', 'empty-title', state.followedOnly ? '还没有关注的版块' : '没有找到相关话题'));
        let emptyHint = state.q ? '换个关键词，或清空搜索后再看看。' : '这个版块暂时还没有话题，来发第一帖吧。';
        if (state.followedOnly) emptyHint = '点击左侧版块右侧的 ☆ 关注版块，这里会汇总关注版块的话题，新话题也会通知你。';
        box.appendChild(document.createTextNode(emptyHint));
        feedList.appendChild(box);
        renderPager();
        return;
      }
      const frag = document.createDocumentFragment();
      items.forEach(function (d) { frag.appendChild(buildFeedCard(d)); });
      feedList.appendChild(frag);
      renderPager();
    } catch (err) {
      if (seq !== state.feedSeq) return;
      clear(feedList);
      const box = el('div', 'state');
      box.appendChild(el('div', 'empty-title', '话题加载失败'));
      box.appendChild(document.createTextNode(err.message || '网络异常，请稍后再试'));
      feedList.appendChild(box);
    }
  }

  function selectTag(tagId, tagName) {
    state.activeTag = tagId;
    state.activeTagName = tagName || '';
    state.followedOnly = false;
    state.page = 1;
    syncHomeUrl();
    loadFeed();
    if (window.innerWidth <= 820) {
      const feed = document.getElementById('feed');
      if (feed && feed.scrollIntoView) feed.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function renderHot(container, items) {
    clear(container);
    const list = (items || []).slice(0, 8);
    if (!list.length) {
      container.appendChild(el('div', 'state small', '暂无热门帖子'));
      return;
    }
    list.forEach(function (d, idx) {
      const a = el('a', 'hot-item');
      a.href = '/d/' + d.id;
      a.appendChild(el('span', 'hot-rank', String(idx + 1).padStart(2, '0')));
      const body = el('div', 'hot-body');
      body.appendChild(el('div', 'hot-title', d.title || '未命名话题'));
      const meta = el('div', 'hot-meta');
      const firstTag = (d.tags || [])[0];
      if (firstTag) meta.appendChild(el('span', 'tag-chip', firstTag.name));
      meta.appendChild(el('span', '', '💬 ' + compactNumber(replyCountOf(d))));
      meta.appendChild(el('span', '', '♥ ' + compactNumber(d.votes || 0)));
      body.appendChild(meta);
      a.appendChild(body);
      a.appendChild(el('span', 'hot-dot'));
      container.appendChild(a);
    });
  }

  function formatHotValue(n) {
    n = Number(n) || 0;
    if (n >= 1e8) return (n / 1e8).toFixed(1).replace(/\.0$/, '') + '亿';
    if (n >= 1e4) return (n / 1e4).toFixed(1).replace(/\.0$/, '') + '万';
    return String(n);
  }

  async function loadRecentUsersWidget() {
    if (!recentUsersCard || !recentUsersList) return;
    if (!siteSettingOn('show_recent_users_card')) {
      recentUsersCard.hidden = true;
      return;
    }
    try {
      const res = await api('/api/forum/recent-users?limit=8');
      const items = res.items || [];
      clear(recentUsersList);
      if (!items.length) {
        recentUsersCard.hidden = true;
        return;
      }
      items.forEach(function (u) {
        const row = el('button', 'recent-user-row');
        row.type = 'button';
        row.appendChild(makeAvatar(u, 'avatar-sm'));
        const info = el('span', 'recent-user-info');
        info.appendChild(el('strong', '', u.display_name || u.username || '同好'));
        const sub = ['@' + (u.username || '')];
        if (u.join_time) sub.push(formatRelative(u.join_time));
        info.appendChild(el('span', 'muted small', sub.join(' · ')));
        row.appendChild(info);
        row.addEventListener('click', function () { openUserProfileModal(u.id); });
        recentUsersList.appendChild(row);
      });
      recentUsersCard.hidden = false;
    } catch (e) {
      recentUsersCard.hidden = true;
    }
  }

  async function loadHotNewsWidget() {
    if (!hotNewsCard || !hotNewsList) return;
    if (!siteSettingOn('show_hot_news_card')) {
      hotNewsCard.hidden = true;
      return;
    }
    try {
      const res = await api('/api/forum/hot-news');
      const items = (res.items || []).slice(0, 12);
      clear(hotNewsList);
      if (!items.length) {
        hotNewsCard.hidden = true;
        return;
      }
      if (hotNewsUpdated) hotNewsUpdated.textContent = res.updated ? ('更新于 ' + res.updated) : 'HOT NEWS';
      items.forEach(function (it, idx) {
        const a = el('a', 'hot-item news-item');
        if (it.url) {
          a.href = it.url;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
        } else {
          a.href = '#';
          a.addEventListener('click', function (ev) { ev.preventDefault(); });
        }
        a.appendChild(el('span', 'hot-rank', String(idx + 1).padStart(2, '0')));
        const body = el('div', 'hot-body');
        body.appendChild(el('div', 'hot-title', it.title || ''));
        const meta = el('div', 'hot-meta');
        if (it.label) meta.appendChild(el('span', 'news-label', it.label));
        if (Number(it.hot) > 0) meta.appendChild(el('span', '', '🔥 ' + formatHotValue(it.hot)));
        body.appendChild(meta);
        a.appendChild(body);
        hotNewsList.appendChild(a);
      });
      hotNewsCard.hidden = false;
    } catch (e) {
      hotNewsCard.hidden = true;
    }
  }

  function loadHomeWidgets() {
    loadRecentUsersWidget();
    loadHotNewsWidget();
  }

  async function loadHome() {
    state.currentDetailId = null;
    state.currentDetail = null;
    state.economyPage = '';
    state.followedOnly = false;
    homeView.hidden = false;
    detailView.hidden = true;
    if (economyView) economyView.hidden = true;
    notFoundView.hidden = true;
    document.title = siteTitle + ' · 社区论坛';
    if (!state.me) {
      try { await initialMePromise; } catch (e) { /* noop */ }
    }
    if (!decorState.loaded) {
      try { await ensureDecorationsLoaded(); } catch (e) { /* noop */ }
    }

    const usp = new URLSearchParams(location.search);
    const qParam = (usp.get('q') || '').trim();
    if (qParam) {
      state.q = qParam;
      searchInput.value = qParam;
    }

    try {
      const overview = await api('/api/forum/overview');
      state.overview = overview;
      applyForumSettings(overview.settings || {});
      if (overview.site && overview.site.title) {
        document.getElementById('hero-title').textContent = overview.site.title;
      }
      renderStats(overview.stats || {}, overview.hot || []);
      state.tagTree = overview.tags || [];
      renderTagTree(state.tagTree);
      renderPopularTags(overview.popular_tags || []);
      renderHot(hotListEl, overview.hot || []);
      renderHot(detailHotEl, overview.hot || []);
      loadHomeWidgets();

      const tagParam = usp.get('tag');
      if (tagParam) {
        const found = findTag(Number(tagParam));
        if (found) {
          state.activeTag = found.id;
          state.activeTagName = found.name;
        }
      } else if (!qParam) {
        state.activeTag = null;
        state.activeTagName = '';
      }
    } catch (err) {
      clear(tagTreeEl);
      tagTreeEl.appendChild(el('div', 'state small', '版块加载失败'));
      clear(hotListEl);
      hotListEl.appendChild(el('div', 'state small', '热门加载失败'));
      clear(popularTagsEl);
      popularTagsEl.appendChild(el('span', 'muted small', '数据暂时不可用'));
      clear(feedList);
      const box = el('div', 'state');
      box.appendChild(el('div', 'empty-title', '论坛数据暂时无法加载'));
      box.appendChild(document.createTextNode(err.message || '请稍后刷新重试'));
      feedList.appendChild(box);
      return;
    }
    await loadFeed();
  }

  function findTag(id) {
    if (!id) return null;
    let found = null;
    function walk(nodes) {
      (nodes || []).forEach(function (t) {
        if (found) return;
        if (Number(t.id) === Number(id)) { found = t; return; }
        if (t.children && t.children.length) walk(t.children);
      });
    }
    walk(state.tagTree);
    return found;
  }

  /* ---------------- 帖子详情 ---------------- */
  function findPost(postId) {
    const posts = (state.currentDetail && state.currentDetail.posts) || [];
    for (let i = 0; i < posts.length; i++) {
      if (Number(posts[i].id) === Number(postId)) return posts[i];
    }
    return null;
  }

  function openEditPostModal(post) {
    const form = el('form', 'modal-form');
    const err = el('div', 'form-error');
    err.hidden = true;
    form.appendChild(err);
    const initial = post.content_source || post.content_text || '';
    const area = makeTextarea('content', '编辑正文… 支持 Markdown', initial, 10);
    form.appendChild(makeField('编辑正文', area, '支持 Markdown；原始 HTML 不会被执行'));
    const submit = modalFormButtons(form, '保存修改');
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      formError(form, '');
      const content = area.value.trim();
      if (!content) { formError(form, '正文不能为空'); return; }
      submit.disabled = true;
      submit.textContent = '保存中…';
      try {
        await apiRequest('PATCH', '/api/forum/posts/' + post.id, { content: content });
        closeModal();
        showToast('修改已保存');
        if (state.currentDetailId) await loadDetail(state.currentDetailId);
      } catch (e2) {
        formError(form, e2.message || '保存失败');
        submit.disabled = false;
        submit.textContent = '保存修改';
      }
    });
    openModal(post && post.is_first ? '编辑正文' : '编辑回复', form);
  }

  function openEditTopicModal(d) {
    const form = el('form', 'modal-form');
    const err = el('div', 'form-error');
    err.hidden = true;
    form.appendChild(err);
    const titleInput = makeInput('title', 'text', '话题标题', d.title || '');
    titleInput.maxLength = 100;
    form.appendChild(makeField('标题', titleInput));
    const selected = (d.tags || []).map(function (t) { return t.id; });
    const picker = buildTagPicker(selected);
    form.appendChild(makeField('发布到版块（必选 1–5 个）', picker.node));
    const quickRow = makeQuickTagCreateRow(picker);
    if (quickRow) form.appendChild(quickRow);
    const submit = modalFormButtons(form, '保存修改');
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      formError(form, '');
      const title = titleInput.value.trim();
      const tagIds = picker.selected();
      if (title.length < 2) { formError(form, '标题至少需要 2 个字'); return; }
      if (!tagIds.length) { formError(form, '请至少选择一个版块'); return; }
      submit.disabled = true;
      submit.textContent = '保存中…';
      try {
        await apiRequest('PATCH', '/api/forum/discussions/' + d.id, { title: title, tag_ids: tagIds });
        closeModal();
        showToast('话题信息已更新');
        if (state.currentDetailId) await loadDetail(state.currentDetailId);
      } catch (e2) {
        formError(form, e2.message || '保存失败');
        submit.disabled = false;
        submit.textContent = '保存修改';
      }
    });
    openModal('编辑话题', form);
  }

  function buildPostCard(p, index, topicAuthorId) {
    const d = (state.currentDetail && state.currentDetail.discussion) || {};
    const card = el('article', 'card post-card');
    if (p.is_first) card.classList.add('post-first');
    if (p.is_pinned && !p.is_first) card.classList.add('is-pinned');
    if (p.id) card.id = 'post-' + p.id;
    const head = el('div', 'post-head');
    head.appendChild(makeAvatar(p.user, 'avatar-sm'));
    const author = el('div', 'post-author');
    const name = (p.user && (p.user.display_name || p.user.username)) || '匿名同好';
    const nameEl = el('strong', 'author-link', name);
    if (p.user && p.user.id) {
      nameEl.title = '查看资料卡';
      nameEl.addEventListener('click', function () { openUserProfileModal(p.user.id); });
    }
      appendTitleBadge(nameEl, p.user);
    author.appendChild(nameEl);
    appendIdentityChips(author, p.user);
    const sub = [];
    if (p.user && p.user.username) sub.push('@' + p.user.username);
    if (p.user && p.user.level > 0) sub.push('Lv.' + p.user.level);
    sub.push(formatRelative(p.created_at));
    const subEl = el('span', '', sub.join(' · '));
    subEl.title = formatFull(p.created_at);
    author.appendChild(subEl);
    if (p.reply_to_post_id) {
      const ref = el('span', 'reply-ref', '↪ 回复 #' + (p.reply_to_number || '?') + ' ' + (p.reply_to_author || '同好'));
      ref.title = '点击查看被回复的楼层';
      ref.addEventListener('click', function () {
        const target = document.getElementById('post-' + p.reply_to_post_id);
        if (target && target.scrollIntoView) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
      author.appendChild(ref);
    }
    head.appendChild(author);
    const isOp = p.is_first || p.number === 1 || (topicAuthorId && p.user && p.user.id === topicAuthorId);
    if (p.is_pinned && !p.is_first) {
      const pinBadge = el('span', 'badge badge-pin post-pin-badge', '📌 置顶回复');
      pinBadge.title = '管理员已把这条回复置顶到回复区最上方';
      head.appendChild(pinBadge);
    }
    const floor = el('span', 'floor-badge' + (isOp ? ' op' : ''), isOp ? ('#' + (p.number || 1) + ' · 楼主') : ('#' + (p.number || index + 1)));
    head.appendChild(floor);
    card.appendChild(head);

    const body = el('div', 'post-body');
    if (!fillPostBody(body, p)) {
      body.appendChild(el('p', 'muted', '（这层楼没有可显示的正文）'));
    }
    card.appendChild(body);
    const foot = buildPostFoot(p, index, topicAuthorId, { showVote: true });
    if (foot) card.appendChild(foot);
    return card;
  }

  function highlightCodeBlocks(root) {
    if (!root || !window.hljs) return;
    root.querySelectorAll('pre code').forEach(function (block) {
      if (block.getAttribute('data-highlighted')) return;
      try { window.hljs.highlightElement(block); } catch (e) { /* 高亮失败不影响正文 */ }
    });
  }

  function fillPostBody(container, p) {
    const html = (p && typeof p.content_html === 'string') ? p.content_html.trim() : '';
    if (!html) return false;
    container.innerHTML = html;
    container.querySelectorAll('a[href]').forEach(function (a) {
      const href = a.getAttribute('href') || '';
      if (/^https?:\/\//i.test(href)) {
        a.target = '_blank';
        a.rel = 'noopener noreferrer nofollow';
      }
    });
    hydratePostContent(container);
    highlightCodeBlocks(container);
    return true;
  }

  function buildPostFoot(p, index, topicAuthorId, opts) {
    opts = opts || {};
    const d = (state.currentDetail && state.currentDetail.discussion) || {};
    const isMain = !!opts.isMain;
    const foot = el('div', 'post-foot' + (isMain ? ' post-foot-main' : ''));
    if (!isMain) {
      const meta = el('div', 'post-foot-meta');
      const postVoteBtn = el('button', 'vote-btn vote-btn-sm' + (p.voted ? ' is-voted' : ''), (p.voted ? '♥ 已赞 ' : '♡ 赞 ') + (Number(p.votes) || 0));
      postVoteBtn.type = 'button';
      postVoteBtn.setAttribute('aria-pressed', p.voted ? 'true' : 'false');
      postVoteBtn.addEventListener('click', function () { togglePostVote(p, postVoteBtn); });
      meta.appendChild(postVoteBtn);
      const exact = el('span', '', formatFull(p.created_at));
      if (exact.textContent) meta.appendChild(exact);
      if (p.updated_at) meta.appendChild(el('span', 'edited-mark', '已编辑'));
      foot.appendChild(meta);
    }

    const meId = currentForumUserId();
    const mod = canModerate();
    const owner = !!(meId && p.user && p.user.id === meId);
    const locked = !!d.is_locked;
    const canEdit = owner && (!locked || mod);
    const canDelete = !p.is_first && (owner || mod) && (!locked || mod);
    const showReport = isAuthed() && !owner;
    const name = (p.user && (p.user.display_name || p.user.username)) || '匿名同好';
    const actions = el('div', 'post-actions');
    if (isAuthed() && (!locked || mod)) {
      const replyBtn = el('button', 'btn-mini', '回复');
      replyBtn.type = 'button';
      replyBtn.addEventListener('click', function () {
        setReplyTarget({ postId: p.id, number: p.number || (index + 1), author: name });
      });
      actions.appendChild(replyBtn);
    }
    if (canEdit) {
      const editBtn = el('button', 'btn-mini', isMain ? '编辑正文' : '编辑');
      editBtn.type = 'button';
      editBtn.addEventListener('click', function () { openEditPostModal(p); });
      actions.appendChild(editBtn);
    }
    if (mod && !isMain && !p.is_first && !p.is_deleted) {
      const pinBtn = el('button', 'btn-mini', p.is_pinned ? '取消置顶' : '置顶回复');
      pinBtn.type = 'button';
      pinBtn.title = p.is_pinned ? '取消这条回复的置顶' : '把这条回复置顶到回复区最上方';
      pinBtn.addEventListener('click', async function () {
        pinBtn.disabled = true;
        try {
          await apiRequest('POST', '/api/forum/posts/' + p.id + '/pin', { pinned: !p.is_pinned });
          showToast(p.is_pinned ? '已取消楼层置顶' : '已将该回复置顶');
          if (state.currentDetailId) await loadDetail(state.currentDetailId);
        } catch (e2) {
          showToast(e2.message || '置顶操作失败', true);
          pinBtn.disabled = false;
        }
      });
      actions.appendChild(pinBtn);
    }
    if (canDelete) {
      const delBtn = el('button', 'btn-mini btn-mini-danger', '删除');
      delBtn.type = 'button';
      delBtn.addEventListener('click', function () {
        openConfirmModal('删除回复', '确定删除这条回复吗？删除后将不再显示在话题中。', '确认删除', async function () {
          await apiRequest('DELETE', '/api/forum/posts/' + p.id);
          closeModal();
          showToast('回复已删除');
          if (state.currentDetailId) await loadDetail(state.currentDetailId);
        });
      });
      actions.appendChild(delBtn);
    }
    if (showReport) {
      const reportBtn = el('button', 'btn-mini btn-mini-muted', '举报');
      reportBtn.type = 'button';
      reportBtn.addEventListener('click', function () {
        openReportModal('post', p.id, isMain ? '话题正文' : ('#' + (p.number || index + 1) + ' 楼回复'));
      });
      actions.appendChild(reportBtn);
    }
    if (actions.childNodes.length) foot.appendChild(actions);
    if (isMain && !foot.childNodes.length) return null;
    return foot;
  }

  function renderTopicInfo(d) {
    clear(topicInfoEl);
    const title = el('div', 'card-title');
    title.appendChild(el('span', '', '话题信息'));
    title.appendChild(el('span', 'card-title-en', 'TOPIC'));
    topicInfoEl.appendChild(title);

    const list = el('div', 'info-list');
    function row(label, value) {
      const r = el('div', 'info-row');
      r.appendChild(el('span', '', label));
      r.appendChild(el('strong', '', value));
      list.appendChild(r);
    }
    row('回复数', String(replyCountOf(d)));
    row('点赞数', String(d.votes || 0));
    if (d.views > 0) row('浏览量', String(d.views));
    row('发布时间', formatFull(d.created_at) || '未知');
    row('最后回复', formatFull(d.last_posted_at) || '未知');
    const status = [];
    if (d.is_sticky) status.push('置顶');
    if (d.tag_sticky) status.push('版块内置顶');
    if (d.is_locked) status.push('已锁定');
    if (d.has_best_answer) status.push('有最佳答案');
    row('状态', status.length ? status.join(' / ') : '正常讨论');
    topicInfoEl.appendChild(list);
  }

  function renderTopicActions(d) {
    clear(topicActionsEl);
    const meId = currentForumUserId();
    const mod = canModerate();
    const owner = !!(meId && d.user && d.user.id === meId);
    const canReport = isAuthed() && !owner;
    if (!owner && !mod && !canReport) {
      topicActionsEl.hidden = true;
      return;
    }
    topicActionsEl.hidden = false;
    const title = el('div', 'card-title');
    title.appendChild(el('span', '', mod || owner ? (mod ? '管理操作' : '话题操作') : '话题反馈'));
    title.appendChild(el('span', 'card-title-en', mod ? 'MOD' : (owner ? 'OWNER' : 'REPORT')));
    topicActionsEl.appendChild(title);

    const box = el('div', 'topic-action-list');
    function addBtn(label, cls, handler) {
      const b = el('button', 'btn btn-ghost btn-sm ' + (cls || ''), label);
      b.type = 'button';
      b.addEventListener('click', handler);
      box.appendChild(b);
    }
    function moderate(patch, doneText) {
      return async function () {
        try {
          await apiRequest('PATCH', '/api/forum/discussions/' + d.id + '/moderation', patch);
          showToast(doneText);
          if (state.currentDetailId) await loadDetail(state.currentDetailId);
        } catch (e) { showToast(e.message || '操作失败', true); }
      };
    }
    if (mod) {
      addBtn(d.is_sticky ? '取消置顶' : '置顶话题', d.is_sticky ? '' : 'is-accent', moderate({ is_sticky: !d.is_sticky }, d.is_sticky ? '已取消置顶' : '话题已全局置顶'));
      addBtn(d.tag_sticky ? '取消版块内置顶' : '版块内置顶', d.tag_sticky ? '' : '', moderate({ tag_sticky: !d.tag_sticky }, d.tag_sticky ? '已取消版块内置顶' : '话题已在本版块内置顶（仅版块页生效）'));
      addBtn(d.is_locked ? '解锁话题' : '锁定话题', d.is_locked ? 'is-accent' : '', moderate({ is_locked: !d.is_locked }, d.is_locked ? '话题已解锁' : '话题已锁定'));
      addBtn(d.has_best_answer ? '取消最佳答案' : '标记最佳答案', d.has_best_answer ? '' : 'is-accent', moderate({ has_best_answer: !d.has_best_answer }, d.has_best_answer ? '已取消最佳答案' : '已标记最佳答案'));
    }
    if (owner || mod) {
      if (!d.is_locked || mod) {
        addBtn('编辑主题', '', function () { openEditTopicModal(d); });
      }
      addBtn('删除主题', 'btn-danger-ghost', function () {
        openConfirmModal('删除话题', '确定删除这个话题吗？话题下的所有回复将一并隐藏。', '确认删除', async function () {
          await apiRequest('DELETE', '/api/forum/discussions/' + d.id);
          closeModal();
          showToast('话题已删除');
          location.href = '/';
        });
      });
    }
    if (canReport) {
      addBtn('举报话题', '', function () { openReportModal('discussion', d.id, d.title || ('#' + d.id)); });
    }
    topicActionsEl.appendChild(box);
  }

  function renderReplyBox(d) {
    clear(replyBoxEl);
    if (!detailView.hidden === false) return;
    if (!isAuthed()) {
      const card = el('section', 'card reply-card reply-guest');
      card.appendChild(el('div', 'reply-guest-title', '登录后参与讨论'));
      card.appendChild(el('p', 'muted small', '登录即可回复话题、发布新帖，并管理自己的内容。'));
      const row = el('div', 'form-actions form-actions-left');
      const login = el('button', 'btn btn-primary btn-sm', '登录');
      login.type = 'button';
      login.dataset.action = 'login';
      const reg = el('button', 'btn btn-ghost btn-sm', '注册账号');
      reg.type = 'button';
      reg.dataset.action = 'register';
      row.appendChild(login);
      row.appendChild(reg);
      card.appendChild(row);
      replyBoxEl.appendChild(card);
      return;
    }
    const mod = canModerate();
    if (d.is_locked && !mod) {
      const card = el('section', 'card reply-card reply-guest');
      card.appendChild(el('div', 'reply-guest-title', '话题已锁定'));
      card.appendChild(el('p', 'muted small', '该话题已被管理员锁定，暂时不能继续回复。'));
      replyBoxEl.appendChild(card);
      return;
    }
    const card = el('section', 'card reply-card');
    card.appendChild(el('div', 'card-title'))
      .appendChild(el('span', '', '发表回复'));
    const form = el('form', 'modal-form reply-form');
    const err = el('div', 'form-error');
    err.hidden = true;
    form.appendChild(err);
    const targetBar = el('div', 'reply-target');
    targetBar.hidden = true;
    function syncTargetBar() {
      clear(targetBar);
      const t = state.replyTarget;
      if (!t) { targetBar.hidden = true; return; }
      targetBar.hidden = false;
      targetBar.appendChild(el('span', 'reply-target-text', '↪ 回复 #' + t.number + ' ' + t.author));
      const clearBtn = el('button', 'btn-mini', '取消回复');
      clearBtn.type = 'button';
      clearBtn.addEventListener('click', function () {
        state.replyTarget = null;
        syncTargetBar();
      });
      targetBar.appendChild(clearBtn);
    }
    syncTargetBar();
    form.appendChild(targetBar);
    const area = makeTextarea('content', '写下你的回复… 支持 Markdown', '', 5);
    form.appendChild(area);

    // P2-5：自定义表情库 + 快捷表情
    const emojiTools = el('div', 'composer-tools');
    const emojiToggle = el('button', 'btn btn-ghost btn-sm', '😊 表情');
    emojiToggle.type = 'button';
    emojiTools.appendChild(emojiToggle);
    emojiTools.appendChild(el('span', 'muted small', '支持自定义表情图片，插入为 Markdown 图片'));
    form.appendChild(emojiTools);
    const emojiPanel = el('div', 'emoji-panel');
    emojiPanel.hidden = true;
    form.appendChild(emojiPanel);
    function insertAtCursor(text) {
      const start = typeof area.selectionStart === 'number' ? area.selectionStart : area.value.length;
      const end = typeof area.selectionEnd === 'number' ? area.selectionEnd : area.value.length;
      area.value = area.value.slice(0, start) + text + area.value.slice(end);
      const pos = start + text.length;
      try { area.setSelectionRange(pos, pos); } catch (e) { /* noop */ }
      area.focus();
    }
    const DEFAULT_EMOJIS = ['😀', '😂', '🥹', '😎', '🤔', '😭', '😡', '👍', '👏', '❤️', '🔥', '🎉', '🐱', '✨', '💡', '🙏'];
    function renderEmojiPanel() {
      clear(emojiPanel);
      const quick = el('div', 'emoji-grid');
      DEFAULT_EMOJIS.forEach(function (ch) {
        const b = el('button', 'emoji-btn', ch);
        b.type = 'button';
        b.addEventListener('click', function () { insertAtCursor(ch); });
        quick.appendChild(b);
      });
      emojiPanel.appendChild(quick);
      const customHead = el('div', 'emoji-custom-head');
      customHead.appendChild(el('span', 'muted small', '我的自定义表情'));
      const uploadLabel = el('label', 'btn btn-ghost btn-sm emoji-upload-btn', '＋ 上传表情');
      const uploadInput = document.createElement('input');
      uploadInput.type = 'file';
      uploadInput.accept = 'image/png,image/jpeg,image/gif,image/webp';
      uploadInput.hidden = true;
      uploadLabel.appendChild(uploadInput);
      uploadInput.addEventListener('change', async function () {
        const file = uploadInput.files && uploadInput.files[0];
        if (!file) return;
        if (file.size > 1024 * 1024) { showToast('表情图片不能超过 1MB', true); uploadInput.value = ''; return; }
        try {
          const em = await uploadEmojiFile(file);
          insertAtCursor('![' + (em.name || '表情').replace(/[\[\]]/g, '') + '](' + em.url + ')');
          showToast('表情已插入');
          await loadEmojiPanelCustom();
        } catch (e) { showToast(e.message || '上传表情失败', true); }
        uploadInput.value = '';
      });
      customHead.appendChild(uploadLabel);
      emojiPanel.appendChild(customHead);
      const customGrid = el('div', 'emoji-grid emoji-custom-grid');
      emojiPanel.appendChild(customGrid);
      loadEmojiPanelCustom(customGrid);
    }
    let emojisLoaded = false;
    async function loadEmojiPanelCustom(grid) {
      const target = grid || emojiPanel.querySelector('.emoji-custom-grid');
      if (!target) return;
      if (!emojisLoaded || !state.emojiCache) {
        try {
          const res = await api('/api/forum/me/emojis');
          state.emojiCache = res.items || [];
          emojisLoaded = true;
        } catch (e) { state.emojiCache = []; }
      }
      const items = state.emojiCache || [];
      if (!items.length) {
        clear(target);
        target.appendChild(el('span', 'muted small', '还没有自定义表情，点右上角上传一张（PNG/JPG/GIF/WebP，≤1MB）'));
        return;
      }
      clear(target);
      items.forEach(function (em) {
        const wrap = el('span', 'emoji-custom-item');
        const b = el('button', 'emoji-btn emoji-img-btn');
        b.type = 'button';
        b.title = em.name || '表情';
        const img = document.createElement('img');
        img.src = em.url;
        img.alt = em.name || '表情';
        img.loading = 'lazy';
        b.appendChild(img);
        b.addEventListener('click', function () {
          const alt = String(em.name || '表情').replace(/[\[\]]/g, '');
          insertAtCursor('![' + alt + '](' + em.url + ')');
        });
        wrap.appendChild(b);
        const del = el('button', 'emoji-del-btn', '×');
        del.type = 'button';
        del.title = '删除这个表情';
        del.addEventListener('click', async function () {
          try {
            await apiRequest('DELETE', '/api/forum/me/emojis/' + em.id);
            state.emojiCache = (state.emojiCache || []).filter(function (x) { return x.id !== em.id; });
            loadEmojiPanelCustom();
            showToast('表情已删除');
          } catch (e) { showToast(e.message || '删除失败', true); }
        });
        wrap.appendChild(del);
        target.appendChild(wrap);
      });
    }
    emojiToggle.addEventListener('click', function () {
      emojiPanel.hidden = !emojiPanel.hidden;
      if (!emojiPanel.hidden) renderEmojiPanel();
    });

    const row = el('div', 'form-actions');
    if (d.is_locked && mod) row.appendChild(el('span', 'muted small', '话题已锁定，版主仍可回复'));
    const submit = el('button', 'btn btn-primary btn-sm', '发表回复');
    submit.type = 'submit';
    row.appendChild(submit);
    form.appendChild(row);
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      formError(form, '');
      const content = area.value.trim();
      if (!content) { formError(form, '回复内容不能为空'); return; }
      submit.disabled = true;
      submit.textContent = '发送中…';
      try {
        const payload = { content: content };
        if (state.replyTarget && state.replyTarget.postId) payload.parent_post_id = state.replyTarget.postId;
        const res = await apiRequest('POST', '/api/forum/discussions/' + d.id + '/replies', payload);
        showToast('回复已发布（#' + res.number + ' 楼）');
        state.replyTarget = null;
        await loadDetail(d.id);
        const cards = postListEl.querySelectorAll('.post-card');
        if (cards.length) {
          const lastCard = cards[cards.length - 1];
          if (lastCard.scrollIntoView) lastCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      } catch (e2) {
        formError(form, e2.message || '回复失败');
        submit.disabled = false;
        submit.textContent = '发表回复';
      }
    });
    card.appendChild(form);
    replyBoxEl.appendChild(card);
  }

  /* ---------------- 帖子类型模板渲染：专栏 / 图集 / 连载 / 内嵌评价 ---------------- */

  function articleReadingMinutes(p) {
    const raw = (p && (p.content_source || p.content_html || '')) || '';
    const text = String(raw).replace(/<[^>]*>/g, '').replace(/\s+/g, '');
    return Math.max(1, Math.round(text.length / 350));
  }

  function renderArticleHeroInto(parent, d, pm, firstPost) {
    const hero = el('section', 'article-hero');
    if (pm.cover) {
      const cover = el('div', 'article-cover');
      const img = document.createElement('img');
      img.src = pm.cover;
      img.alt = d.title || '文章封面';
      img.loading = 'eager';
      cover.appendChild(img);
      hero.appendChild(cover);
    }
    const body = el('div', 'article-hero-body');
    const badges = el('div', 'article-hero-badges');
    badges.appendChild(el('span', 'post-type-badge pt-article', '📝 专栏文章'));
    badges.appendChild(el('span', 'article-read-time', '预计阅读 ' + articleReadingMinutes(firstPost) + ' 分钟'));
    body.appendChild(badges);
    if (pm.subtitle) body.appendChild(el('p', 'article-subtitle', pm.subtitle));
    if (pm.summary) body.appendChild(el('p', 'article-summary', pm.summary));
    hero.appendChild(body);
    parent.appendChild(hero);
  }

  function decorateArticleBody(parent, mainBody) {
    if (!mainBody) return;
    mainBody.classList.add('article-prose');
    const headings = Array.prototype.slice.call(mainBody.querySelectorAll('h2, h3')).filter(function (h) {
      return (h.textContent || '').trim().length > 0;
    });
    if (headings.length < 2) return;
    const toc = el('nav', 'article-toc');
    toc.setAttribute('aria-label', '文章目录');
    const titleRow = el('div', 'article-toc-head');
    titleRow.appendChild(el('strong', '', '目录'));
    titleRow.appendChild(el('span', 'muted small', headings.length + ' 个章节'));
    toc.appendChild(titleRow);
    const list = el('div', 'article-toc-list');
    headings.forEach(function (h, idx) {
      if (!h.id) h.id = 'article-heading-' + idx;
      const b = el('button', 'article-toc-item toc-' + h.tagName.toLowerCase());
      b.type = 'button';
      b.textContent = h.textContent.trim();
      b.addEventListener('click', function () {
        const target = document.getElementById(h.id);
        if (target && target.scrollIntoView) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      list.appendChild(b);
    });
    toc.appendChild(list);
    parent.insertBefore(toc, mainBody);
  }

  function renderReviewDigestInto(parent, d, pm) {
    const hasAny = pm.summary || (Array.isArray(pm.pros) && pm.pros.length) || (Array.isArray(pm.cons) && pm.cons.length) || pm.recommend;
    if (!hasAny) return;
    const box = el('section', 'review-digest');
    box.appendChild(el('div', 'review-digest-kicker', '⭐ 评测结论卡'));
    if (pm.summary) {
      box.appendChild(el('p', 'review-verdict', pm.summary));
    }
    const grid = el('div', 'review-digest-grid');
    if (Array.isArray(pm.pros) && pm.pros.length) {
      const col = el('div', 'review-digest-col is-pros');
      col.appendChild(el('strong', '', '👍 优点'));
      const ul = el('ul', '');
      pm.pros.forEach(function (x) { ul.appendChild(el('li', '', x)); });
      col.appendChild(ul);
      grid.appendChild(col);
    }
    if (Array.isArray(pm.cons) && pm.cons.length) {
      const col = el('div', 'review-digest-col is-cons');
      col.appendChild(el('strong', '', '👎 缺点'));
      const ul = el('ul', '');
      pm.cons.forEach(function (x) { ul.appendChild(el('li', '', x)); });
      col.appendChild(ul);
      grid.appendChild(col);
    }
    if (grid.childNodes.length) box.appendChild(grid);
    if (pm.recommend) {
      box.appendChild(el('p', 'review-recommend', '🎯 适合人群：' + pm.recommend));
    }
    parent.appendChild(box);
  }

  function openGalleryLightbox(images, startIndex) {
    if (!images || !images.length) return;
    let idx = Math.max(0, Math.min(images.length - 1, Number(startIndex) || 0));
    const overlay = el('div', 'gallery-lightbox');
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', '图集查看');
    const top = el('div', 'lightbox-top');
    const counter = el('span', 'lightbox-counter', '');
    const closeBtn = el('button', 'lightbox-close', '✕');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', '关闭');
    top.appendChild(counter);
    top.appendChild(closeBtn);
    const stage = el('div', 'lightbox-stage');
    const prevBtn = el('button', 'lightbox-nav lightbox-prev', '‹');
    prevBtn.type = 'button'; prevBtn.setAttribute('aria-label', '上一张');
    const nextBtn = el('button', 'lightbox-nav lightbox-next', '›');
    nextBtn.type = 'button'; nextBtn.setAttribute('aria-label', '下一张');
    const img = document.createElement('img');
    img.className = 'lightbox-img';
    img.alt = '';
    const caption = el('div', 'lightbox-caption', '');
    stage.appendChild(prevBtn);
    stage.appendChild(img);
    stage.appendChild(nextBtn);
    overlay.appendChild(top);
    overlay.appendChild(stage);
    overlay.appendChild(caption);
    document.body.appendChild(overlay);
    document.body.classList.add('lightbox-open');

    function paint() {
      const it = images[idx];
      img.src = it.url;
      img.alt = it.caption || ('图片 ' + (idx + 1));
      caption.textContent = it.caption || '';
      caption.hidden = !it.caption;
      counter.textContent = (idx + 1) + ' / ' + images.length;
      const multi = images.length > 1;
      prevBtn.hidden = !multi;
      nextBtn.hidden = !multi;
    }
    function step(delta) {
      if (images.length <= 1) return;
      idx = (idx + delta + images.length) % images.length;
      paint();
    }
    function onKey(ev) {
      if (ev.key === 'Escape') close();
      else if (ev.key === 'ArrowLeft') step(-1);
      else if (ev.key === 'ArrowRight') step(1);
    }
    function close() {
      document.removeEventListener('keydown', onKey);
      document.body.classList.remove('lightbox-open');
      overlay.remove();
    }
    closeBtn.addEventListener('click', close);
    prevBtn.addEventListener('click', function (ev) { ev.stopPropagation(); step(-1); });
    nextBtn.addEventListener('click', function (ev) { ev.stopPropagation(); step(1); });
    overlay.addEventListener('click', function (ev) { if (ev.target === overlay || ev.target === stage) close(); });
    document.addEventListener('keydown', onKey);
    paint();
  }

  function renderGalleryBlockInto(parent, d, pm) {
    const images = Array.isArray(pm.images) ? pm.images.filter(function (x) { return x && x.url; }) : [];
    if (!images.length) return;
    const layout = (pm.layout === 'masonry' || pm.layout === 'single') ? pm.layout : 'grid';
    const sec = el('section', 'gallery-block gallery-layout-' + layout);
    const head = el('div', 'gallery-block-head');
    head.appendChild(el('strong', '', '🖼️ 图集 · ' + images.length + ' 张'));
    head.appendChild(el('span', 'muted small', '点击任意图片可全屏查看，支持方向键切换'));
    sec.appendChild(head);
    const grid = el('div', 'gallery-grid');
    images.forEach(function (it, i) {
      const btn = el('button', 'gallery-item');
      btn.type = 'button';
      btn.setAttribute('aria-label', '查看第 ' + (i + 1) + ' 张图片' + (it.caption ? '：' + it.caption : ''));
      const img = document.createElement('img');
      img.src = it.url;
      img.alt = it.caption || ('图片 ' + (i + 1));
      img.loading = 'lazy';
      img.decoding = 'async';
      btn.appendChild(img);
      if (it.caption) {
        const cap = el('span', 'gallery-caption', it.caption);
        btn.appendChild(cap);
      }
      btn.addEventListener('click', function () { openGalleryLightbox(images, i); });
      grid.appendChild(btn);
    });
    sec.appendChild(grid);
    parent.appendChild(sec);
  }

  /* ----- 话题内嵌评价打分区域 ----- */
  async function mountTopicReview(sectionEl, subjectId) {
    if (!sectionEl) return;
    clear(sectionEl);
    sectionEl.appendChild(el('div', 'state small', '正在加载评价区…'));
    let detail = null;
    try {
      detail = await api('/api/forum/reviews/subjects/' + encodeURIComponent(String(subjectId)));
    } catch (e) {
      clear(sectionEl);
      sectionEl.appendChild(el('div', 'topic-review-error muted small', '评价区加载失败：' + (e.message || '请稍后刷新重试')));
      return;
    }
    renderTopicReviewWidget(sectionEl, detail, subjectId);
  }

  function renderTopicReviewWidget(sectionEl, detail, subjectId) {
    clear(sectionEl);
    const s = detail.subject || {};
    const cfg = REVIEW_TYPE_CONFIG[s.type] || { label: s.type || '评价', icon: '⭐', desc: '', dimensions: {} };
    const ratings = detail.ratings || [];
    const wrap = el('div', 'topic-review-box');

    const head = el('div', 'topic-review-head');
    const cover = el('div', 'topic-review-cover');
    if (s.cover) {
      const img = document.createElement('img');
      img.src = s.cover;
      img.alt = s.title || '';
      img.style.objectPosition = reviewSubjectCoverPos(s);
      cover.appendChild(img);
    } else {
      cover.classList.add('is-placeholder');
      cover.textContent = cfg.icon;
    }
    head.appendChild(cover);
    const titleBox = el('div', 'topic-review-title');
    titleBox.appendChild(el('span', 'review-type-badge inline', cfg.icon + ' ' + cfg.label));
    titleBox.appendChild(el('h2', '', (s.title || '未命名条目') + ' · 评价与打分'));
    if (s.subtitle) titleBox.appendChild(el('p', 'review-subtitle', s.subtitle));
    head.appendChild(titleBox);
    const fullLink = el('a', 'topic-review-more', '完整评价页 →');
    fullLink.href = '/reviews/' + encodeURIComponent(s.type || 'item') + '/' + encodeURIComponent(s.slug || s.id || subjectId);
    fullLink.addEventListener('click', function (ev) {
      ev.preventDefault();
      go('/reviews/' + encodeURIComponent(s.type || 'item') + '/' + encodeURIComponent(s.slug || s.id || subjectId));
    });
    head.appendChild(fullLink);
    wrap.appendChild(head);

    // 总评 + 分布 + 维度均分
    const summary = el('div', 'topic-review-summary');
    const scoreBox = el('div', 'topic-review-score');
    if (Number(s.rating_count) > 0) {
      scoreBox.appendChild(el('strong', '', Number(s.score || 0).toFixed(1)));
      scoreBox.appendChild(el('span', 'muted small', '/10'));
      scoreBox.appendChild(el('span', 'muted small', (s.rating_count || ratings.length) + ' 人已评分'));
    } else {
      scoreBox.appendChild(el('span', 'muted small', '还没有人评分'));
    }
    summary.appendChild(scoreBox);

    const distBox = el('div', 'topic-review-dist');
    const dist = new Array(10).fill(0);
    let distTotal = 0;
    ratings.forEach(function (r) {
      const v = Math.round(Number(r.overall) || 0);
      if (v >= 1 && v <= 10) { dist[v - 1]++; distTotal++; }
    });
    for (let scoreVal = 10; scoreVal >= 1; scoreVal--) {
      const row = el('div', 'topic-review-dist-row');
      row.appendChild(el('span', 'dist-label', String(scoreVal)));
      const track = el('span', 'dist-track');
      const fill = el('span', 'dist-fill');
      fill.style.width = distTotal > 0 ? Math.round((dist[scoreVal - 1] * 100) / distTotal) + '%' : '0%';
      track.appendChild(fill);
      row.appendChild(track);
      row.appendChild(el('span', 'dist-count', String(dist[scoreVal - 1])));
      distBox.appendChild(row);
    }
    summary.appendChild(distBox);

    const dimBox = el('div', 'topic-review-dims');
    Object.keys(cfg.dimensions || {}).forEach(function (k) {
      let sum = 0, cnt = 0;
      ratings.forEach(function (r) {
        const v = Number(r.scores && r.scores[k]);
        if (v > 0) { sum += v; cnt++; }
      });
      const avg = cnt ? (sum / cnt) : 0;
      const row = el('div', 'topic-review-dim-row');
      row.appendChild(el('span', 'dim-name', cfg.dimensions[k]));
      const bar = el('span', 'dim-bar');
      const bf = el('span', 'dim-bar-fill');
      bf.style.width = cnt ? Math.max(0, Math.min(100, avg * 10)) + '%' : '0%';
      bar.appendChild(bf);
      row.appendChild(bar);
      row.appendChild(el('strong', 'dim-val', cnt ? avg.toFixed(1) : '—'));
      dimBox.appendChild(row);
    });
    if (dimBox.childNodes.length) summary.appendChild(dimBox);
    wrap.appendChild(summary);
    if (s.meta && s.meta.disclaimer) wrap.appendChild(el('p', 'review-disclaimer', 'ℹ️ ' + s.meta.disclaimer));

    // 评价列表（默认显示 3 条，可展开全部）
    const listSec = el('div', 'topic-review-list');
    let showAll = false;
    const listHead = el('div', 'topic-review-list-head');
    listHead.appendChild(el('strong', '', '大家怎么说（' + ratings.length + '）'));
    listSec.appendChild(listHead);
    const listBody = el('div', 'topic-review-items');
    listSec.appendChild(listBody);
    function paintList() {
      clear(listBody);
      if (!ratings.length) {
        listBody.appendChild(el('p', 'muted small topic-review-empty', '还没有评价，欢迎写下第一条真实体验。'));
        return;
      }
      const shown = showAll ? ratings : ratings.slice(0, 3);
      shown.forEach(function (r) {
        const card = el('article', 'review-item topic-review-item');
        const rhead = el('div', 'review-item-head');
        rhead.appendChild(makeAvatar(r.user, 'avatar-sm'));
        const who = el('div', 'review-item-who');
        const nrow = el('div', 'review-name-row');
        const nameEl = el('strong', 'author-link', (r.user && (r.user.display_name || r.user.username)) || '同好');
        if (r.user && r.user.id) nameEl.addEventListener('click', function () { openUserProfileModal(r.user.id); });
        nrow.appendChild(nameEl);
        if (r.created_at) nrow.appendChild(el('span', 'muted small', formatRelative(r.created_at)));
        who.appendChild(nrow);
        rhead.appendChild(who);
        const score = el('div', 'review-item-score');
        score.appendChild(el('strong', '', String(r.overall || '-')));
        score.appendChild(el('span', 'muted small', '/10'));
        rhead.appendChild(score);
        card.appendChild(rhead);
        const dims = Object.keys(cfg.dimensions || {}).filter(function (k) { return r.scores && r.scores[k]; });
        if (dims.length) {
          const dimRow = el('div', 'review-dims');
          dims.forEach(function (k) {
            const chip = el('span', 'review-dim-chip');
            chip.appendChild(el('span', 'muted small', cfg.dimensions[k]));
            chip.appendChild(el('strong', '', String(r.scores[k])));
            dimRow.appendChild(chip);
          });
          card.appendChild(dimRow);
        }
        if (r.content) {
          const content = el('div', 'topic-review-item-text', r.content);
          card.appendChild(content);
        }
        listBody.appendChild(card);
      });
      if (ratings.length > 3) {
        const toggle = el('button', 'btn btn-ghost btn-sm topic-review-toggle', showAll ? '收起评价' : '查看全部 ' + ratings.length + ' 条评价');
        toggle.type = 'button';
        toggle.addEventListener('click', function () { showAll = !showAll; paintList(); });
        listBody.appendChild(toggle);
      }
    }
    paintList();
    wrap.appendChild(listSec);

    // 写 / 改评价
    const formCard = el('div', 'topic-review-form-card');
    formCard.appendChild(el('strong', '', detail.my_rating ? '修改我的评价' : '给「' + (s.title || '这个条目') + '」打分'));
    if (!isAuthed()) {
      formCard.appendChild(el('p', 'muted small', '登录后可以直接在这里打分、写评价；每个条目每人保留一份评价，可随时修改。'));
      const login = el('button', 'btn btn-primary btn-sm', '登录后写评价');
      login.type = 'button';
      login.addEventListener('click', function () { openAuthModal('login', '登录后即可给条目打分和写评价'); });
      formCard.appendChild(login);
    } else {
      const form = el('form', 'review-form topic-review-form');
      const err = el('div', 'form-error');
      err.hidden = true;
      form.appendChild(err);
      const mine = detail.my_rating || {};
      const myScores = mine.scores || {};
      function scoreField(label, name, initial) {
        const field = el('div', 'score-field');
        const top = el('div', 'score-field-top');
        top.appendChild(el('span', 'score-field-label', label));
        const val = el('strong', 'score-field-val', String(initial || 7));
        top.appendChild(val);
        field.appendChild(top);
        const input = document.createElement('input');
        input.type = 'range'; input.min = '1'; input.max = '10'; input.step = '1';
        input.name = name; input.value = String(initial || 7);
        input.addEventListener('input', function () { val.textContent = input.value; });
        field.appendChild(input);
        return { field: field, input: input };
      }
      const overall = scoreField('总评（1-10）', 'overall', Number(mine.overall) || 7);
      overall.field.classList.add('score-field-overall');
      form.appendChild(overall.field);
      const dimGrid = el('div', 'score-grid');
      const dimInputs = {};
      Object.keys(cfg.dimensions || {}).forEach(function (k) {
        const f = scoreField(cfg.dimensions[k], 'dim_' + k, Number(myScores[k]) || 7);
        dimInputs[k] = f.input;
        dimGrid.appendChild(f.field);
      });
      if (Object.keys(dimInputs).length) form.appendChild(dimGrid);
      const ta = document.createElement('textarea');
      ta.rows = 3; ta.maxLength = 2000; ta.name = 'content';
      ta.placeholder = '写写你的真实体验（可选，最多 2000 字）';
      ta.value = mine.content || '';
      form.appendChild(makeField('评价内容', ta));
      const actions = el('div', 'form-actions');
      const submit = el('button', 'btn btn-primary btn-sm', detail.my_rating ? '保存修改' : '发布评价');
      submit.type = 'submit';
      actions.appendChild(submit);
      form.appendChild(actions);
      form.addEventListener('submit', async function (ev) {
        ev.preventDefault();
        formError(form, '');
        const scores = {};
        Object.keys(dimInputs).forEach(function (k) { scores[k] = Number(dimInputs[k].value) || 1; });
        submit.disabled = true; submit.textContent = '提交中…';
        try {
          await apiRequest('POST', '/api/forum/reviews/subjects/' + encodeURIComponent(String(s.id || subjectId)) + '/rating', {
            overall: Number(overall.input.value) || 1,
            scores: scores,
            content: ta.value.trim(),
            region: mine.region || '',
            age_band: mine.age_band || '',
            gender: mine.gender || '',
          });
          showToast('评价已保存');
          await mountTopicReview(sectionEl, subjectId);
        } catch (e2) {
          formError(form, e2.message || '评价保存失败');
          submit.disabled = false; submit.textContent = detail.my_rating ? '保存修改' : '发布评价';
        }
      });
      formCard.appendChild(form);
    }
    wrap.appendChild(formCard);
    sectionEl.appendChild(wrap);
  }

  function openChapterModal(d) {
    if (!isAuthed()) { showToast('请先登录', true); openAuthModal('login'); return; }
    const posts = (state.currentDetail && state.currentDetail.posts) || [];
    const chapterCount = posts.filter(function (p) { return p && (p.is_first || p.number === 1 || p.post_kind === 'chapter'); }).length;
    const form = el('form', 'modal-form chapter-form');
    const err = el('div', 'form-error');
    err.hidden = true;
    form.appendChild(err);
    form.appendChild(el('p', 'composer-type-tip muted small', '正在为《' + (d.title || '连载作品') + '》发布第 ' + (chapterCount + 1) + ' 章。'));
    const titleInput = makeInput('chapter_title', 'text', '章节标题，例如：第 ' + (chapterCount + 1) + ' 章 新标题');
    titleInput.maxLength = 100;
    form.appendChild(makeField('章节标题', titleInput));
    const noteInput = makeInput('note', 'text', '作者的话 / 更新说明（可选）');
    noteInput.maxLength = 300;
    form.appendChild(makeField('作者的话（可选）', noteInput));
    const contentArea = makeTextarea('content', '章节正文；漫画章节可以用下方「插入图片」批量上传画页', '', 14);
    form.appendChild(makeField('章节内容', contentArea));
    form.appendChild(makeImageInsertTool(contentArea));
    const submit = modalFormButtons(form, '发布章节');
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      formError(form, '');
      const title = titleInput.value.trim();
      const content = contentArea.value.trim();
      if (!title) { formError(form, '请填写章节标题'); return; }
      if (!content) { formError(form, '章节内容不能为空'); return; }
      submit.disabled = true; submit.textContent = '发布中…';
      try {
        const res = await apiRequest('POST', '/api/forum/discussions/' + d.id + '/chapters', {
          title: title, content: content, note: noteInput.value.trim(),
        });
        closeModal();
        showToast('第 ' + (res.number ? (chapterCount + 1) : (chapterCount + 1)) + ' 章已发布');
        history.replaceState(null, '', '/d/' + d.id + '?chapter=' + res.post_id);
        await loadDetail(d.id);
        const reader = document.getElementById('serial-reader');
        if (reader && reader.scrollIntoView) reader.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch (e2) {
        formError(form, e2.message || '章节发布失败');
        submit.disabled = false; submit.textContent = '发布章节';
      }
    });
    openModal('发布新章节', form);
  }

  function openSerialSettingsModal(d) {
    if (!isAuthed()) { showToast('请先登录', true); openAuthModal('login'); return; }
    const pm = postTypeMeta(d);
    const form = el('form', 'modal-form serial-settings-form');
    const err = el('div', 'form-error');
    err.hidden = true;
    form.appendChild(err);
    function selectOf(options, current) {
      const s = document.createElement('select');
      s.className = 'form-input';
      options.forEach(function (pair) {
        const o = document.createElement('option');
        o.value = pair[0]; o.textContent = pair[1];
        if (pair[0] === current) o.selected = true;
        s.appendChild(o);
      });
      return s;
    }
    const row = el('div', 'form-grid-2');
    const kindSel = selectOf([['article', '连载文章'], ['comic', '连载漫画'], ['novel', '小说 / 轻小说']], pm.work_kind || 'article');
    row.appendChild(makeField('作品形态', kindSel));
    const statusSel = selectOf([['ongoing', '连载中'], ['completed', '已完结'], ['paused', '暂停更新']], pm.status || 'ongoing');
    row.appendChild(makeField('连载状态', statusSel));
    form.appendChild(row);
    const chapterTitle = makeInput('chapter_title_keep', 'text', '第一章标题', pm.chapter_title || '第 1 章');
    chapterTitle.maxLength = 100;
    form.appendChild(makeField('第一章标题', chapterTitle));
    const schedule = makeInput('schedule', 'text', '更新节奏，例如：每周三、周五更新', pm.schedule || '');
    schedule.maxLength = 80;
    form.appendChild(makeField('更新节奏（可选）', schedule));
    const summary = makeTextarea('summary', '作品简介', pm.summary || '', 4);
    summary.maxLength = 1000;
    form.appendChild(makeField('作品简介（可选）', summary));
    const cover = makeCoverField(pm.cover || '');
    form.appendChild(cover.field);
    const submit = modalFormButtons(form, '保存作品信息');
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      formError(form, '');
      submit.disabled = true; submit.textContent = '保存中…';
      try {
        await apiRequest('PATCH', '/api/forum/discussions/' + d.id, {
          meta: {
            work_kind: kindSel.value,
            status: statusSel.value,
            chapter_title: chapterTitle.value.trim() || '第 1 章',
            schedule: schedule.value.trim(),
            summary: summary.value.trim(),
            cover: cover.input.value.trim(),
          },
        });
        closeModal();
        showToast('作品信息已更新');
        await loadDetail(d.id);
      } catch (e2) {
        formError(form, e2.message || '保存失败');
        submit.disabled = false; submit.textContent = '保存作品信息';
      }
    });
    openModal('作品设置', form);
  }

  function renderSerialTopicInto(parent, d, posts, firstPost, authorId) {
    const pm = postTypeMeta(d);
    const chapters = posts.filter(function (p) {
      return p && (p.is_first || p.number === 1 || p.post_kind === 'chapter');
    }).slice().sort(function (a, b) { return (a.number || 0) - (b.number || 0); });
    if (!chapters.length && firstPost) chapters.push(firstPost);
    if (!chapters.length) return;
    chapters.forEach(function (p, i) {
      if (!p.meta || typeof p.meta !== 'object') p.meta = {};
      if (i === 0) {
        p.meta.title = pm.chapter_title || p.meta.title || '第 1 章';
      } else if (!p.meta.title) {
        p.meta.title = '第 ' + (i + 1) + ' 章';
      }
    });
    const kindLabel = SERIAL_KIND_LABELS[pm.work_kind] || '连载';
    const kindIcon = SERIAL_KIND_ICONS[pm.work_kind] || '📚';
    const statusLabel = SERIAL_STATUS_LABELS[pm.status] || '连载中';

    const hero = el('section', 'serial-hero');
    const coverBox = el('div', 'serial-cover');
    if (pm.cover) {
      const img = document.createElement('img');
      img.src = pm.cover; img.alt = d.title || '作品封面';
      coverBox.appendChild(img);
    } else {
      coverBox.classList.add('is-placeholder');
      coverBox.textContent = kindIcon;
    }
    hero.appendChild(coverBox);
    const info = el('div', 'serial-info');
    const badges = el('div', 'serial-badges');
    badges.appendChild(el('span', 'serial-kind-badge', kindIcon + ' ' + kindLabel));
    badges.appendChild(el('span', 'serial-status-badge status-' + (pm.status || 'ongoing'), statusLabel));
    badges.appendChild(el('span', 'serial-stat', '共 ' + chapters.length + ' 章'));
    info.appendChild(badges);
    info.appendChild(el('p', 'serial-summary', pm.summary || '作者还没有填写作品简介。'));
    const facts = el('div', 'serial-facts');
    if (pm.schedule) facts.appendChild(el('span', '', '🗓️ ' + pm.schedule));
    if (d.created_at) facts.appendChild(el('span', '', '开始于 ' + formatRelative(d.created_at)));
    if (facts.childNodes.length) info.appendChild(facts);
    const actions = el('div', 'serial-actions');
    const meId = currentForumUserId();
    const isOwner = !!(meId && d.user && Number(d.user.id) === Number(meId));
    const canManage = isOwner || canModerate();
    const savedId = Number(safeStorageGet('forum_serial_chapter_' + d.id)) || 0;
    const savedIdx = chapters.findIndex(function (p) { return Number(p.id) === savedId; });
    const startBtn = el('button', 'btn btn-primary btn-sm', savedIdx > 0 ? '继续阅读 · 第 ' + (savedIdx + 1) + ' 章' : '开始阅读');
    startBtn.type = 'button';
    startBtn.addEventListener('click', function () {
      const targetIdx = savedIdx > 0 ? savedIdx : 0;
      selectChapter(targetIdx, true);
    });
    actions.appendChild(startBtn);
    if (canManage) {
      const addBtn = el('button', 'btn btn-ghost btn-sm', '＋ 发布新章节');
      addBtn.type = 'button';
      addBtn.addEventListener('click', function () {
        if (!safeStorageGet('forum_serial_chapter_' + d.id)) {
          // 保持在当前章节，方便发完后继续阅读
        }
        openChapterModal(d);
      });
      actions.appendChild(addBtn);
      const setBtn = el('button', 'btn btn-ghost btn-sm', '作品设置');
      setBtn.type = 'button';
      setBtn.addEventListener('click', function () { openSerialSettingsModal(d); });
      actions.appendChild(setBtn);
    }
    info.appendChild(actions);
    hero.appendChild(info);
    parent.appendChild(hero);

    const listSec = el('section', 'serial-chapters');
    const lhead = el('div', 'serial-chapters-head');
    lhead.appendChild(el('strong', '', '章节列表'));
    lhead.appendChild(el('span', 'muted small', '共 ' + chapters.length + ' 章 · 点击章节切换阅读'));
    listSec.appendChild(lhead);
    const listGrid = el('div', 'serial-chapter-grid');
    const listButtons = [];
    chapters.forEach(function (p, idx) {
      const b = el('button', 'serial-chapter-btn');
      b.type = 'button';
      b.appendChild(el('span', 'chapter-no', '#' + (idx + 1)));
      const txt = el('span', 'chapter-txt');
      txt.appendChild(el('strong', '', p.meta.title || ('第 ' + (idx + 1) + ' 章')));
      txt.appendChild(el('span', 'muted small', formatRelative(p.created_at)));
      b.appendChild(txt);
      b.addEventListener('click', function () { selectChapter(idx, true); });
      listButtons.push(b);
      listGrid.appendChild(b);
    });
    listSec.appendChild(listGrid);
    parent.appendChild(listSec);

    const reader = el('section', 'serial-reader');
    reader.id = 'serial-reader';
    parent.appendChild(reader);

    let currentIdx = 0;
    const urlChapter = Number(new URLSearchParams(location.search).get('chapter') || 0);
    if (urlChapter) {
      const found = chapters.findIndex(function (p) { return Number(p.id) === urlChapter; });
      if (found >= 0) currentIdx = found;
    } else if (savedIdx >= 0) {
      currentIdx = savedIdx;
    }

    function selectChapter(idx, scrollIntoView) {
      currentIdx = Math.max(0, Math.min(chapters.length - 1, idx));
      const p = chapters[currentIdx];
      listButtons.forEach(function (b, i) { b.classList.toggle('is-active', i === currentIdx); });
      try { window.localStorage.setItem('forum_serial_chapter_' + d.id, String(p.id)); } catch (e) {}
      if (p.id) {
        const nextUrl = '/d/' + d.id + (currentIdx > 0 ? '?chapter=' + p.id : '');
        try { history.replaceState(null, '', nextUrl); } catch (e) {}
      }
      clear(reader);
      const head = el('div', 'chapter-reader-head');
      const chapterNo = el('span', 'chapter-reader-no', '第 ' + (currentIdx + 1) + ' 章');
      head.appendChild(chapterNo);
      head.appendChild(el('h2', 'chapter-reader-title', p.meta.title || ('第 ' + (currentIdx + 1) + ' 章')));
      const sub = el('div', 'chapter-reader-meta muted small');
      const who = (p.user && (p.user.display_name || p.user.username)) || (d.user && (d.user.display_name || d.user.username)) || '作者';
      sub.appendChild(el('span', '', who));
      if (p.created_at) sub.appendChild(el('span', '', formatFull(p.created_at) || formatRelative(p.created_at)));
      head.appendChild(sub);
      reader.appendChild(head);
      const body = el('div', 'post-body topic-body chapter-reader-body');
      if (p.id) body.id = 'post-' + p.id;
      if (!fillPostBody(body, p)) body.appendChild(el('p', 'muted', '（本章没有可显示的正文）'));
      reader.appendChild(body);
      if (p.meta.note) {
        const note = el('div', 'chapter-author-note');
        note.appendChild(el('strong', '', '作者的话'));
        note.appendChild(el('p', '', p.meta.note));
        reader.appendChild(note);
      }
      const foot = buildPostFoot(p, currentIdx, authorId, {});
      if (foot) reader.appendChild(foot);
      const nav = el('div', 'chapter-reader-nav');
      const prev = el('button', 'btn btn-ghost btn-sm', '← 上一章');
      prev.type = 'button'; prev.disabled = currentIdx === 0;
      prev.addEventListener('click', function () { selectChapter(currentIdx - 1, true); });
      const topBtn = el('button', 'btn btn-ghost btn-sm', '章节目录');
      topBtn.type = 'button';
      topBtn.addEventListener('click', function () { if (listSec.scrollIntoView) listSec.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
      const next = el('button', 'btn btn-primary btn-sm', currentIdx >= chapters.length - 1 ? '已是最新一章' : '下一章 →');
      next.type = 'button'; next.disabled = currentIdx >= chapters.length - 1;
      next.addEventListener('click', function () { selectChapter(currentIdx + 1, true); });
      nav.appendChild(prev); nav.appendChild(topBtn); nav.appendChild(next);
      reader.appendChild(nav);
      const startBtnEl = actions.querySelector('button');
      if (startBtnEl) startBtnEl.textContent = currentIdx > 0 ? '继续阅读 · 第 ' + (currentIdx + 1) + ' 章' : '开始阅读';
      if (scrollIntoView && reader.scrollIntoView) reader.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    selectChapter(currentIdx, false);
  }

  async function loadDetail(id) {
    state.currentDetailId = String(id);
    state.economyPage = '';
    state.replyTarget = null;
    homeView.hidden = true;
    detailView.hidden = false;
    if (economyView) economyView.hidden = true;
    notFoundView.hidden = true;
    window.scrollTo(0, 0);

    if (!state.me && typeof initialMePromise !== 'undefined' && initialMePromise) {
      try { await initialMePromise; } catch (e) { /* noop */ }
    }

    clear(topicCardEl);
    topicCardEl.appendChild(el('div', 'state', '正在加载帖子…'));
    clear(postListEl);
    clear(replyBoxEl);
    topicInfoEl.innerHTML = '';
    topicInfoEl.appendChild(el('div', 'state small', '正在加载…'));
    topicActionsEl.hidden = true;
    clear(topicActionsEl);
    document.title = '加载中… · ' + siteTitle;

    try {
      const results = await Promise.all([
        api('/api/forum/discussions/' + encodeURIComponent(id)),
        api('/api/forum/overview').catch(function () { return null; }),
      ]);
      const data = results[0];
      const overview = results[1];
      if (overview) {
        state.overview = overview;
        applyForumSettings(overview.settings || {});
        if (overview.tags) state.tagTree = overview.tags;
        if (overview.stats) renderStats(overview.stats, overview.hot || []);
      }
      const d = data.discussion || {};
      const posts = data.posts || [];
      const ptype = postTypeOf(d);
      const pm = postTypeMeta(d);
      const firstPost = posts.find(function (p) { return p && p.is_first; })
        || posts.find(function (p) { return p && p.number === 1; })
        || posts[0] || null;
      const replies = posts.filter(function (p) {
        if (!p || p === firstPost) return false;
        if (p.is_first || p.number === 1) return false;
        if (p.post_kind === 'chapter') return false;
        return true;
      });
      state.currentDetail = { discussion: d, posts: posts };
      document.title = (d.title || '话题') + ' · ' + siteTitle;

      clear(topicCardEl);
      const chips = el('div', 'topic-chips');
      if (ptype !== 'standard') {
        chips.appendChild(el('span', 'post-type-badge pt-' + ptype, postTypeLabel(d)));
      }
      if (d.review_subject_id) {
        const reviewChip = el('button', 'tag-chip review-jump-chip', '⭐ 评价区');
        reviewChip.type = 'button';
        reviewChip.title = '跳到该条目的评分与评价区';
        reviewChip.addEventListener('click', function () {
          const target = document.getElementById('topic-review');
          if (target && target.scrollIntoView) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
        chips.appendChild(reviewChip);
      }
      if (d.is_sticky) chips.appendChild(el('span', 'badge badge-pin', '置顶'));
      if (d.tag_sticky) chips.appendChild(el('span', 'badge badge-sub-pin', '版内置顶'));
      if (d.is_locked) chips.appendChild(el('span', 'badge badge-lock', '已锁定'));
      if (d.has_best_answer) chips.appendChild(el('span', 'badge badge-best', '最佳答案'));
      (d.tags || []).forEach(function (t) { chips.appendChild(el('span', 'tag-chip', t.name)); });
      if (chips.childNodes.length) topicCardEl.appendChild(chips);

      topicCardEl.appendChild(el('h1', '', d.title || '未命名话题'));

      const meta = el('div', 'topic-meta');
      meta.appendChild(makeAvatar(d.user, 'avatar-sm'));
      const metaAuthor = el('span', 'author author-link', (d.user && (d.user.display_name || d.user.username)) || '匿名同好');
      metaAuthor.title = '查看资料卡';
      if (d.user && d.user.id) metaAuthor.addEventListener('click', function () { openUserProfileModal(d.user.id); });
      appendTitleBadge(metaAuthor, d.user);
      meta.appendChild(metaAuthor);
      appendIdentityChips(meta, d.user);
      if (d.user && d.user.id) meta.appendChild(createFollowButton(d.user.id));
      meta.appendChild(timeEl(d.created_at, '发布于 '));
      const replyCount = ptype === 'serial'
        ? replies.length
        : (typeof d.reply_count === 'number' ? d.reply_count : replies.length);
      if (replyCount) meta.appendChild(el('span', '', '· ' + replyCount + ' 条回复'));
      const topicVoteBtn = el('button', 'vote-btn' + (d.voted ? ' is-voted' : ''), (d.voted ? '♥ 已赞 ' : '♡ 赞 ') + (Number(d.votes) || 0));
      topicVoteBtn.type = 'button';
      topicVoteBtn.setAttribute('aria-pressed', d.voted ? 'true' : 'false');
      topicVoteBtn.addEventListener('click', function () { toggleDiscussionVote(d.id, topicVoteBtn); });
      meta.appendChild(topicVoteBtn);
      const bmBtn = el('button', 'vote-btn bookmark-btn' + (data.bookmarked ? ' is-voted' : ''), data.bookmarked ? '★ 已收藏' : '☆ 收藏');
      bmBtn.type = 'button';
      bmBtn.dataset.bookmarked = data.bookmarked ? '1' : '0';
      bmBtn.addEventListener('click', async function () {
        if (!isAuthed()) { showToast('登录后才能收藏话题', true); openAuthModal('login'); return; }
        bmBtn.disabled = true;
        try {
          const res = await apiRequest('POST', '/api/forum/discussions/' + d.id + '/bookmark', {});
          bmBtn.dataset.bookmarked = res.bookmarked ? '1' : '0';
          bmBtn.textContent = res.bookmarked ? '★ 已收藏' : '☆ 收藏';
          bmBtn.classList.toggle('is-voted', !!res.bookmarked);
          showToast(res.bookmarked ? '已收藏，可在「收藏」中查看' : '已取消收藏');
        } catch (e2) { showToast(e2.message || '操作失败', true); }
        bmBtn.disabled = false;
      });
      meta.appendChild(bmBtn);
      const detailCollectBtn = el('button', 'vote-btn detail-collect-btn', '归类');
      detailCollectBtn.type = 'button';
      detailCollectBtn.title = '把话题加入我的合集';
      detailCollectBtn.addEventListener('click', function () { openAddToCollectionModal(d.id, d.title); });
      meta.appendChild(detailCollectBtn);
      const detailShareBtn = el('button', 'vote-btn detail-share-btn', '分享');
      detailShareBtn.type = 'button';
      detailShareBtn.title = '复制话题链接';
      detailShareBtn.addEventListener('click', function () { shareDiscussion(d); });
      meta.appendChild(detailShareBtn);
      topicCardEl.appendChild(meta);
      if (ptype === 'article') {
        renderArticleHeroInto(topicCardEl, d, pm, firstPost);
      } else if (ptype === 'review') {
        renderReviewDigestInto(topicCardEl, d, pm);
      }
      const tipBox = el('div', 'tip-bar');
      tipBox.hidden = true;
      topicCardEl.appendChild(tipBox);
      loadTipsInto(tipBox, d);

      const authorId = d.user && d.user.id ? d.user.id : 0;
      let mainPostShown = false;
      if (ptype === 'serial') {
        renderSerialTopicInto(topicCardEl, d, posts, firstPost, authorId);
        mainPostShown = true;
      } else if (firstPost) {
        const mainBody = el('div', 'post-body topic-body');
        if (ptype === 'article') mainBody.classList.add('article-prose');
        if (firstPost.id) mainBody.id = 'post-' + firstPost.id;
        if (fillPostBody(mainBody, firstPost)) {
          topicCardEl.appendChild(mainBody);
          mainPostShown = true;
          const mainFoot = buildPostFoot(firstPost, 0, authorId, { isMain: true });
          if (mainFoot) topicCardEl.appendChild(mainFoot);
          if (ptype === 'article') decorateArticleBody(topicCardEl, mainBody);
        }
      }
      if (!mainPostShown && d.excerpt) {
        const ex = cleanExcerpt(d.excerpt);
        if (ex) topicCardEl.appendChild(el('p', 'topic-excerpt', ex));
      }
      if (ptype === 'gallery') {
        renderGalleryBlockInto(topicCardEl, d, pm);
      }
      if (d.review_subject_id) {
        const reviewSection = el('section', 'topic-review');
        reviewSection.id = 'topic-review';
        topicCardEl.appendChild(reviewSection);
        mountTopicReview(reviewSection, d.review_subject_id);
      }

      clear(postListEl);
      if (!posts.length) {
        const box = el('div', 'state');
        box.appendChild(el('div', 'empty-title', '这个话题还没有正文'));
        box.appendChild(document.createTextNode('可能原帖内容未能导入，或已被作者清空。'));
        postListEl.appendChild(box);
      } else if (replies.length) {
        const heading = el('div', 'posts-title');
        heading.appendChild(el('h2', '', (ptype === 'serial' ? '读者讨论（' : '全部回复（') + replies.length + '）'));
        heading.appendChild(el('span', 'muted small', '按楼层顺序'));
        postListEl.appendChild(heading);
        replies.forEach(function (p, idx) { postListEl.appendChild(buildPostCard(p, idx, authorId)); });
      }

      renderTopicInfo(d);
      renderTopicActions(d);
      renderReplyBox(d);
      renderHot(detailHotEl, (state.overview && state.overview.hot) || []);
    } catch (err) {
      if (err && err.status === 404) {
        detailView.hidden = true;
        notFoundView.hidden = false;
        state.currentDetailId = null;
        state.currentDetail = null;
        document.title = '话题不存在 · ' + siteTitle;
        return;
      }
      clear(topicCardEl);
      const box = el('div', 'state');
      box.appendChild(el('div', 'empty-title', '帖子加载失败'));
      box.appendChild(document.createTextNode(err.message || '网络异常，请稍后再试'));
      topicCardEl.appendChild(box);
      clear(postListEl);
      clear(topicInfoEl);
      clear(replyBoxEl);
    }
  }

  /* ---------------- 经济页面：任务 / 装扮 / 商城 / 订单（P2-4） ---------------- */

  const DECOR_TYPE_LABEL = { avatar_frame: '头像框', head_accessory: '称号', name_card: '名片背景' };
  const RARITY_LABEL = { legendary: '传说', epic: '史诗', rare: '稀有', common: '普通' };
  const ORDER_STATUS_LABEL = { pending: '待付款', paid: '已付款待发货', shipped: '已发货', cancelled: '已取消' };

  function formatPrice(n) {
    const v = Number(n) || 0;
    return '¥' + (Math.round(v * 100) / 100).toFixed(2);
  }

  function channelLabel(ch) {
    if (ch === 'wechat') return '微信';
    if (ch === 'alipay') return '支付宝';
    return ch || '在线支付';
  }

  function openEconomyShell(title, sub, keepScroll) {
    state.currentDetailId = null;
    state.currentDetail = null;
    homeView.hidden = true;
    detailView.hidden = true;
    notFoundView.hidden = true;
    economyView.hidden = false;
    clear(economyView);
    if (!keepScroll) window.scrollTo(0, 0);
    document.title = title + ' · ' + siteTitle;
    const wrap = el('div', 'economy-page');
    const head = el('div', 'economy-head');
    const back = el('a', 'back-link', '← 返回话题列表');
    back.href = '/';
    back.dataset.nav = 'home';
    head.appendChild(back);
    const eyebrow = el('div', 'economy-eyebrow', sub || '');
    head.appendChild(eyebrow);
    head.appendChild(el('h1', '', title));
    wrap.appendChild(head);
    economyView.appendChild(wrap);
    return wrap;
  }

  function loginPromptCard(title, msg) {
    const card = el('section', 'card economy-login');
    card.appendChild(el('div', 'economy-login-icon', '🐱'));
    card.appendChild(el('h2', '', title));
    card.appendChild(el('p', 'muted', msg));
    const row = el('div', 'economy-login-actions');
    const login = el('button', 'btn btn-primary btn-sm', '登录');
    login.type = 'button';
    login.dataset.action = 'login';
    const reg = el('button', 'btn btn-ghost btn-sm', '注册账号');
    reg.type = 'button';
    reg.dataset.action = 'register';
    row.appendChild(login);
    row.appendChild(reg);
    card.appendChild(row);
    return card;
  }

  function buildWalletCard(stats) {
    const s = stats || { exp: 0, level: 1, points: 0, exp_to_next: 100 };
    const tier = levelTier(s.level || 1);
    const card = el('section', 'card economy-wallet');
    const left = el('div', 'wallet-coins');
    left.appendChild(el('span', 'wallet-coin-icon', '🐱'));
    left.appendChild(el('strong', '', String(Number(s.points) || 0)));
    left.appendChild(el('span', 'muted small', '猫猫币'));
    card.appendChild(left);
    const right = el('div', 'wallet-level');
    right.appendChild(el('span', 'wallet-tier', tier.icon + ' ' + tier.name));
    right.appendChild(el('span', 'muted small', 'Lv.' + (Number(s.level) || 1)));
    const exp = Number(s.exp) || 0;
    const next = Number(s.exp_to_next) || 100;
    const track = el('div', 'me-exp-track');
    const fill = el('div', 'me-exp-fill');
    fill.style.width = Math.max(0, Math.min(100, (exp / next) * 100)).toFixed(1) + '%';
    track.appendChild(fill);
    const expLine = el('div', 'wallet-exp-line');
    expLine.appendChild(el('span', 'muted small', exp + ' / ' + next + ' EXP'));
    expLine.appendChild(track);
    card.appendChild(expLine);
    return card;
  }

  async function loadEconomyPage(kind) {
    state.economyPage = kind;
    if (!state.me) {
      try { await initialMePromise; } catch (e) { /* noop */ }
    }
    if (!decorState.loaded) {
      try { await ensureDecorationsLoaded(); } catch (e) { /* noop */ }
    }
    if (!state.overview) {
      try {
        const ov = await api('/api/forum/overview');
        if (ov) {
          state.overview = ov;
          applyForumSettings(ov.settings || {});
          if (ov.stats) renderStats(ov.stats, ov.hot || []);
        }
      } catch (e) { /* 顶栏动态加载失败不阻塞页面 */ }
    }
    // 先切到经济视图并给一个加载态
    state.currentDetailId = null;
    state.currentDetail = null;
    homeView.hidden = true;
    detailView.hidden = true;
    notFoundView.hidden = true;
    economyView.hidden = false;
    clear(economyView);
    economyView.appendChild(el('div', 'state', '正在加载…'));
    window.scrollTo(0, 0);
    if (kind === 'quests') return renderQuestsPage();
    if (kind === 'dress') return renderDressPage();
    if (kind === 'shop') return renderShopPage(false);
    if (kind === 'orders') return renderOrdersPage();
    if (kind === 'admin-orders') return renderAdminOrdersPage();
    if (kind === 'favorites') return renderFavoritesPage();
    if (kind === 'learn') return renderLearnPage();
    if (kind === 'reviews') return renderReviewsPage();
    return renderQuestsPage();
  }

  /* ----- 任务中心 ----- */
  async function renderQuestsPage() {
    if (!isAuthed()) {
      const wrap = openEconomyShell('任务中心', '完成每日任务获取猫猫币奖励');
      wrap.appendChild(loginPromptCard('登录后查看任务中心', '每天签到、发帖、回复和点赞都能领取猫猫币，连续参与还能提升等级。'));
      return;
    }
    const wrap = openEconomyShell('任务中心', '完成每日任务获取猫猫币奖励');
    let center = null;
    let ledger = { items: [] };
    try {
      const results = await Promise.all([
        api('/api/forum/quests'),
        api('/api/forum/shop/ledger').catch(function () { return { items: [] }; }),
      ]);
      center = results[0];
      ledger = results[1] || { items: [] };
    } catch (e) {
      wrap.appendChild(el('div', 'state', e.message || '任务加载失败'));
      return;
    }
    const d = center.daily || {};
    const autoKeys = [];
    if (d.checkin && !d.checkin_claimed) autoKeys.push('checkin');
    if (d.post >= 1 && !d.post_claimed) autoKeys.push('post');
    if (d.reply >= 1 && !d.reply_claimed) autoKeys.push('reply');
    if (d.like >= 1 && !d.like_claimed) autoKeys.push('like');
    if (autoKeys.length) {
      let reward = 0;
      for (let i = 0; i < autoKeys.length; i++) {
        try {
          const r = await apiRequest('POST', '/api/forum/quests/claim', { quest_key: autoKeys[i] });
          reward += Number(r.reward) || 0;
        } catch (e) { /* 自动领取失败不阻塞页面 */ }
      }
      try {
        await loadMe();
        center = await api('/api/forum/quests');
      } catch (e) { /* noop */ }
      if (reward > 0) showToast('已自动领取每日任务奖励 +' + reward + ' 猫猫币');
    }
    clear(economyView);
    const wrap2 = openEconomyShell('任务中心', '完成每日任务获取猫猫币奖励');
    wrap2.appendChild(buildWalletCard(center.stats || {}));

    const daily = center.daily || {};
    const dailyTitle = el('div', 'section-head');
    dailyTitle.appendChild(el('h2', '', '每日任务'));
    dailyTitle.appendChild(el('span', 'muted small', '完成每日任务获取猫猫币奖励'));
    wrap2.appendChild(dailyTitle);
    const defs = [
      { key: 'checkin', icon: '📅', title: '每日签到', desc: '每天登录即可领取', reward: 10, done: !!daily.checkin, claimed: !!daily.checkin_claimed, tip: '每日登录自动完成' },
      { key: 'post', icon: '✍️', title: '发布讨论', desc: '发布一个新讨论', reward: 20, done: Number(daily.post) >= 1, claimed: !!daily.post_claimed, tip: '已发布 ' + (Number(daily.post) || 0) + ' 篇' },
      { key: 'reply', icon: '💬', title: '参与回复', desc: '回复任意讨论', reward: 5, done: Number(daily.reply) >= 1, claimed: !!daily.reply_claimed, tip: '已回复 ' + (Number(daily.reply) || 0) + ' 条' },
      { key: 'like', icon: '❤️', title: '点赞互动', desc: '给帖子点赞', reward: 3, done: Number(daily.like) >= 1, claimed: !!daily.like_claimed, tip: '已点赞 ' + (Number(daily.like) || 0) + ' 次' },
    ];
    const grid = el('div', 'task-grid');
    defs.forEach(function (t) {
      const card = el('article', 'card task-card' + (t.claimed ? ' is-claimed' : (t.done ? ' is-done' : '')));
      const top = el('div', 'task-top');
      top.appendChild(el('span', 'task-icon', t.icon));
      const info = el('div', 'task-info');
      info.appendChild(el('strong', '', t.title));
      info.appendChild(el('span', 'muted small', t.desc));
      top.appendChild(info);
      card.appendChild(top);
      const foot = el('div', 'task-foot');
      foot.appendChild(el('span', 'task-reward', '🐱 +' + t.reward + ' 猫猫币'));
      foot.appendChild(el('span', 'task-tip', t.tip));
      card.appendChild(foot);
      if (t.claimed) {
        card.appendChild(el('span', 'task-claimed', '✓ 已领'));
      } else if (t.done) {
        const btn = el('button', 'btn btn-primary btn-sm task-claim-btn', '领取 +' + t.reward);
        btn.type = 'button';
        btn.addEventListener('click', async function () {
          btn.disabled = true;
          try {
            const r = await apiRequest('POST', '/api/forum/quests/claim', { quest_key: t.key });
            showToast(r.already ? '奖励已经领取过啦' : ('已领取 +' + (r.reward || t.reward) + ' 猫猫币'));
            await loadMe();
            await renderQuestsPage();
          } catch (e) {
            btn.disabled = false;
            showToast(e.message || '领取失败', true);
          }
        });
        card.appendChild(btn);
      } else {
        card.appendChild(el('span', 'task-pending', '待完成'));
      }
      grid.appendChild(card);
    });
    wrap2.appendChild(grid);

    const achList = center.achievements || [];
    if (achList.length) {
      const achHead = el('div', 'section-head');
      achHead.appendChild(el('h2', '', '成长任务'));
      achHead.appendChild(el('span', 'muted small', '达成后记得领取奖励'));
      wrap2.appendChild(achHead);
      const list = el('div', 'ach-list');
      achList.forEach(function (q) {
        const card = el('article', 'card ach-card' + (q.claimed ? ' is-claimed' : (q.completed ? ' is-done' : '')));
        const top = el('div', 'ach-top');
        const icon = q.quest_type === 'register' ? '🎉' : '✍️';
        top.appendChild(el('span', 'task-icon', icon));
        const info = el('div', 'ach-info');
        info.appendChild(el('strong', '', q.title || '任务'));
        info.appendChild(el('span', 'muted small', q.description || ''));
        top.appendChild(info);
        top.appendChild(el('span', 'ach-reward', '+' + (Number(q.exp_reward) || 0) + ' EXP · +' + (Number(q.points_reward) || 0) + ' 🐱'));
        card.appendChild(top);
        const req = Math.max(1, Number(q.requirement) || 1);
        const prog = Number(q.progress) || 0;
        const bar = el('div', 'ach-bar');
        const fill = el('div', 'ach-fill');
        fill.style.width = Math.max(0, Math.min(100, (prog / req) * 100)).toFixed(1) + '%';
        bar.appendChild(fill);
        card.appendChild(bar);
        const foot = el('div', 'ach-foot');
        foot.appendChild(el('span', 'muted small', '进度 ' + Math.min(prog, req) + ' / ' + req));
        if (q.claimed) {
          foot.appendChild(el('span', 'task-claimed', '✓ 已领'));
        } else if (q.completed) {
          const b = el('button', 'btn btn-primary btn-sm', '领取奖励');
          b.type = 'button';
          b.addEventListener('click', async function () {
            b.disabled = true;
            try {
              await apiRequest('POST', '/api/forum/quests/achievements/' + q.id + '/claim', {});
              showToast('已领取「' + (q.title || '任务') + '」奖励');
              await loadMe();
              await renderQuestsPage();
            } catch (e) {
              b.disabled = false;
              showToast(e.message || '领取失败', true);
            }
          });
          foot.appendChild(b);
        } else {
          foot.appendChild(el('span', 'task-pending', '进行中'));
        }
        card.appendChild(foot);
        list.appendChild(card);
      });
      wrap2.appendChild(list);
    }

    const ledgerHead = el('div', 'section-head');
    ledgerHead.appendChild(el('h2', '', '猫猫币流水'));
    ledgerHead.appendChild(el('span', 'muted small', '最近 100 条收支记录'));
    wrap2.appendChild(ledgerHead);
    const ledgerBox = el('section', 'card ledger-card');
    const entries = (ledger && ledger.items) || [];
    if (!entries.length) {
      ledgerBox.appendChild(el('div', 'state small', '还没有猫猫币收支记录，去发帖或给作者投币吧。'));
    } else {
      entries.forEach(function (it) {
        const row = el('div', 'ledger-row');
        const main = el('div', 'ledger-main');
        const isIncome = it.type === 'income';
        main.appendChild(el('strong', 'ledger-amount ' + (isIncome ? 'is-income' : 'is-expense'), (isIncome ? '+' : '-') + (Number(it.amount) || 0) + ' 🐱'));
        main.appendChild(el('span', '', it.note || (isIncome ? '收入' : '支出')));
        if (it.discussion_title) {
          const link = el('a', 'ledger-topic', it.discussion_title);
          link.href = '/d/' + it.discussion_id;
          main.appendChild(link);
        }
        row.appendChild(main);
        row.appendChild(el('span', 'muted small', formatFull(it.created_at)));
        ledgerBox.appendChild(row);
      });
    }
    wrap2.appendChild(ledgerBox);
  }

  /* ----- 装扮中心 ----- */
  async function renderDressPage() {
    const wrap = openEconomyShell('装扮中心', '用猫猫币购买装饰品装扮你的形象');
    await ensureDecorationsLoaded();
    let eco = (state.me && state.me.economy) || { stats: { points: 0 }, owned_decorations: [], equipped: {} };
    if (isAuthed()) {
      try {
        const fresh = await api('/api/forum/me/economy');
        eco = { stats: fresh.stats, owned_decorations: fresh.owned_decorations || [], equipped: fresh.equipped || {} };
        if (state.me) state.me.economy = eco;
      } catch (e) { /* 使用缓存数据 */ }
    }
    clear(economyView);
    const w = openEconomyShell('装扮中心', '用猫猫币购买装饰品装扮你的形象');
    if (!isAuthed()) {
      w.appendChild(loginPromptCard('登录后购买和装备装扮', '你可以先看看下面的装饰商城，登录后即可用猫猫币购买并装扮头像。'));
    } else {
      w.appendChild(buildWalletCard(eco.stats || {}));
    }
    const items = decorState.items || [];
    const owned = eco.owned_decorations || [];
    const equipped = eco.equipped || {};

    const myHead = el('div', 'section-head');
    myHead.appendChild(el('h2', '', '我的装饰'));
    myHead.appendChild(el('span', 'muted small', isAuthed() ? ('已拥有 ' + owned.length + ' / ' + items.length + ' 件') : '登录后查看'));
    w.appendChild(myHead);
    if (isAuthed()) {
      const slots = el('div', 'equip-slots');
      [['avatar_frame', '头像框'], ['head_accessory', '称号'], ['name_card', '名片背景']].forEach(function (pair) {
        const id = Number(equipped[pair[0]]) || 0;
        const deco = id ? decorState.map[id] : null;
        const card = el('div', 'card equip-slot' + (deco ? ' has-item' : ''));
        card.appendChild(el('span', 'equip-slot-label', pair[1]));
        card.appendChild(el('span', 'equip-slot-icon', deco ? (deco.asset || '✨') : '—'));
        card.appendChild(el('strong', '', deco ? deco.name : '未装备'));
        if (!deco) card.appendChild(el('span', 'muted small', '去下面挑一件吧'));
        slots.appendChild(card);
      });
      w.appendChild(slots);
      if (!owned.length) w.appendChild(el('p', 'muted small equip-empty', '还没有装饰，去购买吧~'));
    }

    const shopHead = el('div', 'section-head');
    shopHead.appendChild(el('h2', '', '装饰商城'));
    shopHead.appendChild(el('span', 'muted small', '共 ' + items.length + ' 件装饰'));
    w.appendChild(shopHead);

    const filter = state.dressFilter || 'all';
    const tabs = el('div', 'cat-tabs');
    [['all', '全部'], ['avatar_frame', '头像框'], ['head_accessory', '称号'], ['name_card', '名片背景']].forEach(function (pair) {
      const b = el('button', 'cat-tab' + (filter === pair[0] ? ' is-active' : ''), pair[1]);
      b.type = 'button';
      b.addEventListener('click', function () {
        state.dressFilter = pair[0];
        renderDressPage();
      });
      tabs.appendChild(b);
    });
    w.appendChild(tabs);

    const grid = el('div', 'decor-grid');
    const shown = items.filter(function (it) { return filter === 'all' || it.type === filter; });
    if (!shown.length) {
      w.appendChild(el('div', 'state small', '还没有可购买的装饰。'));
    }
    shown.forEach(function (it) {
      const isOwned = owned.indexOf(it.id) >= 0;
      const isEquipped = Number(equipped[it.type]) === it.id;
      const card = el('article', 'card decor-card rarity-' + (it.rarity || 'common') + (isOwned ? ' is-owned' : ''));
      const asset = el('div', 'decor-asset', it.asset || '✨');
      card.appendChild(asset);
      const body = el('div', 'decor-body');
      const nameRow = el('div', 'decor-name-row');
      nameRow.appendChild(el('strong', '', it.name));
      nameRow.appendChild(el('span', 'decor-rarity', RARITY_LABEL[it.rarity] || it.rarity || '普通'));
      body.appendChild(nameRow);
      body.appendChild(el('span', 'decor-type', (DECOR_TYPE_LABEL[it.type] || it.type) + (isEquipped ? ' · 装备中' : '')));
      body.appendChild(el('p', 'decor-desc', it.description || ''));
      const foot = el('div', 'decor-foot');
      foot.appendChild(el('span', 'decor-cost', Number(it.cost) > 0 ? ('🐱 ' + it.cost) : '免费'));
      let btn;
      if (!isAuthed()) {
        btn = el('button', 'btn btn-ghost btn-sm', '登录购买');
        btn.type = 'button';
        btn.addEventListener('click', function () { openAuthModal('login', '登录后即可购买装扮'); });
      } else if (isOwned) {
        btn = el('button', 'btn btn-sm ' + (isEquipped ? 'btn-ghost' : 'btn-primary'), isEquipped ? '卸下' : '装备');
        btn.type = 'button';
        btn.addEventListener('click', async function () {
          btn.disabled = true;
          try {
            await apiRequest('POST', '/api/forum/decorations/equip', { item_id: it.id, type: it.type });
            showToast(isEquipped ? ('已卸下「' + it.name + '」') : ('已装备「' + it.name + '」'));
            await loadMe();
            await renderDressPage();
          } catch (e) {
            btn.disabled = false;
            showToast(e.message || '操作失败', true);
          }
        });
      } else {
        const coins = Number((eco.stats && eco.stats.points) || 0);
        const canAfford = coins >= Number(it.cost || 0);
        btn = el('button', 'btn btn-sm ' + (canAfford ? 'btn-primary' : 'btn-ghost'), canAfford ? '购买' : '余额不足');
        btn.type = 'button';
        btn.disabled = !canAfford;
        btn.addEventListener('click', async function () {
          btn.disabled = true;
          try {
            const r = await apiRequest('POST', '/api/forum/decorations/buy', { item_id: it.id });
            showToast(r.already_owned ? '已经拥有这个装饰啦' : ('已购买「' + r.item_name + '」，剩余 ' + r.coins + ' 猫猫币'));
            await loadMe();
            await renderDressPage();
          } catch (e) {
            btn.disabled = false;
            showToast(e.message || '购买失败', true);
          }
        });
      }
      foot.appendChild(btn);
      body.appendChild(foot);
      card.appendChild(body);
      grid.appendChild(card);
    });
    w.appendChild(grid);
  }

  /* ----- 猫猫币商城 ----- */
  function getProductById(id) {
    const pid = Number(id);
    for (let i = 0; i < state.allShopProducts.length; i++) {
      if (Number(state.allShopProducts[i].id) === pid) return state.allShopProducts[i];
    }
    return null;
  }

  function cartEntries() {
    const out = [];
    Object.keys(state.shopCart || {}).forEach(function (key) {
      const qty = Number(state.shopCart[key]) || 0;
      const p = getProductById(key);
      if (p && qty > 0) out.push({ product: p, qty: qty });
    });
    return out;
  }

  function persistCart() {
    safeStorageSet('forum_shop_cart', JSON.stringify(state.shopCart || {}));
  }

  function setCartQty(id, qty) {
    const n = Math.max(0, Math.min(99, Number(qty) || 0));
    if (n <= 0) delete state.shopCart[String(id)];
    else state.shopCart[String(id)] = n;
    persistCart();
  }

  function showOrderSuccessModal(order) {
    const data = (order && order.order) || order || {};
    const body = el('div', 'order-success');
    body.appendChild(el('p', 'order-success-lead', '订单已创建，请按下方说明完成付款。'));
    const noBox = el('div', 'order-no-box');
    noBox.appendChild(el('span', 'muted small', '订单号'));
    noBox.appendChild(el('strong', 'order-no-text', data.order_no || ''));
    const copyNo = el('button', 'btn btn-ghost btn-sm', '复制订单号');
    copyNo.type = 'button';
    copyNo.addEventListener('click', function () { copyText(data.order_no || ''); });
    noBox.appendChild(copyNo);
    body.appendChild(noBox);
    const info = el('div', 'order-success-info');
    info.appendChild(el('span', '', '应付金额：' + formatPrice(data.total)));
    info.appendChild(el('span', '', '支付方式：' + channelLabel(data.pay_channel)));
    info.appendChild(el('span', '', '当前状态：' + (ORDER_STATUS_LABEL[data.status] || data.status || '待付款')));
    body.appendChild(info);
    const notice = (state.shopSettings && state.shopSettings.notice) || '付款时请在备注里填写订单号；店主人工核对到账后，会通过你留的联系方式发送下载链接。';
    const noticeBox = el('div', 'shop-notice');
    noticeBox.textContent = notice;
    body.appendChild(noticeBox);
    const actions = el('div', 'form-actions');
    const toOrders = el('button', 'btn btn-primary btn-sm', '去我的订单');
    toOrders.type = 'button';
    toOrders.addEventListener('click', function () { closeModal(); go('/orders'); });
    const keep = el('button', 'btn btn-ghost btn-sm', '继续逛逛');
    keep.type = 'button';
    keep.addEventListener('click', closeModal);
    actions.appendChild(toOrders);
    actions.appendChild(keep);
    body.appendChild(actions);
    openModal('下单成功', body);
  }

  async function submitShopOrder(btn) {
    const entries = cartEntries();
    if (!entries.length) {
      showToast('购物车是空的，先挑几件商品吧', true);
      return;
    }
    if (!isAuthed()) {
      showToast('请先登录后下单，订单会绑定到你的账号', true);
      openAuthModal('login', '登录后即可下单，订单与账号绑定');
      return;
    }
    btn.disabled = true;
    try {
      const res = await apiRequest('POST', '/api/forum/shop/orders', {
        items: entries.map(function (e) { return { id: e.product.id, qty: e.qty }; }),
        pay_channel: (state.shopForm && state.shopForm.pay) || 'alipay',
        contact: ((state.shopForm && state.shopForm.contact) || '').trim(),
        buyer_note: ((state.shopForm && state.shopForm.note) || '').trim(),
      });
      state.shopCart = {};
      persistCart();
      if (state.shopForm) { state.shopForm.note = ''; }
      await loadMe();
      showOrderSuccessModal(res.order || res);
      await renderShopPage(true);
    } catch (e) {
      btn.disabled = false;
      showToast(e.message || '下单失败', true);
    }
  }

  function buildProductCard(p) {
    const card = el('article', 'card product-card');
    const cover = el('div', 'product-cover');
    if (p.cover) {
      const img = document.createElement('img');
      img.loading = 'lazy';
      img.alt = p.name || '';
      img.src = p.cover;
      img.addEventListener('error', function () {
        img.remove();
        cover.classList.add('is-placeholder');
        cover.textContent = p.icon || '🎨';
      });
      cover.appendChild(img);
    } else {
      cover.classList.add('is-placeholder');
      cover.textContent = p.icon || '🎨';
    }
    if (Number(p.stock) === 0) cover.appendChild(el('span', 'product-badge', '已售罄'));
    else if (Number(p.sales) > 0) cover.appendChild(el('span', 'product-badge', '已售 ' + p.sales));
    card.appendChild(cover);
    const body = el('div', 'product-body');
    const metaRow = el('div', 'product-meta-row');
    metaRow.appendChild(el('span', 'product-cat', p.cat || '资源'));
    if (p.aspect) metaRow.appendChild(el('span', 'product-aspect', p.aspect));
    body.appendChild(metaRow);
    body.appendChild(el('h3', 'product-name', p.name || '未命名商品'));
    if (p.author) body.appendChild(el('div', 'product-author', '作者：' + p.author));
    const ratingBtn = el('button', 'product-rating' + (Number(p.rating_count) > 0 ? ' has-rating' : ''), Number(p.rating_count) > 0 ? ('★ ' + Number(p.rating_avg || 0).toFixed(1) + ' · ' + p.rating_count + ' 条评价') : '☆ 暂无评价');
    ratingBtn.type = 'button';
    ratingBtn.addEventListener('click', function () { openShopReviewsModal(p); });
    body.appendChild(ratingBtn);
    if (p.description) body.appendChild(el('p', 'product-desc', p.description));
    if ((p.features || []).length) {
      const feat = el('div', 'product-features');
      p.features.slice(0, 4).forEach(function (f) { feat.appendChild(el('span', 'feature-chip', f)); });
      body.appendChild(feat);
    }
    const foot = el('div', 'product-foot');
    const priceEl = el('div', 'product-price', formatPrice(p.price));
    foot.appendChild(priceEl);
    const inCart = Number((state.shopCart || {})[String(p.id)] || 0);
    const soldOut = Number(p.stock) === 0;
    const add = el('button', 'btn btn-primary btn-sm' + (soldOut ? ' is-disabled' : ''), soldOut ? '已售罄' : (inCart ? ('已加 ' + inCart + ' 件') : '加入购物车'));
    add.type = 'button';
    add.disabled = soldOut;
    if (!soldOut) {
      add.addEventListener('click', function () {
        const cur = Number((state.shopCart || {})[String(p.id)] || 0);
        const limit = Number(p.stock) >= 0 ? Number(p.stock) : 99;
        if (Number(p.per_limit) > 0) {
          // 单次下单上限提示由后端再次校验
        }
        if (cur + 1 > limit) { showToast('库存不足', true); return; }
        setCartQty(p.id, cur + 1);
        showToast('已加入购物车');
        renderShopPage(true);
      });
    }
    foot.appendChild(add);
    body.appendChild(foot);
    card.appendChild(body);
    return card;
  }

  async function renderShopPage(keepScroll) {
    try {
      if (!state.allShopProducts.length) {
        const res = await api('/api/forum/shop/products');
        state.allShopProducts = res.items || [];
      }
      if (!state.shopSettings) {
        state.shopSettings = await api('/api/forum/shop/settings').catch(function () {
          return {
            notice: '付款时请在备注里填写订单号；店主人工核对到账后，会通过你留的联系方式发送下载链接。',
            pay_name: '猫Hi 店主',
          };
        });
      }
    } catch (e) {
      const w = openEconomyShell('猫猫币商城', '精选模型、场景、材质与创作资源', keepScroll);
      w.appendChild(el('div', 'state', e.message || '商品加载失败'));
      return;
    }
    const wrap = openEconomyShell('猫猫币商城', '精选模型、场景、材质与创作资源', keepScroll);
    return renderShopPageBody(wrap, keepScroll);
  }

  function renderShopPageBody(wrap, keepScroll) {
    void keepScroll;
    if (!state.shopSettings) {
      state.shopSettings = {
        notice: '付款时请在备注里填写订单号；店主人工核对到账后，会通过你留的联系方式发送下载链接。',
        pay_name: '猫Hi 店主',
      };
    }
    if (isAuthed()) {
      wrap.appendChild(buildWalletCard((state.me.economy && state.me.economy.stats) || {}));
    }
    const quick = el('div', 'economy-quick-links');
    if (isAuthed()) {
      const aOrders = el('a', 'btn btn-ghost btn-sm', '我的订单');
      aOrders.href = '/orders'; aOrders.dataset.nav = 'orders';
      quick.appendChild(aOrders);
    }
    if (canModerate()) {
      const aAdmin = el('a', 'btn btn-ghost btn-sm', '订单发货管理');
      aAdmin.href = '/admin/orders'; aAdmin.dataset.nav = 'admin-orders';
      quick.appendChild(aAdmin);
    }
    if (!isAuthed()) {
      quick.appendChild(el('span', 'muted small', '游客也可以下单，付款备注订单号后由店主人工发货。'));
    }
    if (quick.childNodes.length) wrap.appendChild(quick);

    if (state.shopSettings && state.shopSettings.notice) {
      const notice = el('div', 'shop-notice');
      notice.appendChild(el('strong', '', '购买说明：'));
      notice.appendChild(document.createTextNode(state.shopSettings.notice));
      wrap.appendChild(notice);
    }

    const cats = [];
    const catCounts = {};
    state.allShopProducts.forEach(function (p) {
      const c = p.cat || '未分类';
      if (!catCounts[c]) { catCounts[c] = 0; cats.push(c); }
      catCounts[c] += 1;
    });
    const toolbar = el('div', 'shop-toolbar');
    const tabs = el('div', 'cat-tabs');
    const allTab = el('button', 'cat-tab' + (state.shopCategory === 'all' ? ' is-active' : ''), '全部 ' + state.allShopProducts.length);
    allTab.type = 'button';
    allTab.addEventListener('click', function () { state.shopCategory = 'all'; renderShopPage(true); });
    tabs.appendChild(allTab);
    cats.forEach(function (c) {
      const b = el('button', 'cat-tab' + (state.shopCategory === c ? ' is-active' : ''), c + ' ' + catCounts[c]);
      b.type = 'button';
      b.addEventListener('click', function () { state.shopCategory = c; renderShopPage(true); });
      tabs.appendChild(b);
    });
    toolbar.appendChild(tabs);
    const searchWrap = el('form', 'shop-search');
    const input = document.createElement('input');
    input.type = 'search';
    input.placeholder = '搜索商品 / 作者…';
    input.value = state.shopQuery || '';
    input.addEventListener('input', function () {
      state.shopQuery = input.value;
      // 输入时只重绘商品区（避免重建输入框丢焦点）：提交表单或失焦时再刷新
    });
    searchWrap.addEventListener('submit', function (ev) {
      ev.preventDefault();
      state.shopQuery = input.value.trim();
      renderShopPage(true);
    });
    const sbtn = el('button', 'btn btn-ghost btn-sm', '搜索');
    sbtn.type = 'submit';
    searchWrap.appendChild(input);
    searchWrap.appendChild(sbtn);
    toolbar.appendChild(searchWrap);
    wrap.appendChild(toolbar);

    const q = (state.shopQuery || '').trim().toLowerCase();
    const list = state.allShopProducts.filter(function (p) {
      const catOk = state.shopCategory === 'all' || (p.cat || '未分类') === state.shopCategory;
      if (!catOk) return false;
      if (!q) return true;
      const hay = [p.name, p.author, p.cat, p.description, (p.features || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });

    const layout = el('div', 'shop-layout');
    const main = el('div', 'shop-main');
    const countLine = el('div', 'shop-count muted small', '共筛选出 ' + list.length + ' 件商品');
    main.appendChild(countLine);
    if (!list.length) {
      const empty = el('div', 'state');
      empty.appendChild(el('div', 'empty-title', '没有找到匹配的商品'));
      empty.appendChild(document.createTextNode('换个关键词或分类再试试。'));
      main.appendChild(empty);
    } else {
      const grid = el('div', 'product-grid');
      list.forEach(function (p) { grid.appendChild(buildProductCard(p)); });
      main.appendChild(grid);
    }
    layout.appendChild(main);
    layout.appendChild(buildShopCartCard());
    wrap.appendChild(layout);
  }

  function buildShopCartCard() {
    const card = el('aside', 'card shop-cart-card');
    const title = el('div', 'card-title');
    title.appendChild(el('span', '', '购物车'));
    title.appendChild(el('span', 'card-title-en', 'CART'));
    card.appendChild(title);
    const entries = cartEntries();
    if (!entries.length) {
      card.appendChild(el('div', 'state small', '购物车还是空的，挑几件喜欢的资源吧。'));
    } else {
      const list = el('div', 'cart-list');
      let total = 0;
      entries.forEach(function (e) {
        const p = e.product;
        total += (Number(p.price) || 0) * e.qty;
        const row = el('div', 'cart-row');
        const info = el('div', 'cart-info');
        info.appendChild(el('strong', '', p.name));
        info.appendChild(el('span', 'muted small', formatPrice(p.price) + ' / 件'));
        row.appendChild(info);
        const ctrl = el('div', 'cart-ctrl');
        const minus = el('button', 'cart-qty-btn', '−');
        minus.type = 'button';
        minus.addEventListener('click', function () { setCartQty(p.id, e.qty - 1); renderShopPage(true); });
        const num = el('span', 'cart-qty', String(e.qty));
        const plus = el('button', 'cart-qty-btn', '＋');
        plus.type = 'button';
        plus.addEventListener('click', function () { setCartQty(p.id, e.qty + 1); renderShopPage(true); });
        const del = el('button', 'cart-remove', '×');
        del.type = 'button';
        del.title = '移除';
        del.addEventListener('click', function () { setCartQty(p.id, 0); renderShopPage(true); });
        ctrl.appendChild(minus);
        ctrl.appendChild(num);
        ctrl.appendChild(plus);
        ctrl.appendChild(del);
        row.appendChild(ctrl);
        list.appendChild(row);
      });
      card.appendChild(list);
      const totalRow = el('div', 'cart-total');
      totalRow.appendChild(el('span', '', '合计'));
      totalRow.appendChild(el('strong', '', formatPrice(total)));
      card.appendChild(totalRow);
    }
    const form = state.shopForm || (state.shopForm = { contact: '', note: '', pay: 'alipay' });
    const fields = el('div', 'cart-fields');
    const contactLabel = el('label', 'cart-field');
    contactLabel.appendChild(el('span', '', '联系方式（微信 / QQ / 邮箱）'));
    const contact = document.createElement('input');
    contact.type = 'text';
    contact.maxLength = 128;
    contact.placeholder = '方便店主发货联系你';
    contact.value = form.contact || '';
    contact.addEventListener('input', function () { form.contact = contact.value; });
    contactLabel.appendChild(contact);
    fields.appendChild(contactLabel);
    const payLabel = el('label', 'cart-field');
    payLabel.appendChild(el('span', '', '支付方式'));
    const pay = document.createElement('select');
    [['alipay', '支付宝'], ['wechat', '微信']].forEach(function (pair) {
      const opt = document.createElement('option');
      opt.value = pair[0];
      opt.textContent = pair[1];
      if ((form.pay || 'alipay') === pair[0]) opt.selected = true;
      pay.appendChild(opt);
    });
    pay.addEventListener('change', function () { form.pay = pay.value; });
    payLabel.appendChild(pay);
    fields.appendChild(payLabel);
    const noteLabel = el('label', 'cart-field');
    noteLabel.appendChild(el('span', '', '备注（选填）'));
    const note = document.createElement('input');
    note.type = 'text';
    note.maxLength = 500;
    note.placeholder = '例如：付款时间 / 账号尾号';
    note.value = form.note || '';
    note.addEventListener('input', function () { form.note = note.value; });
    noteLabel.appendChild(note);
    fields.appendChild(noteLabel);
    card.appendChild(fields);
    const submit = el('button', 'btn btn-primary shop-submit-btn', entries.length ? ('提交订单 · ' + formatPrice(entries.reduce(function (s, e) { return s + (Number(e.product.price) || 0) * e.qty; }, 0))) : '提交订单');
    submit.type = 'button';
    submit.disabled = !entries.length;
    submit.addEventListener('click', function () { submitShopOrder(submit); });
    card.appendChild(submit);
    return card;
  }

  /* ----- 我的订单 ----- */
  async function renderOrdersPage() {
    if (!isAuthed()) {
      const wrap = openEconomyShell('我的订单', '猫猫币商城订单与发货进度');
      wrap.appendChild(loginPromptCard('登录后查看我的订单', '登录账号后可以查看订单详情、标记付款并查看店主发货内容。'));
      return;
    }
    const wrap = openEconomyShell('我的订单', '猫猫币商城订单与发货进度');
    let data = null;
    let settings = state.shopSettings || {};
    try {
      const results = await Promise.all([
        api('/api/forum/shop/my-orders'),
        api('/api/forum/shop/settings').catch(function () { return settings; }),
      ]);
      data = results[0];
      settings = results[1] || settings;
      state.shopSettings = settings;
    } catch (e) {
      wrap.appendChild(el('div', 'state', e.message || '订单加载失败'));
      return;
    }
    const items = data.items || [];
    const topLinks = el('div', 'economy-quick-links');
    const toShop = el('a', 'btn btn-primary btn-sm', '去猫猫币商城');
    toShop.href = '/shop'; toShop.dataset.nav = 'shop';
    topLinks.appendChild(toShop);
    if (canModerate()) {
      const a = el('a', 'btn btn-ghost btn-sm', '订单发货管理');
      a.href = '/admin/orders'; a.dataset.nav = 'admin-orders';
      topLinks.appendChild(a);
    }
    wrap.appendChild(topLinks);
    if (settings.notice) {
      const notice = el('div', 'shop-notice');
      notice.appendChild(el('strong', '', '购买说明：'));
      notice.appendChild(document.createTextNode(settings.notice));
      wrap.appendChild(notice);
    }
    if (!items.length) {
      const empty = el('div', 'card state empty-card');
      empty.appendChild(el('div', 'empty-title', '还没有订单'));
      empty.appendChild(document.createTextNode('去商城挑几件喜欢的资源吧。'));
      wrap.appendChild(empty);
      return;
    }
    const list = el('div', 'order-list');
    items.forEach(function (o) {
      const card = el('article', 'card order-card status-' + (o.status || 'pending'));
      const head = el('div', 'order-head');
      const noWrap = el('div', 'order-no-wrap');
      noWrap.appendChild(el('span', 'muted small', '订单号'));
      noWrap.appendChild(el('strong', 'order-no-text', o.order_no || ''));
      const copy = el('button', 'btn-mini', '复制');
      copy.type = 'button';
      copy.addEventListener('click', function () { copyText(o.order_no || ''); });
      noWrap.appendChild(copy);
      head.appendChild(noWrap);
      head.appendChild(el('span', 'order-status status-' + (o.status || 'pending'), ORDER_STATUS_LABEL[o.status] || o.status || '待付款'));
      card.appendChild(head);
      const meta = el('div', 'order-meta muted small');
      meta.appendChild(el('span', '', '下单时间：' + (formatFull(o.created_at) || '未知')));
      meta.appendChild(el('span', '', '支付方式：' + channelLabel(o.pay_channel)));
      if (o.contact) meta.appendChild(el('span', '', '联系方式：' + o.contact));
      if (o.paid_at) meta.appendChild(el('span', '', '付款时间：' + formatFull(o.paid_at)));
      if (o.shipped_at) meta.appendChild(el('span', '', '发货时间：' + formatFull(o.shipped_at)));
      card.appendChild(meta);
      const itemList = el('div', 'order-items');
      (o.items || []).forEach(function (it) {
        const row = el('div', 'order-item-row');
        row.appendChild(el('span', 'order-item-name', it.name_snapshot || ('商品 #' + it.product_id)));
        row.appendChild(el('span', 'muted small', formatPrice(it.price_snapshot) + ' × ' + it.qty));
        row.appendChild(el('strong', '', formatPrice((Number(it.price_snapshot) || 0) * (Number(it.qty) || 1))));
        if (o.status === 'paid' || o.status === 'shipped') {
          const rvBtn = el('button', 'btn-mini order-review-btn', it.reviewed ? '查看评价' : '评价商品');
          rvBtn.type = 'button';
          rvBtn.addEventListener('click', function () {
            if (it.reviewed) openShopReviewsModal({ id: it.product_id, name: it.name_snapshot });
            else openShopReviewForm(o, it);
          });
          row.appendChild(rvBtn);
        }
        itemList.appendChild(row);
      });
      card.appendChild(itemList);
      const totalRow = el('div', 'order-total');
      totalRow.appendChild(el('span', '', '合计'));
      totalRow.appendChild(el('strong', '', formatPrice(o.total)));
      card.appendChild(totalRow);
      if (o.buyer_note) card.appendChild(el('p', 'muted small', '买家备注：' + o.buyer_note));
      if (o.status === 'shipped' && o.ship_note) {
        const shipBox = el('div', 'ship-note-box');
        const shipTop = el('div', 'ship-note-top');
        shipTop.appendChild(el('strong', '', '发货内容（网盘链接 / 提取码）'));
        const cp = el('button', 'btn-mini', '复制');
        cp.type = 'button';
        cp.addEventListener('click', function () { copyText(o.ship_note); });
        shipTop.appendChild(cp);
        shipBox.appendChild(shipTop);
        shipBox.appendChild(el('pre', 'ship-note-text', o.ship_note));
        card.appendChild(shipBox);
      }
      const actions = el('div', 'order-actions');
      if (o.status === 'pending') {
        const payBtn = el('button', 'btn btn-primary btn-sm', '我已付款');
        payBtn.type = 'button';
        payBtn.addEventListener('click', function () {
          openConfirmModal('确认已付款', '确认你已完成付款（并在付款备注中填写了订单号 ' + o.order_no + '）吗？店主核对到账后会为你发货。', '我已付款', async function () {
            try {
              await apiRequest('POST', '/api/forum/shop/orders/' + encodeURIComponent(o.order_no) + '/paid', {});
              closeModal();
              showToast('已标记为已付款，等待店主发货');
              await renderOrdersPage();
            } catch (e) {
              closeModal();
              showToast(e.message || '操作失败', true);
            }
          });
        });
        actions.appendChild(payBtn);
      } else if (o.status === 'paid') {
        actions.appendChild(el('span', 'muted small', '已付款，等待店主核对并发货。'));
      } else if (o.status === 'shipped') {
        actions.appendChild(el('span', 'muted small', '订单已发货，发货内容见上方。'));
      }
      if (actions.childNodes.length) card.appendChild(actions);
      list.appendChild(card);
    });
    wrap.appendChild(list);
  }

  /* ----- 管理员：订单发货 ----- */
  async function renderAdminOrdersPage() {
    if (!canModerate()) {
      const wrap = openEconomyShell('订单发货管理', '管理员核对付款后填写发货内容');
      if (!isAuthed()) wrap.appendChild(loginPromptCard('登录管理员账号', '该页面仅站点管理员或编辑可访问。'));
      else wrap.appendChild(el('div', 'card state empty-card', '该页面仅站点管理员或编辑可访问。'));
      return;
    }
    const wrap = openEconomyShell('订单发货管理', '管理员核对付款后填写发货内容');
    const status = state.adminOrderStatus || '';
    const tabs = el('div', 'cat-tabs');
    [['', '全部'], ['pending', '待付款'], ['paid', '已付款'], ['shipped', '已发货']].forEach(function (pair) {
      const b = el('button', 'cat-tab' + (status === pair[0] ? ' is-active' : ''), pair[1]);
      b.type = 'button';
      b.addEventListener('click', function () { state.adminOrderStatus = pair[0]; renderAdminOrdersPage(); });
      tabs.appendChild(b);
    });
    wrap.appendChild(tabs);
    let items = [];
    try {
      const qs = status ? ('?status=' + encodeURIComponent(status)) : '';
      const res = await api('/api/forum/shop/admin/orders' + qs);
      items = res.items || [];
    } catch (e) {
      wrap.appendChild(el('div', 'state', e.message || '订单加载失败'));
      return;
    }
    wrap.appendChild(el('div', 'muted small shop-count', '共 ' + items.length + ' 条订单'));
    if (!items.length) {
      wrap.appendChild(el('div', 'card state empty-card', '当前筛选条件下没有订单。'));
      return;
    }
    const list = el('div', 'order-list');
    items.forEach(function (o) {
      const card = el('article', 'card order-card admin-order-card status-' + (o.status || 'pending'));
      const head = el('div', 'order-head');
      const noWrap = el('div', 'order-no-wrap');
      noWrap.appendChild(el('span', 'muted small', '订单号'));
      noWrap.appendChild(el('strong', 'order-no-text', o.order_no || ''));
      const copy = el('button', 'btn-mini', '复制');
      copy.type = 'button';
      copy.addEventListener('click', function () { copyText(o.order_no || ''); });
      noWrap.appendChild(copy);
      head.appendChild(noWrap);
      head.appendChild(el('span', 'order-status status-' + (o.status || 'pending'), ORDER_STATUS_LABEL[o.status] || o.status || '待付款'));
      card.appendChild(head);
      const meta = el('div', 'order-meta muted small');
      meta.appendChild(el('span', '', '买家：' + (o.buyer || '游客') + (o.user_id ? (' (#' + o.user_id + ')') : '')));
      meta.appendChild(el('span', '', '联系方式：' + (o.contact || '未填写')));
      meta.appendChild(el('span', '', '支付方式：' + channelLabel(o.pay_channel)));
      meta.appendChild(el('span', '', '下单：' + (formatFull(o.created_at) || '未知')));
      if (o.paid_at) meta.appendChild(el('span', '', '付款：' + formatFull(o.paid_at)));
      if (o.buyer_note) meta.appendChild(el('span', '', '买家备注：' + o.buyer_note));
      card.appendChild(meta);
      const itemList = el('div', 'order-items');
      (o.items || []).forEach(function (it) {
        const row = el('div', 'order-item-row admin-item');
        row.appendChild(el('span', 'order-item-name', it.name_snapshot || ('商品 #' + it.product_id)));
        row.appendChild(el('span', 'muted small', formatPrice(it.price_snapshot) + ' × ' + it.qty));
        if (it.file_link) {
          const fl = el('div', 'item-file-link');
          fl.appendChild(el('span', 'muted small', '发货资源: '));
          const code = el('code', '', it.file_link);
          fl.appendChild(code);
          const cp = el('button', 'btn-mini', '复制');
          cp.type = 'button';
          cp.addEventListener('click', function () { copyText(it.file_link); });
          fl.appendChild(cp);
          row.appendChild(fl);
        }
        itemList.appendChild(row);
      });
      card.appendChild(itemList);
      const totalRow = el('div', 'order-total');
      totalRow.appendChild(el('span', '', '合计'));
      totalRow.appendChild(el('strong', '', formatPrice(o.total)));
      card.appendChild(totalRow);
      const area = document.createElement('textarea');
      area.className = 'ship-textarea';
      area.rows = 3;
      area.placeholder = '请填写发货内容（网盘链接 / 提取码）';
      area.value = o.ship_note || '';
      card.appendChild(area);
      const actions = el('div', 'order-actions');
      const shipBtn = el('button', 'btn btn-primary btn-sm', o.status === 'shipped' ? '更新发货内容' : '确认发货');
      shipBtn.type = 'button';
      shipBtn.addEventListener('click', async function () {
        const note = area.value.trim();
        if (!note) { showToast('请填写发货内容（网盘链接/提取码）', true); return; }
        shipBtn.disabled = true;
        try {
          await apiRequest('POST', '/api/forum/shop/admin/orders/' + encodeURIComponent(o.order_no) + '/ship', { ship_note: note });
          showToast('订单 ' + o.order_no + ' 已发货');
          if (o.status === 'pending') {
            // 未付款订单发货前先保持原状态？管理员若确认已收款，直接发货；这里不自动改付款时间。
          }
          await renderAdminOrdersPage();
        } catch (e) {
          shipBtn.disabled = false;
          showToast(e.message || '发货失败', true);
        }
      });
      actions.appendChild(shipBtn);
      if (o.status === 'pending') {
        const markPaid = el('button', 'btn btn-ghost btn-sm', '标记已付款');
        markPaid.type = 'button';
        markPaid.addEventListener('click', async function () {
          markPaid.disabled = true;
          try {
            await apiRequest('POST', '/api/forum/shop/orders/' + encodeURIComponent(o.order_no) + '/paid', {});
            showToast('已标记为已付款');
            await renderAdminOrdersPage();
          } catch (e) {
            markPaid.disabled = false;
            showToast(e.message || '操作失败', true);
          }
        });
        actions.appendChild(markPaid);
      }
      card.appendChild(actions);
      list.appendChild(card);
    });
    wrap.appendChild(list);
  }

  async function copyText(text) {
    const value = String(text || '');
    if (!value) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(value);
        showToast('已复制到剪贴板');
        return;
      }
    } catch (e) { /* fallback */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      showToast(ok ? '已复制到剪贴板' : '复制失败，请手动选择复制', !ok);
    } catch (e) {
      showToast('复制失败，请手动选择复制', true);
    }
  }

  /* ----- 帖子投币 ----- */
  async function loadTipsInto(box, d) {
    if (!box || !d || !d.id) return;
    try {
      const res = await api('/api/forum/shop/tips?ids=' + encodeURIComponent(d.id));
      fillTipBar(box, d, res);
    } catch (e) {
      box.hidden = true;
    }
  }

  function fillTipBar(box, d, res) {
    clear(box);
    box.hidden = false;
    const total = Number(((res && res.data) || {})[String(d.id)] || 0);
    const mine = Number(((res && res.mine) || {})[String(d.id)] || 0);
    const meId = currentForumUserId();
    const owner = !!(meId && d.user && Number(d.user.id) === Number(meId));
    const label = el('span', 'tip-label');
    label.appendChild(document.createTextNode('🐱 收到投币 '));
    label.appendChild(el('strong', '', String(total)));
    label.appendChild(document.createTextNode(' 枚'));
    box.appendChild(label);
    if (owner) {
      box.appendChild(el('span', 'muted small', '不能给自己的帖子投币'));
      return;
    }
    if (!isAuthed()) {
      box.appendChild(el('span', 'muted small', '登录后可投币鼓励作者'));
    }
    if (mine >= 3) {
      box.appendChild(el('span', 'tip-quota', '这条帖子今天已经投过 3 次啦，明天再来 ♡'));
      return;
    }
    const group = el('div', 'tip-actions');
    [1, 3, 5].forEach(function (amount) {
      const b = el('button', 'tip-btn', '投 ' + amount + ' 🐱');
      b.type = 'button';
      b.title = '投 ' + amount + ' 枚猫猫币';
      b.addEventListener('click', function () { doTip(box, d, amount, group); });
      group.appendChild(b);
    });
    if (mine > 0) group.appendChild(el('span', 'muted small', '今日已投 ' + mine + '/3'));
    box.appendChild(group);
  }

  async function doTip(box, d, amount, group) {
    if (!isAuthed()) {
      openAuthModal('login', '登录后即可给帖子投币');
      return;
    }
    const btns = group ? group.querySelectorAll('button') : [];
    btns.forEach(function (b) { b.disabled = true; });
    try {
      const res = await apiRequest('POST', '/api/forum/shop/tip', { discussionId: d.id, amount: amount });
      showToast('投币成功！作者收到 ' + res.amount + ' 枚，你还有 ' + res.left + ' 猫猫币');
      await loadMe();
      try {
        const tips = await api('/api/forum/shop/tips?ids=' + encodeURIComponent(d.id));
        fillTipBar(box, d, tips);
      } catch (e2) {
        loadTipsInto(box, d);
      }
    } catch (e) {
      showToast(e.message || '投币失败', true);
      btns.forEach(function (b) { b.disabled = false; });
    }
  }

  /* ---------------- 全局事件 ---------------- */
  document.addEventListener('click', function (ev) {
    const navLink = ev.target.closest('a[data-nav]');
    if (navLink) {
      ev.preventDefault();
      if (!modalRoot.hidden) closeModal();
      go(navLink.getAttribute('href'));
      return;
    }
    const btn = ev.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;
    if (action === 'login') {
      ev.preventDefault();
      openAuthModal('login');
    } else if (action === 'register') {
      ev.preventDefault();
      openAuthModal('register');
    } else if (action === 'logout') {
      ev.preventDefault();
      doLogout();
    } else if (action === 'new-topic') {
      ev.preventDefault();
      if (!isAuthed()) {
        openAuthModal('login', '登录后即可发布新话题');
      } else {
        const pre = state.activeTag !== null && findIsLeaf(state.activeTag) ? state.activeTag : 0;
        openComposerModal(pre);
      }
    } else if (action === 'notifications') {
      ev.preventDefault();
      if (!isAuthed()) {
        openAuthModal('login', '登录后查看通知');
      } else {
        openNotificationsModal();
      }
    } else if (action === 'reports') {
      ev.preventDefault();
      openReportsModal();
    } else if (action === 'polls') {
      ev.preventDefault();
      openPollsStation();
    } else if (action === 'manage-tags') {
      ev.preventDefault();
      openTagManagerModal();
    } else if (action === 'toggle-theme') {
      ev.preventDefault();
      toggleTheme();
    } else if (action === 'profile' || action === 'me' || action === 'rail-profile') {
      ev.preventDefault();
      if (!isAuthed()) {
        openAuthModal('login');
      } else {
        openProfileModal();
      }
    }
  });

  function findIsLeaf(id) {
    let found = null;
    function walk(nodes) {
      (nodes || []).forEach(function (t) {
        if (t.id === id && !(t.children || []).length) found = t;
        if (t.children) walk(t.children);
      });
    }
    walk(state.tagTree);
    return found;
  }

  /* ============================================================================ */
/* P2-5 社区扩展前端：资料卡 / 徽章 / 投票 / 表情 / 学习 / 评价 / 收藏合集 / 商品评价 */
/* ============================================================================ */

  const REVIEW_TYPE_CONFIG = {
    game: {
      label: '游戏', icon: '🎮', desc: '单机、网游、独立游戏，值不值得买、值不值得玩',
      dimensions: { gameplay: '玩法', graphics: '画面', story: '剧情', audio: '音乐音效', optimize: '优化', value: '性价比' },
    },
    movie: {
      label: '影视 / 番剧', icon: '🎬', desc: '电影、剧集、动画，看完值不值回票价',
      dimensions: { story: '剧情', acting: '表演', visual: '视听', pacing: '节奏' },
    },
    company: {
      label: '企业 / 雇主', icon: '🏢', desc: '真实经历分享，只写事实不写定性结论',
      dimensions: { salary: '薪资', workload: '加班强度', management: '管理', growth: '成长空间' },
    },
    hardware: {
      label: '数码硬件', icon: '🖥️', desc: 'CPU、显卡、键鼠外设、装机配件',
      dimensions: { performance: '性能', quality: '做工', thermals: '散热噪音', value: '性价比', service: '售后' },
    },
    software: {
      label: '软件 / 工具', icon: '🧩', desc: '生产力软件、开发插件、AI 工具',
      dimensions: { features: '功能', stability: '稳定性', usability: '易用性', support: '服务支持', value: '性价比' },
    },
    course: {
      label: '教程 / 课程', icon: '🎓', desc: '网课、书籍、学习路线，学完有没有用',
      dimensions: { content: '内容质量', clarity: '讲解清晰度', depth: '深度', practice: '实操性' },
    },
  };
  const REVIEW_TYPE_KEYS = Object.keys(REVIEW_TYPE_CONFIG);

  function appendIdentityChips(container, user) {
    if (!container || !user) return;
    const row = el('span', 'honor-row');
    const lt = String(user.legacy_title || '').trim();
    if (lt) {
      const chip = el('span', 'honor-chip honor-legacy', '🏅 ' + lt);
      chip.title = '旧版社区资历称号（荣誉展示）';
      row.appendChild(chip);
    }
    (user.badges || []).slice(0, 3).forEach(function (b) {
      const chip = el('span', 'honor-chip', (b.icon || '🏅') + ' ' + (b.name || '荣誉'));
      chip.title = b.description || '社区荣誉徽章';
      if (b.color) chip.style.borderColor = b.color;
      row.appendChild(chip);
    });
    if (row.childNodes.length) container.appendChild(row);
  }

  function createFollowButton(userId) {
    const btn = el('button', 'follow-btn', '＋ 关注');
    btn.type = 'button';
    btn.dataset.following = '0';
    btn.dataset.userId = String(userId || '');
    const meId = currentForumUserId();
    if (meId && meId === Number(userId)) {
      btn.hidden = true;
      return btn;
    }
    function paint(following) {
      btn.dataset.following = following ? '1' : '0';
      btn.textContent = following ? '已关注' : '＋ 关注';
      btn.classList.toggle('is-following', !!following);
    }
    if (isAuthed() && userId) {
      api('/api/forum/users/' + userId).then(function (res) {
        if (res && res.profile) paint(!!res.profile.is_following);
      }).catch(function () { /* noop */ });
    }
    btn.addEventListener('click', async function (ev) {
      ev.stopPropagation();
      if (!isAuthed()) { showToast('登录后才能关注同好', true); openAuthModal('login'); return; }
      btn.disabled = true;
      try {
        const res = await apiRequest('POST', '/api/forum/users/' + userId + '/follow', {});
        paint(!!res.following);
        showToast(res.following ? '已关注' : '已取消关注');
        document.querySelectorAll('.follow-btn[data-user-id="' + userId + '"]').forEach(function (b) { if (b !== btn) paint(!!res.following); });
      } catch (e) { showToast(e.message || '操作失败', true); }
      btn.disabled = false;
    });
    return btn;
  }

  function cleanExcerpt(text) {
    return String(text || '').replace(/\[poll=\d+\]/g, ' ').replace(/\s+/g, ' ').trim();
  }

function renderPlainText(container, text) {
    // 追加到容器，不清空容器已有内容（标题、作者行、评分维度等）
    const wrap = el('div', 'plain-prose');
    String(text || '').split(/\n{2,}/).forEach(function (block) {
      const p = el('p', '', block);
      p.style.whiteSpace = 'pre-wrap';
      wrap.appendChild(p);
    });
    container.appendChild(wrap);
  }

  async function openConnectionsModal(userId, type) {
    openModal(type === 'followers' ? '关注者' : '关注中', el('div', 'state small', '正在加载…'));
    try {
      const res = await api('/api/forum/users/' + userId + '/connections?type=' + type);
      const box = el('div', 'connection-list');
      const items = res.items || [];
      if (!items.length) {
        box.appendChild(el('div', 'state small', type === 'followers' ? '还没有关注者' : '还没有关注任何人'));
      }
      items.forEach(function (u) {
        const row = el('button', 'connection-row');
        row.type = 'button';
        row.appendChild(makeAvatar(u, 'avatar-sm'));
        const info = el('span', 'connection-info');
        info.appendChild(el('strong', '', u.display_name || u.username || '同好'));
        info.appendChild(el('span', 'muted small', '@' + (u.username || '')));
        appendIdentityChips(info, u);
        row.appendChild(info);
        row.addEventListener('click', function () { openUserProfileModal(u.id); });
        box.appendChild(row);
      });
      openModal(type === 'followers' ? '关注者' : '关注中', box);
    } catch (e) {
      openModal('加载失败', el('div', 'state', e.message || '请稍后再试'));
    }
  }

  function plainBioText(raw) {
    let s = String(raw || '');
    s = s.replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|t|r)>/gi, '\n')
      .replace(/<[^>]*>/g, '');
    s = s.replace(/&nbsp;/gi, ' ')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&amp;/gi, '&');
    return s.replace(/\n{3,}/g, '\n\n').trim();
  }

  async function openUserProfileModal(userId) {
    if (!userId) return;
    openModal('资料卡', el('div', 'state small', '正在加载…'));
    try {
      const [res, cols] = await Promise.all([
        api('/api/forum/users/' + userId),
        api('/api/forum/users/' + userId + '/collections').catch(function () { return { items: [] }; }),
      ]);
      const p = res.profile || {};
      const u = p.user || {};
      const card = el('div', 'profile-card');
      applyNameCardBackground(card, u);
      const top = el('div', 'profile-top');
      const av = makeAvatar(u, 'avatar-lg');
      top.appendChild(av);
      const info = el('div', 'profile-info');
      const nameRow = el('div', 'profile-name-row');
      const profileName = el('strong', 'profile-name', u.display_name || u.username || '同好');
      appendTitleBadge(profileName, u);
      nameRow.appendChild(profileName);
      nameRow.appendChild(el('span', 'muted small', '@' + (u.username || '')));
      if (Number(u.level) > 0) nameRow.appendChild(el('span', 'level-pill', 'Lv.' + u.level));
      info.appendChild(nameRow);
      const honors = el('div', 'profile-honors');
      appendIdentityChips(honors, u);
      if (p.legacy_exp > 0) honors.appendChild(el('span', 'muted small', '旧版经验 ' + p.legacy_exp));
      info.appendChild(honors);
      top.appendChild(info);
      card.appendChild(top);
      if (u.bio) {
        const bioText = plainBioText(u.bio);
        if (bioText) card.appendChild(el('p', 'profile-bio', bioText));
      }
      const stats = el('div', 'profile-stats');
      function stat(n, label, onClick) {
        const node = el(onClick ? 'button' : 'div', 'profile-stat');
        if (onClick) node.type = 'button';
        node.appendChild(el('strong', '', String(Number(n) || 0)));
        node.appendChild(el('span', '', label));
        if (onClick) node.addEventListener('click', onClick);
        stats.appendChild(node);
      }
      stat(p.topics, '话题');
      stat(p.posts, '回复');
      stat(p.likes_received, '获赞');
      stat(p.followers, '关注者', function () { openConnectionsModal(userId, 'followers'); });
      stat(p.following, '关注中', function () { openConnectionsModal(userId, 'following'); });
      card.appendChild(stats);
      const actions = el('div', 'profile-actions');
      if (!p.is_self) actions.appendChild(createFollowButton(userId));
      if (isAuthed() && state.me.user && state.me.user.role === 'admin' && !p.is_self && Number(u.id) !== 1 && u.display_name !== '已删除用户') {
        const delUser = el('button', 'btn btn-danger btn-sm', '删除用户');
        delUser.type = 'button';
        let armed = false;
        let armTimer = null;
        delUser.addEventListener('click', async function () {
          if (!armed) {
            armed = true;
            delUser.textContent = '确认删除？此操作不可撤销';
            armTimer = setTimeout(function () {
              armed = false;
              delUser.textContent = '删除用户';
            }, 5000);
            return;
          }
          if (armTimer) clearTimeout(armTimer);
          delUser.disabled = true;
          delUser.textContent = '正在删除…';
          try {
            await apiRequest('DELETE', '/api/forum/users/' + userId);
            showToast('用户已删除');
            closeModal();
            setTimeout(function () { location.reload(); }, 250);
          } catch (err) {
            delUser.disabled = false;
            armed = false;
            delUser.textContent = '删除用户';
            showToast(err.message || '删除用户失败', true);
          }
        });
        actions.appendChild(delUser);
      }
      if (p.is_self) {
        const fa = el('a', 'btn btn-ghost btn-sm', '我的收藏与合集');
        fa.href = '/favorites'; fa.dataset.nav = 'favorites';
        actions.appendChild(fa);
      }
      if (actions.childNodes.length) card.appendChild(actions);
      const colList = (cols && cols.items) || [];
      if (colList.length) {
        const sec = el('div', 'profile-collections');
        sec.appendChild(el('div', 'muted small', '公开合集'));
        colList.slice(0, 6).forEach(function (c) {
          const b = el('button', 'collection-mini');
          b.type = 'button';
          b.appendChild(el('strong', '', c.title || '未命名合集'));
          b.appendChild(el('span', 'muted small', (c.item_count || 0) + ' 条'));
          b.addEventListener('click', function () { openCollectionModal(c.id); });
          sec.appendChild(b);
        });
        card.appendChild(sec);
      }
      openModal('资料卡', card);
    } catch (e) {
      openModal('资料卡', el('div', 'state', e.message || '用户资料加载失败'));
    }
  }

  async function uploadEmojiFile(file, name) {
    const fd = new FormData();
    fd.append('file', file, file.name || 'emoji.png');
    if (name) fd.append('name', name);
    const headers = { Accept: 'application/json' };
    const csrf = getCookie('csrf_token');
    if (csrf) headers['X-CSRF-Token'] = csrf;
    const res = await fetch('/api/forum/me/emojis', { method: 'POST', headers: headers, body: fd, credentials: 'same-origin' });
    const data = await res.json().catch(function () { return null; });
    if (!res.ok || !data || data.ok !== true) throw new Error((data && data.error) || '上传表情失败');
    return data.emoji;
  }

  /* ----- 正文内嵌投票 / 图片表情 ----- */
  async function loadInlinePoll(slot, pollId) {
    slot.textContent = '正在加载投票…';
    try {
      const res = await api('/api/forum/polls/' + pollId);
      renderInlinePoll(slot, res.poll);
    } catch (e) {
      slot.textContent = '投票加载失败：' + (e.message || '');
    }
  }

  function renderInlinePoll(slot, poll) {
    clear(slot);
    const box = el('div', 'inline-poll');
    box.appendChild(el('div', 'inline-poll-q', '📊 ' + (poll.question || '投票')));
    const list = el('div', 'inline-poll-options');
    const total = Number(poll.total) || 0;
    const my = poll.my_vote;
    (poll.options || []).forEach(function (opt, idx) {
      const count = Number((poll.counts || [])[idx]) || 0;
      const pct = total > 0 ? Math.round((count * 100) / total) : 0;
      const row = el('button', 'poll-option' + (my === idx ? ' is-mine' : ''));
      row.type = 'button';
      row.dataset.option = String(idx);
      if (my !== null && my !== undefined) {
        const fill = el('span', 'poll-bar-fill');
        fill.style.width = pct + '%';
        row.appendChild(fill);
      }
      row.appendChild(el('span', 'poll-option-label', opt));
      if (my !== null && my !== undefined) row.appendChild(el('span', 'poll-option-count', count + ' 票 · ' + pct + '%'));
      else row.appendChild(el('span', 'poll-option-count', '点击投票'));
      row.addEventListener('click', async function () {
        if (!isAuthed()) { showToast('登录后才能投票', true); openAuthModal('login'); return; }
        try {
          const res = await apiRequest('POST', '/api/forum/polls/' + poll.id + '/vote', { option: idx });
          renderInlinePoll(slot, res.poll);
          showToast('投票已记录');
        } catch (e) { showToast(e.message || '投票失败', true); }
      });
      list.appendChild(row);
    });
    box.appendChild(list);
    box.appendChild(el('div', 'inline-poll-foot muted small', total > 0 ? ('共 ' + total + ' 人参与' + (my !== null && my !== undefined ? ' · 可改投其他选项' : '')) : '还没有人投票'));
    slot.appendChild(box);
  }

  function buildMediaEmbed(href) {
    var url;
    try { url = new URL(href, location.origin); } catch (e) { return null; }
    if (!/^https?:$/.test(url.protocol)) return null;
    var host = url.hostname.toLowerCase().replace(/^www\./, '');
    var wrap = document.createElement('span');
    var iframe = document.createElement('iframe');
    iframe.loading = 'lazy';
    iframe.allowFullscreen = true;
    iframe.setAttribute('allowfullscreen', '');
    iframe.setAttribute('allow', 'autoplay; fullscreen; picture-in-picture');
    iframe.setAttribute('referrerpolicy', 'no-referrer');
    iframe.setAttribute('frameborder', '0');
    wrap.className = 'media-embed';
    wrap.appendChild(iframe);

    if (host === 'bilibili.com' || host.endsWith('.bilibili.com')) {
      var vm = /^\/video\/(BV[0-9A-Za-z]+|av\d+)/i.exec(url.pathname || '');
      if (!vm) return null;
      var bvid = vm[1];
      var src = 'https://player.bilibili.com/player.html?';
      if (/^av/i.test(bvid)) src += 'aid=' + encodeURIComponent(bvid.slice(2));
      else {
        if (!/^BV/.test(bvid)) bvid = 'BV' + bvid;
        src += 'bvid=' + encodeURIComponent(bvid);
      }
      src += '&autoplay=0&danmaku=0&high_quality=1';
      var page = url.searchParams.get('p');
      if (page && /^\d+$/.test(page)) src += '&p=' + page;
      iframe.src = src;
      wrap.classList.add('media-embed-video');
      return wrap;
    }
    if (host === 'acfun.cn' || host.endsWith('.acfun.cn')) {
      var am = /^\/v\/ac(\d+)/i.exec(url.pathname || '');
      if (!am) return null;
      iframe.src = 'https://www.acfun.cn/player/ac' + am[1];
      wrap.classList.add('media-embed-video');
      return wrap;
    }
    if (host === 'v.qq.com') {
      var vid = '';
      var tm = /^\/x\/cover\/[^/]+\/([A-Za-z0-9]+)\.html/.exec(url.pathname || '')
        || /^\/x\/page\/([A-Za-z0-9]+)\.html/.exec(url.pathname || '')
        || /^\/cover\/[^/]+\/[^/]+\/([A-Za-z0-9]+)\.html/.exec(url.pathname || '')
        || /^\/page\/[^/]+\/[^/]+\/[^/]+\/([A-Za-z0-9]+)\.html/.exec(url.pathname || '');
      if (tm) vid = tm[1];
      if (!vid) vid = url.searchParams.get('vid') || '';
      if (!/^[A-Za-z0-9]+$/.test(vid)) return null;
      iframe.src = 'https://v.qq.com/txp/iframe/player.html?vid=' + encodeURIComponent(vid) + '&tiny=0&auto=0';
      wrap.classList.add('media-embed-video');
      return wrap;
    }
    if (host === 'music.163.com') {
      var hashPath = (url.hash || '').replace(/^#/, '');
      var mm = /^\/?(song|album|playlist)(?:\/|[?/]|$)/i.exec(url.pathname || '')
        || /^\/?(song|album|playlist)(?:\/|[?/]|$)/i.exec(hashPath);
      var mode = mm ? mm[1].toLowerCase() : '';
      if (!mode) return null;
      var hashQuery = hashPath.indexOf('?') >= 0 ? new URLSearchParams(hashPath.split('?')[1]) : new URLSearchParams();
      var mid = url.searchParams.get('id') || hashQuery.get('id') || '';
      if (!mid) {
        var idm = /\/(song|album|playlist)\/(\d+)/i.exec((url.pathname || '') + '/' + hashPath);
        if (idm) mid = idm[2];
      }
      if (!/^\d+$/.test(mid)) return null;
      var type = mode === 'song' ? 2 : (mode === 'album' ? 1 : 0);
      var playerH = type === 2 ? 66 : 450;
      iframe.src = 'https://music.163.com/outchain/player?type=' + type + '&id=' + mid + '&auto=0&height=' + playerH;
      if (type === 2) wrap.classList.add('media-embed-audio');
      else wrap.classList.add('media-embed-album');
      return wrap;
    }
    if (host === 'ixigua.com') {
      var im = /^\/(?:iframe\/)?(\d{6,})/.exec(url.pathname || '');
      if (!im) return null;
      iframe.src = 'https://www.ixigua.com/iframe/' + im[1] + '?autoPlay=0';
      wrap.classList.add('media-embed-video');
      return wrap;
    }
    return null;
  }

  function hydrateMediaEmbeds(root) {
    if (!root || !root.querySelectorAll) return;
    root.querySelectorAll('a[href]').forEach(function (a) {
      if (a.closest('pre, code')) return;
      var href = (a.getAttribute('href') || '').trim();
      var label = (a.textContent || '').trim();
      if (!href || !label) return;
      if (label !== href && label !== href.replace(/\/$/, '')) return;
      var media = buildMediaEmbed(href);
      if (!media) return;
      var para = a.closest('p');
      if (para && para.textContent.trim() === label) {
        para.parentNode.replaceChild(media, para);
      } else if (a.parentNode) {
        a.parentNode.replaceChild(media, a);
      }
    });
  }

  function linkifyPlainUrls(root) {
    if (!root || !root.ownerDocument) return;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        var par = node.parentNode;
        while (par && par !== root) {
          if (/^(A|CODE|PRE|SCRIPT|STYLE|IFRAME)$/.test(par.nodeName)) return NodeFilter.FILTER_REJECT;
          par = par.parentNode;
        }
        return node.nodeValue && /https?:\/\//i.test(node.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      }
    });
    var nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(function (node) {
      var text = node.nodeValue || '';
      var re = /https?:\/\/[^\s<>"']+/gi;
      var frag = document.createDocumentFragment();
      var last = 0;
      var m;
      while ((m = re.exec(text))) {
        var raw = m[0];
        var trail = '';
        while (raw.length && /[.,;:!?，。；：！？、）】》」』]$/.test(raw)) {
          trail = raw.slice(-1) + trail;
          raw = raw.slice(0, -1);
        }
        while (raw.slice(-1) === ')' && ((raw.match(/\(/g) || []).length < (raw.match(/\)/g) || []).length)) {
          trail = ')' + trail;
          raw = raw.slice(0, -1);
        }
        if (!raw) continue;
        if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
        var a = document.createElement('a');
        a.href = raw;
        a.textContent = raw;
        a.target = '_blank';
        a.rel = 'noopener noreferrer nofollow';
        frag.appendChild(a);
        if (trail) frag.appendChild(document.createTextNode(trail));
        last = m.index + m[0].length;
      }
      if (!frag.childNodes.length) return;
      if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
      if (node.parentNode) node.parentNode.replaceChild(frag, node);
    });
  }

  function hydratePostContent(root) {
    if (!root || !root.querySelectorAll) return;
    root.querySelectorAll('img[src*="/forum-emojis/"]').forEach(function (img) {
      img.classList.add('inline-emoji-img');
      img.loading = 'lazy';
    });
    root.querySelectorAll('img:not(.inline-emoji-img)').forEach(function (img) {
      img.classList.add('post-img');
      img.loading = 'lazy';
    });
    root.querySelectorAll('a.user-mention[data-user-id]').forEach(function (a) {
      a.addEventListener('click', function (ev) {
        ev.preventDefault();
        var uid = Number(a.getAttribute('data-user-id'));
        if (uid > 0) openUserProfileModal(uid);
      });
    });
    linkifyPlainUrls(root);
    hydrateMediaEmbeds(root);
    // 把正文里的 [poll=ID] 文本节点替换成投票容器
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const matches = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.nodeValue && /\[poll=\d+\]/.test(node.nodeValue)) matches.push(node);
    }
    matches.forEach(function (node) {
      const frag = document.createDocumentFragment();
      node.nodeValue.split(/(\[poll=\d+\])/).forEach(function (part) {
        const m = /^\[poll=(\d+)\]$/.exec(part);
        if (m) {
          const slot = el('div', 'inline-poll-slot');
          slot.dataset.pollId = m[1];
          frag.appendChild(slot);
        } else if (part) {
          frag.appendChild(document.createTextNode(part));
        }
      });
      if (node.parentNode) node.parentNode.replaceChild(frag, node);
    });
    root.querySelectorAll('.inline-poll-slot').forEach(function (slot) {
      loadInlinePoll(slot, Number(slot.dataset.pollId));
    });
  }

  async function openPollsStation() {
    openModal('投票站 · POLLS', el('div', 'state small', '正在汇总投票…'));
    try {
      const res = await api('/api/forum/polls');
      const items = res.items || [];
      const box = el('div', 'poll-station');
      if (!items.length) {
        box.appendChild(el('div', 'state small', '暂时没有进行中的投票。\n帖子里的投票会自动汇总到这里。'));
        openModal('投票站 · POLLS', box);
        return;
      }
      box.appendChild(el('p', 'muted small', '这里汇总帖子里所有进行中的投票，点选项即可直接投或改投。'));
      items.forEach(function (poll) {
        const item = el('div', 'poll-station-item');
        const head = el('div', 'poll-station-head');
        if (poll.discussion_id) {
          const link = el('button', 'poll-station-topic', '来自话题：' + (poll.discussion_title || ('#' + poll.discussion_id)) + ' →');
          link.type = 'button';
          link.addEventListener('click', function () { closeModal(); go('/d/' + poll.discussion_id); });
          head.appendChild(link);
        }
        item.appendChild(head);
        const slot = el('div', 'poll-station-slot');
        renderInlinePoll(slot, poll);
        item.appendChild(slot);
        box.appendChild(item);
      });
      openModal('投票站 · POLLS', box);
    } catch (e) {
      const box = el('div', 'state small', '投票站加载失败：' + (e.message || '请稍后再试'));
      openModal('投票站 · POLLS', box);
    }
  }

  /* ----- 学习中心 ----- */
  async function renderLearnPage() {
    const wrap = openEconomyShell('学习中心', 'LEARN · 社区教程与上手指南');
    state.learnCat = state.learnCat || '';
    state.learnQuery = state.learnQuery || '';
    const toolbar = el('div', 'learn-toolbar');
    const searchBox = el('div', 'shop-search');
    const qInput = document.createElement('input');
    qInput.type = 'search'; qInput.placeholder = '搜索教程标题 / 分类…'; qInput.value = state.learnQuery;
    searchBox.appendChild(qInput);
    toolbar.appendChild(searchBox);
    const cats = el('div', 'cat-tabs');
    toolbar.appendChild(cats);
    wrap.appendChild(toolbar);
    const grid = el('div', 'learn-grid');
    const stateBox = el('div', 'state', '正在加载教程…');
    wrap.appendChild(stateBox);
    wrap.appendChild(grid);
    let allItems = [];
    function renderCats() {
      clear(cats);
      const list = [''];
      allItems.forEach(function (t) { if (t.cat && list.indexOf(t.cat) < 0) list.push(t.cat); });
      list.forEach(function (c) {
        const b = el('button', 'cat-tab' + (state.learnCat === c ? ' is-active' : ''), c || '全部分类');
        b.type = 'button';
        b.addEventListener('click', function () { state.learnCat = c; renderCats(); paint(); });
        cats.appendChild(b);
      });
    }
    function paint() {
      clear(grid);
      const q = state.learnQuery.trim().toLowerCase();
      const items = allItems.filter(function (t) {
        if (state.learnCat && t.cat !== state.learnCat) return false;
        if (!q) return true;
        return ((t.title || '') + ' ' + (t.summary || '') + ' ' + (t.cat || '')).toLowerCase().indexOf(q) >= 0;
      });
      stateBox.hidden = true;
      if (!items.length) {
        const empty = el('div', 'card state empty-card');
        empty.appendChild(el('div', 'empty-title', '没有找到匹配的教程'));
        grid.appendChild(empty);
        return;
      }
      items.forEach(function (t) {
        const card = el('a', 'card learn-card');
        card.href = '/learn/' + t.id;
        card.dataset.nav = 'learn-item';
        card.addEventListener('click', function (ev) { ev.preventDefault(); go('/learn/' + t.id); });
        const head = el('div', 'learn-card-head');
        head.appendChild(el('span', 'learn-icon', t.icon || '📘'));
        const meta = el('div', 'learn-meta');
        const chips = el('div', 'learn-chips');
        if (t.cat) chips.appendChild(el('span', 'product-cat', t.cat));
        if (t.level) chips.appendChild(el('span', 'product-aspect', t.level));
        if (Number(t.minutes) > 0) chips.appendChild(el('span', 'product-aspect', '约 ' + t.minutes + ' 分钟'));
        meta.appendChild(chips);
        meta.appendChild(el('h3', 'learn-title', t.title || '未命名教程'));
        head.appendChild(meta);
        card.appendChild(head);
        if (t.summary) card.appendChild(el('p', 'learn-summary', t.summary));
        if (isAuthed() && Number(t.percent) > 0) {
          const bar = el('div', 'learn-progress');
          const track = el('div', 'ach-bar');
          const fill = el('div', 'ach-fill');
          fill.style.width = Math.max(0, Math.min(100, Number(t.percent) || 0)) + '%';
          track.appendChild(fill);
          bar.appendChild(track);
          bar.appendChild(el('span', 'muted small', (t.completed ? '已完成' : (t.percent + '%')) + ' · ' + (t.steps_done || []).length + '/' + (t.steps || []).length + ' 步'));
          card.appendChild(bar);
        }
        const foot = el('div', 'learn-foot muted small');
        foot.appendChild(el('span', '', '作者：' + (t.author || '社区')));
        foot.appendChild(el('span', '', (t.steps || []).length + ' 个步骤'));
        card.appendChild(foot);
        grid.appendChild(card);
      });
    }
    async function load() {
      try {
        const res = await api('/api/forum/learn/tutorials');
        allItems = res.items || [];
        renderCats();
        paint();
      } catch (e) {
        stateBox.textContent = e.message || '教程加载失败';
      }
    }
    let timer = null;
    qInput.addEventListener('input', function () {
      state.learnQuery = qInput.value;
      if (timer) clearTimeout(timer);
      timer = setTimeout(paint, 120);
    });
    await load();
  }

  async function loadLearnTutorial(id) {
    state.economyPage = 'learn';
    state.currentDetailId = null;
    state.currentDetail = null;
    homeView.hidden = true;
    detailView.hidden = true;
    notFoundView.hidden = true;
    economyView.hidden = false;
    clear(economyView);
    economyView.appendChild(el('div', 'state', '正在加载教程…'));
    window.scrollTo(0, 0);
    if (!state.me) { try { await initialMePromise; } catch (e) { /* noop */ } }
    let t = null;
    try {
      const res = await api('/api/forum/learn/tutorials/' + id);
      t = res.tutorial;
    } catch (e) {
      const w = openEconomyShell('教程不存在', 'LEARN');
      const card = el('div', 'card state empty-card');
      card.appendChild(el('div', 'empty-title', '没有找到这篇教程'));
      card.appendChild(document.createTextNode(e.message || ''));
      const back = el('a', 'btn btn-ghost btn-sm', '返回学习中心');
      back.href = '/learn'; back.dataset.nav = 'learn';
      card.appendChild(back);
      w.appendChild(card);
      return;
    }
    document.title = (t.title || '教程') + ' · ' + siteTitle;
    const wrap = openEconomyShell(t.title || '教程', 'LEARN · ' + (t.cat || '社区教程'));
    const back = wrap.querySelector('.back-link');
    if (back) {
      back.textContent = '← 返回学习中心';
      back.classList.add('learn-back');
      back.addEventListener('click', function (ev) { ev.preventDefault(); ev.stopPropagation(); go('/learn'); });
    }
    const top = el('section', 'card learn-detail-head');
    top.appendChild(el('span', 'learn-detail-icon', t.icon || '📘'));
    const topInfo = el('div', 'learn-detail-info');
    const chips = el('div', 'learn-chips');
    if (t.cat) chips.appendChild(el('span', 'product-cat', t.cat));
    if (t.level) chips.appendChild(el('span', 'product-aspect', t.level));
    if (Number(t.minutes) > 0) chips.appendChild(el('span', 'product-aspect', '约 ' + t.minutes + ' 分钟'));
    topInfo.appendChild(chips);
    if (t.summary) topInfo.appendChild(el('p', 'learn-detail-summary', t.summary));
    const byline = el('div', 'muted small');
    byline.appendChild(el('span', '', '作者：' + (t.author || '社区')));
    if (t.topic_id) {
      const link = el('a', 'link-inline', ' · 相关讨论 #' + t.topic_id);
      link.href = '/d/' + t.topic_id;
      byline.appendChild(link);
    }
    topInfo.appendChild(byline);
    top.appendChild(topInfo);
    wrap.appendChild(top);

    const steps = t.steps || [];
    const doneSet = {};
    (t.steps_done || []).forEach(function (i) { doneSet[i] = true; });
    const progCard = el('section', 'card learn-progress-card');
    const progHead = el('div', 'learn-progress-head');
    progHead.appendChild(el('strong', '', '学习进度'));
    const progText = el('span', 'muted small');
    progHead.appendChild(progText);
    progCard.appendChild(progHead);
    const track = el('div', 'ach-bar learn-progress-track');
    const fill = el('div', 'ach-fill');
    track.appendChild(fill);
    progCard.appendChild(track);
    const stepsBox = el('div', 'learn-steps');
    if (!steps.length) stepsBox.appendChild(el('div', 'muted small', '这篇教程没有拆解步骤，直接阅读正文即可。'));
    function paintProgress() {
      const count = steps.filter(function (_, i) { return !!doneSet[i]; }).length;
      const pct = steps.length ? Math.round((count * 100) / steps.length) : 0;
      fill.style.width = pct + '%';
      progText.textContent = isAuthed() ? (pct + '% · ' + count + '/' + steps.length + ' 步' + (pct >= 100 ? ' · 已完成 🎉' : '')) : '登录后可勾选步骤并保存进度';
    }
    async function saveProgress() {
      if (!isAuthed()) return;
      const done = steps.map(function (_, i) { return i; }).filter(function (i) { return !!doneSet[i]; });
      try {
        const res = await apiRequest('POST', '/api/forum/learn/tutorials/' + id + '/progress', { steps_done: done });
        const p = res.progress || {};
        progText.textContent = (p.percent || 0) + '% · ' + (p.steps_done || []).length + '/' + steps.length + ' 步' + (p.completed ? ' · 已完成 🎉' : '');
        fill.style.width = Math.max(0, Math.min(100, Number(p.percent) || 0)) + '%';
      } catch (e) { showToast(e.message || '进度保存失败', true); }
    }
    steps.forEach(function (step, i) {
      const label = el('label', 'learn-step');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = !!doneSet[i];
      cb.disabled = !isAuthed();
      cb.addEventListener('change', function () {
        if (cb.checked) doneSet[i] = true; else delete doneSet[i];
        paintProgress();
        saveProgress();
      });
      label.appendChild(cb);
      label.appendChild(el('span', '', step));
      stepsBox.appendChild(label);
    });
    progCard.appendChild(stepsBox);
    if (!isAuthed()) {
      const hint = el('div', 'learn-login-hint muted small', '登录后可以勾选步骤、记录完成百分比，下次打开自动续上。');
      progCard.appendChild(hint);
    }
    paintProgress();
    wrap.appendChild(progCard);

    const contentCard = el('section', 'card learn-content-card');
    const ch = el('div', 'card-title');
    ch.appendChild(el('span', '', '教程正文'));
    ch.appendChild(el('span', 'card-title-en', 'CONTENT'));
    contentCard.appendChild(ch);
    renderPlainText(contentCard, t.content || '');
    wrap.appendChild(contentCard);
  }

  /* ----- 评价中心 ----- */
  function reviewSubjectCoverPos(s) {
    const p = String((s && s.cover_pos) || '').trim();
    return p || '50% 50%';
  }

  async function renderReviewsPage() {
    const wrap = openEconomyShell('评价中心', 'REVIEWS · 游戏 / 影视 / 硬件 / 软件 / 课程 / 雇主');
    state.reviewFilter = state.reviewFilter || 'all';
    state.reviewSort = state.reviewSort || 'score';
    state.reviewQuery = state.reviewQuery || '';
    const toolbar = el('div', 'reviews-toolbar');
    const tabs = el('div', 'cat-tabs');
    toolbar.appendChild(tabs);
    const right = el('div', 'reviews-toolbar-right');
    const searchBox = el('div', 'shop-search');
    const qInput = document.createElement('input');
    qInput.type = 'search'; qInput.placeholder = '搜索条目…'; qInput.value = state.reviewQuery;
    searchBox.appendChild(qInput);
    right.appendChild(searchBox);
    const sortTabs = el('div', 'sort-tabs reviews-sort');
    [['score', '高分优先'], ['count', '评价最多'], ['new', '最新']].forEach(function (pair) {
      const b = el('button', 'sort-tab' + (state.reviewSort === pair[0] ? ' is-active' : ''), pair[1]);
      b.type = 'button';
      b.addEventListener('click', function () { state.reviewSort = pair[0]; renderReviewsPage(); });
      sortTabs.appendChild(b);
    });
    right.appendChild(sortTabs);
    toolbar.appendChild(right);
    wrap.appendChild(toolbar);
    const summary = el('div', 'reviews-summary muted small');
    wrap.appendChild(summary);
    const grid = el('div', 'review-grid');
    wrap.appendChild(grid);

    function renderTabs() {
      clear(tabs);
      const all = el('button', 'cat-tab' + (state.reviewFilter === 'all' ? ' is-active' : ''), '全部');
      all.type = 'button';
      all.addEventListener('click', function () { state.reviewFilter = 'all'; load(); });
      tabs.appendChild(all);
      REVIEW_TYPE_KEYS.forEach(function (key) {
        const cfg = REVIEW_TYPE_CONFIG[key];
        const b = el('button', 'cat-tab' + (state.reviewFilter === key ? ' is-active' : ''), cfg.icon + ' ' + cfg.label);
        b.type = 'button';
        b.addEventListener('click', function () { state.reviewFilter = key; load(); });
        tabs.appendChild(b);
      });
    }
    async function load() {
      renderTabs();
      clear(grid);
      grid.appendChild(el('div', 'state', '正在加载评价条目…'));
      const qs = [];
      if (state.reviewFilter && state.reviewFilter !== 'all') qs.push('type=' + encodeURIComponent(state.reviewFilter));
      if (state.reviewQuery.trim()) qs.push('q=' + encodeURIComponent(state.reviewQuery.trim()));
      qs.push('sort=' + encodeURIComponent(state.reviewSort));
      try {
        const res = await api('/api/forum/reviews/subjects?' + qs.join('&'));
        const items = res.items || [];
        summary.textContent = '共 ' + items.length + ' 个条目，点开可以看详细评分和大家的真实评价';
        clear(grid);
        if (!items.length) {
          const empty = el('div', 'card state empty-card');
          empty.appendChild(el('div', 'empty-title', '这个分类还没有条目'));
          grid.appendChild(empty);
          return;
        }
        items.forEach(function (s) {
          const cfg = REVIEW_TYPE_CONFIG[s.type] || { label: s.type || '评价', icon: '⭐', dimensions: {} };
          const card = el('a', 'card review-card');
          card.href = '/reviews/' + encodeURIComponent(s.type || 'item') + '/' + encodeURIComponent(s.slug || s.id);
          card.addEventListener('click', function (ev) { ev.preventDefault(); go('/reviews/' + encodeURIComponent(s.type || 'item') + '/' + encodeURIComponent(s.slug || s.id)); });
          const cover = el('div', 'review-cover');
          if (s.cover) {
            const img = document.createElement('img');
            img.decoding = 'async';
            img.alt = s.title || '';
            img.src = s.cover;
            img.style.objectPosition = reviewSubjectCoverPos(s);
            img.addEventListener('error', function () { img.remove(); cover.classList.add('is-placeholder'); cover.textContent = cfg.icon; });
            cover.appendChild(img);
          } else { cover.classList.add('is-placeholder'); cover.textContent = cfg.icon; }
          cover.appendChild(el('span', 'review-type-badge', cfg.icon + ' ' + cfg.label));
          card.appendChild(cover);
          const body = el('div', 'review-body');
          body.appendChild(el('h3', 'review-title', s.title || '未命名条目'));
          if (s.subtitle) body.appendChild(el('p', 'review-subtitle', s.subtitle));
          const foot = el('div', 'review-foot');
          if (Number(s.rating_count) > 0) {
            const score = el('span', 'review-score');
            score.appendChild(el('strong', '', Number(s.score || 0).toFixed(1)));
            score.appendChild(el('span', 'muted small', '/10 · ' + s.rating_count + ' 条评价'));
            foot.appendChild(score);
          } else {
            foot.appendChild(el('span', 'muted small', '暂无评分 · 来写第一条'));
          }
          body.appendChild(foot);
          card.appendChild(body);
          grid.appendChild(card);
        });
      } catch (e) {
        clear(grid);
        grid.appendChild(el('div', 'state', e.message || '评价条目加载失败'));
      }
    }
    let timer = null;
    qInput.addEventListener('input', function () {
      state.reviewQuery = qInput.value;
      if (timer) clearTimeout(timer);
      timer = setTimeout(load, 180);
    });
    await load();
  }

  function openReviewsRoute(first, slug) {
    if (slug) {
      loadReviewSubject(slug);
      return;
    }
    if (REVIEW_TYPE_CONFIG[first]) {
      state.reviewFilter = first;
      loadEconomyPage('reviews');
      return;
    }
    loadReviewSubject(first);
  }

  async function loadReviewSubject(key) {
    state.economyPage = 'reviews';
    state.currentDetailId = null;
    state.currentDetail = null;
    homeView.hidden = true;
    detailView.hidden = true;
    notFoundView.hidden = true;
    economyView.hidden = false;
    clear(economyView);
    economyView.appendChild(el('div', 'state', '正在加载评价…'));
    window.scrollTo(0, 0);
    if (!state.me) { try { await initialMePromise; } catch (e) { /* noop */ } }
    let detail = null;
    try {
      detail = await api('/api/forum/reviews/subjects/' + encodeURIComponent(key));
    } catch (e) {
      const w = openEconomyShell('评价条目不存在', 'REVIEWS');
      const card = el('div', 'card state empty-card');
      card.appendChild(el('div', 'empty-title', '没有找到这个评价条目'));
      card.appendChild(document.createTextNode(e.message || ''));
      const back = el('a', 'btn btn-ghost btn-sm', '返回评价中心');
      back.href = '/reviews';
      card.appendChild(back);
      w.appendChild(card);
      return;
    }
    const s = detail.subject || {};
    const cfg = REVIEW_TYPE_CONFIG[s.type] || { label: s.type || '评价', icon: '⭐', desc: '', dimensions: {} };
    document.title = (s.title || '评价') + ' · ' + siteTitle;
    const wrap = openEconomyShell('评价详情', 'REVIEWS · ' + cfg.icon + ' ' + cfg.label);
    const back = wrap.querySelector('.back-link');
    if (back) {
      back.textContent = '← 返回评价中心';
      back.addEventListener('click', function (ev) { ev.preventDefault(); ev.stopPropagation(); go('/reviews'); });
    }

    const hero = el('section', 'card review-hero');
    const cover = el('div', 'review-hero-cover');
    if (s.cover) {
      const img = document.createElement('img');
      img.alt = s.title || '';
      img.src = s.cover;
      img.style.objectPosition = reviewSubjectCoverPos(s);
      cover.appendChild(img);
    } else { cover.classList.add('is-placeholder'); cover.textContent = cfg.icon; }
    hero.appendChild(cover);
    const heroBody = el('div', 'review-hero-body');
    heroBody.appendChild(el('span', 'review-type-badge inline', cfg.icon + ' ' + cfg.label));
    heroBody.appendChild(el('h2', '', s.title || '未命名条目'));
    if (s.subtitle) heroBody.appendChild(el('p', 'review-subtitle', s.subtitle));
    const heroScore = el('div', 'review-hero-score');
    if (Number(s.rating_count) > 0) {
      heroScore.appendChild(el('strong', '', Number(s.score || 0).toFixed(1)));
      heroScore.appendChild(el('span', 'muted small', '/10 · 来自 ' + s.rating_count + ' 条评价'));
    } else {
      heroScore.appendChild(el('span', 'muted small', '还没有人评分，第一条评价就等你来写'));
    }
    heroBody.appendChild(heroScore);
    if (s.meta && s.meta.disclaimer) heroBody.appendChild(el('p', 'review-disclaimer', 'ℹ️ ' + s.meta.disclaimer));
    hero.appendChild(heroBody);
    wrap.appendChild(hero);

    const ratings = detail.ratings || [];
    const ratingSec = el('section', 'review-ratings');
    const rhead = el('div', 'section-head');
    rhead.appendChild(el('h2', '', '大家怎么说（' + ratings.length + '）'));
    ratingSec.appendChild(rhead);
    if (!ratings.length) {
      const empty = el('div', 'card state empty-card');
      empty.appendChild(el('div', 'empty-title', '还没有评价'));
      ratingSec.appendChild(empty);
    }
    ratings.forEach(function (r) {
      const card = el('article', 'card review-item');
      const head = el('div', 'review-item-head');
      head.appendChild(makeAvatar(r.user, 'avatar-sm'));
      const who = el('div', 'review-item-who');
      const nrow = el('div', 'review-name-row');
      nrow.appendChild(el('strong', 'author-link', r.user.display_name || r.user.username || '同好'));
      if (r.user.id) nrow.querySelector('strong').addEventListener('click', function () { openUserProfileModal(r.user.id); });
      appendIdentityChips(nrow, r.user);
      who.appendChild(nrow);
      const subParts = [];
      if (r.user.username) subParts.push('@' + r.user.username);
      if (Number(r.user.level) > 0) subParts.push('Lv.' + r.user.level);
      if (r.created_at) subParts.push(formatRelative(r.created_at));
      who.appendChild(el('span', 'muted small', subParts.join(' · ')));
      head.appendChild(who);
      const score = el('div', 'review-item-score');
      score.appendChild(el('strong', '', String(r.overall || '-')));
      score.appendChild(el('span', 'muted small', '/10'));
      head.appendChild(score);
      card.appendChild(head);
      const dims = Object.keys(cfg.dimensions || {}).filter(function (k) { return r.scores && r.scores[k]; });
      if (dims.length) {
        const dimRow = el('div', 'review-dims');
        dims.forEach(function (k) {
          const chip = el('span', 'review-dim-chip');
          chip.appendChild(el('span', 'muted small', cfg.dimensions[k]));
          chip.appendChild(el('strong', '', String(r.scores[k])));
          dimRow.appendChild(chip);
        });
        card.appendChild(dimRow);
      }
      if (r.content) renderPlainText(card, r.content);
      const metaBits = [];
      if (r.region) metaBits.push('地区：' + r.region);
      if (r.age_band) metaBits.push('年龄段：' + r.age_band);
      if (r.gender) metaBits.push('性别：' + (r.gender === 'male' ? '男' : (r.gender === 'female' ? '女' : r.gender)));
      if (metaBits.length) card.appendChild(el('div', 'muted small review-meta-line', metaBits.join(' · ')));
      ratingSec.appendChild(card);
    });
    wrap.appendChild(ratingSec);

    // 写评价
    const formCard = el('section', 'card review-form-card');
    const fh = el('div', 'card-title');
    fh.appendChild(el('span', '', detail.my_rating ? '修改我的评价' : '写一条评价'));
    fh.appendChild(el('span', 'card-title-en', 'YOUR REVIEW'));
    formCard.appendChild(fh);
    if (!isAuthed()) {
      formCard.appendChild(el('p', 'muted small', '登录后可以给这个条目打分、写评价；每个条目每人保留一份评价，可随时修改。'));
      const login = el('button', 'btn btn-primary btn-sm', '登录后写评价');
      login.type = 'button'; login.dataset.action = 'login';
      formCard.appendChild(login);
    } else {
      const form = el('form', 'modal-form review-form');
      const err = el('div', 'form-error');
      err.hidden = true;
      form.appendChild(err);
      const mine = detail.my_rating || {};
      const myScores = mine.scores || {};
      function scoreSlider(label, name, initial) {
        const field = el('div', 'score-field');
        const top = el('div', 'score-field-top');
        top.appendChild(el('span', 'score-field-label', label));
        const val = el('strong', 'score-field-val', String(initial || 7));
        top.appendChild(val);
        field.appendChild(top);
        const input = document.createElement('input');
        input.type = 'range'; input.min = '1'; input.max = '10'; input.step = '1';
        input.name = name; input.value = String(initial || 7);
        input.addEventListener('input', function () { val.textContent = input.value; });
        field.appendChild(input);
        return { field: field, input: input };
      }
      const overallSlider = scoreSlider('总评（1-10）', 'overall', Number(mine.overall) || 7);
      overallSlider.field.classList.add('score-field-overall');
      form.appendChild(overallSlider.field);
      const dimGrid = el('div', 'score-grid');
      const dimInputs = {};
      Object.keys(cfg.dimensions || {}).forEach(function (k) {
        const s0 = Number(myScores[k]) || 7;
        const s = scoreSlider(cfg.dimensions[k], 'dim_' + k, s0);
        dimInputs[k] = s.input;
        dimGrid.appendChild(s.field);
      });
      if (Object.keys(dimInputs).length) form.appendChild(dimGrid);
      const contentArea = document.createElement('textarea');
      contentArea.rows = 4; contentArea.maxLength = 2000;
      contentArea.name = 'content'; contentArea.placeholder = '写写你的真实体验（可选，最多 2000 字）';
      contentArea.value = mine.content || '';
      form.appendChild(makeField('评价内容', contentArea));
      const actions = el('div', 'form-actions');
      const submit = el('button', 'btn btn-primary btn-sm', detail.my_rating ? '保存修改' : '发布评价');
      submit.type = 'submit';
      actions.appendChild(submit);
      form.appendChild(actions);
      form.addEventListener('submit', async function (ev) {
        ev.preventDefault();
        formError(form, '');
        const scores = {};
        Object.keys(dimInputs).forEach(function (k) { scores[k] = Number(dimInputs[k].value) || 1; });
        submit.disabled = true; submit.textContent = '提交中…';
        try {
          await apiRequest('POST', '/api/forum/reviews/subjects/' + encodeURIComponent(String(s.id || key)) + '/rating', {
            overall: Number(overallSlider.input.value) || 1,
            scores: scores,
            content: contentArea.value.trim(),
            region: mine.region || '',
            age_band: mine.age_band || '',
            gender: mine.gender || '',
          });
          showToast('评价已保存');
          await loadReviewSubject(String(s.id || key));
        } catch (e2) {
          formError(form, e2.message || '评价保存失败');
          submit.disabled = false; submit.textContent = detail.my_rating ? '保存修改' : '发布评价';
        }
      });
      formCard.appendChild(form);
    }
    wrap.appendChild(formCard);
  }

  /* ----- 商品评价 ----- */
  async function openShopReviewsModal(product) {
    openModal('商品评价 · ' + (product.name || ''), el('div', 'state small', '正在加载评价…'));
    try {
      const res = await api('/api/forum/shop/reviews?product_id=' + product.id);
      const box = el('div', 'shop-reviews-box');
      const sum = el('div', 'shop-reviews-summary');
      if (Number(res.total) > 0) {
        sum.appendChild(el('strong', '', Number(res.avg || 0).toFixed(1)));
        sum.appendChild(el('span', 'muted small', '★ / 5 · 共 ' + res.total + ' 条评价'));
      } else {
        sum.appendChild(el('span', 'muted small', '这件商品还没有评价；购买并付款/发货后可在订单页评价。'));
      }
      box.appendChild(sum);
      (res.items || []).forEach(function (r) {
        const item = el('div', 'shop-review-item');
        const head = el('div', 'shop-review-head');
        head.appendChild(makeAvatar(r.user, 'avatar-sm'));
        head.appendChild(el('strong', 'author-link', r.user.display_name || r.user.username || '同好'));
        head.appendChild(el('span', 'shop-review-stars', '★'.repeat(Math.max(0, Math.min(5, Number(r.rating) || 0))) + '☆'.repeat(Math.max(0, 5 - (Number(r.rating) || 0)))));
        head.appendChild(el('span', 'muted small', formatRelative(r.created_at)));
        item.appendChild(head);
        if (r.content) item.appendChild(el('p', 'shop-review-content', r.content));
        box.appendChild(item);
      });
      openModal('商品评价 · ' + (product.name || ''), box);
    } catch (e) {
      openModal('商品评价', el('div', 'state', e.message || '评价加载失败'));
    }
  }

  function openShopReviewForm(order, item) {
    if (!isAuthed()) { showToast('请先登录', true); openAuthModal('login'); return; }
    const form = el('form', 'modal-form');
    const err = el('div', 'form-error');
    err.hidden = true;
    form.appendChild(err);
    form.appendChild(el('p', 'muted small', '订单 ' + (order.order_no || '') + ' · ' + (item.name_snapshot || ('商品 #' + item.product_id))));
    let rating = 5;
    const starRow = el('div', 'star-picker');
    const starBtns = [];
    function paintStars() {
      starBtns.forEach(function (b, i) {
        b.textContent = i < rating ? '★' : '☆';
        b.classList.toggle('is-on', i < rating);
      });
    }
    for (let i = 1; i <= 5; i++) {
      const b = el('button', 'star-btn', '★');
      b.type = 'button';
      b.setAttribute('aria-label', i + ' 星');
      b.addEventListener('click', function () { rating = i; paintStars(); });
      starBtns.push(b);
      starRow.appendChild(b);
    }
    paintStars();
    form.appendChild(makeField('评分', starRow));
    const ta = document.createElement('textarea');
    ta.rows = 4; ta.maxLength = 500; ta.placeholder = '说说这件商品怎么样（最多 500 字）';
    form.appendChild(makeField('评价内容', ta));
    const actions = el('div', 'form-actions');
    const submit = el('button', 'btn btn-primary btn-sm', '提交评价');
    submit.type = 'submit';
    const cancel = el('button', 'btn btn-ghost btn-sm', '取消');
    cancel.type = 'button'; cancel.addEventListener('click', closeModal);
    actions.appendChild(submit); actions.appendChild(cancel);
    form.appendChild(actions);
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      formError(form, '');
      submit.disabled = true; submit.textContent = '提交中…';
      try {
        await apiRequest('POST', '/api/forum/shop/reviews', {
          order_id: order.id,
          product_id: item.product_id,
          rating: rating,
          content: ta.value.trim(),
        });
        closeModal();
        showToast('商品评价已提交');
        state.allShopProducts = [];
        await renderOrdersPage();
      } catch (e2) {
        formError(form, e2.message || '评价失败');
        submit.disabled = false; submit.textContent = '提交评价';
      }
    });
    openModal('评价商品', form);
  }

  /* ----- 收藏 / 浏览历史 / 合集 ----- */
  function savedDiscussionRow(item, actionsBuilder) {
    const row = el('article', 'card saved-row');
    const main = el('div', 'saved-main');
    const title = el('a', 'saved-title', item.title || '未命名话题');
    title.href = '/d/' + item.discussion_id;
    title.addEventListener('click', function (ev) { ev.preventDefault(); go('/d/' + item.discussion_id); });
    main.appendChild(title);
    if (item.note) main.appendChild(el('p', 'saved-note', '备注：' + item.note));
    if (item.excerpt) main.appendChild(el('p', 'saved-excerpt', item.excerpt));
    const meta = el('div', 'muted small saved-meta');
    const bits = [];
    if (item.author_name) bits.push('作者：' + item.author_name);
    bits.push(replyCountOf(item) + ' 回复');
    bits.push((item.votes || 0) + ' 赞');
    if (item.saved_at) bits.push((item.category === 'history' ? '浏览于 ' : (item.category === 'likes' ? '赞于 ' : '收藏于 ')) + (formatFull(item.saved_at) || formatRelative(item.saved_at)));
    meta.textContent = bits.join(' · ');
    main.appendChild(meta);
    row.appendChild(main);
    if (actionsBuilder) row.appendChild(actionsBuilder(item));
    return row;
  }

  async function openAddToCollectionModal(discussionId, title) {
    if (!isAuthed()) { showToast('请先登录', true); openAuthModal('login'); return; }
    openModal('加入合集', el('div', 'state small', '正在加载合集…'));
    let cols = [];
    try {
      const res = await api('/api/forum/me/collections');
      cols = res.items || [];
    } catch (e) { /* noop */ }
    const box = el('div', 'collection-picker');
    box.appendChild(el('p', 'muted small', '把「' + (title || '话题') + '」放进一个合集：'));
    if (!cols.length) box.appendChild(el('div', 'state small', '你还没有合集，先创建一个吧。'));
    cols.forEach(function (c) {
      const b = el('button', 'collection-pick-row');
      b.type = 'button';
      b.appendChild(el('strong', '', c.title || '未命名合集'));
      b.appendChild(el('span', 'muted small', (c.item_count || 0) + ' 条' + (c.is_public ? ' · 公开' : ' · 私密')));
      b.addEventListener('click', async function () {
        try {
          await apiRequest('POST', '/api/forum/collections/' + c.id + '/items', { discussion_id: discussionId, note: '' });
          closeModal();
          showToast('已加入合集「' + (c.title || '') + '」');
        } catch (e) { showToast(e.message || '加入合集失败', true); }
      });
      box.appendChild(b);
    });
    const createBtn = el('button', 'btn btn-primary btn-sm', '＋ 新建合集');
    createBtn.type = 'button';
    createBtn.addEventListener('click', function () { openCollectionFormModal(null, function (c) { openAddToCollectionModal(discussionId, title); }); });
    box.appendChild(createBtn);
    openModal('加入合集', box);
  }

  function openCollectionFormModal(existing, onSaved) {
    const form = el('form', 'modal-form');
    const err = el('div', 'form-error');
    err.hidden = true;
    form.appendChild(err);
    const titleInput = makeInput('title', 'text', '合集标题（1-40 字）', existing ? existing.title : '');
    titleInput.maxLength = 40;
    form.appendChild(makeField('标题', titleInput));
    const descArea = document.createElement('textarea');
    descArea.rows = 2; descArea.maxLength = 200; descArea.placeholder = '简介（可选）'; descArea.value = existing ? existing.description || '' : '';
    form.appendChild(makeField('简介', descArea));
    const row = el('div', 'collection-form-row');
    const kindSel = document.createElement('select');
    kindSel.className = 'select-input';
    [['fav', '收藏夹'], ['post', '主题合集']].forEach(function (p) {
      const o = document.createElement('option'); o.value = p[0]; o.textContent = p[1];
      if ((existing && existing.kind) === p[0]) o.selected = true;
      kindSel.appendChild(o);
    });
    row.appendChild(makeField('类型', kindSel));
    const pubLabel = el('label', 'check-line');
    const pub = document.createElement('input');
    pub.type = 'checkbox'; pub.checked = existing ? !!existing.is_public : true;
    pubLabel.appendChild(pub);
    pubLabel.appendChild(el('span', '', '公开（显示在资料卡的公开合集里）'));
    row.appendChild(pubLabel);
    form.appendChild(row);
    const submit = modalFormButtons(form, existing ? '保存修改' : '创建合集');
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      const title = titleInput.value.trim();
      if (!title) { formError(form, '请填写合集标题'); return; }
      submit.disabled = true; submit.textContent = '保存中…';
      try {
        const payload = { title: title, description: descArea.value.trim(), is_public: !!pub.checked, kind: kindSel.value };
        if (existing) await apiRequest('PATCH', '/api/forum/collections/' + existing.id, payload);
        else await apiRequest('POST', '/api/forum/collections', payload);
        closeModal();
        showToast(existing ? '合集已更新' : '合集已创建');
        if (onSaved) await onSaved();
        if (state.economyPage === 'favorites') renderFavoritesPage();
      } catch (e2) {
        formError(form, e2.message || '保存失败');
        submit.disabled = false; submit.textContent = existing ? '保存修改' : '创建合集';
      }
    });
    openModal(existing ? '编辑合集' : '新建合集', form);
  }

  async function openCollectionModal(collectionId) {
    openModal('合集内容', el('div', 'state small', '正在加载合集…'));
    try {
      const res = await api('/api/forum/collections/' + collectionId);
      const c = res.collection || {};
      const box = el('div', 'collection-detail');
      const head = el('div', 'collection-detail-head');
      const hinfo = el('div', '');
      hinfo.appendChild(el('strong', '', c.title || '未命名合集'));
      hinfo.appendChild(el('div', 'muted small', (c.owner_name ? 'by ' + c.owner_name + ' · ' : '') + (c.is_public ? '公开' : '私密') + ' · ' + (c.item_count || 0) + ' 条'));
      head.appendChild(hinfo);
      box.appendChild(head);
      if (c.description) box.appendChild(el('p', 'muted small', c.description));
      const items = c.items || [];
      if (!items.length) {
        const empty = el('div', 'state small', '这个合集还是空的；在「收藏话题」里点“加入合集”即可添加。');
        box.appendChild(empty);
      }
      items.forEach(function (it) {
        box.appendChild(savedDiscussionRow(it, function (item) {
          if (!c.is_owner) return null;
          const b = el('button', 'btn-mini btn-mini-danger', '移出合集');
          b.type = 'button';
          b.addEventListener('click', async function () {
            try {
              await apiRequest('DELETE', '/api/forum/collections/' + c.id + '/items/' + item.discussion_id);
              showToast('已移出合集');
              openCollectionModal(c.id);
              if (state.economyPage === 'favorites') renderFavoritesPage();
            } catch (e) { showToast(e.message || '操作失败', true); }
          });
          return b;
        }));
      });
      if (c.is_owner) {
        const editBtn = el('button', 'btn btn-ghost btn-sm', '编辑合集信息');
        editBtn.type = 'button';
        editBtn.addEventListener('click', function () { openCollectionFormModal(c, function () { openCollectionModal(c.id); }); });
        box.appendChild(editBtn);
      }
      openModal(c.title || '合集内容', box);
    } catch (e) {
      openModal('合集内容', el('div', 'state', e.message || '合集加载失败'));
    }
  }

  async function renderFavoritesPage() {
    const wrap = openEconomyShell('我的收藏', 'FAVORITES · 收藏的话题、浏览历史与合集');
    if (!isAuthed()) {
      wrap.appendChild(loginPromptCard('登录后查看收藏与合集', '登录后可以收藏话题、建立公开/私密合集，并找回最近浏览过的讨论。'));
      return;
    }
    state.favTab = state.favTab || 'bookmarks';
    const tabs = el('div', 'cat-tabs favorites-tabs');
    const content = el('div', 'favorites-content');
    content.appendChild(el('div', 'state', '正在加载…'));
    wrap.appendChild(tabs);
    wrap.appendChild(content);
    let bookmarks = [];
    let history = [];
    let likes = [];
    let collections = [];
    function renderTabs() {
      clear(tabs);
      [['bookmarks', '收藏话题'], ['likes', '我赞过的'], ['history', '浏览历史'], ['collections', '我的合集']].forEach(function (pair) {
        const b = el('button', 'cat-tab' + (state.favTab === pair[0] ? ' is-active' : ''), pair[1]);
        b.type = 'button';
        b.addEventListener('click', async function () { state.favTab = pair[0]; await refresh(); });
        tabs.appendChild(b);
      });
    }
    async function refresh() {
      renderTabs();
      clear(content);
      content.appendChild(el('div', 'state small', '正在加载…'));
      try {
        const [bm, cols] = await Promise.all([
          api('/api/forum/me/bookmarks'),
          api('/api/forum/me/collections'),
        ]);
        bookmarks = bm.items || [];
        collections = cols.items || [];
        if (state.favTab === 'history') {
          const h = await api('/api/forum/me/history');
          history = h.items || [];
        }
        if (state.favTab === 'likes') {
          const lk = await api('/api/forum/me/likes');
          likes = lk.items || [];
        }
      } catch (e) {
        clear(content);
        content.appendChild(el('div', 'state', e.message || '加载失败'));
        return;
      }
      clear(content);
      if (state.favTab === 'bookmarks') {
        if (!bookmarks.length) {
          const empty = el('div', 'card state empty-card');
          empty.appendChild(el('div', 'empty-title', '还没有收藏话题'));
          empty.appendChild(document.createTextNode('在话题详情页点一下「☆ 收藏」，就会出现在这里。'));
          content.appendChild(empty);
          return;
        }
        const list = el('div', 'saved-list');
        bookmarks.forEach(function (item) {
          list.appendChild(savedDiscussionRow(item, function (it) {
            const actions = el('div', 'saved-actions');
            const addBtn = el('button', 'btn-mini', '加入合集');
            addBtn.type = 'button';
            addBtn.addEventListener('click', function () { openAddToCollectionModal(it.discussion_id, it.title); });
            const rmBtn = el('button', 'btn-mini btn-mini-danger', '取消收藏');
            rmBtn.type = 'button';
            rmBtn.addEventListener('click', async function () {
              try {
                await apiRequest('POST', '/api/forum/discussions/' + it.discussion_id + '/bookmark', {});
                showToast('已取消收藏');
                await refresh();
              } catch (e) { showToast(e.message || '操作失败', true); }
            });
            actions.appendChild(addBtn); actions.appendChild(rmBtn);
            return actions;
          }));
        });
        content.appendChild(list);
      } else if (state.favTab === 'likes') {
        if (!likes.length) {
          const empty = el('div', 'card state empty-card');
          empty.appendChild(el('div', 'empty-title', '还没有赞过的话题'));
          empty.appendChild(document.createTextNode('在话题详情或首页卡片点一下「♡ 赞」，赞过的话题会汇总在这里。'));
          content.appendChild(empty);
          return;
        }
        const list = el('div', 'saved-list');
        likes.forEach(function (item) {
          list.appendChild(savedDiscussionRow(item, function (it) {
            const actions = el('div', 'saved-actions');
            const rmBtn = el('button', 'btn-mini btn-mini-danger', '取消点赞');
            rmBtn.type = 'button';
            rmBtn.addEventListener('click', async function () {
              try {
                await apiRequest('POST', '/api/forum/discussions/' + it.discussion_id + '/vote', {});
                showToast('已取消点赞');
                await refresh();
              } catch (e) { showToast(e.message || '操作失败', true); }
            });
            actions.appendChild(rmBtn);
            return actions;
          }));
        });
        content.appendChild(list);
      } else if (state.favTab === 'history') {
        const head = el('div', 'favorites-head-row');
        head.appendChild(el('span', 'muted small', '最近浏览的 ' + history.length + ' 条话题（最多保留 200 条）'));
        if (history.length) {
          const clearBtn = el('button', 'btn-mini btn-mini-danger', '清空历史');
          clearBtn.type = 'button';
          clearBtn.addEventListener('click', function () {
            openConfirmModal('清空浏览历史', '确定清空全部浏览历史吗？此操作不可恢复。', '确认清空', async function () {
              try {
                await apiRequest('DELETE', '/api/forum/me/history');
                closeModal();
                showToast('浏览历史已清空');
                await refresh();
              } catch (e) { closeModal(); showToast(e.message || '操作失败', true); }
            });
          });
          head.appendChild(clearBtn);
        }
        content.appendChild(head);
        if (!history.length) {
          const empty = el('div', 'card state empty-card');
          empty.appendChild(el('div', 'empty-title', '还没有浏览历史'));
          content.appendChild(empty);
          return;
        }
        const list = el('div', 'saved-list');
        history.forEach(function (item) { item.category = 'history'; list.appendChild(savedDiscussionRow(item, null)); });
        content.appendChild(list);
      } else {
        const head = el('div', 'favorites-head-row');
        head.appendChild(el('span', 'muted small', '最多可创建 20 个合集，每个合集最多 200 条讨论'));
        const newBtn = el('button', 'btn btn-primary btn-sm', '＋ 新建合集');
        newBtn.type = 'button';
        newBtn.addEventListener('click', function () { openCollectionFormModal(null, refresh); });
        head.appendChild(newBtn);
        content.appendChild(head);
        if (!collections.length) {
          const empty = el('div', 'card state empty-card');
          empty.appendChild(el('div', 'empty-title', '还没有合集'));
          empty.appendChild(document.createTextNode('建一个合集，把同主题的讨论收在一起，可以设为公开分享给其他同好。'));
          content.appendChild(empty);
          return;
        }
        const grid = el('div', 'collection-grid');
        collections.forEach(function (c) {
          const card = el('article', 'card collection-card');
          const top = el('div', 'collection-card-top');
          top.appendChild(el('strong', '', c.title || '未命名合集'));
          top.appendChild(el('span', 'collection-vis', c.is_public ? '公开' : '私密'));
          card.appendChild(top);
          if (c.description) card.appendChild(el('p', 'muted small', c.description));
          card.appendChild(el('div', 'muted small', (c.item_count || 0) + ' 条 · 更新于 ' + (formatRelative(c.updated_at) || '未知')));
          const actions = el('div', 'collection-card-actions');
          const view = el('button', 'btn-mini', '查看内容');
          view.type = 'button';
          view.addEventListener('click', function () { openCollectionModal(c.id); });
          const edit = el('button', 'btn-mini', '编辑');
          edit.type = 'button';
          edit.addEventListener('click', function () { openCollectionFormModal(c, refresh); });
          const del = el('button', 'btn-mini btn-mini-danger', '删除');
          del.type = 'button';
          del.addEventListener('click', function () {
            openConfirmModal('删除合集', '确定删除合集「' + (c.title || '') + '」吗？合集里的条目不会被删除。', '确认删除', async function () {
              try {
                await apiRequest('DELETE', '/api/forum/collections/' + c.id);
                closeModal();
                showToast('合集已删除');
                await refresh();
              } catch (e) { closeModal(); showToast(e.message || '删除失败', true); }
            });
          });
          actions.appendChild(view); actions.appendChild(edit); actions.appendChild(del);
          card.appendChild(actions);
          grid.appendChild(card);
        });
        content.appendChild(grid);
      }
    }
    await refresh();
  }

  function setReplyTarget(target) {
    state.replyTarget = target;
    // 不改动已输入的草稿，只更新回复框顶部的目标条
    const bar = document.querySelector('#reply-box .reply-target');
    if (bar) {
      clear(bar);
      bar.hidden = false;
      bar.appendChild(el('span', 'reply-target-text', '↪ 回复 #' + target.number + ' ' + target.author));
      const clearBtn = el('button', 'btn-mini', '取消回复');
      clearBtn.type = 'button';
      clearBtn.addEventListener('click', function () { state.replyTarget = null; clear(bar); bar.hidden = true; });
      bar.appendChild(clearBtn);
    }
    const area = document.querySelector('#reply-box textarea[name="content"]');
    if (area) {
      area.placeholder = '回复 #' + target.number + ' ' + target.author + '…';
      area.focus();
      if (area.scrollIntoView) area.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  modalClose.addEventListener('click', closeModal);
  modalRoot.addEventListener('click', function (ev) { if (ev.target === modalRoot) closeModal(); });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && !modalRoot.hidden) closeModal();
  });

  /* ---------------- 路由与事件 ---------------- */
  function route() {
    // SPA 路由切换后同步导航高亮与登录态显隐（applyAuthUI 在状态加载前不调用）
    if (state.me) applyAuthUI();
    const path = location.pathname;
    const m = path.match(/^\/d\/(\d+)(?:[-_].*)?\/?$/);
    if (m) {
      settleBoot(loadDetail(m[1]));
    } else if (/^\/d\//.test(path)) {
      homeView.hidden = true;
      detailView.hidden = true;
      if (economyView) economyView.hidden = true;
      notFoundView.hidden = false;
      markBootReady();
    } else if (/^\/quests\/?$/.test(path)) {
      settleBoot(loadEconomyPage('quests'));
    } else if (/^\/dress\/?$/.test(path)) {
      settleBoot(loadEconomyPage('dress'));
    } else if (/^\/shop\/?$/.test(path)) {
      settleBoot(loadEconomyPage('shop'));
    } else if (/^\/orders\/?$/.test(path)) {
      settleBoot(loadEconomyPage('orders'));
    } else if (/^\/admin\/orders\/?$/.test(path)) {
      settleBoot(loadEconomyPage('admin-orders'));
    } else if (/^\/favorites\/?$/.test(path)) {
      settleBoot(loadEconomyPage('favorites'));
    } else if (/^\/learn\/?$/.test(path)) {
      settleBoot(loadEconomyPage('learn'));
    } else if (/^\/learn\/(\d+)\/?$/.test(path)) {
      settleBoot(loadLearnTutorial(path.match(/^\/learn\/(\d+)\/?$/)[1]));
    } else if (/^\/reviews\/?$/.test(path)) {
      settleBoot(loadEconomyPage('reviews'));
    } else if (/^\/reviews\/([^/]+)\/?$/.test(path)) {
      settleBoot(openReviewsRoute(decodeURIComponent(path.match(/^\/reviews\/([^/]+)\/?$/)[1]), ''));
    } else if (/^\/reviews\/([^/]+)\/([^/]+)\/?$/.test(path)) {
      const rm = path.match(/^\/reviews\/([^/]+)\/([^/]+)\/?$/);
      settleBoot(openReviewsRoute(decodeURIComponent(rm[1]), decodeURIComponent(rm[2])));
    } else {
      settleBoot(loadHome());
    }
  }

  function go(path) {
    if (location.pathname === path) {
      route();
      return;
    }
    history.pushState({}, '', path);
    route();
  }

  allTagsBtn.addEventListener('click', function () {
    state.activeTag = null;
    state.activeTagName = '';
    state.followedOnly = false;
    state.page = 1;
    syncHomeUrl();
    loadFeed();
  });

  if (followedTagsBtn) {
    followedTagsBtn.addEventListener('click', function () {
      if (!isAuthed()) {
        openAuthModal('login', '登录后即可查看关注的版块');
        return;
      }
      state.followedOnly = true;
      state.activeTag = null;
      state.activeTagName = '';
      state.page = 1;
      syncHomeUrl();
      loadFeed();
    });
  }

  if (feedFollowBtn) {
    feedFollowBtn.addEventListener('click', function () {
      if (state.activeTag === null) return;
      toggleTagFollow(state.activeTag, state.activeTagName);
    });
  }

  sortTabsEl.addEventListener('click', function (ev) {
    const btn = ev.target.closest('.sort-tab');
    if (!btn) return;
    const sort = btn.dataset.sort || 'latest';
    state.sortTouched = true;
    if (state.sort === sort) return;
    state.sort = sort;
    state.page = 1;
    sortTabsEl.querySelectorAll('.sort-tab').forEach(function (b) {
      b.classList.toggle('is-active', b === btn);
    });
    loadFeed();
  });

  searchForm.addEventListener('submit', function (ev) {
    ev.preventDefault();
    const q = searchInput.value.trim();
    if (!detailView.hidden || (economyView && !economyView.hidden)) {
      location.href = q ? ('/?q=' + encodeURIComponent(q)) : '/';
      return;
    }
    state.q = q;
    state.page = 1;
    syncHomeUrl();
    loadFeed();
  });

  searchInput.addEventListener('search', function () {
    if (searchInput.value.trim() === '' && state.q !== '' && !detailView.hidden) {
      state.q = '';
      state.page = 1;
      syncHomeUrl();
      loadFeed();
    }
  });

  document.getElementById('hero-hot').addEventListener('click', function () {
    const target = document.querySelector('.right-col');
    if (target && target.scrollIntoView) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  window.addEventListener('popstate', route);

  const announcementCloseBtn = document.getElementById('site-announcement-close');
  if (announcementCloseBtn) {
    announcementCloseBtn.addEventListener('click', function () {
      const box = document.getElementById('site-announcement');
      if (!box) return;
      safeStorageSet(SITE_ANNOUNCEMENT_DISMISS_KEY, box.dataset.dismissSig || '1');
      box.hidden = true;
    });
  }


  /* ============================================================================
     公共聊天室浮窗（旧站 Neon Chat 主群适配）
     ============================================================================ */
  function initChat() {
    const root = document.getElementById('chat-root');
    if (!root) return;
    const CHAT_MAX = 500;
    const CHAT_EMOJIS = ['😀','😂','🥹','😎','🤔','😭','😡','👍','👏','❤️','🔥','🎉','🐱','✨','💡','🙏','👀','✅','🌙','🌈','🍀','🎵','📷','💬'];
    const OPEN_KEY = 'forum_chat_open_v1';
    const DRAFT_KEY = 'forum_chat_draft_v1';
    const POS_KEY = 'forum_chat_pos_v1';
    const chat = {
      open: false,
      minimized: false,
      hasLoaded: false,
      fetching: false,
      sending: false,
      messages: [],
      lastId: 0,
      unread: 0,
      sig: '',
      editingId: 0,
      emojiOpen: false,
      authSig: '',
    };

    function safeStorageGet(key) {
      try { return localStorage.getItem(key) || ''; } catch (e) { return ''; }
    }
    function safeStorageSet(key, val) {
      try { if (val === '' || val === null) localStorage.removeItem(key); else localStorage.setItem(key, val); } catch (e) {}
    }

    // ---------- 构建 DOM ----------
    const launcher = el('button', 'chat-launcher');
    launcher.type = 'button';
    launcher.setAttribute('aria-label', '打开公共聊天室');
    const launcherIco = el('span', 'chat-launcher-ico', '💬');
    const launcherLabel = el('span', 'chat-launcher-label', '聊天室');
    const launcherBadge = el('span', 'chat-launcher-badge', '');
    launcherBadge.hidden = true;
    launcher.appendChild(launcherIco);
    launcher.appendChild(launcherLabel);
    launcher.appendChild(launcherBadge);

    const panel = el('section', 'chat-panel');
    panel.hidden = true;
    panel.setAttribute('aria-label', '公共聊天室');

    const head = el('header', 'chat-head');
    const headDot = el('span', 'chat-head-dot');
    const headInfo = el('div', 'chat-head-info');
    const headTitle = el('strong', '', '主群');
    const headSub = el('span', '', '公共聊天室 · Neon Chat');
    headInfo.appendChild(headTitle);
    headInfo.appendChild(headSub);
    const headActions = el('div', 'chat-head-actions');
    const minBtn = el('button', 'chat-icon-btn', '–');
    minBtn.type = 'button';
    minBtn.title = '最小化';
    minBtn.setAttribute('aria-label', '最小化聊天室');
    const closeBtn = el('button', 'chat-icon-btn', '×');
    closeBtn.type = 'button';
    closeBtn.title = '关闭';
    closeBtn.setAttribute('aria-label', '关闭聊天室');
    headActions.appendChild(minBtn);
    headActions.appendChild(closeBtn);
    head.appendChild(headDot);
    head.appendChild(headInfo);
    head.appendChild(headActions);

    const bodyEl = el('div', 'chat-body');
    bodyEl.setAttribute('aria-live', 'polite');
    bodyEl.appendChild(el('div', 'chat-loading', '正在加载聊天室…'));

    const composerWrap = el('div', 'chat-composer-wrap');
    const toolbar = el('div', 'chat-toolbar');
    const emojiBtn = el('button', 'chat-icon-btn', '😊');
    emojiBtn.type = 'button';
    emojiBtn.title = '表情';
    emojiBtn.setAttribute('aria-label', '插入表情');
    const imageBtn = el('button', 'chat-icon-btn', '🖼');
    imageBtn.type = 'button';
    imageBtn.title = '发送图片';
    imageBtn.setAttribute('aria-label', '上传聊天图片');
    const imageInput = document.createElement('input');
    imageInput.type = 'file';
    imageInput.accept = 'image/png,image/jpeg,image/gif,image/webp';
    imageInput.hidden = true;
    const toolbarSpacer = el('span', 'chat-toolbar-spacer');
    const refreshBtn = el('button', 'chat-icon-btn', '↻');
    refreshBtn.type = 'button';
    refreshBtn.title = '刷新消息';
    refreshBtn.setAttribute('aria-label', '刷新聊天消息');
    toolbar.appendChild(emojiBtn);
    toolbar.appendChild(imageBtn);
    toolbar.appendChild(toolbarSpacer);
    toolbar.appendChild(refreshBtn);
    toolbar.appendChild(imageInput);

    const emojiPanel = el('div', 'chat-emoji-panel');
    emojiPanel.hidden = true;
    CHAT_EMOJIS.forEach(function (em) {
      const b = el('button', '', em);
      b.type = 'button';
      b.addEventListener('click', function () {
        insertChatText(em);
        emojiPanel.hidden = true;
        chat.emojiOpen = false;
      });
      emojiPanel.appendChild(b);
    });

    const inputRow = el('div', 'chat-input-row');
    const textarea = document.createElement('textarea');
    textarea.className = 'chat-input';
    textarea.rows = 1;
    textarea.maxLength = CHAT_MAX + 20;
    textarea.placeholder = '说点什么…（Enter 发送，Shift+Enter 换行）';
    textarea.setAttribute('aria-label', '聊天输入框');
    const sendBtn = el('button', 'chat-send', '发送');
    sendBtn.type = 'button';
    inputRow.appendChild(textarea);
    inputRow.appendChild(sendBtn);

    const inputMeta = el('div', 'chat-input-meta');
    const inputHint = el('span', '', 'Enter 发送 · Shift+Enter 换行');
    const inputCount = el('b', '', '0/' + CHAT_MAX);
    inputMeta.appendChild(inputHint);
    inputMeta.appendChild(inputCount);

    composerWrap.appendChild(toolbar);
    composerWrap.appendChild(emojiPanel);
    composerWrap.appendChild(inputRow);
    composerWrap.appendChild(inputMeta);

    const guestBar = el('div', 'chat-guest-bar');
    const guestText = el('span', '', '登录后即可参与聊天');
    const guestLoginBtn = el('button', 'btn btn-primary btn-sm', '登录');
    guestLoginBtn.type = 'button';
    guestBar.appendChild(guestText);
    guestBar.appendChild(guestLoginBtn);
    guestBar.hidden = true;

    panel.appendChild(head);
    panel.appendChild(bodyEl);
    panel.appendChild(composerWrap);
    panel.appendChild(guestBar);
    root.appendChild(panel);
    root.appendChild(launcher);

    // ---------- 基础工具 ----------
    function chatUserOf(m) {
      return (m && m.user) || {};
    }
    function chatNameOf(m) {
      const u = chatUserOf(m);
      return u.display_name || u.username || '匿名';
    }
    function chatTime(iso) {
      const d = new Date(iso || '');
      if (Number.isNaN(d.getTime())) return '';
      const now = new Date();
      const pad = function (n) { return String(n).padStart(2, '0'); };
      const hm = pad(d.getHours()) + ':' + pad(d.getMinutes());
      if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate()) return hm;
      if (d.getFullYear() === now.getFullYear()) return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hm;
      return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate();
    }
    function isNearBottom() {
      return bodyEl.scrollHeight - bodyEl.scrollTop - bodyEl.clientHeight < 56;
    }
    function scrollToBottom() {
      bodyEl.scrollTop = bodyEl.scrollHeight;
    }
    function updateBadge() {
      const n = chat.unread > 0 ? chat.unread : 0;
      launcherBadge.hidden = n <= 0;
      launcherBadge.textContent = n > 99 ? '99+' : String(n);
    }
    function appendChatText(container, text) {
      if (!text) return;
      const parts = String(text).split(/(https?:\/\/[^\s<>"']+)/g);
      parts.forEach(function (part) {
        if (!part) return;
        if (/^https?:\/\//i.test(part)) {
          const a = el('a', '', part);
          a.href = part;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          container.appendChild(a);
        } else {
          container.appendChild(el('span', 'chat-msg-text', part));
        }
      });
    }
    function renderChatContent(container, content) {
      const raw = String(content || '');
      const re = /\[img\](https?:\/\/[^\s\[\]]+|\/forum-chat-images\/[0-9a-f]{64}\.(?:png|jpg|gif|webp))\[\/img\]/gi;
      let last = 0;
      let m;
      while ((m = re.exec(raw)) !== null) {
        if (m.index > last) appendChatText(container, raw.slice(last, m.index));
        const href = m[1];
        const link = el('a', 'chat-msg-img-link');
        link.href = href;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        const img = document.createElement('img');
        img.src = href;
        img.alt = '聊天图片';
        img.loading = 'lazy';
        img.referrerPolicy = 'no-referrer';
        img.addEventListener('error', function () {
          link.textContent = '[图片加载失败]';
          link.className = 'chat-msg-text';
        });
        link.appendChild(img);
        container.appendChild(link);
        last = m.index + m[0].length;
      }
      if (last < raw.length) appendChatText(container, raw.slice(last));
    }

    // ---------- 消息渲染 ----------
    function buildMessageEl(m) {
      const own = isAuthed() && chatUserOf(m).id === currentForumUserId();
      const mod = canModerate();
      const wrap = el('div', 'chat-msg' + (own ? ' is-own' : ''));
      wrap.dataset.id = String(m.id);
      const chatUser = chatUserOf(m);
      const avatar = makeAvatar(chatUser, 'chat-avatar');
      avatar.title = chatNameOf(m);
      wrap.appendChild(avatar);
      const main = el('div', 'chat-msg-main');
      const meta = el('div', 'chat-msg-meta');
      const name = el('span', 'chat-msg-name', chatNameOf(m));
      appendTitleBadge(name, chatUser);
      const time = el('span', 'chat-msg-time', chatTime(m.created_at));
      time.title = formatFull(m.created_at);
      meta.appendChild(name);
      meta.appendChild(time);
      if (m.edited_at) {
        const edited = el('span', 'chat-msg-edited', '已编辑');
        edited.title = '编辑于 ' + formatFull(m.edited_at);
        meta.appendChild(edited);
      }
      main.appendChild(meta);

      if (chat.editingId === m.id) {
        const box = el('div', 'chat-msg-edit-box');
        const ta = document.createElement('textarea');
        ta.value = m.content || '';
        ta.maxLength = CHAT_MAX + 20;
        const acts = el('div', 'chat-msg-edit-actions');
        const saveB = el('button', 'btn btn-primary btn-sm', '保存');
        saveB.type = 'button';
        const cancelB = el('button', 'btn btn-ghost btn-sm', '取消');
        cancelB.type = 'button';
        saveB.addEventListener('click', function () { saveChatEdit(m.id, ta.value); });
        cancelB.addEventListener('click', function () {
          chat.editingId = 0;
          renderChatMessages();
        });
        ta.addEventListener('keydown', function (ev) {
          if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
            ev.preventDefault();
            saveChatEdit(m.id, ta.value);
          } else if (ev.key === 'Escape') {
            chat.editingId = 0;
            renderChatMessages();
          }
        });
        acts.appendChild(saveB);
        acts.appendChild(cancelB);
        box.appendChild(ta);
        box.appendChild(acts);
        main.appendChild(box);
        wrap.appendChild(main);
        setTimeout(function () { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 0);
        return wrap;
      }

      const bubble = el('div', 'chat-msg-bubble');
      renderChatContent(bubble, m.content);
      main.appendChild(bubble);

      if (isAuthed() && (own || mod)) {
        const acts = el('div', 'chat-msg-actions');
        if (own || mod) {
          const editB = el('button', 'chat-msg-action', '编辑');
          editB.type = 'button';
          editB.addEventListener('click', function () {
            chat.editingId = m.id;
            renderChatMessages();
          });
          acts.appendChild(editB);
        }
        const delB = el('button', 'chat-msg-action is-danger', own ? '撤回' : '删除');
        delB.type = 'button';
        delB.addEventListener('click', function () { deleteChatMessage(m.id, own); });
        acts.appendChild(delB);
        main.appendChild(acts);
      }
      wrap.appendChild(main);
      return wrap;
    }

    function renderChatMessages(preserveScroll) {
      const prevTop = bodyEl.scrollTop;
      const atBottom = isNearBottom();
      clear(bodyEl);
      if (!chat.messages.length) {
        bodyEl.appendChild(el('div', 'chat-empty', '还没有消息，来打个招呼吧～'));
        return;
      }
      chat.messages.forEach(function (m) { bodyEl.appendChild(buildMessageEl(m)); });
      if (!preserveScroll || atBottom) scrollToBottom();
      else bodyEl.scrollTop = prevTop;
    }

    function syncComposerAuth() {
      const authed = isAuthed();
      const sig = authed ? 'in:' + currentForumUserId() : 'guest';
      if (chat.authSig === sig) return;
      chat.authSig = sig;
      composerWrap.hidden = !authed;
      guestBar.hidden = authed;
      if (authed && isAuthed() && state.me && state.me.user) {
        textarea.placeholder = '以 ' + (state.me.forum_user && (state.me.forum_user.display_name || state.me.forum_user.username) || state.me.user.display_name || '你') + ' 的身份发言…';
      }
      if (chat.messages.length) renderChatMessages(true);
    }

    // ---------- 请求与轮询 ----------
    function computeSig(list) {
      return JSON.stringify(list.map(function (m) {
        return [m.id, m.content, m.edited_at || '', m.user && m.user.id, m.user && (m.user.display_name || m.user.username)];
      }));
    }
    function rememberLastId(list) {
      let maxId = chat.lastId;
      list.forEach(function (m) { if (Number(m.id) > maxId) maxId = Number(m.id); });
      chat.lastId = maxId;
    }
    async function fetchChat(silent) {
      if (chat.fetching) return;
      if (chat.editingId) return;
      chat.fetching = true;
      try {
        const data = await api('/api/forum/chat/messages?limit=80');
        const list = Array.isArray(data && data.messages) ? data.messages : [];
        const sig = computeSig(list);
        const prevLast = chat.lastId;
        const newOnes = chat.hasLoaded ? list.filter(function (m) { return Number(m.id) > prevLast; }) : [];
        if (!chat.hasLoaded) {
          chat.messages = list;
          chat.sig = sig;
          chat.hasLoaded = true;
          rememberLastId(list);
          renderChatMessages();
          if (chat.open) { chat.unread = 0; scrollToBottom(); }
        } else if (sig !== chat.sig) {
          const atBottom = isNearBottom();
          chat.messages = list;
          chat.sig = sig;
          rememberLastId(list);
          renderChatMessages(true);
          if (chat.open && !chat.minimized) {
            if (atBottom) { scrollToBottom(); chat.unread = 0; }
            else if (newOnes.length) chat.unread += newOnes.length;
          } else if (newOnes.length) {
            chat.unread += newOnes.length;
          }
        } else {
          rememberLastId(list);
        }
        updateBadge();
      } catch (e) {
        if (!silent && chat.open) showToast(e.message || '聊天室加载失败', true);
      } finally {
        chat.fetching = false;
      }
    }

    async function sendChatMessage() {
      if (chat.sending) return;
      if (!isAuthed()) { openAuthModal('login', '登录后即可参与聊天'); return; }
      const content = textarea.value.trim();
      if (!content) return;
      if (Array.from(content).length > CHAT_MAX) {
        showToast('消息最多 ' + CHAT_MAX + ' 个字符', true);
        return;
      }
      chat.sending = true;
      sendBtn.disabled = true;
      try {
        const data = await apiRequest('POST', '/api/forum/chat/messages', { content: content });
        if (data && data.message) {
          if (!chat.messages.some(function (m) { return m.id === data.message.id; })) {
            chat.messages.push(data.message);
          }
          rememberLastId(chat.messages);
          chat.sig = '';
          textarea.value = '';
          safeStorageSet(DRAFT_KEY, '');
          autoResizeTextarea();
          updateChatCounter();
          renderChatMessages();
          scrollToBottom();
          chat.unread = 0;
          updateBadge();
        }
      } catch (e) {
        if (e && e.status === 401) openAuthModal('login', '登录后即可参与聊天');
        else showToast(e.message || '发送失败', true);
      } finally {
        chat.sending = false;
        sendBtn.disabled = false;
        updateChatCounter();
      }
    }

    async function saveChatEdit(id, raw) {
      const content = String(raw || '').trim();
      if (!content) { showToast('消息内容不能为空', true); return; }
      if (Array.from(content).length > CHAT_MAX) { showToast('消息最多 ' + CHAT_MAX + ' 个字符', true); return; }
      try {
        const data = await apiRequest('PATCH', '/api/forum/chat/messages/' + id, { content: content });
        chat.editingId = 0;
        if (data && data.message) {
          chat.messages = chat.messages.map(function (m) { return m.id === id ? data.message : m; });
        }
        chat.sig = computeSig(chat.messages);
        renderChatMessages(true);
        showToast('已保存');
      } catch (e) {
        showToast(e.message || '编辑失败', true);
      }
    }

    async function deleteChatMessage(id, own) {
      if (!window.confirm(own ? '确定撤回这条消息吗？' : '确定删除这条消息吗？')) return;
      try {
        await apiRequest('DELETE', '/api/forum/chat/messages/' + id);
        chat.messages = chat.messages.filter(function (m) { return m.id !== id; });
        chat.sig = computeSig(chat.messages);
        if (chat.editingId === id) chat.editingId = 0;
        renderChatMessages(true);
        showToast(own ? '已撤回' : '已删除');
      } catch (e) {
        showToast(e.message || '操作失败', true);
      }
    }

    // ---------- 输入与工具栏 ----------
    function autoResizeTextarea() {
      textarea.style.height = 'auto';
      textarea.style.height = Math.min(textarea.scrollHeight, 112) + 'px';
    }
    function updateChatCounter() {
      const n = Array.from(textarea.value).length;
      inputCount.textContent = n + '/' + CHAT_MAX;
      inputCount.classList.toggle('is-near', n > CHAT_MAX * 0.85 && n <= CHAT_MAX);
      inputCount.classList.toggle('is-over', n > CHAT_MAX);
      sendBtn.disabled = chat.sending || n === 0 || n > CHAT_MAX;
    }
    function insertChatText(text) {
      if (!isAuthed()) { openAuthModal('login', '登录后即可参与聊天'); return; }
      const start = textarea.selectionStart || 0;
      const end = textarea.selectionEnd || 0;
      const val = textarea.value;
      textarea.value = val.slice(0, start) + text + val.slice(end);
      const pos = start + text.length;
      textarea.selectionStart = pos;
      textarea.selectionEnd = pos;
      textarea.focus();
      safeStorageSet(DRAFT_KEY, textarea.value);
      autoResizeTextarea();
      updateChatCounter();
    }
    async function uploadChatImage(file) {
      if (!file) return;
      if (!/^image\/(png|jpeg|gif|webp)$/i.test(file.type || '')) {
        showToast('只支持 PNG / JPG / GIF / WebP 图片', true);
        return;
      }
      if (file.size > 5 * 1024 * 1024) {
        showToast('聊天图片不能超过 5MB', true);
        return;
      }
      const fd = new FormData();
      fd.append('file', file);
      const headers = { Accept: 'application/json' };
      const csrf = getCookie('csrf_token');
      if (csrf) headers['X-CSRF-Token'] = csrf;
      imageBtn.disabled = true;
      showToast('正在上传图片…');
      let res = null;
      try {
        res = await fetch('/api/forum/chat/upload', {
          method: 'POST',
          headers: headers,
          credentials: 'same-origin',
          body: fd,
        });
        const txt = await res.text();
        let data = null;
        try { data = txt ? JSON.parse(txt) : null; } catch (e) { data = null; }
        if (!res.ok || !data || !data.ok) throw new Error((data && data.error) || ('上传失败（HTTP ' + res.status + '）'));
        insertChatText('[img]' + data.url + '[/img]');
        showToast('图片已插入，按发送即可');
      } catch (e) {
        if (res && res.status === 401) openAuthModal('login', '登录后即可参与聊天');
        else showToast(e.message || '图片上传失败', true);
      } finally {
        imageBtn.disabled = false;
        imageInput.value = '';
      }
    }

    textarea.value = safeStorageGet(DRAFT_KEY);
    autoResizeTextarea();
    updateChatCounter();

    textarea.addEventListener('input', function () {
      safeStorageSet(DRAFT_KEY, textarea.value);
      autoResizeTextarea();
      updateChatCounter();
    });
    textarea.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
        ev.preventDefault();
        sendChatMessage();
      }
    });
    sendBtn.addEventListener('click', sendChatMessage);
    emojiBtn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      chat.emojiOpen = !chat.emojiOpen;
      emojiPanel.hidden = !chat.emojiOpen;
    });
    imageBtn.addEventListener('click', function () {
      if (!isAuthed()) { openAuthModal('login', '登录后即可参与聊天'); return; }
      imageInput.click();
    });
    imageInput.addEventListener('change', function () {
      if (imageInput.files && imageInput.files[0]) uploadChatImage(imageInput.files[0]);
    });
    refreshBtn.addEventListener('click', function () { fetchChat(false); });
    guestLoginBtn.addEventListener('click', function () { openAuthModal('login', '登录后即可参与聊天'); });
    panel.addEventListener('click', function (ev) {
      if (chat.emojiOpen && !ev.target.closest('.chat-emoji-panel') && !ev.target.closest('.chat-icon-btn')) {
        emojiPanel.hidden = true;
        chat.emojiOpen = false;
      }
    });

    // ---------- 开关、最小化、拖拽 ----------
    function saveOpenState() {
      safeStorageSet(OPEN_KEY, chat.open ? '1' : '');
    }
    function openChatPanel(skipFetch) {
      chat.open = true;
      chat.minimized = false;
      panel.hidden = false;
      launcher.hidden = true;
      panel.classList.remove('is-minimized');
      minBtn.textContent = '–';
      minBtn.title = '最小化';
      applySavedPosition();
      saveOpenState();
      syncComposerAuth();
      chat.unread = 0;
      updateBadge();
      if (!skipFetch) fetchChat(false);
      setTimeout(function () {
        scrollToBottom();
        if (isAuthed()) textarea.focus();
      }, 30);
    }
    function closeChatPanel() {
      chat.open = false;
      panel.hidden = true;
      launcher.hidden = false;
      saveOpenState();
    }
    function toggleMinimize() {
      chat.minimized = !chat.minimized;
      panel.classList.toggle('is-minimized', chat.minimized);
      minBtn.textContent = chat.minimized ? '□' : '–';
      minBtn.title = chat.minimized ? '展开' : '最小化';
      if (!chat.minimized) {
        chat.unread = 0;
        updateBadge();
        fetchChat(false);
        setTimeout(scrollToBottom, 30);
      }
    }
    launcher.addEventListener('click', function () { openChatPanel(false); });
    closeBtn.addEventListener('click', closeChatPanel);
    minBtn.addEventListener('click', function (ev) { ev.stopPropagation(); toggleMinimize(); });

    function applySavedPosition() {
      if (window.innerWidth <= 640) { resetPanelPosition(); return; }
      const raw = safeStorageGet(POS_KEY);
      if (!raw) return;
      try {
        const pos = JSON.parse(raw);
        if (!pos || typeof pos.left !== 'number' || typeof pos.top !== 'number') return;
        const rect = panel.getBoundingClientRect();
        const w = rect.width || 380;
        const h = rect.height || 560;
        const left = Math.max(8, Math.min(pos.left, window.innerWidth - w - 8));
        const top = Math.max(8, Math.min(pos.top, window.innerHeight - 56));
        panel.style.left = left + 'px';
        panel.style.top = top + 'px';
        panel.style.right = 'auto';
        panel.style.bottom = 'auto';
      } catch (e) {}
    }
    function resetPanelPosition() {
      panel.style.left = '';
      panel.style.top = '';
      panel.style.right = '';
      panel.style.bottom = '';
    }
    function savePanelPosition() {
      if (window.innerWidth <= 640) return;
      const rect = panel.getBoundingClientRect();
      safeStorageSet(POS_KEY, JSON.stringify({ left: Math.round(rect.left), top: Math.round(rect.top) }));
    }
    let dragState = null;
    head.addEventListener('pointerdown', function (ev) {
      if (ev.target.closest('button')) return;
      if (window.innerWidth <= 640) return;
      const rect = panel.getBoundingClientRect();
      dragState = { dx: ev.clientX - rect.left, dy: ev.clientY - rect.top, w: rect.width, h: rect.height };
      panel.classList.add('is-dragging');
      if (head.setPointerCapture) head.setPointerCapture(ev.pointerId);
      ev.preventDefault();
    });
    head.addEventListener('pointermove', function (ev) {
      if (!dragState) return;
      const maxLeft = Math.max(8, window.innerWidth - dragState.w - 8);
      const maxTop = Math.max(8, window.innerHeight - 56);
      const left = Math.max(8, Math.min(ev.clientX - dragState.dx, maxLeft));
      const top = Math.max(8, Math.min(ev.clientY - dragState.dy, maxTop));
      panel.style.left = left + 'px';
      panel.style.top = top + 'px';
      panel.style.right = 'auto';
      panel.style.bottom = 'auto';
    });
    function endDrag() {
      if (!dragState) return;
      dragState = null;
      panel.classList.remove('is-dragging');
      savePanelPosition();
    }
    head.addEventListener('pointerup', endDrag);
    head.addEventListener('pointercancel', endDrag);
    window.addEventListener('resize', function () {
      if (window.innerWidth <= 640) resetPanelPosition();
    });

    // ---------- 启动 ----------
    syncComposerAuth();
    if (safeStorageGet(OPEN_KEY) === '1') openChatPanel(true);
    fetchChat(true);
    try {
      if (initialMePromise && initialMePromise.then) {
        initialMePromise.then(function () {
          ensureDecorationsLoaded().then(function () {
            if (!chat.editingId) renderChatMessages(true);
          });
        });
      }
    } catch (e) {}
    setInterval(function () {
      if (document.hidden) return;
      syncComposerAuth();
      fetchChat(true);
    }, 5000);
  }
  initFestivalDecor();
  initTheme();
  applySite();
  const initialMePromise = loadMe();
  route();
  initChat();
})();
