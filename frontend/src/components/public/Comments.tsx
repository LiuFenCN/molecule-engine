import { useState, useEffect } from 'react';
import { MessageCircle, Send, User, Mail, Globe } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { toast } from 'sonner';
import { useSiteConfig } from '@/lib/hooks';

interface Comment {
  id: string;
  post_slug: string;
  post_title: string;
  author: string;
  website: string;
  content: string;
  created_at: number;
}

interface CommentsProps {
  postSlug: string;
  postTitle: string;
}

export function Comments({ postSlug, postTitle }: CommentsProps) {
  const [comments, setComments] = useState<Comment[]>([]);
  const [loading, setLoading] = useState(true);
  const [author, setAuthor] = useState('');
  const [email, setEmail] = useState('');
  const [website, setWebsite] = useState('');
  const [content, setContent] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [siteEnabled, setSiteEnabled] = useState(true);
  const { config, loading: configLoading } = useSiteConfig();

  const commentsEnabled = (config?.comments?.enabled ?? true) && siteEnabled;

  useEffect(() => {
    if (!(config?.comments?.enabled ?? true)) return;
    fetchComments();
  }, [postSlug, config?.comments?.enabled]);

  const fetchComments = async () => {
    try {
      const res = await fetch(`/api/comments/list?post_slug=${encodeURIComponent(postSlug)}`);
      const data = await res.json();
      // 站点级留言开关关闭时，后端返回空列表并带 comments_enabled=false
      if (data && data.comments_enabled === false) {
        setSiteEnabled(false);
        setComments([]);
      } else {
        setSiteEnabled(true);
        setComments(data.items || []);
      }
    } catch (e) {
      console.error('Failed to fetch comments', e);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!author.trim() || !content.trim()) {
      toast.error('请填写昵称和评论内容');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch('/api/comments/add', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          post_slug: postSlug,
          post_title: postTitle,
          author: author.trim(),
          email: email.trim(),
          website: website.trim(),
          content: content.trim(),
        }),
      });
      const data = await res.json();
      if (data.success) {
        toast.success(data.message || '评论已提交');
        setContent('');
        setShowForm(false);
        // 是否立即公开由后端审核策略决定，重新拉取只返回已通过审核的评论
        await fetchComments();
      } else {
        toast.error(data.error || '发表失败');
        if (data.error === '本站已关闭留言') setSiteEnabled(false);
      }
    } catch (e) {
      toast.error('网络错误');
    } finally {
      setSubmitting(false);
    }
  };

  const formatDate = (timestamp: number) => {
    const d = new Date(timestamp * 1000);
    return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };

  if (configLoading) return null;
  if (!commentsEnabled) return null;

  return (
    <div className="mt-12">
      <div className="flex items-center gap-2 mb-6">
        <MessageCircle className="h-5 w-5 text-primary" />
        <h2 className="text-xl font-bold">评论 ({comments.length})</h2>
      </div>

      {!showForm ? (
        <Button onClick={() => setShowForm(true)} className="mb-6">
          <Send className="h-4 w-4 mr-2" />
          发表评论
        </Button>
      ) : (
        <form onSubmit={handleSubmit} className="glass-card p-6 mb-8 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-2">
              <label className="text-sm font-medium flex items-center gap-2">
                <User className="h-4 w-4" /> 昵称 *
              </label>
              <Input
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
                placeholder="你的昵称"
                required
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium flex items-center gap-2">
                <Mail className="h-4 w-4" /> 邮箱
              </label>
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="your@email.com"
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium flex items-center gap-2">
                <Globe className="h-4 w-4" /> 网站
              </label>
              <Input
                type="url"
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                placeholder="https://example.com"
              />
            </div>
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium">评论内容 *</label>
            <Textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="写下你的评论..."
              rows={4}
              required
            />
          </div>
          <div className="flex gap-2">
            <Button type="submit" disabled={submitting}>
              {submitting ? '提交中...' : '发表评论'}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setShowForm(false)}
              disabled={submitting}
            >
              取消
            </Button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="text-center py-8 text-muted-foreground">加载中...</div>
      ) : comments.length === 0 ? (
        <div className="text-center py-8 text-muted-foreground border rounded-lg">
          暂无评论，来发表第一条评论吧
        </div>
      ) : (
        <div className="space-y-4">
          {comments.map((comment) => (
            <div key={comment.id} className="glass-card p-4">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 shrink-0">
                  <span className="text-primary font-semibold text-sm">
                    {comment.author.charAt(0).toUpperCase()}
                  </span>
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    {comment.website ? (
                      <a
                        href={comment.website}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold hover:text-primary transition-colors"
                      >
                        {comment.author}
                      </a>
                    ) : (
                      <span className="font-semibold">{comment.author}</span>
                    )}
                    <span className="text-xs text-muted-foreground">
                      {formatDate(comment.created_at)}
                    </span>
                  </div>
                  <p className="mt-2 text-sm whitespace-pre-wrap break-words">
                    {comment.content}
                  </p>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
