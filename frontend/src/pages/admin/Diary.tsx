import { useEffect, useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Plus, Pencil, Trash2 } from 'lucide-react';
import { adminApi } from '@/lib/api';
import { toast } from 'sonner';
import { formatDate } from '@/lib/utils';
import type { DiaryEntry } from '@/types';

export default function AdminDiary() {
  const [entries, setEntries] = useState<DiaryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Partial<DiaryEntry> | null>(null);

  const loadEntries = async () => {
    try {
      const data = await adminApi.getDiaryEntries();
      setEntries(data);
    } catch {
      toast.error('加载失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadEntries();
  }, []);

  const handleDelete = async (id: string) => {
    if (!confirm('确定要删除吗？')) return;
    try {
      await adminApi.deleteDiaryEntry(id);
      toast.success('删除成功');
      loadEntries();
    } catch {
      toast.error('删除失败');
    }
  };

  const handleSave = async () => {
    if (!editing?.title) {
      toast.error('请输入标题');
      return;
    }
    try {
      await adminApi.saveDiaryEntry(editing);
      toast.success('保存成功');
      setModalOpen(false);
      setEditing(null);
      loadEntries();
    } catch {
      toast.error('保存失败');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold">日记管理</h2>
        <Button
          onClick={() => {
            setEditing({});
            setModalOpen(true);
          }}
        >
          <Plus className="mr-2 h-4 w-4" />
          写日记
        </Button>
      </div>

      <Card>
        <CardContent className="pt-6">
          {loading ? (
            <div className="py-8 text-center text-muted-foreground">加载中...</div>
          ) : entries.length === 0 ? (
            <div className="py-8 text-center text-muted-foreground">暂无日记</div>
          ) : (
            <div className="space-y-3">
              {entries.map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-center justify-between rounded-lg border p-4"
                >
                  <div className="flex-1 min-w-0">
                    <h3 className="font-medium truncate">{entry.title}</h3>
                    <p className="mt-1 text-sm text-muted-foreground line-clamp-1">
                      {entry.content}
                    </p>
                    <span className="text-xs text-muted-foreground">
                      {formatDate(entry.date)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 ml-4">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => {
                        setEditing(entry);
                        setModalOpen(true);
                      }}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => handleDelete(entry.id)}
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={modalOpen} onOpenChange={(open) => { if (!open) { setModalOpen(false); setEditing(null); } }}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editing?.id ? '编辑日记' : '写日记'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <label className="text-sm font-medium">标题</label>
              <Input
                value={editing?.title || ''}
                onChange={(e) => setEditing((prev) => ({ ...prev, title: e.target.value }))}
                className="mt-1"
              />
            </div>
            <div>
              <label className="text-sm font-medium">内容</label>
              <Textarea
                value={editing?.content || ''}
                onChange={(e) => setEditing((prev) => ({ ...prev, content: e.target.value }))}
                rows={10}
                className="mt-1"
              />
            </div>
            <div>
              <label className="text-sm font-medium">心情</label>
              <Input
                value={editing?.mood || ''}
                onChange={(e) => setEditing((prev) => ({ ...prev, mood: e.target.value }))}
                placeholder="😊"
                className="mt-1"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                onClick={() => { setModalOpen(false); setEditing(null); }}
              >
                取消
              </Button>
              <Button onClick={handleSave}>保存</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
