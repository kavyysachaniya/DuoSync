// This browser's side of Web Push: support, permission, subscribing and keeping the server's copy current.
import { api } from './apiClient';

/** Which account turned notifications on in this browser. Not a secret, and kept across a lost session on purpose. */
const OWNER_KEY = 'dsPushUser';

export type PushSupport = 'supported' | 'needs-install' | 'unsupported';
export type EnableProblem = Exclude<PushSupport, 'supported'> | 'denied' | 'dismissed' | 'unavailable' | 'failed';

export const PROBLEM_HELP: Record<EnableProblem, string> = {
  'needs-install': 'On iPhone and iPad, first add DuoSync to your Home Screen (Share, then “Add to Home Screen”), open it from there, and turn reminders on in Account & Settings.',
  unsupported: 'This browser cannot show notifications. Try Chrome, Edge, Firefox or Safari on a recent device.',
  denied: 'Notifications are blocked for DuoSync. Allow them in your browser or phone settings, then turn reminders on in Account & Settings.',
  dismissed: 'Permission was not given. You can turn reminders on any time in Account & Settings.',
  unavailable: 'Notifications are not set up on the server yet. You can turn reminders on later in Account & Settings.',
  failed: 'Could not set up notifications on this device. Check your connection and try again.',
};

export function pushSupport(): PushSupport {
  if (typeof window === 'undefined') return 'unsupported';
  const apple = /iphone|ipad|ipod/i.test(navigator.userAgent) || (/macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const installed = window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
  const capable = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  // Apple allows push only for a web app added to the Home Screen.
  if (apple && !installed) return 'needs-install';
  return capable ? 'supported' : 'unsupported';
}

export const localTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

const owner = () => {
  try {
    return localStorage.getItem(OWNER_KEY);
  } catch {
    return null;
  }
};
const setOwner = (userId: string | null) => {
  try {
    if (userId) localStorage.setItem(OWNER_KEY, userId);
    else localStorage.removeItem(OWNER_KEY);
  } catch {
    /* storage unavailable */
  }
};

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timed out')), ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** The app's one service worker, registered at start-up (main.tsx). */
async function registration(): Promise<ServiceWorkerRegistration> {
  if (!(await navigator.serviceWorker.getRegistration())) await navigator.serviceWorker.register('/sw.js');
  return withTimeout(navigator.serviceWorker.ready, 10_000);
}

function keyBytes(base64Url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(base64Url.length / 4) * 4, '=');
  const raw = atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function deviceLabel(): string {
  const ua = navigator.userAgent;
  const system = /iphone/i.test(ua) ? 'iPhone' : /ipad/i.test(ua) ? 'iPad' : /android/i.test(ua) ? 'Android' : /windows/i.test(ua) ? 'Windows' : /mac os/i.test(ua) ? 'Mac' : 'Device';
  const browser = /edg\//i.test(ua) ? 'Edge' : /firefox/i.test(ua) ? 'Firefox' : /samsungbrowser/i.test(ua) ? 'Samsung Internet' : /chrome|crios/i.test(ua) ? 'Chrome' : /safari/i.test(ua) ? 'Safari' : 'Browser';
  return `${browser} on ${system}`;
}

/** Subscribes this browser with the server's current key and records it for the signed-in account. */
async function subscribe(publicKey: string): Promise<void> {
  const reg = await registration();
  const wanted = keyBytes(publicKey);
  let subscription = await reg.pushManager.getSubscription();
  // A subscription made with an older server key cannot be used any more.
  const used = subscription?.options?.applicationServerKey;
  if (subscription && used && new Uint8Array(used).join() !== wanted.join()) {
    await subscription.unsubscribe();
    subscription = null;
  }
  // The first subscription on a device can take a while: the browser has to register with its push service first.
  subscription ??= await withTimeout(reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: wanted }), 60_000);
  const json = subscription.toJSON();
  await api.push.subscribe({ endpoint: subscription.endpoint, keys: { p256dh: json.keys?.p256dh ?? '', auth: json.keys?.auth ?? '' }, device: deviceLabel() });
}

/**
 * Asks for permission (only if it was never answered) and sets this browser up.
 * Call straight from a tap: browsers ignore a permission request that does not follow one.
 */
export async function enablePush(userId: string): Promise<{ ok: true } | { ok: false; reason: EnableProblem }> {
  const support = pushSupport();
  if (support !== 'supported') return { ok: false, reason: support };
  try {
    let permission = Notification.permission;
    if (permission === 'default') permission = await Notification.requestPermission();
    if (permission === 'denied') return { ok: false, reason: 'denied' };
    if (permission !== 'granted') return { ok: false, reason: 'dismissed' };
    const config = await api.push.config();
    if (!config.configured || !config.publicKey) return { ok: false, reason: 'unavailable' };
    await subscribe(config.publicKey);
    setOwner(userId);
    return { ok: true };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

/** Whether this browser is set up to receive this account's notifications. */
export async function deviceSubscribed(userId: string): Promise<boolean> {
  if (pushSupport() !== 'supported' || Notification.permission !== 'granted' || owner() !== userId) return false;
  try {
    return Boolean(await (await registration()).pushManager.getSubscription());
  } catch {
    return false;
  }
}

/** Turns notifications off for this browser. Never blocks for long and never throws. */
export async function disablePush(options: { tellServer: boolean }): Promise<void> {
  setOwner(null);
  if (pushSupport() !== 'supported') return;
  try {
    await withTimeout(
      (async () => {
        const subscription = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
        if (!subscription) return;
        // After signing out the server ignores the old subscription by itself, so it need not be told.
        if (options.tellServer) await api.push.unsubscribe(subscription.endpoint).catch(() => undefined);
        await subscription.unsubscribe();
      })(),
      5000
    );
  } catch {
    /* nothing more to do */
  }
}

/** On start-up: refresh the server's copy of this browser's subscription and the timezone. Silent. */
export async function syncPush(userId: string): Promise<void> {
  try {
    const { preferences } = await api.push.preferences();
    if (preferences.chosen && preferences.timezone !== localTimezone()) await api.push.savePreferences({ timezone: localTimezone() });
    if (owner() !== userId || pushSupport() !== 'supported' || Notification.permission !== 'granted') return;
    const config = await api.push.config();
    if (config.configured && config.publicKey) await subscribe(config.publicKey);
  } catch {
    /* tried again at the next start */
  }
}
