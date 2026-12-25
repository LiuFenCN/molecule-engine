import { useEffect, useState } from 'react';
import { Container } from '@/components/layout/Container';
import { SlideUp, StaggerChildren, StaggerItem } from '@/components/animations/PageTransition';
import { PostGrid } from '@/components/public/PostGrid';
import type { Post } from '@/types';

export default function Home() {
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/posts')
      .then((res) => res.json())
      .then((data) => {
        setPosts(data.posts || []);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  return (
    <Container>
      <SlideUp className="py-12">
        <h1 className="text-3xl font-bold">欢迎来到 YinQin Blog</h1>
        <p className="mt-2 text-muted-foreground">记录生活，探索技术</p>
      </SlideUp>

      {loading ? (
        <div className="py-20 text-center text-muted-foreground">加载中...</div>
      ) : posts.length === 0 ? (
        <div className="py-20 text-center text-muted-foreground">暂无文章</div>
      ) : (
        <StaggerChildren className="grid grid-cols-1 gap-6 pb-12 md:grid-cols-2 lg:grid-cols-3">
          {posts.map((post) => (
            <StaggerItem key={post.slug}>
              <PostGrid post={post} />
            </StaggerItem>
          ))}
        </StaggerChildren>
      )}
    </Container>
  );
}
