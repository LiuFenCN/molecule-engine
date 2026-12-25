import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { ArrowLeft, Save } from 'lucide-react';
import { adminApi, getPost } from '@/lib/api';
import { toast } from 'sonner';
import type { Post } from '@/types';

export default function AdminPostEditor() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const isNew = id === 'new';

  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [tags, setTags] = useState('');
  const [excerpt, setExcerpt] = useState('');
  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isNew && id) {
      getPost(id)
        .then((post) => {
          setTitle(post.title);
          setContent(post.content || '');
          setTags(post.tags?.join(', ') || '');
          setExcerpt(post.excerpt || '');
        })
        .catch(() => toast.error('加载文章失败'))
        .finally(() => setLoading(false));
    }
  }, [id, isNew]);

  const handleSave = async () => {
    if (!title) {
      toast.error('请输入标题');
      return;
    }
    setSaving(true);
    try {
      await adminApi.savePost({
        title,
        content,
        slug: isNew ? undefined : id,
        tags: tags ? tags.split(',').map((t) => t.trim()) : [],
        excerpt,
      });
      toast.success('保存成功');
      navigate('/admin/posts');
    } catch {
      toast.error('保存失败');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div className="py-20 text-center text-muted-foreground">加载中...</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" onClick={() => navigate(-1)}>
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <h2 className="text-2xl font-bold">{isNew ? '新建文章' : '编辑文章'}</h2>
        </div>
        <Button onClick={handleSave} disabled={saving}>
          <Save className="mr-2 h-4 w-4" />
          {saving ? '保存中...' : '保存'}
        </Button>
      </div>

      <Card>
        <CardContent className="pt-6 space-y-4">
          <div>
            <label className="text-sm font-medium">标题</label>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="文章标题"
              className="mt-1"
            />
          </div>
          <div>
            <label className="text-sm font-medium">摘要</label>
            <Textarea
              value={excerpt}
              onChange={(e) => setExcerpt(e.target.value)}
              placeholder="文章摘要"
              rows={3}
              className="mt-1"
            />
          </div>
          <div>
            <label className="text-sm font-medium">标签（逗号分隔）</label>
            <Input
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              placeholder="标签1, 标签2"
              className="mt-1"
            />
          </div>
          <div>
            <label className="text-sm font-medium">内容（Markdown）</label>
            <Textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="文章内容..."
              rows={20}
              className="mt-1 font-mono"
            />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
