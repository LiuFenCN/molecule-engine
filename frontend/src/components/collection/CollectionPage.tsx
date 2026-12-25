import { useEffect, useState } from 'react';
import { Container } from '@/components/layout/Container';
import { SlideUp, StaggerChildren, StaggerItem } from '@/components/animations/PageTransition';
import { Card } from '@/components/ui/card';
import type { CollectionItem } from '@/types';

type CollectionType = 'movies' | 'games' | 'projects' | 'links' | 'products';

const PAGE_CONFIG: Record<CollectionType, { title: string; description: string }> = {
  movies: { title: '电影', description: '我喜欢的电影收藏' },
  games: { title: '游戏', description: '我的游戏收藏' },
  projects: { title: '项目', description: '参与或完成的项目' },
  links: { title: '链接', description: '推荐的网站和资源' },
  products: { title: '周边', description: '推荐的产品和好物' },
};

export function CollectionPage({ type }: { type: CollectionType }) {
  const [items, setItems] = useState<CollectionItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(`/api/${type}`)
      .then((res) => res.json())
      .then((data) => {
        setItems(data.items || (Array.isArray(data) ? data : []));
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [type]);

  const config = PAGE_CONFIG[type];

  return (
    <Container>
      <SlideUp className="py-12">
        <h1 className="text-3xl font-bold">{config.title}</h1>
        <p className="mt-2 text-muted-foreground">{config.description}</p>
      </SlideUp>

      {loading ? (
        <div className="py-20 text-center text-muted-foreground">加载中...</div>
      ) : items.length === 0 ? (
        <div className="py-20 text-center text-muted-foreground">暂无内容</div>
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
                  {item.rating && (
                    <div className="mt-3 text-sm">
                      {'⭐'.repeat(Math.round(item.rating))}{' '}
                      <span className="text-muted-foreground">
                        {item.rating.toFixed(1)}
                      </span>
                    </div>
                  )}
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
