import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { Container } from '@/components/layout/Container';
import { SlideUp, FadeIn } from '@/components/animations/PageTransition';
import { Badge } from '@/components/ui/badge';
import { formatDate } from '@/lib/utils';
import type { Post } from '@/types';
import { Comments } from '@/components/public/Comments';
import { highlightCodeBlocks } from '@/lib/highlight';
import { List, ChevronRight, Eye, Heart, Sparkles } from 'lucide-react';

interface TocItem {
  id: string;
  text: string;
  level: number;
}

export default function ArticleDetail() {
  const { slug } = useParams<{ slug: string }>();
  const [post, setPost] = useState<Post | null>(null);
  const [loading, setLoading] = useState(true);
  const [toc, setToc] = useState<TocItem[]>([]);
  const [views, setViews] = useState(0);
  const [likes, setLikes] = useState(0);
  const [liked, setLiked] = useState(false);
  const [relatedPosts, setRelatedPosts] = useState<Post[]>([]);

  useEffect(() => {
    fetch(`/api/post/${slug}`)
      .then((res) => {
        if (!res.ok) throw new Error('Not found');
        return res.json();
      })
      .then((data) => {
        setPost(data);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [slug]);

  useEffect(() => {
    if (!loading && post) {
      void highlightCodeBlocks();

      const article = document.querySelector('article');
      if (article) {
        const headings = article.querySelectorAll('h2, h3');
        const items: TocItem[] = [];
        headings.forEach((heading, index) => {
          const text = heading.textContent || '';
          const id = `heading-${index}`;
          heading.id = id;
          const level = heading.tagName === 'H2' ? 2 : 3;
          items.push({ id, text, level });
        });
        setToc(items);
      }
    }
  }, [loading, post]);

  const scrollToHeading = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  useEffect(() => {
    if (slug) {
      fetch(`/api/post/${slug}/stats`)
        .then((res) => res.json())
        .then((data) => {
          if (data.success) {
            setViews(data.views || 0);
            setLikes(data.likes || 0);
          }
        })
        .catch(() => {});
      
      fetch(`/api/post/${slug}/related`)
        .then((res) => res.json())
        .then((data) => {
          if (data.success) {
            setRelatedPosts(data.posts || []);
          }
        })
        .catch(() => {});
      
      const likedPosts = JSON.parse(localStorage.getItem('liked_posts') || '[]');
      setLiked(likedPosts.includes(slug));
    }
  }, [slug]);

  const handleLike = () => {
    if (!slug) return;
    const likedPosts = JSON.parse(localStorage.getItem('liked_posts') || '[]');
    if (liked) {
      const newLiked = likedPosts.filter((s: string) => s !== slug);
      localStorage.setItem('liked_posts', JSON.stringify(newLiked));
      setLikes((l) => Math.max(0, l - 1));
      setLiked(false);
    } else {
      likedPosts.push(slug);
      localStorage.setItem('liked_posts', JSON.stringify(likedPosts));
      setLikes((l) => l + 1);
      setLiked(true);
    }
  };

  if (loading) {
    return (
      <Container>
        <div className="py-20 text-center text-muted-foreground">加载中...</div>
      </Container>
    );
  }

  if (!post) {
    return (
      <Container>
        <div className="py-20 text-center text-muted-foreground">文章不存在</div>
      </Container>
    );
  }

  return (
    <Container size="sm">
      <SlideUp className="py-12">
        <div className="glass-card p-4 sm:p-8">
        {post.cover && (
          <div className="mb-6 -mx-4 -mt-4 sm:-mx-8 sm:-mt-8">
            <img
              src={post.cover}
              alt={post.title}
              className="w-full h-48 sm:h-64 object-cover rounded-t-xl"
            />
          </div>
        )}
        <h1 className="text-2xl sm:text-3xl font-bold">{post.title}</h1>
        <div className="mt-4 flex flex-wrap items-center gap-4 text-sm text-muted-foreground">
          {post.date && <span>{formatDate(post.date)}</span>}
          {post.author && <span>{post.author}</span>}
          <span className="flex items-center gap-1">
            <Eye className="w-4 h-4" />
            {views} 次阅读
          </span>
          <button
            onClick={handleLike}
            className={`flex items-center gap-1 transition-colors ${
              liked ? 'text-red-500' : 'hover:text-red-500'}`}
          >
            <Heart className={`w-4 h-4 ${liked ? 'fill-current' : ''}`} />
            {likes} 点赞
          </button>
        </div>
        {post.tags && post.tags.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2">
            {post.tags.map((tag) => (
              <Link key={tag} to={`/blog/tags/${encodeURIComponent(tag)}`}>
                <Badge variant="secondary" className="hover:bg-primary hover:text-primary-foreground transition-colors cursor-pointer">
                  {tag}
                </Badge>
              </Link>
            ))}
          </div>
        )}
        </div>
      </SlideUp>

      <FadeIn delay={0.2}>
        <article
          className="glass-card prose prose-neutral dark:prose-invert max-w-none pb-12 p-8"
          dangerouslySetInnerHTML={{ __html: post.content || '' }}
        />
      </FadeIn>

      {toc.length > 0 && (
        <FadeIn delay={0.25}>
          <div className="glass-card p-6 mb-6 lg:fixed lg:right-6 lg:top-24 lg:w-64 lg:max-h-[calc(100vh-8rem)] lg:overflow-y-auto hidden lg:block">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <List className="w-4 h-4" />
                目录
              </h3>
            </div>
            <nav className="space-y-1">
              {toc.map((item) => (
                <button
                  key={item.id}
                  onClick={() => scrollToHeading(item.id)}
                  className={`w-full text-left text-sm py-1.5 px-2 rounded hover:bg-muted transition-colors flex items-center gap-1.5 ${
                    item.level === 3 ? 'pl-6 text-muted-foreground' : 'font-medium'
                  }`}
                >
                  <ChevronRight className="w-3 h-3 flex-shrink-0 opacity-50" />
                  <span className="truncate">{item.text}</span>
                </button>
              ))}
            </nav>
          </div>
        </FadeIn>
      )}

      {relatedPosts.length > 0 && (
        <FadeIn delay={0.3}>
          <div className="glass-card p-6 mt-6">
            <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-yellow-500" />
              相关文章
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {relatedPosts.map((p) => (
                <Link
                  key={p.slug}
                  to={`/blog/article/${p.slug}`}
                  className="block p-4 rounded-lg border hover:border-primary/50 hover:bg-muted/50 transition-all group"
                >
                  <h4 className="font-medium group-hover:text-primary transition-colors line-clamp-2">
                    {p.title}
                  </h4>
                  {p.excerpt && (
                    <p className="mt-1 text-sm text-muted-foreground line-clamp-2">
                      {p.excerpt}
                    </p>
                  )}
                </Link>
              ))}
            </div>
          </div>
        </FadeIn>
      )}

      <FadeIn delay={0.35}>
        <Comments postSlug={slug || ''} postTitle={post.title || ''} />
      </FadeIn>
    </Container>
  );
}
