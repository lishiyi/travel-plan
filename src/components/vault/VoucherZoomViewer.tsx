import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Sun, Upload, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useWakeLock } from '../../lib/useWakeLock';

const MIN_SCALE = 1;
const MAX_SCALE = 4;
const DOUBLE_TAP_SCALE = 2.2;
const BUTTON_ZOOM_STEP = 0.5;
const DOUBLE_TAP_DELAY_MS = 280;
const DOUBLE_TAP_MAX_DIST_PX = 28;

export interface VoucherZoomViewerProps {
  open: boolean;
  title: string;
  note?: string;
  imageUrl: string;
  onClose: () => void;
  onReplace?: () => void;
}

interface Point {
  x: number;
  y: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function getTouchDistance(t1: React.Touch, t2: React.Touch): number {
  const dx = t1.clientX - t2.clientX;
  const dy = t1.clientY - t2.clientY;
  return Math.hypot(dx, dy);
}

export const VoucherZoomViewer: React.FC<VoucherZoomViewerProps> = ({
  open,
  title,
  note,
  imageUrl,
  onClose,
  onReplace,
}) => {
  const { isActive: isWakeLockActive } = useWakeLock(open);

  const [scale, setScale] = useState(MIN_SCALE);
  const [offset, setOffset] = useState<Point>({ x: 0, y: 0 });
  const [isInteracting, setIsInteracting] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const scaleRef = useRef(MIN_SCALE);
  const offsetRef = useRef<Point>({ x: 0, y: 0 });

  // Touch gesture state
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartScaleRef = useRef(MIN_SCALE);
  const panStartTouchRef = useRef<Point | null>(null);
  const panStartOffsetRef = useRef<Point>({ x: 0, y: 0 });
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const touchMovedRef = useRef(false);

  // Mouse drag state (desktop fallback)
  const mouseDragStartRef = useRef<Point | null>(null);
  const mouseStartOffsetRef = useRef<Point>({ x: 0, y: 0 });

  const clampOffsetForScale = useCallback((nextOffset: Point, nextScale: number): Point => {
    if (nextScale <= MIN_SCALE + 0.001) {
      return { x: 0, y: 0 };
    }
    const stage = stageRef.current;
    const width = stage?.clientWidth ?? 390;
    const height = stage?.clientHeight ?? 520;
    const maxX = ((width * nextScale) - width) / 2;
    const maxY = ((height * nextScale) - height) / 2;
    return {
      x: clamp(nextOffset.x, -maxX, maxX),
      y: clamp(nextOffset.y, -maxY, maxY),
    };
  }, []);

  const applyTransform = useCallback(
    (nextScale: number, nextOffset?: Point) => {
      const clampedScale = clamp(nextScale, MIN_SCALE, MAX_SCALE);
      const rawOffset = clampedScale <= MIN_SCALE + 0.001 ? { x: 0, y: 0 } : (nextOffset ?? offsetRef.current);
      const clampedOffset = clampOffsetForScale(rawOffset, clampedScale);
      scaleRef.current = clampedScale;
      offsetRef.current = clampedOffset;
      setScale(clampedScale);
      setOffset(clampedOffset);
    },
    [clampOffsetForScale]
  );

  const resetZoom = useCallback(() => {
    applyTransform(MIN_SCALE, { x: 0, y: 0 });
  }, [applyTransform]);

  const zoomIn = useCallback(() => {
    applyTransform(Math.round((scaleRef.current + BUTTON_ZOOM_STEP) * 100) / 100);
  }, [applyTransform]);

  const zoomOut = useCallback(() => {
    const next = Math.round((scaleRef.current - BUTTON_ZOOM_STEP) * 100) / 100;
    applyTransform(next <= MIN_SCALE + 0.05 ? MIN_SCALE : next);
  }, [applyTransform]);

  const toggleDoubleTapZoom = useCallback(() => {
    if (scaleRef.current > 1.15) {
      applyTransform(MIN_SCALE, { x: 0, y: 0 });
    } else {
      applyTransform(DOUBLE_TAP_SCALE, { x: 0, y: 0 });
    }
  }, [applyTransform]);

  // Reset transform when opening or switching image
  useEffect(() => {
    if (!open) return;
    scaleRef.current = MIN_SCALE;
    offsetRef.current = { x: 0, y: 0 };
    setScale(MIN_SCALE);
    setOffset({ x: 0, y: 0 });
    setIsInteracting(false);
  }, [open, imageUrl]);

  // Lock body scroll and bind keyboard shortcuts while open
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        zoomIn();
      } else if (e.key === '-') {
        e.preventDefault();
        zoomOut();
      } else if (e.key === '0') {
        e.preventDefault();
        resetZoom();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose, zoomIn, zoomOut, resetZoom]);

  if (!open) return null;

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      pinchStartDistRef.current = getTouchDistance(e.touches[0], e.touches[1]);
      pinchStartScaleRef.current = scaleRef.current;
      panStartTouchRef.current = null;
      touchMovedRef.current = true;
      setIsInteracting(true);
    } else if (e.touches.length === 1) {
      touchMovedRef.current = false;
      pinchStartDistRef.current = null;
      if (scaleRef.current > MIN_SCALE + 0.01) {
        panStartTouchRef.current = {
          x: e.touches[0].clientX,
          y: e.touches[0].clientY,
        };
        panStartOffsetRef.current = { ...offsetRef.current };
        setIsInteracting(true);
      } else {
        panStartTouchRef.current = null;
      }
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2 && pinchStartDistRef.current && pinchStartDistRef.current > 0) {
      const dist = getTouchDistance(e.touches[0], e.touches[1]);
      const ratio = dist / pinchStartDistRef.current;
      const nextScale = clamp(pinchStartScaleRef.current * ratio, MIN_SCALE, MAX_SCALE);
      applyTransform(nextScale, offsetRef.current);
      touchMovedRef.current = true;
      return;
    }

    if (e.touches.length === 1 && panStartTouchRef.current && scaleRef.current > MIN_SCALE + 0.01) {
      const dx = e.touches[0].clientX - panStartTouchRef.current.x;
      const dy = e.touches[0].clientY - panStartTouchRef.current.y;
      if (Math.hypot(dx, dy) > 4) {
        touchMovedRef.current = true;
      }
      applyTransform(scaleRef.current, {
        x: panStartOffsetRef.current.x + dx,
        y: panStartOffsetRef.current.y + dy,
      });
    }
  };

  const lastTouchEndAtRef = useRef<number>(0);

  const handleTouchCancel = () => {
    pinchStartDistRef.current = null;
    panStartTouchRef.current = null;
    lastTapRef.current = null;
    setIsInteracting(false);
    if (scaleRef.current < 1.04) {
      applyTransform(MIN_SCALE, { x: 0, y: 0 });
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    lastTouchEndAtRef.current = Date.now();

    if (e.touches.length === 1 && pinchStartDistRef.current !== null) {
      // Transition smoothly from 2-finger pinch to 1-finger pan
      pinchStartDistRef.current = null;
      if (scaleRef.current > MIN_SCALE + 0.01) {
        panStartTouchRef.current = {
          x: e.touches[0].clientX,
          y: e.touches[0].clientY,
        };
        panStartOffsetRef.current = { ...offsetRef.current };
      }
      return;
    }

    if (e.touches.length === 0) {
      const wasPinch = pinchStartDistRef.current !== null;
      pinchStartDistRef.current = null;
      panStartTouchRef.current = null;
      setIsInteracting(false);

      // Snap near-1x scale cleanly back to 1x centered
      if (scaleRef.current < 1.04) {
        applyTransform(MIN_SCALE, { x: 0, y: 0 });
      }

      // Double-tap detection for clean single taps
      if (!wasPinch && !touchMovedRef.current && e.changedTouches.length === 1) {
        const touch = e.changedTouches[0];
        const now = Date.now();
        const prevTap = lastTapRef.current;
        if (
          prevTap &&
          now - prevTap.time <= DOUBLE_TAP_DELAY_MS &&
          Math.hypot(touch.clientX - prevTap.x, touch.clientY - prevTap.y) <= DOUBLE_TAP_MAX_DIST_PX
        ) {
          if (e.cancelable) {
            e.preventDefault();
          }
          lastTapRef.current = null;
          toggleDoubleTapZoom();
        } else {
          lastTapRef.current = { time: now, x: touch.clientX, y: touch.clientY };
        }
      }
    }
  };

  const handleStageDoubleClick = () => {
    // Ignore synthetic dblclick fired by iOS WebKit right after touch double-tap
    if (Date.now() - lastTouchEndAtRef.current < 700) {
      return;
    }
    toggleDoubleTapZoom();
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (scaleRef.current <= MIN_SCALE + 0.01) return;
    e.preventDefault();
    mouseDragStartRef.current = { x: e.clientX, y: e.clientY };
    mouseStartOffsetRef.current = { ...offsetRef.current };
    setIsInteracting(true);
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!mouseDragStartRef.current) return;
    const dx = e.clientX - mouseDragStartRef.current.x;
    const dy = e.clientY - mouseDragStartRef.current.y;
    applyTransform(scaleRef.current, {
      x: mouseStartOffsetRef.current.x + dx,
      y: mouseStartOffsetRef.current.y + dy,
    });
  };

  const endMouseDrag = () => {
    if (!mouseDragStartRef.current) return;
    mouseDragStartRef.current = null;
    setIsInteracting(false);
  };

  const zoomPercent = Math.round(scale * 100);

  return (
    <div
      id="voucher-zoom-viewer"
      className="fixed inset-0 z-[70] bg-white text-[#14181F] flex flex-col safe-top safe-bottom"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      {/* Top Bar with Safe-Area Breathing Room & Wake Lock Pill */}
      <div className="px-4 pt-3 pb-3 flex items-center justify-between gap-2 border-b border-black/10 bg-white shrink-0">
        <div className="min-w-0 flex-1 pr-1">
          <div className="flex items-center gap-2 min-w-0">
            <p className="text-sm font-bold truncate text-[#14181F]">{title}</p>
            {isWakeLockActive && (
              <span
                id="voucher-wakelock-pill"
                className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/12 border border-amber-500/25 text-amber-800 text-xs font-semibold"
              >
                <Sun className="w-3 h-3 shrink-0" />
                屏幕常亮
              </span>
            )}
          </div>
          <p className="text-xs text-[#5B6472] mt-0.5 truncate">
            高对比纯白底 · 双指捏合或双击缩放，单指拖拽查看细节
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onReplace && (
            <button
              type="button"
              onClick={onReplace}
              className="min-h-[44px] px-3 rounded-full bg-black/[0.05] active:bg-black/10 text-xs font-semibold text-[#14181F] flex items-center gap-1"
            >
              <Upload className="w-3.5 h-3.5" />
              换图
            </button>
          )}
          <button
            id="voucher-viewer-close-btn"
            type="button"
            onClick={onClose}
            aria-label="关闭全屏凭证"
            className="min-w-[44px] min-h-[44px] rounded-full bg-black/[0.06] active:bg-black/12 text-[#14181F] flex items-center justify-center shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Pure White Pinch/Double-Tap/Pan Stage */}
      <div
        ref={stageRef}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchCancel}
        onDoubleClick={handleStageDoubleClick}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={endMouseDrag}
        onMouseLeave={endMouseDrag}
        style={{ touchAction: 'none' }}
        className={`relative flex-1 overflow-hidden bg-white flex items-center justify-center p-4 select-none ${
          scale > 1.01 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'
        }`}
      >
        <img
          src={imageUrl}
          alt={title}
          draggable={false}
          style={{
            transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
            transition: isInteracting ? 'none' : 'transform 180ms cubic-bezier(0.2, 0.8, 0.2, 1)',
          }}
          className="max-w-full max-h-full object-contain pointer-events-none will-change-transform"
        />
      </div>

      {/* Bottom Note + Accessible Zoom Control Bar */}
      <div className="px-4 pt-2.5 pb-3 border-t border-black/10 bg-white shrink-0 space-y-2">
        {note && (
          <p className="text-xs text-center text-[#5B6472] leading-snug line-clamp-2">{note}</p>
        )}
        <div className="flex items-center justify-center gap-2">
          <button
            id="voucher-zoom-out-btn"
            type="button"
            onClick={zoomOut}
            disabled={scale <= MIN_SCALE + 0.01}
            aria-label="缩小"
            className="min-w-[44px] min-h-[44px] px-3.5 rounded-xl bg-black/[0.05] active:bg-black/10 disabled:opacity-35 text-xs font-semibold text-[#14181F] inline-flex items-center justify-center gap-1"
          >
            <ZoomOut className="w-4 h-4 shrink-0" />
            <span>缩小</span>
          </button>

          <button
            id="voucher-zoom-reset-btn"
            type="button"
            onClick={resetZoom}
            aria-label="重置缩放到 100%"
            className="min-w-[80px] min-h-[44px] px-3.5 rounded-xl bg-black/[0.06] active:bg-black/12 text-xs font-bold tabular-nums text-[#14181F] inline-flex items-center justify-center"
          >
            {zoomPercent}%
          </button>

          <button
            id="voucher-zoom-in-btn"
            type="button"
            onClick={zoomIn}
            disabled={scale >= MAX_SCALE - 0.01}
            aria-label="放大"
            className="min-w-[44px] min-h-[44px] px-3.5 rounded-xl bg-black/[0.05] active:bg-black/10 disabled:opacity-35 text-xs font-semibold text-[#14181F] inline-flex items-center justify-center gap-1"
          >
            <ZoomIn className="w-4 h-4 shrink-0" />
            <span>放大</span>
          </button>
        </div>
      </div>
    </div>
  );
};
