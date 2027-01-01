// Live Service Worker notification tracker for backgrounded PWA tasks
// (photo uploads, Drive folder sync, and Drive account migration).
// Replaces a single in-place notification tag while backgrounded without interrupting active foreground use.

const lastSentAt = new Map<string, number>();
const activeBackgroundedTags = new Set<string>();

function canUseSwNotifications(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof document !== 'undefined' &&
    'Notification' in window &&
    Notification.permission === 'granted' &&
    'serviceWorker' in navigator
  );
}

export async function clearBgTaskNotification(tag: string): Promise<void> {
  activeBackgroundedTags.delete(tag);
  lastSentAt.delete(tag);
  if (!canUseSwNotifications()) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    const list = await reg.getNotifications({ tag });
    for (const n of list) n.close();
  } catch {
    // Notification tray cleanup unavailable
  }
}

export async function updateBgTaskNotification(opts: {
  tag: string;
  title: string;
  body: string;
  url?: string;
  force?: boolean;
}): Promise<void> {
  if (!canUseSwNotifications()) return;
  if (document.visibilityState !== 'hidden') return;

  const now = Date.now();
  const prev = lastSentAt.get(opts.tag) ?? 0;
  if (!opts.force && now - prev < 1100) return;
  lastSentAt.set(opts.tag, now);
  activeBackgroundedTags.add(opts.tag);

  try {
    const reg = await navigator.serviceWorker.ready;
    if (document.visibilityState !== 'hidden') return;
    await reg.showNotification(opts.title, {
      body: opts.body,
      tag: opts.tag,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      silent: true,
      data: { url: opts.url ?? '/' },
    } as NotificationOptions);
  } catch {
    // SW notification permission or platform restriction
  }
}

export async function finishBgTaskNotification(opts: {
  tag: string;
  title: string;
  body: string;
  url?: string;
}): Promise<void> {
  if (!canUseSwNotifications()) return;
  const wasBackgrounded = document.visibilityState === 'hidden' || activeBackgroundedTags.has(opts.tag);
  activeBackgroundedTags.delete(opts.tag);
  lastSentAt.delete(opts.tag);
  if (!wasBackgrounded) return;

  try {
    const reg = await navigator.serviceWorker.ready;
    if (document.visibilityState !== 'hidden') return;
    await reg.showNotification(opts.title, {
      body: opts.body,
      tag: opts.tag,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      renotify: true,
      silent: false,
      data: { url: opts.url ?? '/' },
    } as NotificationOptions);
  } catch {
    // Silent fallback
  }
}

let activeBgWorkCount = 0;

/** Returns true while backgrounded uploads, Drive sync, or migration work holds a Web Lock. */
export function isBackgroundWorkBusy(): boolean {
  return activeBgWorkCount > 0;
}

/**
 * Acquires a Web Lock while background work runs so Chromium Android/Desktop
 * avoids freezing the backgrounded PWA mid-upload or mid-migration.
 */
export async function withBackgroundWorkLock<T>(lockName: string, work: () => Promise<T>): Promise<T> {
  activeBgWorkCount += 1;
  const done = () => {
    activeBgWorkCount = Math.max(0, activeBgWorkCount - 1);
    if (activeBgWorkCount === 0 && typeof window !== 'undefined') {
      window.dispatchEvent(new Event('duosync:bg-work-idle'));
    }
  };
  if (typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function') {
    let workStarted = false;
    try {
      return await navigator.locks.request(lockName, () => {
        workStarted = true;
        return work();
      });
    } catch (err) {
      if (workStarted) throw err;
      return await work();
    } finally {
      done();
    }
  }
  try {
    return await work();
  } finally {
    done();
  }
}

export function nudgeNotificationPermissionOnce(): void {
  if (
    typeof window !== 'undefined' &&
    'Notification' in window &&
    Notification.permission === 'default' &&
    typeof Notification.requestPermission === 'function'
  ) {
    void Notification.requestPermission().catch(() => undefined);
  }
}
