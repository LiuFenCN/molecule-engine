import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { formatDate } from '@/lib/utils';
import { CathiIcon } from '@/components/blog/CathiIcon';
import { useCathiBlogTheme } from '@/components/blog/CathiBlogThemeContext';
import type { Post } from '@/types';
import { getSiteBoot } from '@/lib/site';
import { getBlogPersona, personaCopy } from '@/theme/blogPersona';

const CHANNELS = [
  { label: '文章', en: 'ARTICLES', to: '/blog/articles', icon: 'file-text' },
  { label: '相册', en: 'GALLERY', to: '/blog/gallery', icon: 'image' },
  { label: '项目', en: 'PROJECTS', to: '/blog/projects', icon: 'folder' },
  { label: '日记', en: 'DIARY', to: '/blog/diary', icon: 'book-open' },
  { label: '标签', en: 'TAGS', to: '/blog/tags', icon: 'tag' },
  { label: '关于', en: 'ABOUT', to: '/blog/about', icon: 'user' },
];

export default function Home() {
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);
  const site = getSiteBoot();
  const navigate = useNavigate();
  const { ui } = useCathiBlogTheme();

  useEffect(() => {
    fetch('/api/posts?page=1&page_size=100')
      .then((res) => res.json())
      .then((data) => {
        setPosts(data.posts || []);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  const tagCount = useMemo(
    () => new Set(posts.flatMap((post) => post.tags || [])).size,
    [posts]
  );
  const latestYear = useMemo(() => {
    const years = posts
      .map((post) => (post.date ? new Date(post.date).getFullYear() : NaN))
      .filter((year) => !Number.isNaN(year));
    return years.length ? Math.max(...years) : new Date().getFullYear();
  }, [posts]);
  const themeName = ui.themeInfo?.name || ui.theme;
  const styleName = ui.styles.find((s) => s.id === ui.style)?.name || '档案版';
  const persona = getBlogPersona(ui.theme);
  const featured = posts[0];
  const restPosts = posts.slice(1, 5);
  const copy = personaCopy(persona, latestYear, featured?.slug || '');

  const postHref = (post: Post) => post.url || `/blog/article/${post.slug}/`;

  return (
    <div className="app-blog-container">
      <section className="app-blog-hero" aria-labelledby="app-blog-hero-title">
        <span className="app-blog-hero-ghost" aria-hidden="true">
          {copy.heroGhost}
        </span>
        <div className="app-blog-hero-main">
          <p className="cathi-caption app-blog-kicker">
            <span className="app-blog-signal" aria-hidden="true" />
            {copy.heroKicker}
          </p>
          <h1 id="app-blog-hero-title" className="cathi-display app-blog-hero-title">
            {site.title}
          </h1>
          <p className="cathi-body-lg app-blog-hero-desc">
            {site.description || '记录生活，探索技术。'}
          </p>
          <div className="app-blog-hero-actions">
            <wa-button variant="brand" onClick={() => navigate('/blog/articles')}>
              浏览全部文章
              <CathiIcon name="arrow-right" size="sm" />
            </wa-button>
            <wa-button appearance="outlined" onClick={() => navigate('/blog/about')}>
              关于作者
            </wa-button>
          </div>
          <div className="app-blog-hero-meta cathi-caption">
            {site.author ? (
              <span className="app-blog-meta-item">
                <CathiIcon name="user" size="xs" />
                {site.author}
              </span>
            ) : null}
            {site.author ? <span className="app-blog-meta-sep" aria-hidden="true">/</span> : null}
            <span className="app-blog-meta-item">EST. {latestYear}</span>
            {site.domain ? (
              <>
                <span className="app-blog-meta-sep" aria-hidden="true">/</span>
                <span className="app-blog-meta-item">
                  <CathiIcon name="globe" size="xs" />
                  {site.domain}
                </span>
              </>
            ) : null}
          </div>
        </div>

        <aside className="app-blog-hero-aside" aria-label={copy.asideLabel}>
          <div className="app-blog-hero-aside-head cathi-caption">
            <span className="app-blog-meta-item">
              <span className="app-blog-signal" aria-hidden="true" />
              {copy.asideLabel}
            </span>
            <span>{copy.asideStatus}</span>
          </div>
          <dl className="app-blog-stats">
            <div className="app-blog-stat">
              <dt className="cathi-caption">文章</dt>
              <dd className="cathi-display">{loading ? '—' : String(posts.length).padStart(2, '0')}</dd>
            </div>
            <div className="app-blog-stat">
              <dt className="cathi-caption">标签</dt>
              <dd className="cathi-display">{loading ? '—' : String(tagCount).padStart(2, '0')}</dd>
            </div>
            {persona.id === 'rhine' || persona.id === 'crisp' ? (
              <>
                <div className="app-blog-stat app-blog-stat-wide">
                  <dt className="cathi-caption">当前主题</dt>
                  <dd className="cathi-title app-blog-stat-text">{themeName}</dd>
                </div>
                <div className="app-blog-stat app-blog-stat-wide">
                  <dt className="cathi-caption">首页风格</dt>
                  <dd className="cathi-title app-blog-stat-text">{styleName}</dd>
                </div>
                <div className="app-blog-stat app-blog-stat-wide">
                  <dt className="cathi-caption">界面系统</dt>
                  <dd className="cathi-label app-blog-stat-text">Cat Island UI v4</dd>
                </div>
              </>
            ) : null}
          </dl>
        </aside>
      </section>

      <nav className="app-blog-channels" aria-label="频道索引">
        {CHANNELS.map((channel, index) => (
          <Link
            key={channel.to}
            to={channel.to}
            className="app-blog-channel"
            data-hint={copy.channelHint || undefined}
          >
            <span className="app-blog-channel-top">
              <span className="app-blog-channel-index cathi-caption" aria-hidden="true">
                {String(index + 1).padStart(2, '0')}
              </span>
              <CathiIcon name={channel.icon} size="sm" />
            </span>
            <span className="app-blog-channel-name cathi-title">{channel.label}</span>
            <span
              className="app-blog-channel-en cathi-caption"
              data-hint={copy.channelHint || undefined}
            >
              {channel.en}
              <CathiIcon name="arrow-up-right" size="xs" />
            </span>
          </Link>
        ))}
      </nav>

      <section className="app-blog-section" aria-labelledby="app-blog-latest-title">
        <div className="app-blog-section-head">
          <div>
            <p className="cathi-caption">{copy.latestKicker}</p>
            <h2 id="app-blog-latest-title" className="cathi-heading app-blog-section-title">
              {copy.latestTitle}
            </h2>
          </div>
          <Link to="/blog/articles" className="app-blog-text-link cathi-label">
            全部文章
            <CathiIcon name="arrow-right" size="sm" />
          </Link>
        </div>

        {loading ? (
          <div className="app-blog-dossier app-blog-dossier--single" aria-busy="true" aria-label="文章加载中">
            <div className="app-blog-feature app-blog-feature--skeleton">
              <div className="app-blog-feature-media app-blog-card-media">
                <wa-skeleton effect="sheen" style={{ width: '100%', height: '100%' }}></wa-skeleton>
              </div>
              <div className="app-blog-feature-body">
                <wa-skeleton effect="sheen" style={{ width: '45%', height: '0.85rem' }}></wa-skeleton>
                <wa-skeleton effect="sheen" style={{ width: '85%', height: '2.2rem' }}></wa-skeleton>
                <wa-skeleton effect="sheen" style={{ width: '100%', height: '0.95rem' }}></wa-skeleton>
                <wa-skeleton effect="sheen" style={{ width: '70%', height: '0.95rem' }}></wa-skeleton>
              </div>
            </div>
          </div>
        ) : posts.length === 0 ? (
          <div className="cathi-empty">
            <div className="cathi-empty__icon">
              <CathiIcon name="file-text" size="lg" />
            </div>
            <p className="cathi-empty__title cathi-title">暂无文章</p>
            <p className="cathi-empty__desc cathi-body">还没有文章，写下第一篇记录吧。</p>
          </div>
        ) : (
          <div className={`app-blog-dossier${posts.length === 1 ? ' app-blog-dossier--single' : ''}`}>
            {featured ? (
              <article className="app-blog-feature">
                <div
                  className={`app-blog-feature-media app-blog-card-media${featured.cover ? '' : ' app-blog-card-plate'}`}
                  aria-hidden="true"
                >
                  {featured.cover ? (
                    <img
                      src={featured.cover}
                      alt=""
                      onError={(e) => {
                        e.currentTarget.style.visibility = 'hidden';
                      }}
                    />
                  ) : (
                    <span className="app-blog-plate-inner">
                      <span className="app-blog-plate-kicker cathi-caption">
                        {copy.featureLabel} / {latestYear}
                        <CathiIcon name="file-text" size="xs" />
                      </span>
                      <span className="app-blog-plate-code" aria-hidden="true">
                        {featured.slug.replace(/[^a-z0-9]/gi, '').slice(0, 2).toUpperCase() || 'AR'}
                      </span>
                      <span className="app-blog-plate-slug cathi-caption">
                        {featured.slug.toUpperCase()}
                      </span>
                    </span>
                  )}
                </div>

                <div className="app-blog-feature-body">
                  <div className="app-blog-feature-top cathi-caption">
                    <span className="app-blog-meta-item">
                      <span className="app-blog-signal" aria-hidden="true" />
                      {copy.featureLabel}
                    </span>
                    {featured.date ? (
                      <span className="app-blog-meta-item">
                        <CathiIcon name="calendar" size="xs" />
                        {formatDate(featured.date)}
                      </span>
                    ) : null}
                  </div>

                  <Link to={postHref(featured)} className="app-blog-feature-title-link">
                    <h3 className="cathi-display app-blog-feature-title">{featured.title}</h3>
                  </Link>

                  {featured.excerpt ? (
                    <p className="cathi-body-lg app-blog-feature-excerpt">{featured.excerpt}</p>
                  ) : (
                    <p className="cathi-body app-blog-feature-excerpt app-blog-feature-excerpt--muted">
                      {copy.fallbackExcerpt}
                    </p>
                  )}

                  <div className="app-blog-feature-foot">
                    <div className="app-blog-card-tags">
                      {(featured.tags || []).slice(0, 4).map((tag) => (
                        <Link
                          key={tag}
                          to={`/blog/tags/${encodeURIComponent(tag)}`}
                          className="app-blog-tag-link"
                        >
                          <wa-tag size="s" appearance="outlined">
                            {tag}
                          </wa-tag>
                        </Link>
                      ))}
                    </div>
                    <Link to={postHref(featured)} className="app-blog-text-link cathi-label">
                      {copy.readLabel}
                      <CathiIcon name="arrow-right" size="sm" />
                    </Link>
                  </div>
                </div>
              </article>
            ) : null}

            {restPosts.length > 0 ? (
              <ol className="app-blog-dossier-list" aria-label="更多最新文章">
                {restPosts.map((post, index) => (
                  <li key={post.slug}>
                    <Link to={postHref(post)} className="app-blog-dossier-row">
                      <span className="app-blog-dossier-index cathi-caption" aria-hidden="true">
                        {String(index + 2).padStart(2, '0')}
                      </span>
                      <span className="app-blog-dossier-main">
                        <span className="app-blog-dossier-meta cathi-caption">
                          {post.date ? formatDate(post.date) : copy.name}
                          <span className="app-blog-meta-sep" aria-hidden="true">/</span>
                          {post.slug.toUpperCase()}
                        </span>
                        <span className="cathi-title app-blog-dossier-title">{post.title}</span>
                        {post.tags && post.tags.length > 0 ? (
                          <span className="app-blog-dossier-tags cathi-caption">
                            {post.tags.slice(0, 3).map((tag) => `#${tag}`).join('  ')}
                          </span>
                        ) : null}
                      </span>
                      <span className="app-blog-dossier-arrow" aria-hidden="true">
                        <CathiIcon name="arrow-up-right" size="sm" />
                      </span>
                    </Link>
                  </li>
                ))}
              </ol>
            ) : null}
          </div>
        )}
      </section>
    </div>
  );
}