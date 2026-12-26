(function () {
  'use strict';

  const site = window.__SITE__ || {};
  const siteTitle = (site.title || '同好社区').trim() || '同好社区';

  const homeView = document.getElementById('home-view');
  const detailView = document.getElementById('detail-view');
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
    sort: 'latest',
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
  };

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
    const url = typeof u.avatar_url === 'string' ? u.avatar_url.trim() : '';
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
    document.getElementById('topbar-brand').textContent = title + ' · 社区';
    document.getElementById('hero-title').textContent = title;
    document.getElementById('hero-desc').textContent = desc;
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
      state.me = await api('/api/forum/me');
    } catch (e) {
      state.me = {
        ok: true,
        authenticated: false,
        user: null,
        forum_user: null,
        stats: { discussions: 0, posts: 0 },
        register_enabled: false,
      };
    }
    applyAuthUI();
    return state.me;
  }

  function applyAuthUI() {
    const authed = isAuthed();
    document.querySelectorAll('[data-action="login"], [data-action="register"]').forEach(function (node) {
      // 用户卡/弹窗内的按钮由各自渲染逻辑处理，这里只管头部与移动条
      if (node.closest('.modal') || node.closest('#me-actions')) return;
      node.hidden = authed;
    });
    document.querySelectorAll('[data-action="logout"], [data-action="new-topic"]').forEach(function (node) {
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
    const modUser = !!(authed && state.me.user && state.me.user.can_moderate);
    document.querySelectorAll('[data-action="reports"]').forEach(function (node) {
      node.hidden = !modUser;
    });
    if (authed) {
      refreshUnread();
    } else {
      updateNotifBadge(0);
    }

    const meAvatar = document.getElementById('me-avatar');
    const meName = document.getElementById('me-name');
    const meSub = document.getElementById('me-sub');
    const meLevel = document.getElementById('me-level');
    const meActions = document.getElementById('me-actions');
    if (!meAvatar || !meName || !meSub || !meLevel || !meActions) return;

    clear(meActions);
    if (authed) {
      const fu = state.me.forum_user || {};
      const u = state.me.user || {};
      setAvatar(meAvatar, fu);
      meName.textContent = fu.display_name || u.display_name || u.username;
      meSub.textContent = '@' + (fu.username || u.username) + ' · ' + (u.role_label || u.role || '成员');
      meLevel.textContent = (Number(fu.level) || 0) > 0 ? ('Lv.' + fu.level) : '成员';
      const btnNew = el('button', 'btn btn-primary btn-sm', '＋ 发布新话题');
      btnNew.type = 'button';
      btnNew.dataset.action = 'new-topic';
      const btnProfile = el('button', 'btn btn-ghost btn-sm', '个人资料');
      btnProfile.type = 'button';
      btnProfile.dataset.action = 'profile';
      const btnOut = el('button', 'btn btn-ghost btn-sm', '退出登录');
      btnOut.type = 'button';
      btnOut.dataset.action = 'logout';
      meActions.appendChild(btnNew);
      meActions.appendChild(btnProfile);
      meActions.appendChild(btnOut);
    } else {
      meAvatar.textContent = '访';
      meName.textContent = '游客';
      meSub.textContent = '登录后发帖、回复与互动';
      meLevel.textContent = '游客';
      const btnLogin = el('button', 'btn btn-primary btn-sm', '登录');
      btnLogin.type = 'button';
      btnLogin.dataset.action = 'login';
      const btnReg = el('button', 'btn btn-ghost btn-sm', '注册');
      btnReg.type = 'button';
      btnReg.dataset.action = 'register';
      meActions.appendChild(btnLogin);
      meActions.appendChild(btnReg);
    }
    renderMeStats();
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
      const kindText = n.kind === 'mention' ? '@ 提及' : (n.kind === 'reply' ? '回复通知' : '通知');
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
    const isLogin = mode !== 'register';
    const form = el('form', 'modal-form');
    const err = el('div', 'form-error');
    err.hidden = true;
    form.appendChild(err);
    if (hint) form.appendChild(el('p', 'form-hint form-hint-top', hint));
    const username = makeInput('username', 'text', '用户名');
    username.autocomplete = 'username';
    form.appendChild(makeField('用户名', username));
    if (!isLogin) {
      const email = makeInput('email', 'email', 'you@example.com');
      email.autocomplete = 'email';
      form.appendChild(makeField('邮箱', email, '用于找回账号，不会公开展示'));
      const displayName = makeInput('display_name', 'text', '留空则使用用户名');
      form.appendChild(makeField('昵称（可选）', displayName));
    }
    const password = makeInput('password', 'password', isLogin ? '密码' : '至少 8 位');
    if (!isLogin) password.autocomplete = 'new-password';
    form.appendChild(makeField('密码', password, isLogin ? '' : '长度 8–128 位'));
    const submit = modalFormButtons(form, isLogin ? '登录' : '注册并登录');

    const switchRow = el('div', 'form-switch');
    switchRow.appendChild(el('span', 'muted small', isLogin ? '还没有账号？' : '已经有账号了？'));
    const switchBtn = el('button', 'link-btn', isLogin ? '去注册' : '去登录');
    switchBtn.type = 'button';
    switchBtn.addEventListener('click', function () { openAuthModal(isLogin ? 'register' : 'login', hint); });
    switchRow.appendChild(switchBtn);
    form.appendChild(switchRow);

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
    if (state.currentDetailId) {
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
    const leaves = flattenLeafTags();
    if (!leaves.length) {
      box.appendChild(el('div', 'muted small', '版块尚未加载，请刷新页面重试'));
      return { node: box, selected: function () { return Array.from(selected); } };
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
    return { node: box, selected: function () { return Array.from(selected); } };
  }

  function openComposerModal(preTagId) {
    const form = el('form', 'modal-form');
    const err = el('div', 'form-error');
    err.hidden = true;
    form.appendChild(err);
    const titleInput = makeInput('title', 'text', '一句话说清你想聊什么');
    titleInput.maxLength = 100;
    form.appendChild(makeField('标题', titleInput));
    const picker = buildTagPicker(preTagId ? [preTagId] : []);
    form.appendChild(makeField('发布到版块（必选 1–5 个）', picker.node));
    const contentArea = makeTextarea('content', '写下正文… 支持 Markdown：**加粗**、列表、链接、代码块', '', 10);
    form.appendChild(makeField('正文', contentArea, 'Markdown 语法；原始 HTML 不会被执行'));
    const submit = modalFormButtons(form, '发布话题');

    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      formError(form, '');
      const title = titleInput.value.trim();
      const content = contentArea.value.trim();
      const tagIds = picker.selected();
      if (title.length < 2) { formError(form, '标题至少需要 2 个字'); return; }
      if (!content) { formError(form, '正文不能为空'); return; }
      if (!tagIds.length) { formError(form, '请至少选择一个版块'); return; }
      submit.disabled = true;
      submit.textContent = '发布中…';
      try {
        const res = await apiRequest('POST', '/api/forum/discussions', { title: title, content: content, tag_ids: tagIds });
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
  function renderStats(stats) {
    const s = stats || {};
    document.getElementById('stat-discussions').textContent = compactNumber(s.discussions || 0);
    document.getElementById('stat-tags').textContent = compactNumber(s.leaf_tags || s.tags || 0);
    document.getElementById('stat-users').textContent = compactNumber(s.users || 0);
    document.getElementById('ticker-text').textContent =
      '共 ' + (s.discussions || 0) + ' 个话题 · ' + (s.posts || 0) + ' 条回复 · ' + (s.users || 0) + ' 位同好 · 欢迎来到 ' + siteTitle;
    const footer = document.getElementById('footer-state');
    if (footer) footer.textContent = '开放社区 · 共 ' + (s.discussions || 0) + ' 个话题';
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

  function makeTagRow(t, isChild) {
    const btn = el('button', 'tag-row' + (state.activeTag === t.id ? ' is-active' : ''));
    btn.type = 'button';
    btn.dataset.tagId = String(t.id);
    if (!isChild && (t.children || []).length) {
      btn.appendChild(el('span', 'tag-caret', '▾'));
    }
    const dot = el('span', 'tag-dot', firstChar(t.name));
    dot.style.background = tagColor(t);
    btn.appendChild(dot);
    btn.appendChild(el('span', 'tag-name', t.name));
    btn.appendChild(el('span', 'tag-count', compactNumber(t.discussion_count || 0)));
    btn.title = t.description ? (t.name + ' · ' + t.description) : t.name;
    btn.addEventListener('click', function () { selectTag(t.id, t.name); });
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
      const group = el('div', 'tag-group');
      group.appendChild(makeTagRow(t, false));
      const children = t.children || [];
      if (children.length) {
        const box = el('div', 'tag-children');
        children.forEach(function (c) { box.appendChild(makeTagRow(c, true)); });
        group.appendChild(box);
      }
      tagTreeEl.appendChild(group);
    });
  }

  function updateActiveTagUI() {
    allTagsBtn.classList.toggle('is-active', state.activeTag === null);
    tagTreeEl.querySelectorAll('.tag-row').forEach(function (row) {
      row.classList.toggle('is-active', Number(row.dataset.tagId) === state.activeTag);
    });
    feedHeading.textContent = state.activeTag === null ? (state.q ? '搜索结果' : '全部话题') : state.activeTagName;
  }

  function buildFeedCard(d) {
    const card = el('article', 'card feed-card');

    const top = el('div', 'feed-top');
    top.appendChild(makeAvatar(d.user, ''));
    const author = el('div', 'feed-author');
    const userName = (d.user && (d.user.display_name || d.user.username)) || '匿名同好';
    author.appendChild(el('strong', '', userName));
    const sub = [];
    if (d.user && d.user.username) sub.push('@' + d.user.username);
    sub.push(formatRelative(d.created_at));
    const subSpan = el('span', '', sub.join(' · '));
    subSpan.title = formatFull(d.created_at);
    author.appendChild(subSpan);
    top.appendChild(author);

    const tags = el('div', 'feed-tags');
    if (d.is_sticky) tags.appendChild(el('span', 'badge badge-pin', '置顶'));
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

    if (d.excerpt) card.appendChild(el('p', 'feed-excerpt', d.excerpt));

    const footer = el('div', 'feed-footer');
    footer.appendChild(el('span', 'metric', '💬 ' + compactNumber(d.comment_count || 0) + ' 回复'));
    footer.appendChild(el('span', 'metric', '♥ ' + compactNumber(d.votes || 0) + ' 赞'));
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
        box.appendChild(el('div', 'empty-title', '没有找到相关话题'));
        box.appendChild(document.createTextNode(state.q ? '换个关键词，或清空搜索后再看看。' : '这个版块暂时还没有话题，来发第一帖吧。'));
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
      meta.appendChild(el('span', '', '💬 ' + compactNumber(d.comment_count || 0)));
      meta.appendChild(el('span', '', '♥ ' + compactNumber(d.votes || 0)));
      body.appendChild(meta);
      a.appendChild(body);
      a.appendChild(el('span', 'hot-dot'));
      container.appendChild(a);
    });
  }

  async function loadHome() {
    state.currentDetailId = null;
    state.currentDetail = null;
    homeView.hidden = false;
    detailView.hidden = true;
    notFoundView.hidden = true;
    document.title = siteTitle + ' · 社区论坛';

    const usp = new URLSearchParams(location.search);
    const qParam = (usp.get('q') || '').trim();
    if (qParam) {
      state.q = qParam;
      searchInput.value = qParam;
    }

    try {
      const overview = await api('/api/forum/overview');
      state.overview = overview;
      if (overview.site && overview.site.title) {
        document.getElementById('hero-title').textContent = overview.site.title;
      }
      renderStats(overview.stats || {});
      state.tagTree = overview.tags || [];
      renderTagTree(state.tagTree);
      renderPopularTags(overview.popular_tags || []);
      renderHot(hotListEl, overview.hot || []);
      renderHot(detailHotEl, overview.hot || []);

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
    for (let i = 0; i < state.tagTree.length; i++) {
      const t = state.tagTree[i];
      if (t.id === id) return t;
      const kids = t.children || [];
      for (let j = 0; j < kids.length; j++) {
        if (kids[j].id === id) return kids[j];
      }
    }
    return null;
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
    openModal('编辑回复', form);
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
    const head = el('div', 'post-head');
    head.appendChild(makeAvatar(p.user, 'avatar-sm'));
    const author = el('div', 'post-author');
    const name = (p.user && (p.user.display_name || p.user.username)) || '匿名同好';
    author.appendChild(el('strong', '', name));
    const sub = [];
    if (p.user && p.user.username) sub.push('@' + p.user.username);
    if (p.user && p.user.level > 0) sub.push('Lv.' + p.user.level);
    sub.push(formatRelative(p.created_at));
    const subEl = el('span', '', sub.join(' · '));
    subEl.title = formatFull(p.created_at);
    author.appendChild(subEl);
    head.appendChild(author);
    const isOp = p.is_first || p.number === 1 || (topicAuthorId && p.user && p.user.id === topicAuthorId);
    const floor = el('span', 'floor-badge' + (isOp ? ' op' : ''), isOp ? ('#' + (p.number || 1) + ' · 楼主') : ('#' + (p.number || index + 1)));
    head.appendChild(floor);
    card.appendChild(head);

    const body = el('div', 'post-body');
    const html = typeof p.content_html === 'string' ? p.content_html.trim() : '';
    if (html) {
      body.innerHTML = html;
      body.querySelectorAll('a[href]').forEach(function (a) {
        const href = a.getAttribute('href') || '';
        if (/^https?:\/\//i.test(href)) {
          a.target = '_blank';
          a.rel = 'noopener noreferrer nofollow';
        }
      });
    } else {
      body.appendChild(el('p', 'muted', '（这层楼没有可显示的正文）'));
    }
    card.appendChild(body);

    const foot = el('div', 'post-foot');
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

    const meId = currentForumUserId();
    const mod = canModerate();
    const owner = !!(meId && p.user && p.user.id === meId);
    const locked = !!d.is_locked;
    const canEdit = owner && (!locked || mod);
    const canDelete = !p.is_first && (owner || mod) && (!locked || mod);
    const showReport = isAuthed() && !owner;
    if (canEdit || canDelete || showReport) {
      const actions = el('div', 'post-actions');
      if (canEdit) {
        const editBtn = el('button', 'btn-mini', '编辑');
        editBtn.type = 'button';
        editBtn.addEventListener('click', function () { openEditPostModal(p); });
        actions.appendChild(editBtn);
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
          openReportModal('post', p.id, '#' + (p.number || index + 1) + ' 楼回复');
        });
        actions.appendChild(reportBtn);
      }
      foot.appendChild(actions);
    }
    card.appendChild(foot);
    return card;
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
    row('回复数', String(d.comment_count || 0));
    row('点赞数', String(d.votes || 0));
    if (d.views > 0) row('浏览量', String(d.views));
    row('发布时间', formatFull(d.created_at) || '未知');
    row('最后回复', formatFull(d.last_posted_at) || '未知');
    const status = [];
    if (d.is_sticky) status.push('置顶');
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
      addBtn(d.is_sticky ? '取消置顶' : '置顶话题', d.is_sticky ? '' : 'is-accent', moderate({ is_sticky: !d.is_sticky }, d.is_sticky ? '已取消置顶' : '话题已置顶'));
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
    const area = makeTextarea('content', '写下你的回复… 支持 Markdown', '', 5);
    form.appendChild(area);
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
        const res = await apiRequest('POST', '/api/forum/discussions/' + d.id + '/replies', { content: content });
        showToast('回复已发布（#' + res.number + ' 楼）');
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

  async function loadDetail(id) {
    state.currentDetailId = String(id);
    homeView.hidden = true;
    detailView.hidden = false;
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
        if (overview.tags) state.tagTree = overview.tags;
        if (overview.stats) renderStats(overview.stats);
      }
      const d = data.discussion || {};
      const posts = data.posts || [];
      state.currentDetail = { discussion: d, posts: posts };
      document.title = (d.title || '话题') + ' · ' + siteTitle;

      clear(topicCardEl);
      const chips = el('div', 'topic-chips');
      if (d.is_sticky) chips.appendChild(el('span', 'badge badge-pin', '置顶'));
      if (d.is_locked) chips.appendChild(el('span', 'badge badge-lock', '已锁定'));
      if (d.has_best_answer) chips.appendChild(el('span', 'badge badge-best', '最佳答案'));
      (d.tags || []).forEach(function (t) { chips.appendChild(el('span', 'tag-chip', t.name)); });
      if (chips.childNodes.length) topicCardEl.appendChild(chips);

      topicCardEl.appendChild(el('h1', '', d.title || '未命名话题'));

      const meta = el('div', 'topic-meta');
      meta.appendChild(makeAvatar(d.user, 'avatar-sm'));
      meta.appendChild(el('span', 'author', (d.user && (d.user.display_name || d.user.username)) || '匿名同好'));
      meta.appendChild(timeEl(d.created_at, '发布于 '));
      if (d.comment_count) meta.appendChild(el('span', '', '· ' + d.comment_count + ' 条回复'));
      const topicVoteBtn = el('button', 'vote-btn' + (d.voted ? ' is-voted' : ''), (d.voted ? '♥ 已赞 ' : '♡ 赞 ') + (Number(d.votes) || 0));
      topicVoteBtn.type = 'button';
      topicVoteBtn.setAttribute('aria-pressed', d.voted ? 'true' : 'false');
      topicVoteBtn.addEventListener('click', function () { toggleDiscussionVote(d.id, topicVoteBtn); });
      meta.appendChild(topicVoteBtn);
      topicCardEl.appendChild(meta);

      if (d.excerpt) topicCardEl.appendChild(el('p', 'topic-excerpt', d.excerpt));

      clear(postListEl);
      if (!posts.length) {
        const box = el('div', 'state');
        box.appendChild(el('div', 'empty-title', '这个话题还没有正文'));
        box.appendChild(document.createTextNode('可能原帖内容未能导入，或已被作者清空。'));
        postListEl.appendChild(box);
      } else {
        const heading = el('div', 'posts-title');
        heading.appendChild(el('h2', '', '全部回复（' + posts.length + '）'));
        heading.appendChild(el('span', 'muted small', '按楼层顺序'));
        postListEl.appendChild(heading);
        const authorId = d.user && d.user.id ? d.user.id : 0;
        posts.forEach(function (p, idx) { postListEl.appendChild(buildPostCard(p, idx, authorId)); });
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

  /* ---------------- 全局事件 ---------------- */
  document.addEventListener('click', function (ev) {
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
    } else if (action === 'profile' || action === 'me') {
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

  modalClose.addEventListener('click', closeModal);
  modalRoot.addEventListener('click', function (ev) { if (ev.target === modalRoot) closeModal(); });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && !modalRoot.hidden) closeModal();
  });

  /* ---------------- 路由与事件 ---------------- */
  function route() {
    const m = location.pathname.match(/^\/d\/(\d+)(?:[-_].*)?\/?$/);
    if (m) {
      loadDetail(m[1]);
    } else if (/^\/d\//.test(location.pathname)) {
      homeView.hidden = true;
      detailView.hidden = true;
      notFoundView.hidden = false;
    } else {
      loadHome();
    }
  }

  allTagsBtn.addEventListener('click', function () {
    state.activeTag = null;
    state.activeTagName = '';
    state.page = 1;
    syncHomeUrl();
    loadFeed();
  });

  sortTabsEl.addEventListener('click', function (ev) {
    const btn = ev.target.closest('.sort-tab');
    if (!btn) return;
    const sort = btn.dataset.sort || 'latest';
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
    if (!detailView.hidden) {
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

  applySite();
  const initialMePromise = loadMe();
  route();
})();