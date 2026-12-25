'use client';

import { useEffect, useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Pencil, Trash2, Plus } from 'lucide-react';
import { adminApi } from '@/lib/api';
import { toast } from 'sonner';
import type { CollectionItem, CollectionType } from '@/types';

export default function AdminCollectionPage({
  type,
  title,
}: {
  type: CollectionType;
  title: string;
}) {
  const [items, setItems] = useState<CollectionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Partial<CollectionItem> | null>(null);

  const loadItems = async () => {
    try {
      const data = await adminApi.getCollection(type);
      setItems(data);
    } catch {
      toast.error('加载失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadItems();
  }, [type]);

  /** 写 extra 字典（价格 / 购买链接）。extra 后端是 HashMap<String,String>，直接透传。 */
  const setExtra = (key: string, value: string) => {
    setEditing((prev) => ({
      ...prev,
      extra: { ...(prev?.extra || {}), [key]: value },
    }));
  };

  const handleDelete = async (id: string) => {
    if (!confirm('确定要删除吗？')) return;
    try {
      await adminApi.deleteCollectionItem(type, id);
      toast.success('删除成功');
      loadItems();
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
      await adminApi.saveCollectionItem(type, editing);
      toast.success('保存成功');
      setModalOpen(false);
      setEditing(null);
      loadItems();
    } catch {
      toast.error('保存失败');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold">{title}管理</h2>
        <Button
          onClick={() => {
            setEditing({});
            setModalOpen(true);
          }}
        >
          <Plus className="mr-2 h-4 w-4" />
          新增
        </Button>
      </div>

      <Card>
        <CardContent className="pt-6">
          {loading ? (
            <div className="py-8 text-center text-muted-foreground">
              加载中...
            </div>
          ) : items.length === 0 ? (
            <div className="py-8 text-center text-muted-foreground">
              暂无内容
            </div>
          ) : (
            <div className="space-y-3">
              {items.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between rounded-lg border p-4"
                >
                  <div className="flex-1 min-w-0">
                    <h3 className="font-medium truncate">{item.title}</h3>
                    <p className="mt-1 text-sm text-muted-foreground line-clamp-1">
                      {item.description}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 ml-4">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => {
                        setEditing(item);
                        setModalOpen(true);
                      }}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => handleDelete(item.id)}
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
            <DialogTitle>{editing?.id ? '编辑' : '新增'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <label className="text-sm font-medium">标题</label>
              <Input
                value={editing?.title || ''}
                onChange={(e) =>
                  setEditing((prev) => ({
                    ...prev,
                    title: e.target.value,
                  }))
                }
                className="mt-1"
              />
            </div>
            <div>
              <label className="text-sm font-medium">描述</label>
              <Textarea
                value={editing?.description || ''}
                onChange={(e) =>
                  setEditing((prev) => ({
                    ...prev,
                    description: e.target.value,
                  }))
                }
                className="mt-1"
              />
            </div>
            <div>
              <label className="text-sm font-medium">URL</label>
              <Input
                value={editing?.url || ''}
                onChange={(e) =>
                  setEditing((prev) => ({
                    ...prev,
                    url: e.target.value,
                  }))
                }
                className="mt-1"
              />
            </div>
            <div>
              <label className="text-sm font-medium">封面</label>
              <Input
                value={editing?.cover || ''}
                onChange={(e) =>
                  setEditing((prev) => ({
                    ...prev,
                    cover: e.target.value,
                  }))
                }
                className="mt-1"
              />
            </div>
            <div>
              <label className="text-sm font-medium">分类</label>
              <Input
                value={editing?.category || ''}
                onChange={(e) =>
                  setEditing((prev) => ({ ...prev, category: e.target.value }))
                }
                className="mt-1"
                placeholder="可选，如「手办 / 服饰」"
              />
            </div>
            {/* 商品专属：价格 + 外部购买链接。
                星系首页的空间站商店读的就是这两个字段（extra.price / extra.buy_url），
                有 buy_url 时卡片直接跳外部商店（淘宝等）完成购买。 */}
            {type === 'products' && (
              <>
                <div>
                  <label className="text-sm font-medium">价格</label>
                  <Input
                    value={editing?.extra?.price || ''}
                    onChange={(e) => setExtra('price', e.target.value)}
                    className="mt-1"
                    placeholder="如 ¥129"
                  />
                </div>
                <div>
                  <label className="text-sm font-medium">购买链接</label>
                  <Input
                    value={editing?.extra?.buy_url || ''}
                    onChange={(e) => setExtra('buy_url', e.target.value)}
                    className="mt-1"
                    placeholder="淘宝 / 微店等外部商店链接，留空则用上面的 URL"
                  />
                </div>
              </>
            )}
            <div className="flex justify-end gap-2">
              <Button
                variant="outline"
                onClick={() => {
                  setModalOpen(false);
                  setEditing(null);
                }}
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
