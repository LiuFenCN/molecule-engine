(function () {
  'use strict';

  const site = window.__SITE__ || { title: '导航', description: '' };
  const titleEl = document.getElementById('site-title');
  const descEl = document.getElementById('site-desc');
  const groupsEl = document.getElementById('groups');
  const searchEl = document.getElementById('search');

  let allLinks = [];

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function showState(text) {
    groupsEl.innerHTML = '';
    groupsEl.appendChild(el('div', 'state', text));
  }

  function normalizeUrl(url) {
    if (!url) return '';
    if (/^https?:\/\//i.test(url)) return url;
    return 'https://' + url;
  }

  function prettyHost(url) {
    try {
      return new URL(normalizeUrl(url)).host;
    } catch (e) {
      return url || '';
    }
  }

  function buildLinkCard(link) {
    const url = normalizeUrl(link.url);
    const card = el('a', 'link-card');
    card.href = url || '#';
    if (url) {
      card.target = '_blank';
      card.rel = 'noopener noreferrer';
    }

    const icon = el('span', 'link-icon');
    if (link.src && /^(\/|https?:\/\/)/i.test(link.src)) {
      const img = document.createElement('img');
      img.src = link.src;
      img.alt = '';
      img.loading = 'lazy';
      img.addEventListener('error', function () {
        img.remove();
        icon.textContent = (link.name || '?').trim().charAt(0) || '?';
      });
      icon.appendChild(img);
    } else {
      icon.textContent = (link.name || '?').trim().charAt(0) || '?';
    }

    const text = el('span', 'link-text');
    text.appendChild(el('span', 'link-name', link.name || prettyHost(url) || '未命名'));
    text.appendChild(el('span', 'link-url', prettyHost(url)));

    card.appendChild(icon);
    card.appendChild(text);
    return card;
  }

  function render(filter) {
    const keyword = (filter || '').trim().toLowerCase();
    groupsEl.innerHTML = '';

    if (!allLinks.length) {
      groupsEl.appendChild(el('div', 'state', '还没有书签。进入 /admin 后台添加第一个书签吧。'));
      return;
    }

    let matched = 0;
    allLinks.forEach(function (group) {
      const visibleLinks = group.links.filter(function (l) {
        if (!keyword) return true;
        return (l.name || '').toLowerCase().indexOf(keyword) !== -1 ||
          (l.url || '').toLowerCase().indexOf(keyword) !== -1;
      });
      if (!visibleLinks.length) return;
      matched += visibleLinks.length;

      const section = el('section', 'group');
      const head = el('div', 'group-head');
      if (group.name && group.name !== '未分组') head.appendChild(el('h2', 'group-title', group.name));
      head.appendChild(el('span', 'group-count', String(visibleLinks.length)));
      section.appendChild(head);
      const grid = el('div', 'link-grid');
      visibleLinks.forEach(function (l) { grid.appendChild(buildLinkCard(l)); });
      section.appendChild(grid);
      groupsEl.appendChild(section);
    });

    if (matched === 0) {
      groupsEl.innerHTML = '';
      groupsEl.appendChild(el('div', 'state', '没有匹配的书签'));
    }
  }

  function loadLinks() {
    showState('正在加载书签…');
    return fetch('/index/all', { credentials: 'same-origin' })
      .then(function (res) { return res.json(); })
      .then(function (payload) {
        const data = payload && payload.data ? payload.data : payload || {};
        const links = Array.isArray(data.link) ? data.link : [];
        const groups = [];
        const groupMap = {};

        links.forEach(function (item) {
          if (item.type === 'pageGroup') {
            const g = { id: item.id, name: item.name || '未分组', links: [] };
            groups.push(g);
            groupMap[item.id] = g;
          }
        });
        links.forEach(function (item) {
          if (item.type === 'pageGroup') return;
          const target = groupMap[item.pageGroup];
          if (target) {
            target.links.push(item);
          } else {
            let fallback = groupMap['__ungrouped'];
            if (!fallback) {
              fallback = { id: '__ungrouped', name: '未分组', links: [] };
              groupMap['__ungrouped'] = fallback;
              groups.push(fallback);
            }
            fallback.links.push(item);
          }
        });

        allLinks = groups.filter(function (g) { return g.links.length > 0; });
        if (data.site) {
          // 站点标题/描述以初始化配置注入的 window.__SITE__ 为准；只有未配置时才使用示例数据兜底。
          if (!site.title && data.site.title) {
            titleEl.textContent = data.site.title;
            document.title = data.site.title;
          }
          if (!site.description && data.site.description) {
            descEl.textContent = data.site.description;
          }
        }
        render(searchEl.value);
      })
      .catch(function () { showState('书签加载失败，请稍后重试'); });
  }

  titleEl.textContent = site.title || '导航';
  document.title = site.title || '导航';
  if (site.description) descEl.textContent = site.description;
  searchEl.addEventListener('input', function () { render(searchEl.value); });
  loadLinks();
})();