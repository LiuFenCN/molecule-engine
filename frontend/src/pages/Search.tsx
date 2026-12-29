import { useState } from 'react';
import { Link } from 'react-router-dom';
import { BlogPageHead } from '@/components/blog/BlogPageHead';
import { CathiIcon } from '@/components/blog/CathiIcon';
import type { SearchResult } from '@/types';

export default function SearchPage() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);

  const handleInput = (event: React.FormEvent<HTMLElement>) => {
    const value = (event.target as HTMLInputElement | null)?.value ?? '';
    setQuery(value);
  };

  const handleSearch = async () => {
    const keyword = query.trim();
    if (!keyword || loading) return;
    setLoading(true);
    setSearched(true);
    try {
      const res = await fetch(`/api/search?q=${encodeURIComponent(keyword)}`);
      const data = await res.json();
      setResults(data.results || []);
    } catch {
      setResults([]);
    } finally {
      setLoading(false);
    }
  };

  const isExternal = (url: string) => /^https?:\/\//i.test(url);

  return (
    <div className="app-blog-container">
      <BlogPageHead
        kicker="SEARCH / 全站检索"
        title="搜索"
        description="搜索文章标题、摘要与正文内容。"
        aside={
          <form
            className="app-blog-search-form"
            role="search"
            onSubmit={(event) => {
              event.preventDefault();
              void handleSearch();
            }}
          >
            <wa-input
              label="搜索关键词"
              placeholder="输入关键词…"
              with-clear
              onInput={handleInput}
            ></wa-input>
            <wa-button variant="brand" onClick={() => void handleSearch()}>
              <CathiIcon name="search" size="sm" />
              搜索
            </wa-button>
          </form>
        }
      />

      {loading ? (
        <div className="app-blog-loading" role="status" aria-live="polite">
          <wa-spinner aria-label="搜索中"></wa-spinner>
          <span className="cathi-body">正在检索档案…</span>
        </div>
      ) : searched && results.length === 0 ? (
        <div className="cathi-empty">
          <div className="cathi-empty__icon">
            <CathiIcon name="search" size="lg" />
          </div>
          <p className="cathi-empty__title cathi-title">没有找到匹配的结果</p>
          <p className="cathi-empty__desc cathi-body">换一个关键词，或检查一下拼写。</p>
        </div>
      ) : results.length > 0 ? (
        <div className="app-blog-search-results">
          <p className="cathi-caption app-blog-search-count">
            找到 {results.length} 条与「{query.trim()}」相关的记录
          </p>
          {results.map((result, index) => {
            const body = (
              <>
                <div className="app-blog-result-main">
                  <h2 className="cathi-title app-blog-result-title">{result.title}</h2>
                  {result.excerpt ? (
                    <p className="cathi-body app-blog-result-excerpt">{result.excerpt}</p>
                  ) : null}
                </div>
                <div className="app-blog-result-tail">
                  {result.date ? (
                    <span className="cathi-caption app-blog-meta-item">
                      <CathiIcon name="calendar" size="xs" />
                      {result.date}
                    </span>
                  ) : null}
                  <CathiIcon name="arrow-up-right" size="sm" />
                </div>
              </>
            );
            const url = result.url || '/blog';
            return isExternal(url) ? (
              <a
                key={`${url}-${index}`}
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="app-blog-result-card"
              >
                {body}
              </a>
            ) : (
              <Link key={`${url}-${index}`} to={url} className="app-blog-result-card">
                {body}
              </Link>
            );
          })}
        </div>
      ) : (
        <div className="app-blog-search-hint">
          <CathiIcon name="search" size="lg" />
          <p className="cathi-body">输入关键词后按回车或点击「搜索」开始检索。</p>
        </div>
      )}
    </div>
  );
}