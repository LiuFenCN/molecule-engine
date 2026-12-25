import { useState, useEffect } from 'react';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { Tag, ArrowLeft } from 'lucide-react';
import { Container } from '@/components/layout/Container';

export default function Tags() {
  const { tag } = useParams();
  const navigate = useNavigate();
  const [tags, setTags] = useState<{ name: string; count: number }[]>([]);
  const [posts, setPosts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (tag) {
      fetch('/api/posts')
        .then((res) => res.json())
        .then((data) => {
          const allPosts = data.posts || data.items || data || [];
          const filtered = allPosts.filter((p: any) =>
            (p.tags || []).includes(tag)
          );
          setPosts(filtered);
          setLoading(false);
        })
        .catch(() => setLoading(false));
    } else {
      fetch('/api/tags/list/')
        .then((res) => res.json())
        .then((data) => {
          setTags(data.tags || []);
          setLoading(false);
        })
        .catch(() => setLoading(false));
    }
  }, [tag]);

  if (tag) {
    return (
      <Container>
        <div className="mx-auto max-w-4xl px-4 py-12">
          <button
            onClick={() => navigate('/blog/tags')}
            className="mb-6 flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
          >
            <ArrowLeft className="h-4 w-4" />
            返回所有标签
          </button>
          <div className="mb-8">
            <div className="flex items-center gap-3 mb-2">
              <Tag className="h-8 w-8 text-primary" />
              <h1 className="text-3xl font-bold">#{tag}</h1>
            </div>
            <p className="text-muted-foreground">
              共 {posts.length} 篇相关文章
            </p>
          </div>
          {loading ? (
            <div className="text-center py-12 text-muted-foreground">加载中...</div>
          ) : posts.length === 0 ? (
            <div className="text-center py-12 text-muted-foreground">暂无相关文章</div>
          ) : (
            <div className="space-y-4">
              {posts.map((post: any) => (
                <Link
                  key={post.slug}
                  to={post.url || `/blog/article/${post.slug}`}
                  className="block rounded-lg border p-4 hover:bg-muted/50 transition-colors"
                >
                  <h3 className="font-semibold mb-1">{post.title}</h3>
                  <p className="text-sm text-muted-foreground line-clamp-2 mb-2">
                    {post.excerpt}
                  </p>
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span>{post.date}</span>
                    {post.tags?.length > 0 && (
                      <div className="flex gap-1">
                        {post.tags.slice(0, 3).map((t: string) => (
                          <span
                            key={t}
                            className="px-2 py-0.5 rounded-full bg-primary/10 text-primary text-xs"
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      </Container>
    );
  }

  return (
    <Container>
      <div className="mx-auto max-w-4xl px-4 py-12">
        <div className="mb-8">
          <h1 className="text-3xl font-bold mb-2">标签</h1>
          <p className="text-muted-foreground">
            浏览所有文章标签，共 {tags.length} 个
          </p>
        </div>
        {loading ? (
          <div className="text-center py-12 text-muted-foreground">加载中...</div>
        ) : tags.length === 0 ? (
          <div className="text-center py-12 text-muted-foreground">暂无标签</div>
        ) : (
          <div className="flex flex-wrap gap-3">
            {tags.map((t) => (
              <Link
                key={t.name}
                to={`/blog/tags/${encodeURIComponent(t.name)}`}
                className="flex items-center gap-2 px-4 py-2 rounded-full border hover:bg-primary hover:text-primary-foreground hover:border-primary transition-colors"
              >
                <Tag className="h-4 w-4" />
                <span>{t.name}</span>
                <span className="text-xs bg-muted px-2 py-0.5 rounded-full">
                  {t.count}
                </span>
              </Link>
            ))}
          </div>
        )}
      </div>
    </Container>
  );
}
