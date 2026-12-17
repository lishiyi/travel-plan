import React from 'react';
import { AlertTriangle, RefreshCw, RotateCcw } from 'lucide-react';
import { getCurrentBuildId } from '../../lib/ios';

const CHUNK_RELOAD_KEY_PREFIX = 'tp_chunk_reload_v1:';
const CHUNK_ERROR_RE =
  /Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk|ChunkLoadError|Unable to preload CSS/i;

export function isChunkLoadError(error: Error | null | undefined): boolean {
  if (!error) return false;
  if (error.name === 'ChunkLoadError') return true;
  return CHUNK_ERROR_RE.test(error.message || '');
}

function tryAutoReloadOnceForChunkError(buildId: string): boolean {
  if (typeof window === 'undefined' || typeof sessionStorage === 'undefined') return false;
  const key = `${CHUNK_RELOAD_KEY_PREFIX}${buildId || 'unknown'}`;
  try {
    if (sessionStorage.getItem(key) === '1') {
      return false;
    }
    sessionStorage.setItem(key, '1');
    window.location.reload();
    return true;
  } catch {
    return false;
  }
}

export interface ErrorBoundaryFallbackProps {
  error: Error | null;
  reset: () => void;
}

export interface ErrorBoundaryProps {
  children: React.ReactNode;
  resetKey?: string | number;
  title?: string;
  description?: string;
  autoReloadOnChunkError?: boolean;
  onReset?: () => void;
  fallback?: (props: ErrorBoundaryFallbackProps) => React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  reloadingForChunk: boolean;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    error: null,
    reloadingForChunk: false,
  };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    console.error('ErrorBoundary caught render/chunk failure:', error, errorInfo);
    if (this.props.autoReloadOnChunkError && isChunkLoadError(error)) {
      const triggered = tryAutoReloadOnceForChunkError(getCurrentBuildId());
      if (triggered) {
        this.setState({ reloadingForChunk: true });
      }
    }
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, error: null, reloadingForChunk: false });
    }
  }

  private handleReset = () => {
    this.props.onReset?.();
    this.setState({ hasError: false, error: null, reloadingForChunk: false });
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    if (this.state.reloadingForChunk) {
      return (
        <div className="px-4 py-12 flex flex-col items-center justify-center gap-3 text-sm text-[#5B6472] dark:text-[#9CA3AF]">
          <div className="w-6 h-6 rounded-full border-2 border-[var(--accent)] border-t-transparent animate-spin" />
          <span>检测到新版本资源，正在自动刷新…</span>
        </div>
      );
    }

    if (this.props.fallback) {
      return this.props.fallback({
        error: this.state.error,
        reset: this.handleReset,
      });
    }

    const title = this.props.title ?? '离线资源缺失或页面加载失败';
    const description =
      this.props.description ??
      '模块加载中断或页面渲染遇到异常。请尝试重新加载，若刚发布新版本也可刷新应用。';

    return (
      <div className="px-4 py-10 flex items-center justify-center">
        <div
          role="alert"
          className="w-full max-w-md surface-card rounded-2xl p-5 border border-black/[0.08] dark:border-white/[0.1] space-y-4 text-center"
        >
          <div className="w-12 h-12 mx-auto rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-base font-bold text-[#14181F] dark:text-[#F3F4F6]">{title}</h2>
            <p className="text-xs leading-relaxed text-[#5B6472] dark:text-[#9CA3AF]">
              {description}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2.5 pt-1">
            <button
              type="button"
              onClick={this.handleReset}
              className="min-h-[44px] px-3.5 rounded-xl bg-[var(--accent-btn)] text-white text-sm font-semibold flex items-center justify-center gap-1.5 active:scale-[0.99] transition-transform"
            >
              <RotateCcw className="w-4 h-4 shrink-0" />
              重试加载
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[44px] px-3.5 rounded-xl bg-black/[0.06] dark:bg-white/[0.1] text-[#14181F] dark:text-[#F3F4F6] text-sm font-semibold flex items-center justify-center gap-1.5 active:scale-[0.99] transition-transform"
            >
              <RefreshCw className="w-4 h-4 shrink-0" />
              刷新应用
            </button>
          </div>
        </div>
      </div>
    );
  }
}
