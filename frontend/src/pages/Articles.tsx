import { useEffect, useMemo, useState } from 'react';
import { PostGrid } from '@/components/public/PostGrid';
import { CathiIcon } from '@/components/blog/CathiIcon';
import { BlogPageHead } from '@/components/blog/BlogPageHead';
import type { Post } from '@/types';

const PAGE_SIZE = 6;

export default function Articles() {
  const [allPosts, setAllPosts] = useState<Post[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);

  useEffect(() => {
    setLoading(true);
    fetch('/api/posts?page=1&page_size=100')
      .then((res) => res.json())
      .then((data) => {
        setAllPosts(data.posts || []);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  const filtered = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    if (!keyword) return allPosts;
    return allPosts.filter(
      (post) =>
        post.title.toLowerCase().includes(keyword) ||
        post.excerpt?.toLowerCase().includes(keyword) ||
        post.tags?.some((tag) => tag.toLowerCase().includes(keyword))
    );
  }, [allPosts, search]);

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const posts = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const handleInput = (event: React.FormEvent<HTMLElement>) => {
    const value = (event.target as HTMLInputElement | null)?.value ?? '';
    setSearch(value);
    setPage(1);
  };

  return (
    <div className="app-blog-container">
      <BlogPageHead
        kicker="ARCHIVE / 02 · ALL ENTRIES"
        title="文章档案"
        description={`所有文章与笔记，共 ${loading ? '—' : total} 篇。`}
        aside={
          <div className="app-blog-search-field">
            <wa-input
              id="app-blog-search"
              label="搜索文章"
              placeholder="搜索标题、摘要或标签…"
              with-clear
              onInput={handleInput}
            ></wa-input>
          </div>
        }
      />

      {loading ? (
        <div className="app-blog-loading" role="status" aria-live="polite">
          <wa-spinner aria-label="加载中"></wa-spinner>
          <span className="cathi-body">正在读取档案…</span>
        </div>
      ) : posts.length === 0 ? (
        <div className="cathi-empty">
          <div className="cathi-empty__icon">
            <CathiIcon name="file-text" size="lg" />
          </div>
          <p className="cathi-empty__title cathi-title">
            {search ? '没有找到匹配的文章' : '暂无文章'}
          </p>
          <p className="cathi-empty__desc cathi-body">
            {search ? '换一个关键词，或清空搜索条件再试。' : '档案柜还是空的，写下第一篇记录吧。'}
          </p>
        </div>
      ) : (
        <>
          <div className="app-blog-posts-grid">
            {posts.map((post) => (
              <PostGrid key={post.slug} post={post} />
            ))}
          </div>

          <nav className="app-blog-pagination" aria-label="文章分页">
            <wa-button
              appearance="outlined"
              size="s"
              aria-label="上一页"
              disabled={safePage <= 1 ? '' : undefined}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              <CathiIcon name="chevron-left" size="sm" />
              上一页
            </wa-button>
            <span className="cathi-caption app-blog-pagination-status">
              PAGE {String(safePage).padStart(2, '0')} / {String(totalPages).padStart(2, '0')} · 共 {total} 篇
            </span>
            <wa-button
              appearance="outlined"
              size="s"
              aria-label="下一页"
              disabled={safePage >= totalPages ? '' : undefined}
              onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
            >
              下一页
              <CathiIcon name="chevron-right" size="sm" />
            </wa-button>
          </nav>
        </>
      )}
    </div>
  );
}