(function () {
  'use strict';

  const site = window.__SITE__ || { title: '博客', description: '' };
  const app = document.getElementById('app');
  const brand = document.getElementById('brand');
  const footerTitle = document.getElementById('footer-title');

  brand.textContent = site.title || '博客';
  document.title = site.title || '博客';
  footerTitle.textContent = '© ' + new Date().getFullYear() + ' ' + (site.author || site.title || '');

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function showState(text) {
    app.innerHTML = '';
    app.appendChild(el('div', 'state', text));
  }

  function renderList(posts) {
    document.title = site.title || '博客';
    app.innerHTML = '';
    const hero = el('div', 'hero');
    hero.appendChild(el('h1', '', site.title || '博客'));
    if (site.description) hero.appendChild(el('p', '', site.description));
    app.appendChild(hero);

    if (!posts || posts.length === 0) {
      app.appendChild(el('div', 'state', '还没有文章。进入 /admin 后台写第一篇文章吧。'));
      return;
    }

    const list = el('div', 'post-list');
    posts.forEach(function (post) {
      const link = el('a', 'post-card');
      link.href = '#/post/' + encodeURIComponent(post.slug || '');
      link.appendChild(el('h2', '', post.title || '未命名文章'));

      const meta = el('div', 'post-meta');
      if (post.date) meta.appendChild(el('span', '', String(post.date).slice(0, 10)));
      (post.tags || []).forEach(function (tag) {
        meta.appendChild(el('span', 'tag', '#' + tag));
      });
      link.appendChild(meta);

      if (post.excerpt) link.appendChild(el('p', 'post-excerpt', post.excerpt));
      list.appendChild(link);
    });
    app.appendChild(list);
  }

  function loadList() {
    showState('正在加载…');
    return fetch('/api/posts?page=1&page_size=50', { credentials: 'same-origin' })
      .then(function (res) { return res.json(); })
      .then(function (data) { renderList(data.posts || []); })
      .catch(function () { showState('文章加载失败，请稍后重试'); });
  }

  function renderArticle(post) {
    document.title = (post.title || '文章') + ' · ' + (site.title || '');
    app.innerHTML = '';
    const article = el('article', 'article');

    const back = el('a', 'back-link', '← 返回文章列表');
    back.href = '#/';
    article.appendChild(back);

    article.appendChild(el('h1', '', post.title || '未命名文章'));
    const meta = el('div', 'post-meta');
    if (post.date) meta.appendChild(el('span', '', String(post.date).slice(0, 10)));
    (post.tags || []).forEach(function (tag) {
      meta.appendChild(el('span', 'tag', '#' + tag));
    });
    article.appendChild(meta);

    const body = el('div', 'article-body');
    // /api/post/:slug 返回服务端渲染后的 HTML 正文（来自本站 Markdown 内容）
    body.innerHTML = post.content || '';
    article.appendChild(body);
    app.appendChild(article);
  }

  function loadArticle(slug) {
    showState('正在加载文章…');
    return fetch('/api/post/' + encodeURIComponent(slug), { credentials: 'same-origin' })
      .then(function (res) {
        if (!res.ok) throw new Error('not found');
        return res.json();
      })
      .then(function (post) {
        if (!post || (!post.title && !post.content)) throw new Error('not found');
        renderArticle(post);
      })
      .catch(function () { showState('文章不存在或已删除'); });
  }

  function route() {
    const hash = window.location.hash || '#/';
    const match = hash.match(/^#\/post\/(.+)$/);
    if (match) {
      loadArticle(decodeURIComponent(match[1]));
    } else {
      loadList();
    }
  }

  window.addEventListener('hashchange', route);
  route();
})();