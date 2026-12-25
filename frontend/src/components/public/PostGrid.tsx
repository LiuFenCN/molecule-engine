import { Link } from 'react-router-dom';
import { formatDate } from '@/lib/utils';
import { Eye } from 'lucide-react';

interface PostGridProps {
  post: {
    title: string;
    excerpt?: string;
    date?: string;
    slug: string;
    url?: string;
    tags?: string[];
    author?: string;
    views?: number;
    cover?: string;
  };
}

export function PostGrid({ post }: PostGridProps) {
  return (
    <div className="glass-card group rounded-xl overflow-hidden transition-all hover:shadow-lg hover:-translate-y-0.5">
      {post.cover && (
        <Link to={post.url || `/blog/article/${post.slug}/`} className="block">
          <div className="aspect-video overflow-hidden">
            <img
              src={post.cover}
              alt={post.title}
              className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
            />
          </div>
        </Link>
      )}
      <div className="p-5">
      <Link to={post.url || `/blog/article/${post.slug}/`}>
        <h3 className="font-semibold text-lg line-clamp-1 group-hover:text-primary transition-colors">
          {post.title}
        </h3>
      </Link>
      {post.excerpt && (
        <p className="mt-2 text-sm text-muted-foreground line-clamp-2">
          {post.excerpt}
        </p>
      )}
      <div className="mt-3 flex items-center gap-3 text-xs text-muted-foreground">
        {post.date && <span>{formatDate(post.date)}</span>}
        {post.author && <span>{post.author}</span>}
        {post.views !== undefined && (
          <span className="flex items-center gap-1">
            <Eye className="h-3 w-3" />
            {post.views}
          </span>
        )}
      </div>
      {post.tags && post.tags.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1">
          {post.tags.slice(0, 3).map((tag) => (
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
    </div>
  );
}
