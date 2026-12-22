import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, X, ZoomIn, ZoomOut } from 'lucide-react';

export interface ViewerImageItem {
  url: string;
  fileName: string;
  caption?: string;
}

export function ImageViewerModal({
  images,
  initialIndex = 0,
  open,
  onClose,
}: {
  images: ViewerImageItem[];
  initialIndex?: number;
  open: boolean;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(initialIndex);
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    setIndex(initialIndex);
    setZoomed(false);
  }, [initialIndex, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight' && images.length > 1) {
        setIndex((prev) => (prev + 1) % images.length);
        setZoomed(false);
      }
      if (e.key === 'ArrowLeft' && images.length > 1) {
        setIndex((prev) => (prev - 1 + images.length) % images.length);
        setZoomed(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [images.length, onClose, open]);

  if (!open || images.length === 0) return null;
  const current = images[Math.min(index, images.length - 1)];
  if (!current) return null;

  return (
    <div
      className="fixed inset-0 z-[80] bg-[#0F172A]/90 backdrop-blur-sm flex flex-col"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="ดูรูปภาพขนาดเต็ม"
    >
      <div
        className="flex items-center justify-between gap-4 px-4 py-3 text-white bg-black/30 shrink-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="min-w-0">
          <p className="text-sm font-medium truncate">{current.fileName}</p>
          {current.caption && (
            <p className="text-xs text-white/75 truncate">{current.caption}</p>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {images.length > 1 && (
            <span className="text-xs text-white/80 tabular-nums mr-1">
              {index + 1} / {images.length}
            </span>
          )}
          <button
            type="button"
            onClick={() => setZoomed((z) => !z)}
            className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
            title={zoomed ? 'ย่อขนาด' : 'ขยายดูรายละเอียด'}
          >
            {zoomed ? <ZoomOut size={18} /> : <ZoomIn size={18} />}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
            aria-label="ปิดหน้าต่างดูรูปภาพ"
          >
            <X size={18} />
          </button>
        </div>
      </div>

      <div
        className="flex-1 relative flex items-center justify-center p-4 overflow-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {images.length > 1 && (
          <button
            type="button"
            onClick={() => {
              setIndex((prev) => (prev - 1 + images.length) % images.length);
              setZoomed(false);
            }}
            className="absolute left-3 top-1/2 -translate-y-1/2 z-10 p-2.5 rounded-full bg-black/50 hover:bg-black/75 text-white cursor-pointer"
            aria-label="รูปก่อนหน้า"
          >
            <ChevronLeft size={22} />
          </button>
        )}

        <img
          src={current.url}
          alt={current.fileName}
          onClick={() => setZoomed((z) => !z)}
          className={`rounded-lg shadow-2xl transition-transform duration-200 select-none ${
            zoomed
              ? 'max-w-none w-auto max-h-none scale-125 cursor-zoom-out'
              : 'max-w-full max-h-[82vh] object-contain cursor-zoom-in'
          }`}
        />

        {images.length > 1 && (
          <button
            type="button"
            onClick={() => {
              setIndex((prev) => (prev + 1) % images.length);
              setZoomed(false);
            }}
            className="absolute right-3 top-1/2 -translate-y-1/2 z-10 p-2.5 rounded-full bg-black/50 hover:bg-black/75 text-white cursor-pointer"
            aria-label="รูปถัดไป"
          >
            <ChevronRight size={22} />
          </button>
        )}
      </div>
    </div>
  );
}
