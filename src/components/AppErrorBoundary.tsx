import React from 'react';
import { AlertCircle, RotateCcw } from 'lucide-react';
import { isChunkLoadError } from '../utils/lazyWithRetry';

interface AppErrorBoundaryProps {
  children: React.ReactNode;
  compact?: boolean;
  onRetry?: () => void;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  message: string | null;
  staleRuntime: boolean;
}

const RESUME_RELOAD_KEY = 'duosync_boundary_reload_at';
const RESUME_RELOAD_COOLDOWN_MS = 20_000;

function isStaleResumeError(error: unknown): boolean {
  if (isChunkLoadError(error)) return true;
  const raw = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? '');
  return /#310|more hooks|fewer hooks|hook/i.test(raw);
}

/**
 * Prevents uncaught lazy-chunk or resume render exceptions from unmounting React down to a
 * solid `#000000` body, offering one-tap soft recovery or a full reload instead.
 */
export class AppErrorBoundary extends React.Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = { hasError: false, message: null, staleRuntime: false };

  static getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
    const raw = error instanceof Error ? error.message : '';
    const staleRuntime = isStaleResumeError(error);
    return {
      hasError: true,
      message: raw && raw.length < 180 ? raw : null,
      staleRuntime,
    };
  }

  componentDidCatch(error: unknown): void {
    console.error('DuoSync view interrupted:', error);
    // If an app update invalidated a cached chunk while resuming, auto-reload once safely.
    if (isChunkLoadError(error) && typeof window !== 'undefined') {
      try {
        const now = Date.now();
        const prev = Number(window.sessionStorage.getItem(RESUME_RELOAD_KEY) || 0);
        if (!Number.isFinite(prev) || now - prev > RESUME_RELOAD_COOLDOWN_MS) {
          window.sessionStorage.setItem(RESUME_RELOAD_KEY, String(now));
          window.location.reload();
        }
      } catch {
        /* ignore storage failures */
      }
    }
  }

  private handleTryAgain = () => {
    if (this.state.staleRuntime && !this.props.compact && typeof window !== 'undefined') {
      window.location.reload();
      return;
    }
    this.setState({ hasError: false, message: null, staleRuntime: false });
    this.props.onRetry?.();
  };

  private handleReload = () => {
    if (typeof window !== 'undefined') window.location.reload();
  };

  render(): React.ReactNode {
    if (!this.state.hasError) return this.props.children;

    const containerClass = this.props.compact
      ? 'min-h-[55dvh] flex items-center justify-center p-4 select-none'
      : 'min-h-screen min-h-[100dvh] bg-black text-zinc-100 flex items-center justify-center p-4 sm:p-6 select-none';

    return (
      <div className={containerClass}>
        <div
          role="alert"
          className="w-full max-w-sm rounded-[28px] bg-[#0A0A0F] border border-white/[0.08] p-4 sm:p-5 text-center space-y-3.5 shadow-2xl"
        >
          <div className="px-1 pt-1 space-y-3">
            <div className="w-10 h-10 rounded-[14px] bg-white/5 border border-white/10 flex items-center justify-center mx-auto">
              <AlertCircle className="w-5 h-5 text-amber-400" />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-white">Couldn’t resume this view</h3>
              <p className="text-xs text-zinc-400 leading-relaxed">
                The screen lost its state while switching apps or updating. Refresh to bring it right back.
              </p>
              {this.state.message && !this.state.staleRuntime && (
                <p className="text-[11px] font-mono text-zinc-500 truncate pt-1" title={this.state.message}>
                  {this.state.message}
                </p>
              )}
            </div>
          </div>
          <div className="space-y-2">
            <button
              type="button"
              onClick={this.handleReload}
              className="w-full min-h-[44px] rounded-[11px] bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reload DuoSync</span>
            </button>
            <button
              type="button"
              onClick={this.handleTryAgain}
              className="min-h-[44px] w-full rounded-[11px] bg-black hover:bg-white/5 border border-white/10 text-xs font-medium text-zinc-300 hover:text-white transition-colors cursor-pointer"
            >
              Try Again
            </button>
          </div>
        </div>
      </div>
    );
  }
}
