import { useEffect, useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Trash2 } from 'lucide-react';
import { adminApi } from '@/lib/api';
import { toast } from 'sonner';
import type { Tag } from '@/types';

export default function AdminTags() {
  const [tags, setTags] = useState<Tag[]>([]);
  const [loading, setLoading] = useState(true);

  const loadTags = async () => {
    try {
      const data = await adminApi.getTags();
      setTags(data);
    } catch {
      toast.error('加载失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTags();
  }, []);

  const handleDelete = async (name: string) => {
    if (!confirm('确定要删除标签吗？')) return;
    try {
      await adminApi.deleteTag(name);
      toast.success('已删除');
      loadTags();
    } catch {
      toast.error('删除失败');
    }
  };

  return (
    <div className="space-y-6">
      <h2 className="text-2xl font-bold">标签管理</h2>

      <Card>
        <CardContent className="pt-6">
          {loading ? (
            <div className="py-8 text-center text-muted-foreground">加载中...</div>
          ) : tags.length === 0 ? (
            <div className="py-8 text-center text-muted-foreground">暂无标签</div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {tags.map((tag) => (
                <div
                  key={tag.name}
                  className="flex items-center gap-2 rounded-full border px-3 py-1"
                >
                  <span className="text-sm">{tag.name}</span>
                  <span className="text-xs text-muted-foreground">({tag.count})</span>
                  <button
                    onClick={() => handleDelete(tag.name)}
                    className="text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
