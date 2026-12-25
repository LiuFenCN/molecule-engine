(function () {
  'use strict';

  const form = document.getElementById('setup-form');
  const templateList = document.getElementById('template-list');
  const errorBox = document.getElementById('form-error');
  const submitBtn = document.getElementById('submit-btn');
  const viewForm = document.getElementById('view-form');
  const viewSuccess = document.getElementById('view-success');
  const viewPending = document.getElementById('view-pending');

  let selectedTemplate = '';

  function showError(message) {
    errorBox.textContent = message || '';
    errorBox.hidden = !message;
  }

  function renderTemplates(templates) {
    templateList.innerHTML = '';
    if (!templates || templates.length === 0) {
      showError('未在 templates/ 目录发现任何模板');
      return;
    }
    // 模板不强制选择：默认空白站点（blank），用户也可以改选博客/导航。
    const hasBlank = templates.some(function (tpl) { return tpl.id === 'blank'; });
    selectedTemplate = hasBlank ? 'blank' : '';
    templates.forEach(function (tpl) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'template-option';
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', tpl.id === selectedTemplate ? 'true' : 'false');
      btn.dataset.templateId = tpl.id;

      const name = document.createElement('div');
      name.className = 'tpl-name';
      const dot = document.createElement('span');
      dot.className = 'tpl-dot';
      dot.setAttribute('aria-hidden', 'true');
      name.appendChild(dot);
      name.appendChild(document.createTextNode(tpl.name || tpl.id));

      const desc = document.createElement('div');
      desc.className = 'tpl-desc';
      desc.textContent = tpl.description || '';

      btn.appendChild(name);
      btn.appendChild(desc);
      btn.addEventListener('click', function () {
        selectedTemplate = tpl.id;
        Array.prototype.forEach.call(templateList.children, function (el) {
          el.setAttribute('aria-checked', el.dataset.templateId === selectedTemplate ? 'true' : 'false');
        });
      });
      templateList.appendChild(btn);
    });
  }

  async function loadStatus() {
    try {
      const res = await fetch('/api/setup/status', { credentials: 'same-origin' });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showError(data.error || '无法读取初始化状态');
        return;
      }
      if (data.pending_restart) {
        viewForm.hidden = true;
        viewPending.hidden = false;
        return;
      }
      if (!data.needs_setup) {
        // 已完成初始化：直接显示已完成说明
        viewForm.hidden = true;
        viewSuccess.hidden = false;
        return;
      }
      renderTemplates(data.templates || []);
    } catch (e) {
      showError('无法连接服务：' + (e && e.message ? e.message : e));
    }
  }

  form.addEventListener('submit', async function (ev) {
    ev.preventDefault();
    showError('');
    const payload = {
      site_title: document.getElementById('site-title').value.trim(),
      site_description: document.getElementById('site-description').value.trim(),
      site_domain: document.getElementById('site-domain').value.trim(),
      template: selectedTemplate,
      username: document.getElementById('admin-username').value.trim(),
      email: document.getElementById('admin-email').value.trim(),
      password: document.getElementById('admin-password').value,
    };
    if (!payload.site_title) { showError('请填写站点标题'); return; }
    if (!payload.username) { showError('请填写管理员用户名'); return; }
    if (!payload.email) { showError('请填写管理员邮箱'); return; }
    if (payload.password.length < 8) { showError('管理员密码至少 8 位'); return; }

    submitBtn.disabled = true;
    submitBtn.textContent = '正在创建…';
    try {
      const csrfMatch = document.cookie.match(/(?:^|;\s*)csrf_token=([^;]+)/);
      const csrfToken = csrfMatch ? decodeURIComponent(csrfMatch[1]) : '';
      const res = await fetch('/api/setup/complete', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showError(data.error || '初始化失败，请重试');
        return;
      }
      viewForm.hidden = true;
      viewSuccess.hidden = false;
    } catch (e) {
      showError('提交失败：' + (e && e.message ? e.message : e));
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = '创建站点并保存配置';
    }
  });

  loadStatus();
})();