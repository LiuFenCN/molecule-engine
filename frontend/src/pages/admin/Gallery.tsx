import { useEffect, useState } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { adminApi } from '@/lib/api';
import { toast } from 'sonner';
import type { GalleryAlbum } from '@/types';

export default function AdminGallery() {
  const [albums, setAlbums] = useState<GalleryAlbum[]>([]);
  const [loading, setLoading] = useState(true);

  const loadAlbums = async () => {
    try {
      const data = await adminApi.getAlbums();
      setAlbums(data);
    } catch {
      toast.error('加载失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAlbums();
  }, []);

  return (
    <div className="space-y-6">
      <h2 className="text-2xl font-bold">相册管理</h2>

      <Card>
        <CardContent className="pt-6">
          {loading ? (
            <div className="py-8 text-center text-muted-foreground">加载中...</div>
          ) : albums.length === 0 ? (
            <div className="py-8 text-center text-muted-foreground">暂无相册</div>
          ) : (
            <div className="space-y-3">
              {albums.map((album) => (
                <div
                  key={album.slug}
                  className="flex items-center justify-between rounded-lg border p-4"
                >
                  <div>
                    <h3 className="font-medium">{album.name}</h3>
                    <p className="text-sm text-muted-foreground">{album.description}</p>
                  </div>
                  <Badge variant="secondary">{album.image_count} 张</Badge>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
