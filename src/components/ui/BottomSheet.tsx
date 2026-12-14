import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}

const DISMISS_THRESHOLD_PX = 90;

export const BottomSheet: React.FC<BottomSheetProps> = ({
  open,
  onClose,
  title,
  subtitle,
  children,
}) => {
  const [dragOffset, setDragOffset] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const startYRef = useRef<number | null>(null);
  const dragOffsetRef = useRef(0);

  useEffect(() => {
    if (!open) {
      setDragOffset(0);
      dragOffsetRef.current = 0;
      setIsDragging(false);
      startYRef.current = null;
      return;
    }
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    startYRef.current = e.touches[0].clientY;
    dragOffsetRef.current = 0;
    setIsDragging(true);
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (startYRef.current === null || e.touches.length !== 1) return;
    const delta = e.touches[0].clientY - startYRef.current;
    const clamped = delta > 0 ? delta : 0;
    dragOffsetRef.current = clamped;
    setDragOffset(clamped);
  };

  const finishDrag = () => {
    if (startYRef.current === null) return;
    const finalOffset = dragOffsetRef.current;
    startYRef.current = null;
    dragOffsetRef.current = 0;
    setIsDragging(false);
    setDragOffset(0);
    if (finalOffset > DISMISS_THRESHOLD_PX) {
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="w-full max-w-lg"
        style={{
          transform: dragOffset > 0 ? `translateY(${dragOffset}px)` : undefined,
          transition: isDragging ? 'none' : 'transform 220ms cubic-bezier(0.16, 1, 0.3, 1)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="animate-sheet-up w-full max-h-[88dvh] flex flex-col rounded-t-3xl bg-[#FFFFFF] dark:bg-[#161A22] border-t border-black/10 dark:border-white/10 shadow-2xl overflow-hidden">
          {/* Draggable Grabber + Title Header */}
          <div
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={finishDrag}
            onTouchCancel={finishDrag}
            className="touch-none select-none border-b border-black/[0.06] dark:border-white/[0.08]"
          >
            <div className="flex justify-center pt-2.5 pb-1">
              <span
                aria-hidden="true"
                className="w-10 h-1 rounded-full bg-black/20 dark:bg-white/25"
              />
            </div>
            <div className="flex items-center justify-between px-5 pt-1 pb-3">
              <div className="min-w-0 pr-3">
                <h2 className="text-[17px] font-semibold tracking-tight text-[#14181F] dark:text-[#F3F4F6] truncate">
                  {title}
                </h2>
                {subtitle && (
                  <p className="text-xs text-[#5B6472] dark:text-[#9CA3AF] mt-0.5 truncate">
                    {subtitle}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭弹窗"
                className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-full text-[#5B6472] dark:text-[#9CA3AF] active:bg-black/5 dark:active:bg-white/10"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div className="overflow-y-auto px-5 py-4 safe-bottom">{children}</div>
        </div>
      </div>
    </div>
  );
};
