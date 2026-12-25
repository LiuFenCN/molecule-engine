import { useEffect, useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Check, Trash2 } from 'lucide-react';
import { adminApi } from '@/lib/api';
import { toast } from 'sonner';
import { formatDate } from '@/lib/utils';
import type { Comment } from '@/types';

export default function AdminComments() {
  const [comments, setComments] = useState<Comment[]>([]);
  const [loading, setLoading] = useState(true);

  const loadComments = async () => {
    try {
      const data = await adminApi.getComments();
      setComments(data);
    } catch {
      toast.error('加载失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadComments();
  }, []);

  const handleApprove = async (id: string) => {
    try {
      await adminApi.approveComment(id);
      toast.success('已批准');
      loadComments();
    } catch {
      toast.error('操作失败');
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('确定要删除吗？')) return;
    try {
      await adminApi.deleteComment(id);
      toast.success('已删除');
      loadComments();
    } catch {
      toast.error('删除失败');
    }
  };

  return (
    <div className="space-y-6">
      <h2 className="text-2xl font-bold">评论管理</h2>

      <Card>
        <CardContent className="pt-6">
          {loading ? (
            <div className="py-8 text-center text-muted-foreground">加载中...</div>
          ) : comments.length === 0 ? (
            <div className="py-8 text-center text-muted-foreground">暂无评论</div>
          ) : (
            <div className="space-y-3">
              {comments.map((comment) => (
                <div
                  key={comment.id}
                  className="rounded-lg border p-4"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="font-medium">{comment.author}</span>
                      <span className="ml-2 text-sm text-muted-foreground">
                        评论了 {comment.post_title}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant={comment.is_approved ? 'default' : 'secondary'}>
                        {comment.is_approved ? '已批准' : '待审核'}
                      </Badge>
                      {!comment.is_approved && (
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => handleApprove(comment.id)}
                        >
                          <Check className="h-4 w-4 text-green-500" />
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => handleDelete(comment.id)}
                      >
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </div>
                  </div>
                  <p className="mt-2 text-sm text-muted-foreground">{comment.content}</p>
                  <span className="mt-1 text-xs text-muted-foreground">
                    {formatDate(comment.created_at)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
