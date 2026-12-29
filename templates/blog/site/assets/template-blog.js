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
    hero.appendChild(el('p', 'hero-eyebrow', '最新文章'));
    hero.appendChild(el('h1', '', site.title || '博客'));
    if (site.description) hero.appendChild(el('p', 'hero-desc', site.description));
    app.appendChild(hero);

    if (!posts || posts.length === 0) {
      app.appendChild(el('div', 'state', '还没有文章。进入 /admin 后台写第一篇文章吧。'));
      return;
    }

    const list = el('div', 'post-list');
    posts.forEach(function (post) {
      const link = el('a', 'post-card');
      link.href = '#/post/' + encodeURIComponent(post.slug || '');

      const titleRow = el('div', 'post-title-row');
      titleRow.appendChild(el('h2', '', post.title || '未命名文章'));
      titleRow.appendChild(el('span', 'post-arrow', '→'));
      link.appendChild(titleRow);

      const meta = el('div', 'post-meta');
      if (post.date) meta.appendChild(el('span', 'post-date', String(post.date).slice(0, 10)));
      (post.tags || []).forEach(function (tag) {
        meta.appendChild(el('span', 'tag', '#' + tag));
      });
      if (meta.childNodes.length) link.appendChild(meta);

      if (post.excerpt) link.appendChild(el('p', 'post-excerpt', post.excerpt));
      link.appendChild(el('span', 'post-more', '阅读全文'));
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

  function formatCommentTime(ts) {
    const n = Number(ts) || 0;
    if (!n) return '';
    const d = new Date(n * 1000);
    if (isNaN(d.getTime())) return '';
    const pad = function (v) { return v < 10 ? '0' + v : String(v); };
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function renderCommentItem(item) {
    const wrap = el('div', 'comment-item');
    const head = el('div', 'comment-head');
    head.appendChild(el('span', 'comment-author', item.author || '匿名'));
    const t = formatCommentTime(item.created_at);
    if (t) head.appendChild(el('span', 'comment-time', t));
    wrap.appendChild(head);
    wrap.appendChild(el('p', 'comment-text', item.content || ''));
    return wrap;
  }

  function renderComments(article, post, slug) {
    const section = el('section', 'comments-section');
    section.appendChild(el('h2', 'comments-title', '留言'));
    const list = el('div', 'comment-list');
    list.appendChild(el('div', 'state comment-empty', '正在加载留言…'));
    section.appendChild(list);
    article.appendChild(section);

    const formWrap = el('div', 'comment-form-wrap');

    function loadList() {
      return fetch('/api/comments/list?post_slug=' + encodeURIComponent(slug), { credentials: 'same-origin' })
        .then(function (res) { return res.json(); })
        .then(function (data) {
          list.innerHTML = '';
          if (!data || data.comments_enabled === false) {
            list.appendChild(el('div', 'state comment-empty', '本站已关闭留言'));
            formWrap.innerHTML = '';
            return;
          }
          const items = (data && data.items) || [];
          if (!items.length) {
            list.appendChild(el('div', 'state comment-empty', '还没有留言，来说两句吧。'));
          } else {
            items.forEach(function (item) { list.appendChild(renderCommentItem(item)); });
          }
          if (!formWrap.childNodes.length) buildForm();
        })
        .catch(function () {
          list.innerHTML = '';
          list.appendChild(el('div', 'state comment-empty', '留言加载失败，请稍后重试'));
        });
    }

    function buildForm() {
      formWrap.innerHTML = '';
      const form = el('form', 'comment-form');
      const row = el('div', 'comment-form-row');
      const author = el('input', 'comment-input');
      author.type = 'text'; author.placeholder = '昵称 *'; author.maxLength = 40; author.required = true; author.name = 'author';
      const email = el('input', 'comment-input');
      email.type = 'email'; email.placeholder = '邮箱（可选，不公开）'; email.maxLength = 120; email.name = 'email';
      const website = el('input', 'comment-input');
      website.type = 'url'; website.placeholder = '网站（可选）'; website.maxLength = 200; website.name = 'website';
      row.appendChild(author); row.appendChild(email); row.appendChild(website);
      form.appendChild(row);
      const content = el('textarea', 'comment-textarea');
      content.placeholder = '写点什么…'; content.maxLength = 2000; content.rows = 4; content.required = true; content.name = 'content';
      form.appendChild(content);
      const actions = el('div', 'comment-actions');
      const msg = el('span', 'comment-msg', '');
      const btn = el('button', 'comment-submit', '发表留言');
      btn.type = 'submit';
      actions.appendChild(msg);
      actions.appendChild(btn);
      form.appendChild(actions);
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        msg.className = 'comment-msg';
        const payload = {
          post_slug: slug,
          post_title: post.title || '',
          author: author.value.trim(),
          email: email.value.trim(),
          website: website.value.trim(),
          content: content.value.trim()
        };
        if (!payload.author || !payload.content) {
          msg.textContent = '请填写昵称和留言内容';
          msg.className = 'comment-msg is-error';
          return;
        }
        btn.disabled = true;
        btn.textContent = '提交中…';
        fetch('/api/comments/add', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        })
          .then(function (res) { return res.json().then(function (data) { return { ok: res.ok, data: data }; }); })
          .then(function (r) {
            if (!r.ok || !r.data || r.data.success !== true) {
              throw new Error((r.data && r.data.error) || '留言提交失败');
            }
            msg.textContent = r.data.message || '留言已提交';
            msg.className = 'comment-msg is-ok';
            content.value = '';
            return loadList();
          })
          .catch(function (err) {
            msg.textContent = err.message || '留言提交失败，请稍后再试';
            msg.className = 'comment-msg is-error';
          })
          .then(function () {
            btn.disabled = false;
            btn.textContent = '发表留言';
          });
      });
      formWrap.appendChild(form);
      section.appendChild(formWrap);
    }

    loadList();
  }

  function renderArticle(post, slug) {
    document.title = (post.title || '文章') + ' · ' + (site.title || '');
    app.innerHTML = '';
    const article = el('article', 'article');

    const back = el('a', 'back-link');
    back.href = '#/';
    back.appendChild(el('span', 'back-arrow', '←'));
    back.appendChild(el('span', '', '文章列表'));
    article.appendChild(back);

    const header = el('header', 'article-header');
    header.appendChild(el('h1', '', post.title || '未命名文章'));
    const meta = el('div', 'post-meta');
    if (post.date) meta.appendChild(el('span', 'post-date', String(post.date).slice(0, 10)));
    (post.tags || []).forEach(function (tag) {
      meta.appendChild(el('span', 'tag', '#' + tag));
    });
    if (meta.childNodes.length) header.appendChild(meta);
    article.appendChild(header);

    const body = el('div', 'article-body');
    // /api/post/:slug 返回服务端渲染后的 HTML 正文（来自本站 Markdown 内容）
    body.innerHTML = post.content || '';
    article.appendChild(body);
    app.appendChild(article);
    renderComments(article, post, slug);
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
        renderArticle(post, slug);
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