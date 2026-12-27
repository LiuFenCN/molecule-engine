(function () {
  'use strict';

  var form = document.getElementById('setup-form');
  if (!form) return;

  var stepper = document.getElementById('stepper');
  var stepEls = Array.prototype.slice.call(document.querySelectorAll('.step'));
  var views = Array.prototype.slice.call(document.querySelectorAll('.step-view'));
  var errorBox = document.getElementById('form-error');
  var successView = document.getElementById('view-success');
  var pendingView = document.getElementById('view-pending');
  var templateList = document.getElementById('template-list');
  var summaryTitle = document.getElementById('summary-title');
  var summaryTemplate = document.getElementById('summary-template');
  var submitBtn = document.getElementById('submit-btn');

  var titleInput = document.getElementById('site-title');
  var descInput = document.getElementById('site-description');
  var domainInput = document.getElementById('site-domain');
  var usernameInput = document.getElementById('admin-username');
  var emailInput = document.getElementById('admin-email');
  var passwordInput = document.getElementById('admin-password');
  var importFileInput = document.getElementById('import-file');
  var importBtn = document.getElementById('import-btn');
  var importErrorBox = document.getElementById('import-error');
  var importPreviewBox = document.getElementById('import-preview');
  var setupPreview = null;
  var previewingImport = false;
  var importAdminUsername = document.getElementById('import-admin-username');
  var importAdminEmail = document.getElementById('import-admin-email');
  var importAdminPassword = document.getElementById('import-admin-password');
  var restartBtn = document.getElementById('restart-btn');
  var restartStatus = document.getElementById('restart-status');
  var restartBtnPending = document.getElementById('restart-btn-pending');
  var restartStatusPending = document.getElementById('restart-status-pending');

  var templates = [];
  var selectedTemplate = '';
  var currentStep = 1;
  var submitting = false;
  var importing = false;
  var restarting = false;
  var currentBootId = '';

  var CHECK_SVG = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>';

  var TEMPLATE_ICONS = {
    blank: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="3" width="16" height="18" rx="3"></rect><path d="M8 8h8M8 12h8M8 16h5"></path></svg>',
    blog: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M5 6h14M5 11h14M5 16h9"></path><circle cx="19" cy="18" r="2"></circle></svg>',
    nav: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="7" height="7" rx="2"></rect><rect x="14" y="4" width="7" height="7" rx="2"></rect><rect x="3" y="14" width="7" height="6" rx="2"></rect><rect x="14" y="14" width="7" height="6" rx="2"></rect></svg>'
  };

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function iconFor(id) {
    return TEMPLATE_ICONS[id] || TEMPLATE_ICONS.blank;
  }

  function readCookie(name) {
    var prefix = name + '=';
    var parts = document.cookie ? document.cookie.split('; ') : [];
    for (var i = 0; i < parts.length; i++) {
      if (parts[i].indexOf(prefix) === 0) {
        try { return decodeURIComponent(parts[i].slice(prefix.length)); } catch (e) { return parts[i].slice(prefix.length); }
      }
    }
    return '';
  }

  function currentView() {
    for (var i = 0; i < views.length; i++) {
      if (Number(views[i].dataset.stepView) === currentStep) return views[i];
    }
    return null;
  }

  function mountError() {
    if (!errorBox) return;
    var view = currentView();
    var actions = view ? view.querySelector('.step-actions') : null;
    if (view && actions) {
      view.insertBefore(errorBox, actions);
    } else {
      form.appendChild(errorBox);
    }
  }

  function setError(message) {
    if (!errorBox) return;
    if (!message) {
      errorBox.hidden = true;
      errorBox.textContent = '';
      return;
    }
    errorBox.textContent = message;
    errorBox.hidden = false;
  }

  function updateStepper() {
    if (!stepper) return;
    stepEls.forEach(function (stepEl) {
      var n = Number(stepEl.dataset.step);
      var done = n < currentStep;
      var active = n === currentStep;
      stepEl.classList.toggle('is-active', active);
      stepEl.classList.toggle('is-done', done);
      if (active) {
        stepEl.setAttribute('aria-current', 'step');
      } else {
        stepEl.removeAttribute('aria-current');
      }
      var idx = stepEl.querySelector('.step-index');
      if (idx) idx.textContent = done ? '✓' : String(n);
    });
  }

  function updateSummary() {
    if (summaryTitle) {
      summaryTitle.textContent = titleInput.value.trim() || '未命名站点';
    }
    if (summaryTemplate) {
      var chosen = selectedTemplate || '';
      var found = null;
      for (var i = 0; i < templates.length; i++) {
        if ((templates[i].id || '') === chosen) { found = templates[i]; break; }
      }
      summaryTemplate.textContent = found
        ? (found.name || found.id || '模板')
        : (chosen === '' ? '空白站点' : chosen);
    }
  }

  function selectTemplate(id) {
    selectedTemplate = id || '';
    Array.prototype.forEach.call(templateList.querySelectorAll('.template-option'), function (btn) {
      btn.setAttribute('aria-checked', String((btn.dataset.templateId || '') === selectedTemplate));
    });
    updateSummary();
  }

  function renderTemplates(list) {
    templates = Array.isArray(list) ? list : [];
    templateList.innerHTML = '';

    if (!templates.length) {
      templateList.appendChild(el('p', 'tpl-empty', '当前没有可用模板，将继续使用默认的空白站点。'));
      selectedTemplate = '';
      updateSummary();
      return;
    }

    var ids = templates.map(function (t) { return t.id || ''; });
    if (ids.indexOf(selectedTemplate) === -1) {
      selectedTemplate = ids.indexOf('blank') !== -1 ? 'blank' : '';
    }

    templates.forEach(function (tpl) {
      var id = tpl.id || '';
      var card = document.createElement('button');
      card.type = 'button';
      card.className = 'template-option';
      card.setAttribute('role', 'radio');
      card.setAttribute('aria-checked', String(id === selectedTemplate));
      card.dataset.templateId = id;

      var icon = el('span', 'tpl-icon');
      icon.setAttribute('aria-hidden', 'true');
      icon.innerHTML = iconFor(id);

      var name = el('span', 'tpl-name', tpl.name || id || '模板');
      var desc = el('span', 'tpl-desc', tpl.description || '');
      var check = el('span', 'tpl-check');
      check.setAttribute('aria-hidden', 'true');
      check.innerHTML = CHECK_SVG;

      card.appendChild(icon);
      card.appendChild(name);
      card.appendChild(desc);
      card.appendChild(check);
      card.addEventListener('click', function () { selectTemplate(id); });
      templateList.appendChild(card);
    });

    updateSummary();
  }

  function goStep(step) {
    step = Math.max(1, Math.min(3, Number(step) || 1));
    if (step === currentStep) return;
    currentStep = step;
    setError('');

    views.forEach(function (view) {
      var n = Number(view.dataset.stepView);
      var show = n === step;
      view.hidden = !show;
      if (show) {
        view.classList.remove('is-entering');
        void view.offsetWidth;
        view.classList.add('is-entering');
      }
    });

    mountError();
    updateStepper();
    if (step === 3) updateSummary();

    var view = currentView();
    var heading = view ? view.querySelector('h1') : null;
    if (heading) {
      if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
      heading.focus({ preventScroll: true });
    }
  }

  function validateStep1() {
    var title = titleInput.value.trim();
    if (!title) {
      setError('请先填写站点标题。');
      titleInput.focus();
      return false;
    }
    if (Array.from(title).length > 80) {
      setError('站点标题不能超过 80 个字符。');
      titleInput.focus();
      return false;
    }

    var domain = domainInput.value.trim().toLowerCase();
    domain = domain.replace(/^https?:\/\//, '').replace(/\/+$/, '');
    if (domain && !/^[a-z0-9.\-*_]+$/.test(domain)) {
      setError('站点域名只支持主机名，例如 blog.example.com；不要包含路径、空格或中文。');
      domainInput.focus();
      return false;
    }
    return true;
  }

  function validateStep3() {
    var username = usernameInput.value.trim();
    if (!/^[A-Za-z0-9_-]{3,32}$/.test(username)) {
      setError('用户名需要 3–32 位，只能包含字母、数字、下划线和短横线。');
      usernameInput.focus();
      return false;
    }

    var email = emailInput.value.trim();
    if (!email || email.length > 120 || /\s/.test(email) || !/^[^\s@]+@[^\s@]+$/.test(email)) {
      setError('请填写有效的邮箱地址。');
      emailInput.focus();
      return false;
    }

    var password = passwordInput.value;
    if (password.length < 8 || password.length > 128) {
      setError('密码长度需要在 8–128 位之间。');
      passwordInput.focus();
      return false;
    }
    return true;
  }

  function showResult(kind) {
    if (stepper) stepper.hidden = true;
    form.hidden = true;
    successView.hidden = true;
    pendingView.hidden = true;
    if (kind === 'success') {
      successView.hidden = false;
    } else {
      pendingView.hidden = false;
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function configureAlreadySetup() {
    var title = document.getElementById('success-title');
    var lede = document.getElementById('success-lede');
    var command = document.getElementById('success-command');
    var footnote = document.getElementById('success-footnote');
    if (title) title.textContent = '站点已经初始化完成';
    if (lede) lede.innerHTML = '配置已存在，无需再次初始化。可以直接访问站点，或进入 <code>/admin</code> 管理后台。';
    if (command) command.hidden = true;
    var restartWrap = document.getElementById('success-restart');
    if (restartWrap) restartWrap.hidden = true;
    if (footnote) footnote.textContent = '如需调整配置，请登录 /admin 管理后台；修改后可在后台「备份」页重启引擎。';
  }

  function submitSetup() {
    if (submitting) return;
    submitting = true;
    setError('');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = '正在创建…';
    }

    var payload = {
      site_title: titleInput.value.trim(),
      site_description: descInput.value.trim(),
      site_domain: domainInput.value.trim(),
      template: selectedTemplate || '',
      username: usernameInput.value.trim(),
      email: emailInput.value.trim(),
      password: passwordInput.value
    };

    fetch('/api/setup/complete', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': readCookie('csrf_token')
      },
      body: JSON.stringify(payload)
    })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          return { ok: res.ok, data: data };
        });
      })
      .then(function (result) {
        if (!result.ok || result.data.success === false) {
          setError(result.data.error || result.data.message || '初始化失败，请稍后再试。');
          submitting = false;
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = '创建站点';
          }
          return;
        }
        submitting = false;
        showResult('success');
      })
      .catch(function () {
        setError('无法连接服务器，请检查网络后重试。');
        submitting = false;
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = '创建站点';
        }
      });
  }

  function setImportError(message) {
    if (!importErrorBox) return;
    if (!message) {
      importErrorBox.hidden = true;
      importErrorBox.textContent = '';
      return;
    }
    importErrorBox.textContent = message;
    importErrorBox.hidden = false;
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch];
    });
  }

  function renderImportPreview() {
    if (!importPreviewBox) return;
    if (previewingImport) {
      importPreviewBox.hidden = false;
      importPreviewBox.innerHTML = '<div class="import-preview-head">正在解析归档并检查冲突…</div>';
      return;
    }
    if (!setupPreview) {
      importPreviewBox.hidden = true;
      importPreviewBox.innerHTML = '';
      return;
    }
    var p = setupPreview;
    var html = '';
    html += '<div class="import-preview-head"><span>' + (p.kind === 'instance' ? '整实例快照' : '单站点包') + ' · ' + Number((p.sites || []).length) + ' 个站点 · 用户 ' + Number(p.shared_users_count || 0) + '</span><button type="button" id="import-preview-refresh">重新预览</button></div>';
    (p.sites || []).forEach(function (site) {
      html += '<div class="import-preview-site">· ' + escapeHtml(site.title || site.id) + '（' + escapeHtml(site.id) + ' · ' + escapeHtml(site.template) + ' · ' + escapeHtml(site.domain || '任意域名') + ' · 内容目录 ' + escapeHtml(site.content_dir) + '）</div>';
    });
    (p.conflicts || []).forEach(function (c) {
      html += '<div class="import-preview-conflict ' + (c.severity === 'error' ? 'error' : 'warning') + '">' + (c.severity === 'error' ? '✕ ' : '! ') + escapeHtml(c.message) + '</div>';
    });
    html += '<div class="' + (p.can_import ? 'import-preview-ok' : 'import-preview-blocked') + '">' + (p.can_import ? '预览通过：可以导入' : '存在阻止导入的冲突，请先处理') + '</div>';
    importPreviewBox.hidden = false;
    importPreviewBox.innerHTML = html;
    var btn = document.getElementById('import-preview-refresh');
    if (btn) btn.addEventListener('click', function () { requestSetupPreview(); });
  }

  function requestSetupPreview() {
    if (previewingImport) return;
    var file = importFileInput && importFileInput.files && importFileInput.files[0];
    setupPreview = null;
    if (!file) {
      renderImportPreview();
      return;
    }
    if (!/\.zip$/i.test(file.name)) {
      renderImportPreview();
      return;
    }
    var formData = new FormData();
    formData.append('file', file, file.name);
    if (domainInput && domainInput.value.trim()) {
      formData.append('target_domain', domainInput.value.trim());
    }
    previewingImport = true;
    if (importBtn) importBtn.disabled = true;
    renderImportPreview();
    fetch('/api/setup/preview', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'X-CSRF-Token': readCookie('csrf_token') },
      body: formData
    })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          return { ok: res.ok, data: data };
        });
      })
      .then(function (result) {
        previewingImport = false;
        if (!result.ok || result.data.success === false) {
          setupPreview = null;
          setImportError(result.data.error || '无法解析这个归档包。');
        } else {
          setImportError('');
          setupPreview = result.data.data;
        }
        renderImportPreview();
        if (importBtn) importBtn.disabled = !(setupPreview && setupPreview.can_import);
      })
      .catch(function () {
        previewingImport = false;
        setupPreview = null;
        renderImportPreview();
        setImportError('无法连接服务器，预览失败。');
        if (importBtn) importBtn.disabled = false;
      });
  }

  function submitImport() {
    if (importing || submitting) return;
    setImportError('');
    var file = importFileInput && importFileInput.files && importFileInput.files[0];
    if (!file) {
      setImportError('请先选择要导入的数据包（.zip）。');
      return;
    }
    if (!/\.zip$/i.test(file.name)) {
      setImportError('数据包需要是 .zip 文件。');
      return;
    }
    if (!setupPreview) {
      setImportError('请等待归档预览完成，确认站点与冲突后再导入。');
      requestSetupPreview();
      return;
    }
    if (!setupPreview.can_import) {
      setImportError('预览中仍有阻止导入的冲突，请先按提示处理。');
      return;
    }
    var formData = new FormData();
    formData.append('file', file, file.name);
    if (importAdminUsername && importAdminUsername.value.trim()) {
      formData.append('admin_username', importAdminUsername.value.trim());
    }
    if (importAdminEmail && importAdminEmail.value.trim()) {
      formData.append('admin_email', importAdminEmail.value.trim());
    }
    if (importAdminPassword && importAdminPassword.value) {
      formData.append('admin_password', importAdminPassword.value);
    }
    if (domainInput && domainInput.value.trim()) {
      formData.append('target_domain', domainInput.value.trim());
    }

    importing = true;
    if (importBtn) {
      importBtn.disabled = true;
      importBtn.textContent = '正在导入并恢复…';
    }
    fetch('/api/setup/import', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'X-CSRF-Token': readCookie('csrf_token') },
      body: formData
    })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          return { ok: res.ok, data: data };
        });
      })
      .then(function (result) {
        importing = false;
        if (importBtn) {
          importBtn.disabled = false;
          importBtn.textContent = '导入并恢复站点';
        }
        if (!result.ok || result.data.success === false) {
          setImportError(result.data.error || result.data.message || '导入失败，请检查站点包后重试。');
          return;
        }
        var data = result.data || {};
        var site = data.site || {};
        var restored = data.restored || {};
        var title = document.getElementById('success-title');
        var lede = document.getElementById('success-lede');
        var footnote = document.getElementById('success-footnote');
        if (title) title.textContent = data.kind === 'instance' ? '整实例快照已恢复' : '站点数据已导入';
        if (lede) {
          var lines;
          if (data.kind === 'instance') {
            var sites = (data.instance && data.instance.sites) || [];
            lines = [
              '已恢复 ' + sites.length + ' 个站点：' + sites.map(function (s) { return escapeHtml(s.title || s.id); }).join('、'),
              '内容文件 ' + Number(restored.content_files || 0) + ' 个，数据文件 ' + Number(restored.data_files || 0) + ' 个',
              '点击下方「立即重启引擎」后生效（也可以手动重启）。'
            ];
          } else {
            lines = [
              '已恢复站点「' + escapeHtml(site.title || site.id || '未命名站点') + '」',
              '内容文件 ' + Number(restored.content_files || 0) + ' 个，数据文件 ' + Number(restored.data_files || 0) + ' 个',
              '点击下方「立即重启引擎」后生效（也可以手动重启）。'
            ];
          }
          lede.innerHTML = lines.join('<br>');
        }
        if (footnote) {
          var adminNames = Array.isArray(restored.admin_usernames) ? restored.admin_usernames : [];
          if (restored.shared_users && adminNames.length) {
            footnote.innerHTML = '已恢复原站点账号，可用原管理员账号 <code>' + escapeHtml(adminNames.join('、')) + '</code> 登录 <code>/admin</code>。';
          } else if (restored.admin_created) {
            footnote.textContent = '管理员账号已创建，重启后可用该账号登录 /admin。';
          } else {
            footnote.textContent = '重启后访问站点根路径查看页面，/admin 进入管理后台。';
          }
        }
        showResult('success');
      })
      .catch(function () {
        importing = false;
        if (importBtn) {
          importBtn.disabled = false;
          importBtn.textContent = '导入并恢复站点';
        }
        setImportError('无法连接服务器，请检查网络后重试。');
      });
  }

  if (importBtn) importBtn.addEventListener('click', submitImport);
  if (importFileInput) {
    importFileInput.addEventListener('change', function () {
      setImportError('');
      setupPreview = null;
      requestSetupPreview();
    });
  }
  if (domainInput) {
    domainInput.addEventListener('change', function () {
      if (importFileInput && importFileInput.files && importFileInput.files[0]) requestSetupPreview();
    });
  }
  var importPanel = document.getElementById('import-panel');
  if (importPanel) {
    importPanel.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' && ev.target && ev.target.tagName === 'INPUT') {
        ev.preventDefault();
        submitImport();
      }
    });
  }

  function setRestartStatus(el, message, isError) {
    if (!el) return;
    if (!message) {
      el.hidden = true;
      el.textContent = '';
      return;
    }
    el.textContent = message;
    el.hidden = false;
    el.style.color = isError ? 'var(--error)' : '';
  }

  function bindRestart(btn, statusEl) {
    if (!btn) return;
    btn.addEventListener('click', function () {
      if (restarting) return;
      restarting = true;
      btn.disabled = true;
      btn.textContent = '正在重启…';
      setRestartStatus(statusEl, '正在请求重启引擎，请稍候…', false);

      var beforeBoot = currentBootId || '';
      fetch('/api/setup/restart', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'X-CSRF-Token': readCookie('csrf_token') }
      })
        .then(function (res) {
          return res.json().catch(function () { return {}; }).then(function (data) {
            return { ok: res.ok, data: data };
          });
        })
        .then(function (result) {
          if (!result.ok || result.data.success === false) {
            throw new Error(result.data.error || '重启请求失败');
          }
          setRestartStatus(statusEl, '引擎正在重启，等待恢复…', false);
          var attempts = 0;
          var poll = function () {
            attempts++;
            fetch('/api/setup/status', { credentials: 'same-origin', cache: 'no-store' })
              .then(function (res) {
                if (!res.ok) throw new Error('not ready');
                return res.json();
              })
              .then(function (data) {
                var newBoot = data && data.boot_id ? String(data.boot_id) : '';
                if (newBoot && newBoot !== beforeBoot && data.needs_setup === false && data.pending_restart === false) {
                  setRestartStatus(statusEl, '重启完成，正在进入站点…', false);
                  window.setTimeout(function () { window.location.href = '/'; }, 900);
                  return;
                }
                if (attempts < 90) {
                  window.setTimeout(poll, 700);
                } else {
                  throw new Error('等待引擎恢复超时');
                }
              })
              .catch(function (err) {
                if (err && err.message === '等待引擎恢复超时') {
                  restarting = false;
                  btn.disabled = false;
                  btn.textContent = '立即重启引擎';
                  setRestartStatus(statusEl, '等待引擎恢复超时：请确认进程守护（如 systemd）已开启，或手动重启引擎。', true);
                  return;
                }
                if (attempts < 90) {
                  window.setTimeout(poll, 700);
                } else {
                  restarting = false;
                  btn.disabled = false;
                  btn.textContent = '立即重启引擎';
                  setRestartStatus(statusEl, '等待引擎恢复超时：请手动重启引擎。', true);
                }
              });
          };
          window.setTimeout(poll, 600);
        })
        .catch(function (err) {
          restarting = false;
          btn.disabled = false;
          btn.textContent = '立即重启引擎';
          setRestartStatus(statusEl, (err && err.message) || '无法连接服务器，请稍后重试。', true);
        });
    });
  }

  function bindCopy(buttonId) {
    var btn = document.getElementById(buttonId);
    if (!btn) return;
    var command = 'molecule-engine --config config.toml serve';
    btn.addEventListener('click', function () {
      var finish = function (ok) {
        btn.textContent = ok ? '已复制' : '请手动复制';
        window.setTimeout(function () { btn.textContent = '复制'; }, 1600);
      };
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(command).then(function () { finish(true); }, function () { fallbackCopy(); });
      } else {
        fallbackCopy();
      }
      function fallbackCopy() {
        try {
          var ta = document.createElement('textarea');
          ta.value = command;
          ta.setAttribute('readonly', '');
          ta.style.position = 'fixed';
          ta.style.top = '-1000px';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          var ok = document.execCommand('copy');
          document.body.removeChild(ta);
          finish(ok);
        } catch (e) {
          finish(false);
        }
      }
    });
  }

  function loadStatus() {
    fetch('/api/setup/status', {
      credentials: 'same-origin',
      headers: { 'Accept': 'application/json' }
    })
      .then(function (res) {
        if (!res.ok) throw new Error('status');
        return res.json();
      })
      .then(function (data) {
        currentBootId = data && data.boot_id ? String(data.boot_id) : '';
        if (data.pending_restart) {
          showResult('pending');
          return;
        }
        if (!data.needs_setup) {
          configureAlreadySetup();
          showResult('success');
          return;
        }
        renderTemplates(data.templates || []);
      })
      .catch(function () {
        templateList.innerHTML = '';
        templateList.appendChild(el('p', 'tpl-empty', '模板列表加载失败，将继续使用默认的空白站点。'));
        selectedTemplate = '';
        updateSummary();
        setError('无法获取初始化状态，请刷新页面重试。');
      });
  }

  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    if (submitting) return;
    if (currentStep === 1) {
      if (validateStep1()) goStep(2);
      return;
    }
    if (currentStep === 2) {
      goStep(3);
      return;
    }
    if (validateStep3()) submitSetup();
  });

  Array.prototype.forEach.call(document.querySelectorAll('[data-back]'), function (btn) {
    btn.addEventListener('click', function () {
      goStep(Number(btn.dataset.back) || 1);
    });
  });

  form.addEventListener('input', function () {
    if (errorBox && !errorBox.hidden) setError('');
  });

  titleInput.addEventListener('input', updateSummary);

  mountError();
  updateStepper();
  bindCopy('copy-cmd');
  bindCopy('copy-cmd-pending');
  bindRestart(restartBtn, restartStatus);
  bindRestart(restartBtnPending, restartStatusPending);
  loadStatus();
})();