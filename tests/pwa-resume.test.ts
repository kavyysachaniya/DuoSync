import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { initPwaResume, type PwaResumeEnvironment } from '../src/services/pwaResume.ts';
import { importWithRetry, isChunkLoadError } from '../src/utils/lazyWithRetry.ts';

function createResumeHarness(initialTime = 1_000) {
  let time = initialTime;
  const docListeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
  const winListeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
  const pendingFrames = new Map<number, FrameRequestCallback>();
  let nextFrameId = 1;
  let swUpdates = 0;

  const env: PwaResumeEnvironment = {
    document: {
      visibilityState: 'visible',
      documentElement: { style: { backgroundColor: '' } },
      addEventListener(type, fn) {
        if (!docListeners.has(type)) docListeners.set(type, new Set());
        docListeners.get(type)!.add(fn);
      },
      removeEventListener(type, fn) {
        docListeners.get(type)?.delete(fn);
      },
    },
    window: {
      addEventListener(type, fn) {
        if (!winListeners.has(type)) winListeners.set(type, new Set());
        winListeners.get(type)!.add(fn);
      },
      removeEventListener(type, fn) {
        winListeners.get(type)?.delete(fn);
      },
      requestAnimationFrame(cb) {
        const id = nextFrameId++;
        pendingFrames.set(id, cb);
        return id;
      },
      cancelAnimationFrame(id) {
        pendingFrames.delete(id);
      },
    },
    updateServiceWorker() {
      swUpdates += 1;
    },
    now: () => time,
  };

  const emitDoc = (type: string) => {
    for (const fn of docListeners.get(type) ?? []) {
      if (typeof fn === 'function') fn({} as Event);
      else fn.handleEvent({} as Event);
    }
  };
  const emitWin = (type: string) => {
    for (const fn of winListeners.get(type) ?? []) {
      if (typeof fn === 'function') fn({} as Event);
      else fn.handleEvent({} as Event);
    }
  };
  const flushOneFrame = () => {
    const entries = [...pendingFrames.entries()];
    pendingFrames.clear();
    for (const [, cb] of entries) cb(time);
  };

  return {
    env,
    emitDoc,
    emitWin,
    flushOneFrame,
    advance: (ms: number) => {
      time += ms;
    },
    bg: () => env.document.documentElement.style.backgroundColor,
    swUpdates: () => swUpdates,
    pendingFrameCount: () => pendingFrames.size,
  };
}

describe('PWA resume surface recovery', () => {
  it('cycles backgroundColor across 2 animation frames on visibility resume without leaving overrides behind', () => {
    const h = createResumeHarness(5_000);
    const stop = initPwaResume(h.env);

    h.env.document.visibilityState = 'hidden';
    h.emitDoc('visibilitychange');
    assert.equal(h.pendingFrameCount(), 0);

    h.env.document.visibilityState = 'visible';
    h.emitDoc('visibilitychange');
    assert.equal(h.pendingFrameCount(), 1);

    h.flushOneFrame();
    assert.equal(h.bg(), '#010101');
    assert.equal(h.pendingFrameCount(), 1);

    h.flushOneFrame();
    assert.equal(h.bg(), '');
    assert.equal(h.pendingFrameCount(), 0);
    assert.equal(h.swUpdates(), 1);

    stop();
  });

  it('debounces simultaneous focus/pageshow/resume events and rate-limits SW update checks', () => {
    const h = createResumeHarness(5_000);
    const stop = initPwaResume(h.env);

    h.emitWin('pageshow');
    h.emitWin('focus');
    h.emitDoc('resume');
    assert.equal(h.swUpdates(), 1);
    assert.equal(h.pendingFrameCount(), 1);

    // 500ms later: triggers repaint, still throttles SW check until 60s
    h.advance(500);
    h.emitWin('focus');
    assert.equal(h.swUpdates(), 1);

    // 61s later: checks SW update again
    h.advance(61_000);
    h.emitDoc('resume');
    assert.equal(h.swUpdates(), 2);

    stop();
    assert.equal(h.bg(), '');
    assert.equal(h.pendingFrameCount(), 0);
  });
});

describe('lazy chunk retry guard', () => {
  it('detects dynamic import / MIME chunk errors reliably', () => {
    assert.equal(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module')), true);
    assert.equal(isChunkLoadError(new Error('Expected a JavaScript module script')), true);
    assert.equal(isChunkLoadError(new Error('Regular runtime bug')), false);
  });

  it('retries once on transient network blip and resolves without reloading', async () => {
    let attempts = 0;
    let reloads = 0;
    const store = new Map<string, string>([['duosync_chunk_reload_at', '100']]);
    const result = await importWithRetry(
      async () => {
        attempts += 1;
        if (attempts === 1) throw new TypeError('Failed to fetch dynamically imported module');
        return { default: 'ok' };
      },
      {
        sleep: async () => {},
        reload: () => {
          reloads += 1;
        },
        sessionStorage: {
          getItem: (k) => store.get(k) ?? null,
          setItem: (k, v) => {
            store.set(k, v);
          },
          removeItem: (k) => {
            store.delete(k);
          },
        },
      }
    );
    assert.equal(attempts, 2);
    assert.equal(reloads, 0);
    assert.deepEqual(result, { default: 'ok' });
    assert.equal(store.has('duosync_chunk_reload_at'), false);
  });

  it('reloads at most once per 15s cooldown on persistent stale chunk failures', async () => {
    let nowMs = 50_000;
    let reloads = 0;
    const store = new Map<string, string>();
    const env = {
      now: () => nowMs,
      sleep: async () => {},
      reload: () => {
        reloads += 1;
      },
      sessionStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      },
    };

    await assert.rejects(() =>
      importWithRetry(async () => {
        throw new Error('Failed to fetch dynamically imported module');
      }, env)
    );
    assert.equal(reloads, 1);

    // Within 15s cooldown: throws directly to ErrorBoundary without another reload loop
    nowMs += 3_000;
    await assert.rejects(() =>
      importWithRetry(async () => {
        throw new Error('Failed to fetch dynamically imported module');
      }, env)
    );
    assert.equal(reloads, 1);
  });
});
