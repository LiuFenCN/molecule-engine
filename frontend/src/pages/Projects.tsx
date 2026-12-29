import { useEffect, useMemo, useState } from 'react';
import { BlogPageHead } from '@/components/blog/BlogPageHead';
import { CathiIcon } from '@/components/blog/CathiIcon';
import type { CollectionItem } from '@/types';

type HeatmapSource = 'site' | 'github';

function heatLevel(count: number): number {
  if (count === 0) return 0;
  if (count <= 2) return 1;
  if (count <= 4) return 2;
  if (count <= 6) return 3;
  return 4;
}

function buildFullYearData(sparseData: { date: string; count: number }[]): { date: string; count: number }[] {
  const map = new Map(sparseData.map((d) => [d.date, d.count]));
  const result: { date: string; count: number }[] = [];
  const today = new Date();
  const day = 24 * 60 * 60 * 1000;
  for (let i = 364; i >= 0; i--) {
    const d = new Date(today.getTime() - i * day);
    const dateStr = d.toISOString().split('T')[0];
    result.push({ date: dateStr, count: map.get(dateStr) || 0 });
  }
  return result;
}

function ContributionHeatmap() {
  const [source, setSource] = useState<HeatmapSource>('site');
  const [githubUser, setGithubUser] = useState('');
  const [data, setData] = useState<{ date: string; count: number }[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [hasGithubConfig, setHasGithubConfig] = useState(false);

  const loadData = async (src: HeatmapSource, user: string) => {
    setLoading(true);
    setError('');
    try {
      let url = '/api/heatmap/site';
      if (src === 'github') {
        if (!user.trim()) {
          setError('未配置 GitHub 用户名');
          setLoading(false);
          return;
        }
        url = `/api/heatmap/github?username=${encodeURIComponent(user.trim())}`;
      }
      const res = await fetch(url);
      const json = await res.json();
      if (json.success) {
        const fullData = buildFullYearData(json.data || []);
        setData(fullData);
      } else {
        setError(json.error || '加载失败');
      }
    } catch {
      setError('网络错误');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetch('/api/heatmap/github-user')
      .then((res) => res.json())
      .then((json) => {
        if (json.success && json.username) {
          setGithubUser(json.username);
          setHasGithubConfig(true);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (source === 'site') {
      void loadData('site', '');
    } else if (githubUser) {
      void loadData('github', githubUser);
    }
  }, [source, githubUser]);

  const weeks: { date: string; count: number }[][] = useMemo(() => {
    const w: { date: string; count: number }[][] = [];
    for (let i = 0; i < data.length; i += 7) {
      w.push(data.slice(i, i + 7));
    }
    return w;
  }, [data]);

  const totalContributions = useMemo(() => data.reduce((sum, d) => sum + d.count, 0), [data]);

  const months = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'];
  const weekDays = ['日', '一', '二', '三', '四', '五', '六'];

  const monthLabels = useMemo(() => {
    const labels: { month: string; weekIndex: number }[] = [];
    let lastMonth = -1;
    weeks.forEach((week, weekIndex) => {
      const firstDay = week[0];
      if (firstDay) {
        const month = new Date(firstDay.date).getMonth();
        if (month !== lastMonth) {
          labels.push({ month: months[month], weekIndex });
          lastMonth = month;
        }
      }
    });
    return labels;
  }, [weeks]);

  const cellSize = 12;
  const gap = 3;
  const labelHeight = 20;
  const labelWidth = 30;
  const width = weeks.length * (cellSize + gap) + labelWidth;
  const height = 7 * (cellSize + gap) + labelHeight;

  return (
    <section className="app-blog-heatmap-panel" aria-labelledby="app-blog-heatmap-title">
      <div className="app-blog-heatmap-head">
        <div className="app-blog-heatmap-title-wrap">
          <p className="cathi-caption app-blog-kicker">
            <span className="app-blog-signal" aria-hidden="true" />
            ACTIVITY / 贡献热力图
          </p>
          <h2 id="app-blog-heatmap-title" className="cathi-title">
            {totalContributions} 次贡献
          </h2>
        </div>
        <div className="app-blog-heatmap-controls">
          <div className="app-blog-gallery-sort" role="group" aria-label="热力图数据来源">
            <wa-button
              size="s"
              variant={source === 'site' ? 'brand' : 'neutral'}
              appearance={source === 'site' ? 'accent' : 'outlined'}
              onClick={() => setSource('site')}
            >
              <CathiIcon name="file-text" size="xs" />
              本站
            </wa-button>
            {hasGithubConfig ? (
              <wa-button
                size="s"
                variant={source === 'github' ? 'brand' : 'neutral'}
                appearance={source === 'github' ? 'accent' : 'outlined'}
                onClick={() => setSource('github')}
              >
                <CathiIcon name="globe" size="xs" />
                GitHub
              </wa-button>
            ) : null}
          </div>
          {source === 'github' && githubUser ? (
            <span className="cathi-caption app-blog-heatmap-user">{githubUser}</span>
          ) : null}
        </div>
      </div>

      {error ? (
        <wa-callout variant="danger" className="app-blog-heatmap-error">
          {error}
        </wa-callout>
      ) : null}

      {loading ? (
        <div className="app-blog-loading" role="status" aria-live="polite">
          <wa-spinner aria-label="加载中"></wa-spinner>
          <span className="cathi-body">正在统计贡献…</span>
        </div>
      ) : (
        <>
          <div className="app-blog-heatmap-scroll">
            <svg width={width} height={height} className="app-blog-heatmap-svg" role="img" aria-label="过去一年贡献热力图">
              {monthLabels.map((label, i) => (
                <text
                  key={`${label.month}-${i}`}
                  x={labelWidth + label.weekIndex * (cellSize + gap)}
                  y={12}
                  className="app-blog-heatmap-month"
                >
                  {label.month}
                </text>
              ))}
              {weekDays.map((day, dayIndex) => (
                <text
                  key={day}
                  x={0}
                  y={labelHeight + dayIndex * (cellSize + gap) + cellSize - 2}
                  className="app-blog-heatmap-day"
                >
                  {dayIndex % 2 === 1 ? day : ''}
                </text>
              ))}
              {weeks.map((week, weekIndex) =>
                week.map((day, dayIndex) => (
                  <rect
                    key={`${weekIndex}-${dayIndex}`}
                    className="app-blog-heat-cell"
                    data-level={heatLevel(day.count)}
                    x={labelWidth + weekIndex * (cellSize + gap)}
                    y={labelHeight + dayIndex * (cellSize + gap)}
                    width={cellSize}
                    height={cellSize}
                  >
                    <title>{day.date}: {day.count} 次贡献</title>
                  </rect>
                ))
              )}
            </svg>
          </div>
          <div className="app-blog-heatmap-legend cathi-caption" aria-hidden="true">
            <span>少</span>
            {[0, 1, 2, 3, 4].map((level) => (
              <span key={level} className="app-blog-heat-cell-swatch" data-level={level} />
            ))}
            <span>多</span>
          </div>
        </>
      )}
    </section>
  );
}

export default function Projects() {
  const [items, setItems] = useState<CollectionItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    fetch('/api/projects')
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
  }, []);

  return (
    <div className="app-blog-container">
      <BlogPageHead
        kicker="COLLECTION / PROJECTS"
        title="项目"
        description={loading ? '正在读取项目档案…' : `参与或完成的项目，共 ${items.length} 个`}
      />

      <ContributionHeatmap />

      {loading ? (
        <div className="app-blog-loading" role="status" aria-live="polite">
          <wa-spinner aria-label="加载中"></wa-spinner>
          <span className="cathi-body">正在读取项目档案…</span>
        </div>
      ) : items.length === 0 ? (
        <div className="cathi-empty">
          <div className="cathi-empty__icon">
            <CathiIcon name="folder" size="lg" />
          </div>
          <p className="cathi-empty__title cathi-title">暂无项目</p>
          <p className="cathi-empty__desc cathi-body">还没有公开的项目记录。</p>
        </div>
      ) : (
        <div className="app-blog-collection-grid app-blog-project-grid">
          {items.map((item) => {
            const external = !!item.url && /^https?:\/\//i.test(item.url);
            const plateCode =
              item.title.replace(/[^a-z0-9\u4e00-\u9fa5]/gi, '').slice(0, 2).toUpperCase() || 'PR';
            return (
              <article className="app-blog-collection-card" key={item.id || item.title}>
                <div className="app-blog-card-media app-blog-collection-media">
                  <div className="app-blog-plate-inner">
                    <span className="app-blog-plate-kicker cathi-caption">
                      PROJECT
                      <CathiIcon name="folder" size="xs" />
                    </span>
                    <span className="app-blog-plate-code" aria-hidden="true">
                      {plateCode}
                    </span>
                    <span className="app-blog-plate-slug cathi-caption">
                      {item.id || 'PROJECT'}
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