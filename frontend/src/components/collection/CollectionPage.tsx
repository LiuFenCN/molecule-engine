import { useEffect, useState } from 'react';
import { BlogPageHead } from '@/components/blog/BlogPageHead';
import { CathiIcon } from '@/components/blog/CathiIcon';
import type { CollectionItem } from '@/types';

type CollectionType = 'movies' | 'games' | 'projects' | 'links' | 'products';

const PAGE_CONFIG: Record<
  CollectionType,
  { title: string; description: string; kicker: string; emptyTitle: string; emptyDesc: string; icon: string; unit: string }
> = {
  movies: {
    title: '电影',
    description: '我喜欢的电影收藏',
    kicker: 'COLLECTION / MOVIES',
    emptyTitle: '暂无电影',
    emptyDesc: '还没有收录看过的电影。',
    icon: 'image',
    unit: '部',
  },
  games: {
    title: '游戏',
    description: '我的游戏收藏与游玩记录',
    kicker: 'COLLECTION / GAMES',
    emptyTitle: '暂无游戏',
    emptyDesc: '还没有收录玩过的游戏。',
    icon: 'sparkles',
    unit: '款',
  },
  projects: {
    title: '项目',
    description: '参与或完成的项目',
    kicker: 'COLLECTION / PROJECTS',
    emptyTitle: '暂无项目',
    emptyDesc: '还没有公开的项目记录。',
    icon: 'folder',
    unit: '个',
  },
  links: {
    title: '链接',
    description: '推荐的网站和资源',
    kicker: 'COLLECTION / LINKS',
    emptyTitle: '暂无链接',
    emptyDesc: '还没有收录友链或资源。',
    icon: 'link',
    unit: '条',
  },
  products: {
    title: '周边',
    description: '推荐的产品和好物',
    kicker: 'COLLECTION / PRODUCTS',
    emptyTitle: '暂无周边',
    emptyDesc: '还没有收录推荐的好物。',
    icon: 'credit-card',
    unit: '件',
  },
};

export function CollectionPage({ type }: { type: CollectionType }) {
  const [items, setItems] = useState<CollectionItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    fetch(`/api/${type}`)
      .then((res) => res.json())
      .then((data) => {
        if (!alive) return;
        setItems(data.items || (Array.isArray(data) ? data : []));
        setLoading(false);
      })
      .catch(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [type]);

  const config = PAGE_CONFIG[type];

  return (
    <div className="app-blog-container">
      <BlogPageHead
        kicker={config.kicker}
        title={config.title}
        description={loading ? '正在读取收藏…' : `${config.description}，共 ${items.length} ${config.unit}`}
      />

      {loading ? (
        <div className="app-blog-loading" role="status" aria-live="polite">
          <wa-spinner aria-label="加载中"></wa-spinner>
          <span className="cathi-body">正在读取收藏…</span>
        </div>
      ) : items.length === 0 ? (
        <div className="cathi-empty">
          <div className="cathi-empty__icon">
            <CathiIcon name={config.icon} size="lg" />
          </div>
          <p className="cathi-empty__title cathi-title">{config.emptyTitle}</p>
          <p className="cathi-empty__desc cathi-body">{config.emptyDesc}</p>
        </div>
      ) : (
        <div className="app-blog-collection-grid">
          {items.map((item) => {
            const external = !!item.url && /^https?:\/\//i.test(item.url);
            const plateCode =
              item.title.replace(/[^a-z0-9\u4e00-\u9fa5]/gi, '').slice(0, 2).toUpperCase() || 'AR';
            return (
              <article className="app-blog-collection-card" key={item.id || item.title}>
                <div className="app-blog-card-media app-blog-collection-media">
                  <div className="app-blog-plate-inner">
                    <span className="app-blog-plate-kicker cathi-caption">
                      {item.category || config.kicker.split(' / ')[1] || config.title}
                      <CathiIcon name={config.icon} size="xs" />
                    </span>
                    <span className="app-blog-plate-code" aria-hidden="true">
                      {plateCode}
                    </span>
                    <span className="app-blog-plate-slug cathi-caption">
                      {item.id || type.toUpperCase()}
                    </span>
                  </div>
                  {item.cover ? (
                    <img
                      src={item.cover}
                      alt=""
                      loading="lazy"
                      onError={(e) => {
                        e.currentTarget.style.visibility = 'hidden';
                      }}
                    />
                  ) : null}
                </div>

                <div className="app-blog-collection-body">
                  <div className="app-blog-card-meta cathi-caption">
                    <span className="app-blog-meta-item">{item.category || config.title}</span>
                    {item.created_at ? (
                      <>
                        <span className="app-blog-meta-sep" aria-hidden="true">/</span>
                        <span className="app-blog-meta-item">
                          {new Date(item.created_at * 1000).getFullYear()}
                        </span>
                      </>
                    ) : null}
                  </div>

                  <h2 className="cathi-title app-blog-collection-title">
                    {item.url ? (
                      external ? (
                        <a href={item.url} target="_blank" rel="noopener noreferrer">
                          {item.title}
                          <CathiIcon name="external-link" size="sm" />
                        </a>
                      ) : (
                        <a href={item.url}>
                          {item.title}
                          <CathiIcon name="arrow-up-right" size="sm" />
                        </a>
                      )
                    ) : (
                      item.title
                    )}
                  </h2>

                  {item.description ? (
                    <p className="cathi-body app-blog-collection-desc">{item.description}</p>
                  ) : null}

                  {typeof item.rating === 'number' && item.rating > 0 ? (
                    <div
                      className="app-blog-rating cathi-caption"
                      aria-label={`评分 ${item.rating.toFixed(1)} / 5`}
                    >
                      <span className="app-blog-rating-stars" aria-hidden="true">
                        {Array.from({ length: 5 }).map((_, index) => (
                          <CathiIcon
                            key={index}
                            name="star"
                            size="xs"
                            className={index < Math.round(item.rating || 0) ? 'is-on' : ''}
                          />
                        ))}
                      </span>
                      <span>{item.rating.toFixed(1)}</span>
                    </div>
                  ) : null}

                  {item.tags && item.tags.length > 0 ? (
                    <div className="app-blog-card-tags app-blog-collection-tags">
                      {item.tags.map((tag) => (
                        <wa-tag key={tag} size="s" appearance="outlined">
                          {tag}
                        </wa-tag>
                      ))}
                    </div>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}