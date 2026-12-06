import React from 'react';
import { AlertCircle, RotateCcw } from 'lucide-react';

interface AppErrorBoundaryProps {
  children: React.ReactNode;
  compact?: boolean;
  onRetry?: () => void;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  message: string | null;
}

/**
 * Prevents uncaught lazy-chunk or resume render exceptions from unmounting React down to a
 * solid `#000000` body, offering one-tap soft recovery or a full reload instead.
 */
export class AppErrorBoundary extends React.Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = { hasError: false, message: null };

  static getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
    const raw = error instanceof Error ? error.message : '';
    return {
      hasError: true,
      message: raw && raw.length < 180 ? raw : null,
    };
  }

  componentDidCatch(error: unknown): void {
    console.error('DuoSync view interrupted:', error);
  }

  private handleTryAgain = () => {
    this.setState({ hasError: false, message: null });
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
          className="w-full max-w-sm rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-6 text-center space-y-4 shadow-2xl"
        >
          <div className="w-10 h-10 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center mx-auto">
            <AlertCircle className="w-5 h-5 text-amber-400" />
          </div>
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-white">Couldn’t resume this view</h3>
            <p className="text-xs text-zinc-400 leading-relaxed">
              The screen lost its state while switching apps or updating. Refresh to bring it right back.
            </p>
            {this.state.message && (
              <p className="text-[11px] font-mono text-zinc-500 truncate pt-1" title={this.state.message}>
                {this.state.message}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={this.handleReload}
            className="w-full min-h-[44px] rounded-xl bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reload DuoSync</span>
          </button>
          <button
            type="button"
            onClick={this.handleTryAgain}
            className="min-h-[44px] w-full rounded-xl bg-black hover:bg-white/5 border border-white/10 text-xs font-medium text-zinc-300 hover:text-white transition-colors cursor-pointer"
          >
            Try Again
          </button>
        </div>
      </div>
    );
  }
}
