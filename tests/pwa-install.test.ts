import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import {
  createPwaInstallManager,
  INSTALL_DISMISSED_KEY,
  isStandaloneMode,
  type BeforeInstallPromptEvent,
  type InstallEnvironment,
} from '../src/services/pwaInstall.ts';

function createFakeEnv(options?: {
  standalone?: boolean;
  iosStandalone?: boolean;
  host?: string;
  initialDismissed?: boolean;
}) {
  const listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
  const store = new Map<string, string>(
    options?.initialDismissed ? [[INSTALL_DISMISSED_KEY, '1']] : []
  );

  const env: InstallEnvironment & {
    emit: (type: string, event: Event) => void;
    store: Map<string, string>;
  } = {
    store,
    location: { host: options?.host ?? 'duosync18.vercel.app' },
    navigator: options?.iosStandalone ? { standalone: true } : {},
    matchMedia: (query: string) => ({
      matches: query === '(display-mode: standalone)' ? Boolean(options?.standalone) : false,
    }),
    sessionStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    },
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(listener);
    },
    removeEventListener(type, listener) {
      listeners.get(type)?.delete(listener);
    },
    emit(type, event) {
      for (const listener of listeners.get(type) ?? []) {
        if (typeof listener === 'function') listener(event);
        else listener.handleEvent(event);
      }
    },
  };
  return env;
}

function makePromptEvent(outcome: 'accepted' | 'dismissed') {
  let prevented = false;
  let prompted = 0;
  const event = {
    preventDefault() {
      prevented = true;
    },
    async prompt() {
      prompted += 1;
    },
    userChoice: Promise.resolve({ outcome, platform: 'web' }),
  } as unknown as BeforeInstallPromptEvent;

  return {
    event,
    wasPrevented: () => prevented,
    promptCount: () => prompted,
  };
}

describe('PWA Chrome install popup', () => {
  it('captures beforeinstallprompt, exposes stable snapshot, and installs cleanly on accept', async () => {
    const env = createFakeEnv({ host: 'duosync18.vercel.app' });
    const manager = createPwaInstallManager(env);
    manager.init();

    const initialSnap = manager.getSnapshot();
    assert.equal(initialSnap.canInstall, false);
    assert.equal(initialSnap.hostLabel, 'duosync18.vercel.app');
    assert.equal(manager.getSnapshot(), initialSnap);

    let notifications = 0;
    const unsub = manager.subscribe(() => {
      notifications += 1;
    });

    const mock = makePromptEvent('accepted');
    env.emit('beforeinstallprompt', mock.event);

    assert.equal(mock.wasPrevented(), true);
    assert.equal(notifications, 1);
    const activeSnap = manager.getSnapshot();
    assert.equal(activeSnap.canInstall, true);
    assert.equal(activeSnap.installing, false);

    const outcome = await manager.promptInstall();
    assert.equal(outcome, 'accepted');
    assert.equal(mock.promptCount(), 1);
    assert.equal(manager.getSnapshot().installed, true);
    assert.equal(manager.getSnapshot().canInstall, false);
    assert.equal(await manager.promptInstall(), 'unavailable');

    unsub();
    manager.dispose();
  });

  it('hides popup for the session when dismissed via button or native cancel', async () => {
    const env = createFakeEnv();
    const manager = createPwaInstallManager(env);
    manager.init();

    const mock = makePromptEvent('dismissed');
    env.emit('beforeinstallprompt', mock.event);
    assert.equal(manager.getSnapshot().canInstall, true);

    manager.dismiss();
    assert.equal(manager.getSnapshot().canInstall, false);
    assert.equal(manager.getSnapshot().dismissed, true);
    assert.equal(env.store.get(INSTALL_DISMISSED_KEY), '1');

    // Dismissing via native Chrome prompt cancel also hides cleanly
    const env2 = createFakeEnv();
    const manager2 = createPwaInstallManager(env2);
    manager2.init();
    const mock2 = makePromptEvent('dismissed');
    env2.emit('beforeinstallprompt', mock2.event);
    const outcome = await manager2.promptInstall();
    assert.equal(outcome, 'dismissed');
    assert.equal(manager2.getSnapshot().canInstall, false);
    assert.equal(env2.store.get(INSTALL_DISMISSED_KEY), '1');
  });

  it('never shows inside an installed standalone window and handles appinstalled', () => {
    const standaloneEnv = createFakeEnv({ standalone: true });
    assert.equal(isStandaloneMode(standaloneEnv), true);
    const manager = createPwaInstallManager(standaloneEnv);
    manager.init();
    const mock = makePromptEvent('accepted');
    standaloneEnv.emit('beforeinstallprompt', mock.event);
    assert.equal(manager.getSnapshot().canInstall, false);

    const iosStandaloneEnv = createFakeEnv({ iosStandalone: true });
    assert.equal(isStandaloneMode(iosStandaloneEnv), true);

    const browserEnv = createFakeEnv();
    const browserManager = createPwaInstallManager(browserEnv);
    browserManager.init();
    const mock2 = makePromptEvent('accepted');
    browserEnv.emit('beforeinstallprompt', mock2.event);
    assert.equal(browserManager.getSnapshot().canInstall, true);
    browserEnv.emit('appinstalled', new Event('appinstalled'));
    assert.equal(browserManager.getSnapshot().installed, true);
    assert.equal(browserManager.getSnapshot().canInstall, false);
  });

  it('ships valid installable manifest.json and sw.js files', () => {
    const root = path.resolve(import.meta.dirname, '..');
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'public/manifest.json'), 'utf8'));
    assert.equal(manifest.id, '/');
    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.prefer_related_applications, false);
    assert.ok(manifest.icons.some((i: { sizes: string; type: string }) => i.sizes === '192x192' && i.type === 'image/png'));
    assert.ok(manifest.icons.some((i: { sizes: string; type: string }) => i.sizes === '512x512' && i.type === 'image/png'));

    const sw = fs.readFileSync(path.join(root, 'public/sw.js'), 'utf8');
    assert.match(sw, /addEventListener\(['"]install['"]/);
    assert.match(sw, /addEventListener\(['"]activate['"]/);
    assert.match(sw, /addEventListener\(['"]fetch['"]/);
  });
});
