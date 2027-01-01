import { lazy, type ComponentType } from 'react';

const RELOAD_STORAGE_KEY = 'duosync_chunk_reload_at';
const RELOAD_COOLDOWN_MS = 15_000;
const DEFAULT_RETRY_DELAY_MS = 250;

export interface LazyRetryEnv {
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  reload?: () => void;
  sessionStorage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
}

/** True when an error comes from a stale/evicted split JS chunk or transient import failure. */
export function isChunkLoadError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? `${error.name} ${error.message}`
      : typeof error === 'string'
        ? error
        : '';
  const lower = message.toLowerCase();
  return (
    lower.includes('chunkloaderror') ||
    lower.includes('loading chunk') ||
    lower.includes('failed to fetch dynamically imported module') ||
    lower.includes('importing a module script failed') ||
    lower.includes('error loading dynamically imported module') ||
    lower.includes('unable to preload css') ||
    lower.includes('expected a javascript module script')
  );
}

function defaultStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

function canAutoReload(storage: Pick<Storage, 'getItem' | 'setItem'> | null, nowMs: number): boolean {
  if (!storage) return false;
  try {
    const raw = storage.getItem(RELOAD_STORAGE_KEY);
    if (!raw) return true;
    const last = Number(raw);
    return !Number.isFinite(last) || nowMs - last > RELOAD_COOLDOWN_MS;
  } catch {
    return false;
  }
}

function markAutoReload(storage: Pick<Storage, 'setItem'> | null, nowMs: number): void {
  try {
    storage?.setItem(RELOAD_STORAGE_KEY, String(nowMs));
  } catch {
    /* ignore storage quota or private mode failures */
  }
}

function clearAutoReload(storage: Pick<Storage, 'removeItem'> | null): void {
  try {
    storage?.removeItem(RELOAD_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Retries a dynamic module import once after a brief pause (handling transient mobile wake-up
 * network drops), and reloads once on stale deployed chunk mismatches before surfacing an error.
 */
export async function importWithRetry<T>(
  importer: () => Promise<T>,
  env?: LazyRetryEnv,
  retryDelayMs = DEFAULT_RETRY_DELAY_MS
): Promise<T> {
  const now = env?.now ?? (() => Date.now());
  const sleep =
    env?.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const storage = env?.sessionStorage !== undefined ? env.sessionStorage : defaultStorage();
  const reload =
    env?.reload ??
    (() => {
      if (typeof window !== 'undefined') window.location.reload();
    });

  try {
    const mod = await importer();
    clearAutoReload(storage);
    return mod;
  } catch (firstError) {
    await sleep(retryDelayMs);
    try {
      const mod = await importer();
      clearAutoReload(storage);
      return mod;
    } catch (secondError) {
      const nowMs = now();
      if (isChunkLoadError(secondError) && canAutoReload(storage, nowMs)) {
        markAutoReload(storage, nowMs);
        reload();
        // Keep Suspense resolved only after reload, or fall back quickly if reload is blocked in tests/webviews.
        await sleep(3000);
      }
      throw secondError ?? firstError;
    }
  }
}

/** React.lazy wrapper using `importWithRetry` so transient resume errors never crash to black. */
export function lazyWithRetry<P>(
  importer: () => Promise<{ default: ComponentType<P> }>
): ComponentType<P> {
  return lazy(() => importWithRetry(importer));
}
