import { useEffect, useState } from 'react';
import { Container } from '@/components/layout/Container';
import { SlideUp, StaggerChildren, StaggerItem } from '@/components/animations/PageTransition';
import { PostGrid } from '@/components/public/PostGrid';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Search, ChevronLeft, ChevronRight } from 'lucide-react';
import type { Post } from '@/types';

const PAGE_SIZE = 6;

export default function Articles() {
  const [posts, setPosts] = useState<Post[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);

  const fetchPosts = async (p: number, s: string) => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('page', String(p));
      params.set('page_size', String(PAGE_SIZE));
      if (s) params.set('search', s);
      const res = await fetch(`/api/posts?${params.toString()}`);
      const data = await res.json();
      let list: Post[] = data.posts || [];
      if (s) {
        list = list.filter(
          (p: Post) =>
            p.title.toLowerCase().includes(s.toLowerCase()) ||
            p.excerpt?.toLowerCase().includes(s.toLowerCase()) ||
            p.tags?.some((t) => t.toLowerCase().includes(s.toLowerCase()))
        );
      }
      setPosts(list);
      setTotal(data.total || 0);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchPosts(page, search);
  }, [page]);

  const handleSearch = (e: React.ChangeEvent<HTMLInputElement>) => {
    setSearch(e.target.value);
    setPage(1);
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <Container>
      <SlideUp className="py-12">
        <h1 className="text-3xl font-bold">文章</h1>
        <p className="mt-2 text-muted-foreground">所有文章和笔记</p>
      </SlideUp>

      <SlideUp delay={0.1} className="mb-8">
        <div className="relative max-w-md">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="搜索文章..."
            value={search}
            onChange={handleSearch}
            className="pl-10"
          />
        </div>
      </SlideUp>

      {loading ? (
        <div className="py-20 text-center text-muted-foreground">加载中...</div>
      ) : posts.length === 0 ? (
        <div className="py-20 text-center text-muted-foreground">
          {search ? '没有找到匹配的文章' : '暂无文章'}
        </div>
      ) : (
        <>
          <StaggerChildren className="columns-1 gap-6 pb-8 md:columns-2 lg:columns-3 [column-fill:_balance]">
            {posts.map((post) => (
              <StaggerItem key={post.slug} className="mb-6 break-inside-avoid">
                <PostGrid post={post} />
              </StaggerItem>
            ))}
          </StaggerChildren>

          {totalPages > 1 && (
            <div className="flex items-center justify-center gap-2 pb-12">
              <Button
                variant="outline"
                size="icon"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
              >
                <ChevronLeft className="w-4 h-4" />
              </Button>
              <span className="text-sm text-muted-foreground px-2">
                第 {page} / {totalPages} 页
              </span>
              <Button
                variant="outline"
                size="icon"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages}
              >
                <ChevronRight className="w-4 h-4" />
              </Button>
            </div>
          )}
        </>
      )}
    </Container>
  );
}
