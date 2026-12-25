import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Container } from '@/components/layout/Container';
import { SlideUp, StaggerChildren, StaggerItem } from '@/components/animations/PageTransition';
import { formatDate } from '@/lib/utils';
import type { Post } from '@/types';

export default function Archive() {
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/posts')
      .then((res) => res.json())
      .then((data) => {
        setPosts(data.posts || data.items || data || []);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  const grouped = posts.reduce<Record<string, Post[]>>((acc, post) => {
    const year = post.date ? new Date(post.date).getFullYear().toString() : '未知';
    if (!acc[year]) acc[year] = [];
    acc[year].push(post);
    return acc;
  }, {});

  return (
    <Container>
      <SlideUp className="py-12">
        <h1 className="text-3xl font-bold">归档</h1>
        <p className="mt-2 text-muted-foreground">按时间浏览所有文章</p>
      </SlideUp>

      {loading ? (
        <div className="py-20 text-center text-muted-foreground">加载中...</div>
      ) : (
        <StaggerChildren className="space-y-8 pb-12">
          {Object.entries(grouped)
            .sort(([a], [b]) => b.localeCompare(a))
            .map(([year, yearPosts]) => (
              <StaggerItem key={year}>
                <h2 className="text-2xl font-bold mb-4">{year}</h2>
                <div className="space-y-2">
                  {yearPosts.map((post) => (
                    <Link
                      key={post.slug}
                      to={`/blog/article/${post.slug}/`}
                      className="flex items-center justify-between rounded-lg border p-3 hover:bg-muted transition-colors"
                    >
                      <span className="font-medium">{post.title}</span>
                      <span className="text-sm text-muted-foreground">
                        {formatDate(post.date)}
                      </span>
                    </Link>
                  ))}
                </div>
              </StaggerItem>
            ))}
        </StaggerChildren>
      )}
    </Container>
  );
}
