import { useEffect, useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Trash2 } from 'lucide-react';
import { adminApi } from '@/lib/api';
import { toast } from 'sonner';
import { formatDate } from '@/lib/utils';
import type { User } from '@/types';

export default function AdminUsers() {
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);

  const loadUsers = async () => {
    try {
      const data = await adminApi.getUsers();
      setUsers(data);
    } catch {
      toast.error('加载失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadUsers();
  }, []);

  const handleDelete = async (id: string) => {
    if (!confirm('确定要删除用户吗？')) return;
    try {
      await adminApi.deleteUser(id);
      toast.success('已删除');
      loadUsers();
    } catch {
      toast.error('删除失败');
    }
  };

  return (
    <div className="space-y-6">
      <h2 className="text-2xl font-bold">用户管理</h2>

      <Card>
        <CardContent className="pt-6">
          {loading ? (
            <div className="py-8 text-center text-muted-foreground">加载中...</div>
          ) : users.length === 0 ? (
            <div className="py-8 text-center text-muted-foreground">暂无用户</div>
          ) : (
            <div className="space-y-3">
              {users.map((user) => (
                <div
                  key={user.id}
                  className="flex items-center justify-between rounded-lg border p-4"
                >
                  <div>
                    <h3 className="font-medium">{user.display_name || user.username}</h3>
                    <p className="text-sm text-muted-foreground">{user.email}</p>
                    <span className="text-xs text-muted-foreground">
                      角色: {user.role} | 注册于 {formatDate(user.created_at)}
                    </span>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => handleDelete(user.id)}
                  >
                    <Trash2 className="h-4 w-4 text-destructive" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
