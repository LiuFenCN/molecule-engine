import { useEffect, useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Save } from 'lucide-react';
import { adminApi } from '@/lib/api';
import { toast } from 'sonner';
import type { Module } from '@/types';

export default function AdminModules() {
  const [modules, setModules] = useState<Module[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const loadModules = async () => {
    try {
      const data = await adminApi.getModules();
      setModules(data);
    } catch {
      toast.error('加载失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadModules();
  }, []);

  const handleSave = async () => {
    setSaving(true);
    try {
      for (const mod of modules) {
        await adminApi.saveModule(mod);
      }
      toast.success('保存成功');
    } catch {
      toast.error('保存失败');
    } finally {
      setSaving(false);
    }
  };

  const toggleModule = (id: string, field: 'enabled' | 'show_in_nav') => {
    setModules((prev) =>
      prev.map((m) => (m.id === id ? { ...m, [field]: !m[field] } : m))
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold">模块管理</h2>
        <Button onClick={handleSave} disabled={saving}>
          <Save className="mr-2 h-4 w-4" />
          {saving ? '保存中...' : '保存'}
        </Button>
      </div>

      <Card>
        <CardContent className="pt-6">
          {loading ? (
            <div className="py-8 text-center text-muted-foreground">加载中...</div>
          ) : (
            <div className="space-y-3">
              {modules.map((mod) => (
                <div
                  key={mod.id}
                  className="flex items-center justify-between rounded-lg border p-4"
                >
                  <div>
                    <h3 className="font-medium">{mod.name}</h3>
                    <p className="text-sm text-muted-foreground">{mod.description}</p>
                  </div>
                  <div className="flex items-center gap-4">
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={mod.enabled}
                        onChange={() => toggleModule(mod.id, 'enabled')}
                        className="rounded"
                      />
                      启用
                    </label>
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={mod.show_in_nav}
                        onChange={() => toggleModule(mod.id, 'show_in_nav')}
                        className="rounded"
                      />
                      导航显示
                    </label>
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
