import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Trash2, X, ZoomIn, ZoomOut } from 'lucide-react';
import { MenuImageRecord } from '../types';

interface MenuLightboxProps {
  images: MenuImageRecord[];
  initialIndex: number;
  title?: string;
  onClose: () => void;
  onDelete?: (imageId: string) => void;
}

export const MenuLightbox: React.FC<MenuLightboxProps> = ({
  images,
  initialIndex,
  title,
  onClose,
  onDelete,
}) => {
  const [index, setIndex] = useState(initialIndex);
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    setIndex(Math.min(Math.max(0, initialIndex), Math.max(0, images.length - 1)));
    setZoom(1);
  }, [initialIndex, images.length]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft') setIndex((i) => Math.max(0, i - 1));
      if (e.key === 'ArrowRight') setIndex((i) => Math.min(images.length - 1, i + 1));
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [images.length, onClose]);

  if (images.length === 0) return null;
  const current = images[Math.min(index, images.length - 1)];

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-black/95 text-white"
      onClick={onClose}
    >
      <div
        className="flex items-center justify-between border-b border-slate-800 px-4 py-3"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="truncate text-sm font-bold">
          {title || 'お品書き画像'}{' '}
          <span className="ml-2 text-xs text-slate-400">
            ({index + 1} / {images.length})
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))))}
            className="rounded-lg bg-slate-800 p-2 hover:bg-slate-700"
            title="縮小"
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <span className="min-w-[3rem] text-center text-xs font-mono">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(4, Number((z + 0.5).toFixed(1))))}
            className="rounded-lg bg-slate-800 p-2 hover:bg-slate-700"
            title="拡大"
          >
            <ZoomIn className="h-4 w-4" />
          </button>
          {onDelete && (
            <button
              type="button"
              onClick={() => {
                if (window.confirm('このお品書き画像を削除しますか？')) {
                  onDelete(current.id);
                  if (images.length <= 1) onClose();
                }
              }}
              className="rounded-lg bg-rose-900/70 p-2 text-rose-200 hover:bg-rose-800"
              title="画像を削除"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-slate-800 p-2 hover:bg-slate-700"
            title="閉じる"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      <div
        className="relative flex flex-1 items-center justify-center overflow-auto p-3"
        onClick={(e) => e.stopPropagation()}
      >
        {images.length > 1 && index > 0 && (
          <button
            type="button"
            onClick={() => {
              setIndex((i) => Math.max(0, i - 1));
              setZoom(1);
            }}
            className="fixed left-3 top-1/2 z-10 -translate-y-1/2 rounded-full bg-slate-900/80 p-2.5 text-white shadow-lg hover:bg-slate-800"
          >
            <ChevronLeft className="h-6 w-6" />
          </button>
        )}

        <img
          src={current.dataUrl}
          alt="お品書き拡大表示"
          style={{
            transform: `scale(${zoom})`,
            transformOrigin: 'center center',
          }}
          onDoubleClick={() => setZoom((z) => (z > 1 ? 1 : 2.2))}
          className="max-h-full max-w-full select-none rounded object-contain transition-transform duration-150"
        />

        {images.length > 1 && index < images.length - 1 && (
          <button
            type="button"
            onClick={() => {
              setIndex((i) => Math.min(images.length - 1, i + 1));
              setZoom(1);
            }}
            className="fixed right-3 top-1/2 z-10 -translate-y-1/2 rounded-full bg-slate-900/80 p-2.5 text-white shadow-lg hover:bg-slate-800"
          >
            <ChevronRight className="h-6 w-6" />
          </button>
        )}
      </div>
    </div>
  );
};
