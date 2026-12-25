import { useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Save, Github } from 'lucide-react';
import { adminApi } from '@/lib/api';
import { toast } from 'sonner';

export default function AdminSettings() {
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [githubUser, setGithubUser] = useState('');
  const [githubSaving, setGithubSaving] = useState(false);

  const loadSettings = async () => {
    try {
      const data = await adminApi.getSettings();
      setSettings(data);
    } catch {
      toast.error('加载失败');
    } finally {
      setLoading(false);
    }
  };

  const loadGithubUser = async () => {
    try {
      const res = await fetch('/api/heatmap/github-user');
      const json = await res.json();
      if (json.success) {
        setGithubUser(json.username || '');
      }
    } catch {}
  };

  useEffect(() => {
    loadSettings();
    loadGithubUser();
  }, []);

  const handleSave = async () => {
    setSaving(true);
    try {
      await adminApi.saveSettings(settings);
      toast.success('保存成功');
    } catch {
      toast.error('保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveGithub = async () => {
    setGithubSaving(true);
    try {
      const res = await fetch('/api/heatmap/github-user-save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: githubUser.trim() }),
      });
      const json = await res.json();
      if (json.success) {
        toast.success('保存成功');
      } else {
        toast.error(json.error || '保存失败');
      }
    } catch {
      toast.error('保存失败');
    } finally {
      setGithubSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold">网站设置</h2>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Github className="w-5 h-5" />
            GitHub 配置
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex gap-3 max-w-md">
            <Input
              value={githubUser}
              onChange={(e) => setGithubUser(e.target.value)}
              placeholder="GitHub 用户名"
            />
            <Button onClick={handleSaveGithub} disabled={githubSaving}>
              <Save className="mr-2 h-4 w-4" />
              {githubSaving ? '保存中...' : '保存'}
            </Button>
          </div>
          <p className="text-sm text-muted-foreground mt-2">
            用于项目页面 GitHub 贡献热力图展示
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="pt-6">
          {loading ? (
            <div className="py-8 text-center text-muted-foreground">加载中...</div>
          ) : (
            <div className="space-y-4">
              {Object.entries(settings).map(([key, value]) => (
                <div key={key}>
                  <label className="text-sm font-medium">{key}</label>
                  <Input
                    value={value}
                    onChange={(e) =>
                      setSettings((prev) => ({ ...prev, [key]: e.target.value }))
                    }
                    className="mt-1"
                  />
                </div>
              ))}
              {Object.keys(settings).length > 0 && (
                <div className="pt-2">
                  <Button onClick={handleSave} disabled={saving}>
                    <Save className="mr-2 h-4 w-4" />
                    {saving ? '保存中...' : '保存全部'}
                  </Button>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
