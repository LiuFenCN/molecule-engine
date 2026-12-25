import { useEffect, useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Download, Trash2, RefreshCw } from 'lucide-react';
import { adminApi } from '@/lib/api';
import { toast } from 'sonner';

export default function AdminBackup() {
  const [backups, setBackups] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);

  const loadBackups = async () => {
    try {
      const data = await adminApi.getBackups();
      setBackups(data);
    } catch {
      toast.error('加载失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadBackups();
  }, []);

  const handleCreate = async () => {
    setCreating(true);
    try {
      await adminApi.createBackup();
      toast.success('备份创建成功');
      loadBackups();
    } catch {
      toast.error('创建失败');
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (name: string) => {
    if (!confirm('确定要删除备份吗？')) return;
    try {
      await adminApi.deleteBackup(name);
      toast.success('已删除');
      loadBackups();
    } catch {
      toast.error('删除失败');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold">备份管理</h2>
        <Button onClick={handleCreate} disabled={creating}>
          <RefreshCw className={`mr-2 h-4 w-4 ${creating ? 'animate-spin' : ''}`} />
          {creating ? '创建中...' : '创建备份'}
        </Button>
      </div>

      <Card>
        <CardContent className="pt-6">
          {loading ? (
            <div className="py-8 text-center text-muted-foreground">加载中...</div>
          ) : backups.length === 0 ? (
            <div className="py-8 text-center text-muted-foreground">暂无备份</div>
          ) : (
            <div className="space-y-3">
              {backups.map((backup) => (
                <div
                  key={backup}
                  className="flex items-center justify-between rounded-lg border p-4"
                >
                  <span className="font-medium">{backup}</span>
                  <div className="flex items-center gap-2">
                    <Button variant="ghost" size="icon">
                      <Download className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => handleDelete(backup)}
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
    </div>
  );
}
