(function () {
  'use strict';

  var state = null;
  var toastTimer = null;

  function $(id) { return document.getElementById(id); }
  function getCookie(name) {
    var m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : null;
  }
  function setText(id, text) {
    var el = $(id);
    if (el) el.textContent = text == null ? '' : String(text);
  }
  function show(el, visible) {
    if (!el) return;
    if (visible) el.removeAttribute('hidden');
    else el.setAttribute('hidden', '');
  }
  function toast(text) {
    var el = $('toast');
    if (!el) return;
    el.textContent = text;
    show(el, true);
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { show(el, false); }, 2600);
  }
  function setMsg(el, text, kind) {
    if (!el) return;
    el.textContent = text || '';
    el.className = 'acc-msg' + (kind ? ' ' + kind : '');
    show(el, !!text);
  }

  function request(method, path, body) {
    var headers = { Accept: 'application/json' };
    var opts = { method: method, headers: headers, credentials: 'same-origin' };
    if (method !== 'GET' && method !== 'HEAD') {
      var csrf = getCookie('csrf_token');
      if (csrf) headers['X-CSRF-Token'] = csrf;
    }
    if (body !== undefined && body !== null) {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    return fetch(path, opts).then(function (res) {
      return res.text().then(function (txt) {
        var data = null;
        try { data = txt ? JSON.parse(txt) : null; } catch (e) { data = null; }
        if (!res.ok || !data || data.ok === false) {
          var msg = (data && data.error) || ('请求失败（HTTP ' + res.status + '）');
          throw new Error(msg);
        }
        return data;
      });
    });
  }

  function siteUrl(site) {
    if (site && site.url) return site.url;
    return '';
  }

  function templateLabel(tpl) {
    var map = { blog: '博客', forum: '论坛', nav: '导航', blank: '站点' };
    return map[String(tpl || '').toLowerCase()] || '站点';
  }

  function renderLogin(data) {
    show($('loading'), false);
    show($('userPanel'), false);
    show($('loginPanel'), true);
    var notice = $('loginNotice');
    if (data.login_mode === 'admin_only') {
      notice.textContent = '本站仅站主（管理员）可登录；普通用户请前往开放登录的站点，使用同一个账号登录。';
      show(notice, true);
    } else {
      show(notice, false);
    }
    var hint = $('registerHint');
    if (data.register_enabled) {
      var forum = (data.sites || []).find(function (s) { return String(s.template).toLowerCase() === 'forum' && siteUrl(s); });
      if (forum) {
        hint.textContent = '还没有账号？前往 ';
        var a = document.createElement('a');
        a.href = siteUrl(forum) + '/';
        a.textContent = forum.title || '论坛';
        a.target = '_blank';
        a.rel = 'noopener';
        hint.appendChild(a);
        hint.appendChild(document.createTextNode(' 注册，一个账号通用所有站点。'));
        show(hint, true);
      } else {
        show(hint, false);
      }
    } else {
      show(hint, false);
    }
  }

  function fillUser(user) {
    setText('accDisplayName', user.display_name || user.username || '用户');
    setText('accUsername', '@' + (user.username || ''));
    setText('accUserId', user.id || '—');
    setText('accRole', user.role_label || '成员');
    var avatar = $('accAvatar');
    if (avatar) {
      avatar.textContent = '';
      if (user.avatar && /^(https?:\/\/|\/)/.test(user.avatar)) {
        var img = document.createElement('img');
        img.src = user.avatar;
        img.alt = '';
        img.referrerPolicy = 'no-referrer';
        avatar.appendChild(img);
      } else {
        avatar.textContent = String(user.display_name || user.username || '用').trim().charAt(0) || '用';
      }
    }
    $('profileDisplayName').value = user.display_name || '';
    $('profileEmail').value = user.email || '';
    $('profileBio').value = user.bio || '';
    var site = state && state.site ? state.site : {};
    var modeText = site.login_mode === 'admin_only' ? '仅站主可登录' : '开放登录';
    setText('accSiteLine', '当前站点：' + (site.title || '本站') + ' · ' + modeText);
    var sess = state ? Number(state.session_count || 0) : 0;
    setText('sessionLine', '当前账号共有 ' + sess + ' 个有效登录会话（含本设备）。');
    var otherBtn = $('logoutOthersBtn');
    if (otherBtn) otherBtn.textContent = '退出其他设备' + (sess > 1 ? '（' + (sess - 1) + '）' : '');
  }

  function renderSites(sites) {
    var grid = $('sitesGrid');
    if (!grid) return;
    grid.textContent = '';
    (sites || []).forEach(function (site) {
      var url = siteUrl(site);
      var a = document.createElement('a');
      a.className = 'acc-site';
      if (url) {
        a.href = url + '/';
        a.target = '_blank';
        a.rel = 'noopener';
      } else {
        a.href = '#';
        a.addEventListener('click', function (e) { e.preventDefault(); });
      }
      var title = document.createElement('span');
      title.className = 'acc-site-title';
      title.textContent = site.title || site.id || '站点';
      var meta = document.createElement('span');
      meta.className = 'acc-site-meta';
      meta.textContent = templateLabel(site.template) + (url ? ' · ' + url.replace(/^https?:\/\//, '') : '');
      a.appendChild(title);
      a.appendChild(meta);
      grid.appendChild(a);
    });
    if (!grid.children.length) {
      var empty = document.createElement('div');
      empty.className = 'acc-sub';
      empty.textContent = '暂无其他站点';
      grid.appendChild(empty);
    }
  }

  function renderUser(data) {
    show($('loading'), false);
    show($('loginPanel'), false);
    show($('userPanel'), true);
    fillUser(data.user);
    renderSites(data.sites || []);
  }

  function load() {
    return request('GET', '/api/account/me').then(function (data) {
      state = data;
      var site = data.site || {};
      var siteTitle = site.title || '账号中心';
      document.title = '账号中心 · ' + siteTitle;
      setText('siteTitle', siteTitle + ' · 账号中心');
      var home = $('siteHome');
      if (home) home.href = '/';
      if (data.authenticated) renderUser(data);
      else renderLogin(data);
    }).catch(function (err) {
      show($('loading'), false);
      show($('loginPanel'), true);
      var notice = $('loginNotice');
      notice.textContent = '账号中心加载失败：' + (err.message || '请稍后重试');
      show(notice, true);
    });
  }

  function bindLogin() {
    $('loginForm').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var err = $('loginError');
      show(err, false);
      var username = $('loginUsername').value.trim();
      var password = $('loginPassword').value;
      if (!username || !password) {
        err.textContent = '请填写用户名和密码';
        show(err, true);
        return;
      }
      var btn = $('loginSubmit');
      btn.disabled = true;
      btn.textContent = '登录中…';
      request('POST', '/api/auth/login', { username: username, password: password }).then(function () {
        $('loginPassword').value = '';
        return load();
      }).then(function () {
        toast('登录成功');
      }).catch(function (e) {
        err.textContent = e.message || '登录失败';
        show(err, true);
      }).then(function () {
        btn.disabled = false;
        btn.textContent = '登录';
      });
    });
  }

  function bindUser() {
    $('logoutBtn').addEventListener('click', function () {
      request('POST', '/api/auth/logout', {}).then(function () {
        window.location.reload();
      }).catch(function (e) { toast(e.message || '退出失败'); });
    });

    $('profileForm').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var msg = $('profileMsg');
      setMsg(msg, '', '');
      var body = {
        display_name: $('profileDisplayName').value.trim(),
        email: $('profileEmail').value.trim(),
        bio: $('profileBio').value.trim()
      };
      var btn = $('profileSave');
      btn.disabled = true;
      btn.textContent = '保存中…';
      request('POST', '/api/account/profile', body).then(function (data) {
        if (state) state.user = data.user;
        fillUser(data.user);
        setMsg(msg, '资料已保存，并同步到各站点', 'ok');
        toast('资料已保存');
      }).catch(function (e) {
        setMsg(msg, e.message || '保存失败', 'err');
      }).then(function () {
        btn.disabled = false;
        btn.textContent = '保存资料';
      });
    });

    $('passwordForm').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var msg = $('passwordMsg');
      setMsg(msg, '', '');
      var cur = $('currentPassword').value;
      var next = $('newPassword').value;
      var confirm = $('confirmPassword').value;
      if (next.length < 8) { setMsg(msg, '新密码至少 8 位', 'err'); return; }
      if (next !== confirm) { setMsg(msg, '两次输入的新密码不一致', 'err'); return; }
      var btn = $('passwordSave');
      btn.disabled = true;
      btn.textContent = '提交中…';
      request('POST', '/api/account/password', { current_password: cur, new_password: next }).then(function (data) {
        $('currentPassword').value = '';
        $('newPassword').value = '';
        $('confirmPassword').value = '';
        var n = Number(data.revoked_other_sessions || 0);
        setMsg(msg, '密码已修改' + (n > 0 ? ('，已退出 ' + n + ' 个其他设备') : ''), 'ok');
        toast('密码已修改');
        return load();
      }).catch(function (e) {
        setMsg(msg, e.message || '修改失败', 'err');
      }).then(function () {
        btn.disabled = false;
        btn.textContent = '修改密码';
      });
    });

    $('logoutOthersBtn').addEventListener('click', function () {
      var msg = $('passwordMsg');
      setMsg(msg, '', '');
      var btn = $('logoutOthersBtn');
      btn.disabled = true;
      request('POST', '/api/account/logout-others', {}).then(function (data) {
        var n = Number(data.revoked_other_sessions || 0);
        setMsg(msg, n > 0 ? ('已退出 ' + n + ' 个其他设备') : '没有其他设备在线', 'ok');
        return load();
      }).catch(function (e) {
        setMsg(msg, e.message || '操作失败', 'err');
      }).then(function () {
        btn.disabled = false;
      });
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    bindLogin();
    bindUser();
    load();
  });
})();