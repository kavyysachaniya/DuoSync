export interface BeforeInstallPromptEvent extends Event {
  platforms?: string[];
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt(): Promise<void>;
}

export interface InstallSnapshot {
  canInstall: boolean;
  installing: boolean;
  installed: boolean;
  dismissed: boolean;
  hostLabel: string;
}

export const INSTALL_DISMISSED_KEY = 'duosync_install_dismissed';

export interface InstallEnvironment {
  addEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
  removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) => void;
  matchMedia?: (query: string) => {
    matches: boolean;
    addEventListener?: (type: string, listener: () => void) => void;
    removeEventListener?: (type: string, listener: () => void) => void;
  };
  navigator?: { standalone?: boolean };
  location?: { host?: string };
  sessionStorage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
}

/** True when DuoSync is already running as an installed standalone/PWA window. */
export function isStandaloneMode(env?: Pick<InstallEnvironment, 'matchMedia' | 'navigator'>): boolean {
  if (!env) return false;
  try {
    const standaloneQuery = env.matchMedia?.('(display-mode: standalone)')?.matches ?? false;
    const wcoQuery = env.matchMedia?.('(display-mode: window-controls-overlay)')?.matches ?? false;
    const iosStandalone = env.navigator?.standalone === true;
    return Boolean(standaloneQuery || wcoQuery || iosStandalone);
  } catch {
    return false;
  }
}

function readDismissed(storage?: Pick<Storage, 'getItem'>): boolean {
  try {
    return storage?.getItem(INSTALL_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

function writeDismissed(storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined, value: boolean): void {
  try {
    if (!storage) return;
    if (value) storage.setItem(INSTALL_DISMISSED_KEY, '1');
    else storage.removeItem(INSTALL_DISMISSED_KEY);
  } catch {
    /* storage unavailable */
  }
}

export interface PwaInstallManager {
  init: () => void;
  dispose: () => void;
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => InstallSnapshot;
  dismiss: () => void;
  promptInstall: () => Promise<'accepted' | 'dismissed' | 'unavailable'>;
}

/** Manages Chrome's `beforeinstallprompt` lifecycle so DuoSync can show a native-style install popup. */
export function createPwaInstallManager(env?: InstallEnvironment): PwaInstallManager {
  const listeners = new Set<() => void>();
  let initialized = false;
  let deferredPrompt: BeforeInstallPromptEvent | null = null;
  let installing = false;
  let installed = isStandaloneMode(env);
  let dismissed = readDismissed(env?.sessionStorage);
  const hostLabel = env?.location?.host || 'duosync18.vercel.app';

  const makeSnapshot = (): InstallSnapshot => ({
    canInstall: Boolean(deferredPrompt && !dismissed && !installed && !isStandaloneMode(env)),
    installing,
    installed,
    dismissed,
    hostLabel,
  });

  let snapshot = makeSnapshot();

  const notify = () => {
    const next = makeSnapshot();
    if (
      next.canInstall === snapshot.canInstall &&
      next.installing === snapshot.installing &&
      next.installed === snapshot.installed &&
      next.dismissed === snapshot.dismissed &&
      next.hostLabel === snapshot.hostLabel
    ) {
      return;
    }
    snapshot = next;
    listeners.forEach((fn) => fn());
  };

  const onBeforeInstallPrompt = (event: Event) => {
    event.preventDefault();
    if (isStandaloneMode(env) || installed) return;
    deferredPrompt = event as BeforeInstallPromptEvent;
    notify();
  };

  const onAppInstalled = () => {
    installed = true;
    installing = false;
    deferredPrompt = null;
    dismissed = false;
    writeDismissed(env?.sessionStorage, false);
    notify();
  };

  const onDisplayModeChange = () => {
    if (isStandaloneMode(env)) {
      installed = true;
      deferredPrompt = null;
      notify();
    }
  };

  const mediaQuery = env?.matchMedia?.('(display-mode: standalone)');

  return {
    init() {
      if (initialized || !env) return;
      initialized = true;
      env.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
      env.addEventListener('appinstalled', onAppInstalled);
      mediaQuery?.addEventListener?.('change', onDisplayModeChange);
      if (isStandaloneMode(env)) {
        installed = true;
        notify();
      }
    },

    dispose() {
      if (!initialized || !env) return;
      initialized = false;
      env.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
      env.removeEventListener('appinstalled', onAppInstalled);
      mediaQuery?.removeEventListener?.('change', onDisplayModeChange);
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    getSnapshot() {
      return snapshot;
    },

    dismiss() {
      dismissed = true;
      writeDismissed(env?.sessionStorage, true);
      notify();
    },

    async promptInstall() {
      if (!deferredPrompt || installing) return 'unavailable';
      const promptEvent = deferredPrompt;
      deferredPrompt = null;
      installing = true;
      notify();
      try {
        await promptEvent.prompt();
        const choice = await promptEvent.userChoice;
        if (choice?.outcome === 'accepted') {
          installed = true;
          dismissed = false;
          writeDismissed(env?.sessionStorage, false);
          return 'accepted';
        }
        dismissed = true;
        writeDismissed(env?.sessionStorage, true);
        return 'dismissed';
      } catch {
        dismissed = true;
        writeDismissed(env?.sessionStorage, true);
        return 'dismissed';
      } finally {
        installing = false;
        notify();
      }
    },
  };
}

export const pwaInstall = createPwaInstallManager(
  typeof window !== 'undefined' ? (window as unknown as InstallEnvironment) : undefined
);

if (typeof window !== 'undefined') {
  pwaInstall.init();
}
