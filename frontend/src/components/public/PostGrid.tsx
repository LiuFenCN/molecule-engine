import { Link } from 'react-router-dom';
import { formatDate } from '@/lib/utils';
import { CathiIcon } from '@/components/blog/CathiIcon';

interface PostGridProps {
  post: {
    title: string;
    excerpt?: string;
    date?: string;
    slug: string;
    url?: string;
    tags?: string[];
    author?: string;
    views?: number;
    cover?: string;
  };
}

export function PostGrid({ post }: PostGridProps) {
  const href = post.url || `/blog/article/${post.slug}/`;
  const plateCode =
    post.slug.replace(/[^a-z0-9]/gi, '').slice(0, 2).toUpperCase() || 'AR';
  const year = post.date ? formatDate(post.date).slice(0, 4) : 'ARCHIVE';
  return (
    <div className="app-blog-post-card">
      <wa-card>
      <div
        slot="media"
        className={`app-blog-card-media${post.cover ? '' : ' app-blog-card-plate'}`}
        aria-hidden="true"
      >
        {post.cover ? (
          <img
            src={post.cover}
            alt=""
            loading="lazy"
            onError={(e) => {
              e.currentTarget.style.visibility = 'hidden';
            }}
          />
        ) : (
          <span className="app-blog-plate-inner">
            <span className="app-blog-plate-kicker cathi-caption">
              ARCHIVE PLATE / {year}
              <CathiIcon name="file-text" size="xs" />
            </span>
            <span className="app-blog-plate-code" aria-hidden="true">
              {plateCode}
            </span>
            <span className="app-blog-plate-slug cathi-caption">
              {post.slug.toUpperCase()}
            </span>
          </span>
        )}
      </div>
      <div className="app-blog-card-body">
        <div className="app-blog-card-meta cathi-caption">
          {post.date && (
            <span className="app-blog-meta-item">
              <CathiIcon name="calendar" size="xs" />
              {formatDate(post.date)}
            </span>
          )}
          {post.author && <span className="app-blog-meta-item">{post.author}</span>}
          <span className="app-blog-meta-sep" aria-hidden="true">/</span>
          <span className="app-blog-meta-item">{post.slug.toUpperCase()}</span>
        </div>

        <Link to={href} className="app-blog-card-title-link">
          <h3 className="cathi-title app-blog-card-title">{post.title}</h3>
        </Link>

        {post.excerpt && <p className="cathi-body app-blog-card-excerpt">{post.excerpt}</p>}

        <div className="app-blog-card-footer">
          <div className="app-blog-card-tags">
            {(post.tags || []).slice(0, 3).map((tag) => (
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
          <div className="app-blog-card-tail cathi-caption">
            {post.views !== undefined && (
              <span className="app-blog-meta-item">
                <CathiIcon name="eye" size="xs" />
                {post.views}
              </span>
            )}
            <span className="app-blog-card-arrow" aria-hidden="true">
              <CathiIcon name="arrow-up-right" size="sm" />
            </span>
          </div>
        </div>
      </div>
      </wa-card>
    </div>
  );
}