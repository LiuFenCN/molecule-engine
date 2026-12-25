import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useThemeColors } from '@/hooks/useTheme';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';

interface Post {
  slug: string;
  title: string;
  date: string;
  excerpt?: string;
  tags?: string[];
}

export default function Timeline() {
  const tc = useThemeColors();
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/posts')
      .then(r => r.json())
      .then(data => {
        setPosts(data.posts || []);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  // Group posts by year-month
  const grouped = posts.reduce((acc, post) => {
    const date = new Date(post.date);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    if (!acc[key]) acc[key] = [];
    acc[key].push(post);
    return acc;
  }, {} as Record<string, Post[]>);

  // Sort keys in descending order
  const sortedKeys = Object.keys(grouped).sort().reverse();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ background: tc.isDark ? '#0a0a0f' : '#f5f5f5' }}>
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  return (
    <div className="min-h-screen py-12 px-4" style={{ background: tc.isDark ? '#0a0a0f' : '#f5f5f5' }}>
      <div className="max-w-3xl mx-auto">
        <h1 className="text-3xl font-bold mb-8" style={{ color: tc.textPrimary }}>时间线</h1>

        {sortedKeys.length === 0 ? (
          <p className="text-center py-12" style={{ color: tc.textMuted }}>暂无文章</p>
        ) : (
          <div className="relative">
            {/* Timeline line */}
            <div className="absolute left-4 top-0 bottom-0 w-0.5" style={{ background: tc.glassBorder }} />

            {sortedKeys.map(yearMonth => (
              <div key={yearMonth} className="mb-8">
                <div className="flex items-center gap-3 mb-4">
                  <div className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold text-white z-10"
                    style={{ background: tc.accent }}>
                    {yearMonth.split('-')[1]}
                  </div>
                  <h2 className="text-lg font-semibold" style={{ color: tc.textPrimary }}>
                    {yearMonth.split('-')[0]}年{parseInt(yearMonth.split('-')[1])}月
                  </h2>
                </div>

                <div className="ml-12 space-y-4">
                  {grouped[yearMonth].map(post => (
                    <Link
                      key={post.slug}
                      to={`/blog/article/${post.slug}`}
                      className="block p-4 rounded-xl transition-all hover:scale-[1.02]"
                      style={{
                        background: tc.glassBg,
                        border: `1px solid ${tc.glassBorder}`,
                      }}
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex-1 min-w-0">
                          <h3 className="font-medium truncate" style={{ color: tc.textPrimary }}>{post.title}</h3>
                          {post.excerpt && (
                            <p className="text-sm mt-1 line-clamp-2" style={{ color: tc.textSecondary }}>
                              {post.excerpt}
                            </p>
                          )}
                        </div>
                        <time className="text-xs whitespace-nowrap" style={{ color: tc.textMuted }}>
                          {new Date(post.date).toLocaleDateString('zh-CN')}
                        </time>
                      </div>
                      {post.tags && post.tags.length > 0 && (
                        <div className="flex gap-2 mt-2">
                          {post.tags.slice(0, 3).map(tag => (
                            <span key={tag} className="text-[10px] px-2 py-0.5 rounded"
                              style={{ background: tc.glassHeader, color: tc.textMuted }}>
                              {tag}
                            </span>
                          ))}
                        </div>
                      )}
                    </Link>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
