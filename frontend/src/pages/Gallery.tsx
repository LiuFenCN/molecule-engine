import { useEffect, useState, useCallback, useRef } from 'react';
import { ImageLightbox } from '@/components/gallery/ImageLightbox';
import { BlogPageHead } from '@/components/blog/BlogPageHead';
import { CathiIcon } from '@/components/blog/CathiIcon';
import type { GalleryImage } from '@/types';

type Album = { name: string; slug: string; count: number; image_count?: number };
type SortMode = 'random' | 'asc' | 'desc';

const SORT_OPTIONS: Array<{ id: SortMode; label: string; icon: 'refresh-cw' | 'chevrons-up-down' }> = [
  { id: 'random', label: '随机', icon: 'refresh-cw' },
  { id: 'asc', label: '时间升序', icon: 'chevrons-up-down' },
  { id: 'desc', label: '时间降序', icon: 'chevrons-up-down' },
];

export default function Gallery() {
  const [albums, setAlbums] = useState<Album[]>([]);
  const [selectedAlbum, setSelectedAlbum] = useState<string>('__all__');
  const [images, setImages] = useState<GalleryImage[]>([]);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [sortBy, setSortBy] = useState<SortMode>('random');
  const observerRef = useRef<HTMLDivElement>(null);
  const LIMIT = 30;

  useEffect(() => {
    fetch('/api/gallery/albums')
      .then((r) => r.json())
      .then((d) => setAlbums(d.albums || []))
      .catch(() => {});
  }, []);

  const loadImages = useCallback(
    (album: string, off: number, append: boolean) => {
      setLoadingMore(true);
      const sortParam = sortBy === 'random' ? '' : '&sort=' + sortBy;
      const url =
        album === '__all__'
          ? `/api/gallery/images?offset=${off}&limit=${LIMIT}${sortParam}`
          : `/api/gallery/images?album=${encodeURIComponent(album)}&offset=${off}&limit=${LIMIT}${sortParam}`;
      fetch(url)
        .then((r) => r.json())
        .then((d) => {
          const newImages: GalleryImage[] = d.images || [];
          setImages((prev) => (append ? [...prev, ...newImages] : newImages));
          setHasMore(newImages.length === LIMIT);
          setLoading(false);
          setLoadingMore(false);
        })
        .catch(() => {
          setLoading(false);
          setLoadingMore(false);
        });
    },
    [sortBy]
  );

  useEffect(() => {
    setImages([]);
    setOffset(0);
    setHasMore(true);
    setLoading(true);
    loadImages(selectedAlbum, 0, false);
  }, [selectedAlbum, loadImages]);

  useEffect(() => {
    if (!observerRef.current) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting && hasMore && !loadingMore) {
          const newOffset = offset + LIMIT;
          setOffset(newOffset);
          loadImages(selectedAlbum, newOffset, true);
        }
      },
      { threshold: 0.1 }
    );
    obs.observe(observerRef.current);
    return () => obs.disconnect();
  }, [offset, hasMore, loadingMore, selectedAlbum, loadImages]);

  const totalImages = albums.reduce((sum, a) => sum + (a.image_count || a.count || 0), 0);

  return (
    <div className="app-blog-container">
      <BlogPageHead
        kicker="GALLERY / 影像档案"
        title="相册"
        description={loading ? '正在读取影像…' : `游戏截图与生活照片，共 ${totalImages} 张`}
      />

      <div className="app-blog-gallery-toolbar">
        <div className="app-blog-gallery-filters" role="group" aria-label="按相册筛选">
          <span className="app-blog-filter-label cathi-caption">ALBUM</span>
          <wa-button
            size="s"
            variant={selectedAlbum === '__all__' ? 'brand' : 'neutral'}
            appearance={selectedAlbum === '__all__' ? 'accent' : 'outlined'}
            onClick={() => setSelectedAlbum('__all__')}
          >
            全部 ({totalImages})
          </wa-button>
          {albums.map((album) => {
            const active = selectedAlbum === album.slug;
            return (
              <wa-button
                key={album.slug}
                size="s"
                variant={active ? 'brand' : 'neutral'}
                appearance={active ? 'accent' : 'outlined'}
                onClick={() => setSelectedAlbum(album.slug)}
              >
                {album.name} ({album.image_count || album.count || 0})
              </wa-button>
            );
          })}
        </div>

        <div className="app-blog-gallery-sort" role="group" aria-label="排序方式">
          <span className="app-blog-filter-label cathi-caption">SORT</span>
          {SORT_OPTIONS.map((option) => {
            const active = sortBy === option.id;
            return (
              <wa-button
                key={option.id}
                size="s"
                variant={active ? 'brand' : 'neutral'}
                appearance={active ? 'accent' : 'outlined'}
                onClick={() => setSortBy(option.id)}
              >
                <CathiIcon name={option.icon} size="xs" />
                {option.label}
              </wa-button>
            );
          })}
        </div>
      </div>

      {loading ? (
        <div className="app-blog-loading" role="status" aria-live="polite">
          <wa-spinner aria-label="加载中"></wa-spinner>
          <span className="cathi-body">正在读取影像…</span>
        </div>
      ) : images.length === 0 ? (
        <div className="cathi-empty">
          <div className="cathi-empty__icon">
            <CathiIcon name="image" size="lg" />
          </div>
          <p className="cathi-empty__title cathi-title">暂无图片</p>
          <p className="cathi-empty__desc cathi-body">这个相册还是空的。</p>
        </div>
      ) : (
        <div className="app-blog-gallery-wrap">
          <div className="app-blog-gallery-grid">
            {images.map((img, i) => (
              <button
                key={`${img.url}-${i}`}
                type="button"
                className="app-blog-gallery-item"
                onClick={() => setLightboxIndex(i)}
                aria-label={`查看大图${img.game ? `：${img.game}` : ''}`}
              >
                <img src={img.url} alt={img.game || '相册图片'} loading="lazy" />
                {img.game ? (
                  <span className="app-blog-gallery-caption cathi-caption">{img.game}</span>
                ) : null}
              </button>
            ))}
          </div>
          {loadingMore ? (
            <div className="app-blog-gallery-more" role="status" aria-live="polite">
              <wa-spinner aria-label="加载更多"></wa-spinner>
            </div>
          ) : null}
          <div ref={observerRef} className="app-blog-gallery-sentinel" aria-hidden="true" />
        </div>
      )}

      {lightboxIndex !== null && (
        <ImageLightbox
          images={images}
          index={lightboxIndex}
          onClose={() => setLightboxIndex(null)}
          onPrev={() => setLightboxIndex((i) => (i !== null && i > 0 ? i - 1 : i))}
          onNext={() => setLightboxIndex((i) => (i !== null && i < images.length - 1 ? i + 1 : i))}
        />
      )}
    </div>
  );
}
