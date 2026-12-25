import { useState } from 'react';
import { Container } from '@/components/layout/Container';
import { SlideUp } from '@/components/animations/PageTransition';
import { Input } from '@/components/ui/input';
import { Search } from 'lucide-react';
import type { SearchResult } from '@/types';

export default function SearchPage() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);

  const handleSearch = async () => {
    if (!query.trim()) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`);
      const data = await res.json();
      setResults(data.results || []);
    } catch {
      setResults([]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Container>
      <SlideUp className="py-12">
        <h1 className="text-3xl font-bold">搜索</h1>
        <p className="mt-2 text-muted-foreground">搜索文章和内容</p>
      </SlideUp>

      <SlideUp delay={0.1} className="mb-8">
        <div className="relative max-w-md">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="输入关键词..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
            className="pl-10"
          />
        </div>
      </SlideUp>

      {loading ? (
        <div className="py-20 text-center text-muted-foreground">搜索中...</div>
      ) : results.length > 0 ? (
        <div className="space-y-4 pb-12">
          {results.map((result, i) => (
            <a
              key={i}
              href={result.url}
              className="block rounded-lg border p-4 hover:bg-muted transition-colors"
            >
              <h3 className="font-medium">{result.title}</h3>
              <p className="mt-1 text-sm text-muted-foreground line-clamp-2">
                {result.excerpt}
              </p>
              {result.date && (
                <span className="mt-2 text-xs text-muted-foreground">
                  {result.date}
                </span>
              )}
            </a>
          ))}
        </div>
      ) : query ? (
        <div className="py-20 text-center text-muted-foreground">
          没有找到匹配的结果
        </div>
      ) : null}
    </Container>
  );
}
