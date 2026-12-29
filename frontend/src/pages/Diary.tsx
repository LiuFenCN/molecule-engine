import { useEffect, useState } from 'react';
import { BlogPageHead } from '@/components/blog/BlogPageHead';
import { CathiIcon } from '@/components/blog/CathiIcon';
import { formatDate } from '@/lib/utils';
import type { DiaryEntry } from '@/types';

export default function Diary() {
  const [entries, setEntries] = useState<DiaryEntry[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    fetch('/api/diary')
      .then((res) => res.json())
      .then((data) => {
        if (!alive) return;
        setEntries(data.entries || []);
        setLoading(false);
      })
      .catch(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="app-blog-container">
      <BlogPageHead
        kicker="DIARY / 日常记录"
        title="日记"
        description={loading ? '正在翻阅手记…' : `记录生活的点滴，共 ${entries.length} 则`}
      />

      {loading ? (
        <div className="app-blog-loading" role="status" aria-live="polite">
          <wa-spinner aria-label="加载中"></wa-spinner>
          <span className="cathi-body">正在翻阅手记…</span>
        </div>
      ) : entries.length === 0 ? (
        <div className="cathi-empty">
          <div className="cathi-empty__icon">
            <CathiIcon name="book-open" size="lg" />
          </div>
          <p className="cathi-empty__title cathi-title">暂无日记</p>
          <p className="cathi-empty__desc cathi-body">还没有写下今天的记录。</p>
        </div>
      ) : (
        <div className="app-blog-diary-list">
          {entries.map((entry) => (
            <article className="app-blog-diary-entry" key={entry.id}>
              <div className="app-blog-diary-rail">
                <time className="app-blog-diary-date cathi-caption" dateTime={entry.date}>
                  <CathiIcon name="calendar" size="xs" />
                  {formatDate(entry.date)}
                </time>
                {entry.mood ? (
                  <wa-tag size="s" appearance="outlined">
                    {entry.mood}
                  </wa-tag>
                ) : null}
              </div>
              <div className="app-blog-diary-card">
                <h2 className="cathi-title app-blog-diary-title">
                  {entry.title || formatDate(entry.date)}
                </h2>
                {entry.content ? (
                  <p className="cathi-body app-blog-diary-content">{entry.content}</p>
                ) : null}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
