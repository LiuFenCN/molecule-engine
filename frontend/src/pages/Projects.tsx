import { useEffect, useState, useMemo } from 'react';
import { Container } from '@/components/layout/Container';
import { SlideUp, StaggerChildren, StaggerItem } from '@/components/animations/PageTransition';
import { Card } from '@/components/ui/card';
import type { CollectionItem } from '@/types';
import { Flame, TrendingUp, Github, FileText } from 'lucide-react';

type HeatmapSource = 'site' | 'github';

function getLevelColor(count: number): string {
  if (count === 0) return 'var(--muted)';
  if (count <= 2) return 'rgba(34, 197, 94, 0.3)';
  if (count <= 4) return 'rgba(34, 197, 94, 0.5)';
  if (count <= 6) return 'rgba(34, 197, 94, 0.7)';
  return 'rgba(34, 197, 94, 1)';
}

function buildFullYearData(sparseData: { date: string; count: number }[]): { date: string; count: number }[] {
  const map = new Map(sparseData.map(d => [d.date, d.count]));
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
    } catch (e) {
      setError('网络错误');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetch('/api/heatmap/github-user')
      .then(res => res.json())
      .then(json => {
        if (json.success && json.username) {
          setGithubUser(json.username);
          setHasGithubConfig(true);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (source === 'site') {
      loadData('site', '');
    } else if (githubUser) {
      loadData('github', githubUser);
    }
  }, [source, githubUser]);

  const weeks: { date: string; count: number }[][] = useMemo(() => {
    const w: { date: string; count: number }[][] = [];
    for (let i = 0; i < data.length; i += 7) {
      w.push(data.slice(i, i + 7));
    }
    return w;
  }, [data]);
  
  const totalContributions = useMemo(() => 
    data.reduce((sum, d) => sum + d.count, 0),
  [data]);
  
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
    <Card className="p-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-4">
        <div className="flex items-center gap-2">
          <Flame className="w-5 h-5 text-orange-500" />
          <h3 className="font-semibold">贡献热力图</h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg overflow-hidden border">
            <button
              onClick={() => setSource('site')}
              className={`px-3 py-1.5 text-sm flex items-center gap-1.5 transition-colors ${
                source === 'site'
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted/50 hover:bg-muted'
              }`}
            >
              <FileText className="w-4 h-4" />
              本站
            </button>
            {hasGithubConfig && (
              <button
                onClick={() => setSource('github')}
                className={`px-3 py-1.5 text-sm flex items-center gap-1.5 transition-colors ${
                  source === 'github'
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted/50 hover:bg-muted'
                }`}
              >
                <Github className="w-4 h-4" />
                GitHub
              </button>
            )}
          </div>
          {source === 'github' && githubUser && (
            <span className="text-sm font-medium">{githubUser}</span>
          )}
          <span className="text-sm text-muted-foreground flex items-center gap-1">
            <TrendingUp className="w-4 h-4" />
            {totalContributions} 次贡献
          </span>
        </div>
      </div>
      
      {error && (
        <div className="mb-4 p-3 rounded-lg bg-destructive/10 text-destructive text-sm">
          {error}
        </div>
      )}
      
      {loading ? (
        <div className="py-12 text-center text-muted-foreground">加载中...</div>
      ) : (
        <>
          <div className="overflow-x-auto pb-2">
            <svg width={width} height={height} className="min-w-full">
              {monthLabels.map((label, i) => (
                <text
                  key={i}
                  x={labelWidth + label.weekIndex * (cellSize + gap)}
                  y={12}
                  fontSize="10"
                  fill="currentColor"
                  className="text-muted-foreground"
                >
                  {label.month}
                </text>
              ))}
              
              {weekDays.map((day, dayIndex) => (
                <text
                  key={day}
                  x={0}
                  y={labelHeight + dayIndex * (cellSize + gap) + cellSize - 2}
                  fontSize="9"
                  fill="currentColor"
                  className="text-muted-foreground"
                >
                  {dayIndex % 2 === 1 ? day : ''}
                </text>
              ))}
              
              {weeks.map((week, weekIndex) =>
                week.map((day, dayIndex) => (
                  <rect
                    key={`${weekIndex}-${dayIndex}`}
                    x={labelWidth + weekIndex * (cellSize + gap)}
                    y={labelHeight + dayIndex * (cellSize + gap)}
                    width={cellSize}
                    height={cellSize}
                    rx={2}
                    fill={getLevelColor(day.count)}
                  >
                    <title>{day.date}: {day.count} 次贡献</title>
                  </rect>
                ))
              )}
            </svg>
          </div>
          
          <div className="flex items-center justify-end gap-2 mt-3 text-xs text-muted-foreground">
            <span>少</span>
            {[0, 2, 4, 6, 8].map((level) => (
              <div
                key={level}
                className="w-3 h-3 rounded-sm"
                style={{ backgroundColor: getLevelColor(level) }}
              />
            ))}
            <span>多</span>
          </div>
        </>
      )}
    </Card>
  );
}

export default function Projects() {
  const [items, setItems] = useState<CollectionItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/projects')
      .then((res) => res.json())
      .then((data) => {
        setItems(data.items || (Array.isArray(data) ? data : []));
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  return (
    <Container>
      <SlideUp className="py-12">
        <h1 className="text-3xl font-bold">项目</h1>
        <p className="mt-2 text-muted-foreground">参与或完成的项目</p>
      </SlideUp>

      <SlideUp delay={0.1} className="mb-8">
        <ContributionHeatmap />
      </SlideUp>

      {loading ? (
        <div className="py-20 text-center text-muted-foreground">加载中...</div>
      ) : items.length === 0 ? (
        <div className="py-20 text-center text-muted-foreground">暂无项目</div>
      ) : (
        <StaggerChildren className="grid grid-cols-1 gap-6 pb-12 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => (
            <StaggerItem key={item.id}>
              <Card className="h-full overflow-hidden">
                {item.cover && (
                  <div className="aspect-video overflow-hidden">
                    <img
                      src={item.cover}
                      alt={item.title}
                      className="h-full w-full object-cover transition-transform hover:scale-105"
                    />
                  </div>
                )}
                <div className="p-5">
                  <h3 className="font-semibold text-lg line-clamp-1">
                    {item.url ? (
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="hover:text-primary transition-colors"
                      >
                        {item.title}
                      </a>
                    ) : (
                      item.title
                    )}
                  </h3>
                  <p className="mt-2 text-sm text-muted-foreground line-clamp-2">
                    {item.description}
                  </p>
                  {item.tags && item.tags.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1">
                      {item.tags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </Card>
            </StaggerItem>
          ))}
        </StaggerChildren>
      )}
    </Container>
  );
}
