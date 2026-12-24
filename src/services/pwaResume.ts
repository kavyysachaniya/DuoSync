import { isBackgroundWorkBusy } from '../utils/bgTaskNotification';

export interface PwaResumeEnvironment {
  document: {
    visibilityState: DocumentVisibilityState;
    documentElement: { style: { backgroundColor: string } };
    addEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
    removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
  };
  window: {
    addEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
    removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
    requestAnimationFrame: (cb: FrameRequestCallback) => number;
    cancelAnimationFrame: (id: number) => void;
  };
  updateServiceWorker?: () => void;
  now?: () => number;
}

const RESUME_DEBOUNCE_MS = 120;
const SW_UPDATE_COOLDOWN_MS = 60_000;

/**
 * Recovers Chromium Android WebAPK / standalone PWA surfaces when jumping back from another app.
 *
 * When a `#000000` Android WebAPK loses and re-acquires its GPU surface across the app switcher,
 * Chrome can show a discarded black framebuffer until a composite pass runs. Cycling `html`
 * background `#010101` -> `''` across two animation frames forces a harmless composite commit
 * without breaking `position: fixed` elements or altering `transform`/`opacity`.
 */
export function initPwaResume(env?: PwaResumeEnvironment): () => void {
  if (!env) return () => {};

  const now = env.now ?? (() => Date.now());
  let lastTriggerAt = -Infinity;
  let lastSwUpdateAt = -Infinity;
  let raf1 = 0;
  let raf2 = 0;

  const cancelFrames = () => {
    if (raf1) {
      env.window.cancelAnimationFrame(raf1);
      raf1 = 0;
    }
    if (raf2) {
      env.window.cancelAnimationFrame(raf2);
      raf2 = 0;
    }
  };

  const triggerResumeRecovery = () => {
    if (env.document.visibilityState === 'hidden') return;
    const t = now();
    if (t - lastTriggerAt < RESUME_DEBOUNCE_MS) return;
    lastTriggerAt = t;

    cancelFrames();
    const rootStyle = env.document.documentElement.style;
    raf1 = env.window.requestAnimationFrame(() => {
      raf1 = 0;
      rootStyle.backgroundColor = '#010101';
      raf2 = env.window.requestAnimationFrame(() => {
        raf2 = 0;
        rootStyle.backgroundColor = '';
      });
    });

    if (env.updateServiceWorker && t - lastSwUpdateAt >= SW_UPDATE_COOLDOWN_MS) {
      lastSwUpdateAt = t;
      env.updateServiceWorker();
    }
  };

  const onVisibilityChange = () => {
    if (env.document.visibilityState === 'visible') triggerResumeRecovery();
  };
  const onResume = () => triggerResumeRecovery();
  const onPageShow = () => triggerResumeRecovery();
  const onFocus = () => triggerResumeRecovery();

  env.document.addEventListener('visibilitychange', onVisibilityChange);
  env.document.addEventListener('resume', onResume);
  env.window.addEventListener('pageshow', onPageShow);
  env.window.addEventListener('focus', onFocus);

  return () => {
    cancelFrames();
    env.document.documentElement.style.backgroundColor = '';
    env.document.removeEventListener('visibilitychange', onVisibilityChange);
    env.document.removeEventListener('resume', onResume);
    env.window.removeEventListener('pageshow', onPageShow);
    env.window.removeEventListener('focus', onFocus);
  };
}

export function startBrowserPwaResume(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};
  return initPwaResume({
    document,
    window,
    updateServiceWorker: () => {
      if (!('serviceWorker' in navigator)) return;
      void navigator.serviceWorker
        .getRegistration()
        .then((reg) => reg?.update())
        .catch(() => {
          /* ignore offline check */
        });
      // Also verify live deployed version cleanly so backgrounded PWAs never stay stuck on an old version
      void fetch('/api', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { version?: string } | null) => {
          if (
            data?.version &&
            typeof __APP_VERSION__ === 'string' &&
            data.version !== __APP_VERSION__ &&
            sessionStorage.getItem('duosync_reloaded_ver') !== data.version
          ) {
            const performReload = () => {
              if (sessionStorage.getItem('duosync_reloaded_ver') === data.version) return;
              sessionStorage.setItem('duosync_reloaded_ver', data.version!);
              window.location.reload();
            };
            if (!isBackgroundWorkBusy()) {
              performReload();
            } else {
              window.addEventListener('duosync:bg-work-idle', performReload, { once: true });
            }
          }
        })
        .catch(() => {
          /* ignore transient offline */
        });
    },
  });
}
