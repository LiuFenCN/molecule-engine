import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { PostGrid } from '@/components/public/PostGrid';
import { CathiIcon } from '@/components/blog/CathiIcon';
import { BlogPageHead } from '@/components/blog/BlogPageHead';
import type { Post, Tag } from '@/types';

export default function Tags() {
  const { tag } = useParams();
  const [tags, setTags] = useState<Tag[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);

    const url = tag ? '/api/posts?page=1&page_size=100' : '/api/tags/list/';
    fetch(url)
      .then((res) => res.json())
      .then((data) => {
        if (!alive) return;
        if (tag) {
          const allPosts: Post[] = data.posts || data.items || (Array.isArray(data) ? data : []);
          setPosts(allPosts.filter((post) => (post.tags || []).includes(tag)));
        } else {
          setTags(data.tags || []);
        }
        setLoading(false);
      })
      .catch(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [tag]);

  if (tag) {
    return (
      <div className="app-blog-container">
        <div className="app-blog-back-row">
          <Link to="/blog/tags" className="app-blog-back cathi-label">
            <CathiIcon name="arrow-left" size="sm" />
            返回所有标签
          </Link>
        </div>
        <BlogPageHead
          kicker={`TAG / #${tag}`}
          title={`#${tag}`}
          description={loading ? '正在读取档案…' : `共 ${posts.length} 篇相关文章`}
        />

        {loading ? (
          <div className="app-blog-loading" role="status" aria-live="polite">
            <wa-spinner aria-label="加载中"></wa-spinner>
            <span className="cathi-body">正在读取档案…</span>
          </div>
        ) : posts.length === 0 ? (
          <div className="cathi-empty">
            <div className="cathi-empty__icon">
              <CathiIcon name="tag" size="lg" />
            </div>
            <p className="cathi-empty__title cathi-title">暂无相关文章</p>
            <p className="cathi-empty__desc cathi-body">这个标签下还没有记录，换一个标签看看。</p>
          </div>
        ) : (
          <div className="app-blog-posts-grid app-blog-tag-posts">
            {posts.map((post) => (
              <PostGrid key={post.slug} post={post} />
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="app-blog-container">
      <BlogPageHead
        kicker="TAG INDEX / 标签索引"
        title="标签"
        description={loading ? '正在读取标签…' : `浏览所有文章标签，共 ${tags.length} 个`}
      />

      {loading ? (
        <div className="app-blog-loading" role="status" aria-live="polite">
          <wa-spinner aria-label="加载中"></wa-spinner>
          <span className="cathi-body">正在读取标签…</span>
        </div>
      ) : tags.length === 0 ? (
        <div className="cathi-empty">
          <div className="cathi-empty__icon">
            <CathiIcon name="tag" size="lg" />
          </div>
          <p className="cathi-empty__title cathi-title">暂无标签</p>
          <p className="cathi-empty__desc cathi-body">给文章加上标签后，这里会自动生成索引。</p>
        </div>
      ) : (
        <div className="app-blog-tag-grid">
          {tags.map((item, index) => (
            <Link
              key={item.name}
              to={`/blog/tags/${encodeURIComponent(item.name)}`}
              className="app-blog-tag-card"
            >
              <span className="app-blog-tag-card-index cathi-caption" aria-hidden="true">
                {String(index + 1).padStart(2, '0')}
              </span>
              <span className="app-blog-tag-card-name">#{item.name}</span>
              <span className="app-blog-tag-card-count cathi-caption">{item.count} 篇</span>
              <CathiIcon name="arrow-up-right" size="sm" />
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}