'use client';

import { X, ChevronLeft, ChevronRight } from 'lucide-react';
import type { GalleryImage } from '@/types';

interface ImageLightboxProps {
  images: GalleryImage[];
  index: number;
  onClose: () => void;
  onPrev: () => void;
  onNext: () => void;
}

export function ImageLightbox({
  images,
  index,
  onClose,
  onPrev,
  onNext,
}: ImageLightboxProps) {
  const image = images[index];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/90">
      <button
        onClick={onClose}
        className="absolute top-4 right-4 text-white/80 hover:text-white z-10"
      >
        <X className="h-6 w-6" />
      </button>

      {index > 0 && (
        <button
          onClick={onPrev}
          className="absolute left-4 text-white/80 hover:text-white z-10"
        >
          <ChevronLeft className="h-8 w-8" />
        </button>
      )}

      {index < images.length - 1 && (
        <button
          onClick={onNext}
          className="absolute right-4 text-white/80 hover:text-white z-10"
        >
          <ChevronRight className="h-8 w-8" />
        </button>
      )}

      <div className="max-w-[90vw] max-h-[90vh]">
        <img
          src={image.url}
          alt={`${image.game} screenshot ${index + 1}`}
          className="max-w-full max-h-[90vh] object-contain"
        />
      </div>

      <div className="absolute bottom-4 text-white/60 text-sm">
        {index + 1} / {images.length}
      </div>
    </div>
  );
}
