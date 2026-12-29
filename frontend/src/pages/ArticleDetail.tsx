import { useEffect, useRef, useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { formatDate } from '@/lib/utils';
import type { Post } from '@/types';
import { Comments } from '@/components/public/Comments';
import { highlightCodeBlocks } from '@/lib/highlight';
import { CathiIcon } from '@/components/blog/CathiIcon';

interface TocItem {
  id: string;
  text: string;
  level: number;
}

export default function ArticleDetail() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const articleRef = useRef<HTMLElement | null>(null);
  const [post, setPost] = useState<Post | null>(null);
  const [loading, setLoading] = useState(true);
  const [toc, setToc] = useState<TocItem[]>([]);
  const [views, setViews] = useState(0);
  const [likes, setLikes] = useState(0);
  const [liked, setLiked] = useState(false);
  const [relatedPosts, setRelatedPosts] = useState<Post[]>([]);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    setLoading(true);
    setPost(null);
    setToc([]);
    fetch(`/api/post/${slug}`)
      .then((res) => {
        if (!res.ok) throw new Error('Not found');
        return res.json();
      })
      .then((data) => {
        setPost(data);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [slug]);

  useEffect(() => {
    if (loading || !post) return;
    void highlightCodeBlocks();

    const article = articleRef.current;
    if (article) {
      const headings = article.querySelectorAll('h2, h3');
      const items: TocItem[] = [];
      headings.forEach((heading, index) => {
        const text = heading.textContent || '';
        const id = `heading-${index}`;
        heading.id = id;
        const level = heading.tagName === 'H2' ? 2 : 3;
        items.push({ id, text, level });
      });
      setToc(items);
    }
  }, [loading, post]);

  const scrollToHeading = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  useEffect(() => {
    if (!slug) return;
    fetch(`/api/post/${slug}/stats`)
      .then((res) => res.json())
      .then((data) => {
        if (data.success) {
          setViews(data.views || 0);
          setLikes(data.likes || 0);
        }
      })
      .catch(() => {});

    fetch(`/api/post/${slug}/related`)
      .then((res) => res.json())
      .then((data) => {
        if (data.success) {
          setRelatedPosts(data.posts || []);
        }
      })
      .catch(() => {});

    try {
      const likedPosts = JSON.parse(localStorage.getItem('liked_posts') || '[]');
      setLiked(likedPosts.includes(slug));
    } catch {
      setLiked(false);
    }
  }, [slug]);

  useEffect(() => {
    const onScroll = () => {
      const doc = document.documentElement;
      const max = doc.scrollHeight - window.innerHeight;
      setProgress(max > 0 ? Math.min(1, Math.max(0, doc.scrollTop / max)) : 0);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [loading, post]);

  const readingMinutes = post?.content
    ? Math.max(1, Math.round(post.content.replace(/<[^>]+>/g, '').length / 400))
    : null;

  const handleLike = () => {
    if (!slug) return;
    try {
      const likedPosts = JSON.parse(localStorage.getItem('liked_posts') || '[]');
      if (liked) {
        const newLiked = likedPosts.filter((s: string) => s !== slug);
        localStorage.setItem('liked_posts', JSON.stringify(newLiked));
        setLikes((l) => Math.max(0, l - 1));
        setLiked(false);
      } else {
        likedPosts.push(slug);
        localStorage.setItem('liked_posts', JSON.stringify(likedPosts));
        setLikes((l) => l + 1);
        setLiked(true);
      }
    } catch {
      /* ignore */
    }
  };

  if (loading) {
    return (
      <div className="app-blog-container">
        <div className="app-blog-loading" role="status" aria-live="polite">
          <wa-spinner aria-label="加载中"></wa-spinner>
          <span className="cathi-body">正在读取文章…</span>
        </div>
      </div>
    );
  }

  if (!post) {
    return (
      <div className="app-blog-container">
        <div className="cathi-empty">
          <div className="cathi-empty__icon">
            <CathiIcon name="file-text" size="lg" />
          </div>
          <p className="cathi-empty__title cathi-title">文章不存在</p>
          <p className="cathi-empty__desc cathi-body">这篇档案可能已被移走，或链接有误。</p>
          <div className="cathi-empty__actions">
            <wa-button variant="brand" onClick={() => navigate('/blog/articles')}>
              返回文章档案
            </wa-button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="app-blog-container">
      <div className="app-blog-progress" aria-hidden="true">
        <span className="app-blog-progress-bar" style={{ transform: `scaleX(${progress})` }} />
      </div>
      <div className="app-blog-article-topline">
        <Link to="/blog/articles" className="app-blog-back cathi-label">
          <CathiIcon name="arrow-left" size="sm" />
          返回文章档案
        </Link>
        <span className="cathi-caption">ENTRY / {post.slug.toUpperCase()}</span>
      </div>

      <div className="app-blog-article-layout">
        <div className="app-blog-article-main">
          <header className="app-blog-article-head">
            {post.tags && post.tags.length > 0 && (
              <div className="app-blog-article-tags">
                {post.tags.map((tag) => (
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
            )}

            <h1 className="cathi-display app-blog-article-title">{post.title}</h1>

            {post.excerpt && <p className="cathi-body-lg app-blog-article-lead">{post.excerpt}</p>}

            <div className="app-blog-article-meta cathi-caption">
              {post.date && (
                <span className="app-blog-meta-item">
                  <CathiIcon name="calendar" size="xs" />
                  {formatDate(post.date)}
                </span>
              )}
              {post.author && (
                <span className="app-blog-meta-item">
                  <CathiIcon name="user" size="xs" />
                  {post.author}
                </span>
              )}
              {readingMinutes ? (
                <span className="app-blog-meta-item">
                  <CathiIcon name="clock" size="xs" />
                  {readingMinutes} 分钟阅读
                </span>
              ) : null}
              <span className="app-blog-meta-item">
                <CathiIcon name="eye" size="xs" />
                {views} 次阅读
              </span>
              <wa-button
                size="s"
                appearance={liked ? undefined : 'outlined'}
                variant={liked ? 'brand' : 'neutral'}
                onClick={handleLike}
                aria-label={liked ? `取消点赞，当前 ${likes} 赞` : `点赞，当前 ${likes} 赞`}
              >
                <CathiIcon name="heart" size="sm" />
                {likes} 点赞
              </wa-button>
            </div>
          </header>

          {post.cover && (
            <figure className="app-blog-article-cover">
              <img src={post.cover} alt={post.title} />
            </figure>
          )}

          <article
            ref={articleRef}
            className="app-blog-paper app-blog-prose cathi-body-lg"
            dangerouslySetInnerHTML={{ __html: post.content || '' }}
          />

          {relatedPosts.length > 0 && (
            <section className="app-blog-related" aria-labelledby="app-blog-related-title">
              <div className="app-blog-section-head">
                <div>
                  <p className="cathi-caption">RELATED / 延伸阅读</p>
                  <h2 id="app-blog-related-title" className="cathi-heading app-blog-section-title">
                    相关文章
                  </h2>
                </div>
              </div>
              <div className="app-blog-related-grid">
                {relatedPosts.map((item) => (
                  <Link
                    key={item.slug}
                    to={`/blog/article/${item.slug}`}
                    className="app-blog-related-link"
                  >
                    <div className="app-blog-related-card">
                      <wa-card>
                        <div className="app-blog-card-body">
                          <h3 className="cathi-title app-blog-related-title">{item.title}</h3>
                          {item.excerpt && (
                            <p className="cathi-body app-blog-card-excerpt">{item.excerpt}</p>
                          )}
                          <span className="cathi-caption app-blog-related-more">
                            阅读记录
                            <CathiIcon name="arrow-right" size="xs" />
                          </span>
                        </div>
                      </wa-card>
                    </div>
                  </Link>
                ))}
              </div>
            </section>
          )}

          <section className="app-blog-comments" aria-label="文章评论">
            <Comments postSlug={slug || ''} postTitle={post.title || ''} />
          </section>
        </div>

        {toc.length > 0 && (
          <aside className="app-blog-toc" aria-label="文章目录">
            <div className="app-blog-toc-inner">
              <p className="cathi-caption app-blog-toc-head">
                <CathiIcon name="list-checks" size="sm" />
                CONTENTS / 目录
              </p>
              <nav className="app-blog-toc-nav">
                {toc.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => scrollToHeading(item.id)}
                    className={`app-blog-toc-item cathi-body${item.level === 3 ? ' is-sub' : ''}`}
                  >
                    {item.text}
                  </button>
                ))}
              </nav>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}