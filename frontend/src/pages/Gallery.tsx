import { useEffect, useState, useCallback, useRef } from 'react';
import { SlideUp } from '@/components/animations/PageTransition';
import { ImageLightbox } from '@/components/gallery/ImageLightbox';
import { ArrowUpDown, Shuffle } from 'lucide-react';
import type { GalleryImage } from '@/types';

export default function Gallery() {
  const [albums, setAlbums] = useState<{name: string; slug: string; count: number; image_count?: number}[]>([]);
  const [selectedAlbum, setSelectedAlbum] = useState<string>('__all__');
  const [images, setImages] = useState<GalleryImage[]>([]);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [sortBy, setSortBy] = useState<'random' | 'asc' | 'desc'>('random');
  const observerRef = useRef<HTMLDivElement>(null);
  const LIMIT = 30;

  useEffect(() => {
    fetch('/api/gallery/albums')
      .then((r) => r.json())
      .then((d) => setAlbums(d.albums || []))
      .catch(() => {});
  }, []);

  const loadImages = useCallback((album: string, off: number, append: boolean) => {
    setLoadingMore(true);
    const sortParam = sortBy === 'random' ? '' : '&sort=' + sortBy;
    const url = album === '__all__'
      ? `/api/gallery/images?offset=${off}&limit=${LIMIT}${sortParam}`
      : `/api/gallery/images?album=${encodeURIComponent(album)}&offset=${off}&limit=${LIMIT}${sortParam}`;
    fetch(url)
      .then((r) => r.json())
      .then((d) => {
        const newImages = d.images || [];
        setImages(prev => append ? [...prev, ...newImages] : newImages);
        setHasMore(newImages.length === LIMIT);
        setLoading(false);
        setLoadingMore(false);
      })
      .catch(() => { setLoading(false); setLoadingMore(false); });
  }, [sortBy]);

  useEffect(() => {
    setImages([]);
    setOffset(0);
    setHasMore(true);
    setLoading(true);
    loadImages(selectedAlbum, 0, false);
  }, [selectedAlbum, loadImages]);

  useEffect(() => {
    if (!observerRef.current) return;
    const obs = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting && hasMore && !loadingMore) {
        const newOffset = offset + LIMIT;
        setOffset(newOffset);
        loadImages(selectedAlbum, newOffset, true);
      }
    }, { threshold: 0.1 });
    obs.observe(observerRef.current);
    return () => obs.disconnect();
  }, [offset, hasMore, loadingMore, selectedAlbum, loadImages]);

  const totalImages = albums.reduce((sum, a) => sum + (a.image_count || a.count || 0), 0);

  return (
    <div className="min-h-screen">
      <div className="max-w-7xl mx-auto px-6">
      <SlideUp className="pt-8 pb-4">
        <h1 className="text-3xl font-bold">相册</h1>
        <p className="mt-2 text-muted-foreground">游戏截图和生活照片</p>
      </SlideUp>

      <div className="mb-4 flex flex-wrap gap-2">
        <button onClick={() => setSelectedAlbum('__all__')} className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${selectedAlbum === '__all__' ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:text-foreground'}`}>全部 ({totalImages})</button>
        {albums.map((album) => (
          <button key={album.slug} onClick={() => setSelectedAlbum(album.slug)} className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${selectedAlbum === album.slug ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground hover:text-foreground'}`}>{album.name} ({album.image_count || 0})</button>
        ))}
      </div>

      <div className="mb-4 flex gap-2">
        <button onClick={() => setSortBy('random')} className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs transition-colors ${sortBy === 'random' ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}><Shuffle className="h-3 w-3" />随机</button>
        <button onClick={() => setSortBy('asc')} className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs transition-colors ${sortBy === 'asc' ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}><ArrowUpDown className="h-3 w-3" />时间升序</button>
        <button onClick={() => setSortBy('desc')} className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs transition-colors ${sortBy === 'desc' ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}><ArrowUpDown className="h-3 w-3 rotate-180" />时间降序</button>
      </div>

      {loading ? (
        <div className="py-20 text-center text-muted-foreground">加载中...</div>
      ) : images.length === 0 ? (
        <div className="py-20 text-center text-muted-foreground">暂无图片</div>
      ) : (
        <div className="pb-12">
          <div className="columns-2 sm:columns-3 md:columns-4 lg:columns-5 gap-3 space-y-3">
            {images.map((img, i) => (
              <div key={`${img.url}-${i}`} className="break-inside-avoid cursor-pointer overflow-hidden rounded-lg group" onClick={() => setLightboxIndex(i)}>
                <img src={img.url} alt={`${img.game} screenshot`} className="w-full block transition-transform group-hover:scale-105" loading="lazy" />
              </div>
            ))}
          </div>
          {loadingMore && <div className="py-8 text-center text-muted-foreground">加载更多...</div>}
          <div ref={observerRef} className="h-4" />
        </div>
      )}
      </div>

      {lightboxIndex !== null && (
        <ImageLightbox images={images} index={lightboxIndex} onClose={() => setLightboxIndex(null)} onPrev={() => setLightboxIndex((i) => (i !== null && i > 0 ? i - 1 : i))} onNext={() => setLightboxIndex((i) => (i !== null && i < images.length - 1 ? i + 1 : i))} />
      )}
    </div>
  );
}
