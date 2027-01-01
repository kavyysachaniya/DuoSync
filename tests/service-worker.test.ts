// The service worker's push handling, run against a stand-in for the browser.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import vm from 'node:vm';

function worker(
  windows: { url: string }[] = [],
  opts?: {
    fetchImpl?: (req: any) => Promise<any>;
    initialCaches?: Record<string, Record<string, any>>;
  }
) {
  const handlers: Record<string, (event: any) => void> = {};
  const shown: { title: string; options: any }[] = [];
  const log: unknown[] = [];
  const cacheStores = new Map<string, Map<string, any>>();
  for (const [name, entries] of Object.entries(opts?.initialCaches ?? {})) {
    cacheStores.set(name, new Map(Object.entries(entries)));
  }
  const cachesMock = {
    keys: async () => [...cacheStores.keys()],
    delete: async (k: string) => cacheStores.delete(k),
    open: async (name: string) => {
      if (!cacheStores.has(name)) cacheStores.set(name, new Map());
      const store = cacheStores.get(name)!;
      return {
        put: async (req: any, res: any) => {
          const raw = typeof req === 'string' ? req : req.url;
          store.set(new URL(raw, 'https://duosync.test').href, res);
        },
      };
    },
    match: async (req: any) => {
      const raw = typeof req === 'string' ? req : req.url;
      const key = new URL(raw, 'https://duosync.test').href;
      for (const store of cacheStores.values()) {
        if (store.has(key)) return store.get(key);
      }
      return undefined;
    },
  };
  class FakeResponse {
    status: number;
    type: string;
    body: unknown;
    headers: { get: (k: string) => string | null };
    constructor(body: unknown, init?: { status?: number; type?: string; headers?: Record<string, string> }) {
      this.body = body;
      this.status = init?.status ?? 200;
      this.type = init?.type ?? 'basic';
      const hdrs = Object.fromEntries(
        Object.entries(init?.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v])
      );
      this.headers = { get: (k: string) => hdrs[k.toLowerCase()] ?? null };
    }
    clone() {
      return this;
    }
  }
  const clients = windows.map((w) => ({
    url: w.url,
    focus: async () => void log.push(['focus', w.url]),
    postMessage: (m: unknown) => void log.push(['message', m]),
  }));
  const self = {
    location: { origin: 'https://duosync.test' },
    addEventListener: (type: string, fn: (e: any) => void) => (handlers[type] = fn),
    registration: { showNotification: async (title: string, options: unknown) => void shown.push({ title, options }) },
    clients: { matchAll: async () => clients, openWindow: async (url: string) => void log.push(['open', url]), claim: () => {} },
    skipWaiting: () => {},
  };
  vm.runInNewContext(fs.readFileSync(path.resolve(import.meta.dirname, '../public/sw.js'), 'utf8'), {
    self,
    caches: cachesMock,
    URL,
    fetch: opts?.fetchImpl ?? (() => Promise.reject(new Error('offline'))),
    Response: FakeResponse,
  });
  const dispatch = async (type: string, event: Record<string, unknown>) => {
    let work: Promise<unknown> = Promise.resolve();
    handlers[type]({
      ...event,
      waitUntil: (p: Promise<unknown>) => (work = p),
      respondWith: (p: Promise<unknown>) => (work = p),
    });
    return work;
  };
  return { shown, log, dispatch, handlers, cacheStores, FakeResponse };
}
const push = (payload: unknown) => ({ data: { json: () => (typeof payload === 'string' ? JSON.parse(payload) : payload) } });
const click = (url: unknown) => ({ notification: { data: { url }, close: () => {} } });
const plain = (v: unknown) => JSON.parse(JSON.stringify(v));

describe('service worker push', () => {
  it('shows the message it was sent', async () => {
    const w = worker();
    await w.dispatch('push', push({ title: 'DuoSync', body: 'Log your vitals', url: '/?open=health', tag: 'vitals' }));
    const shown = plain(w.shown[0]);
    assert.equal(shown.title, 'DuoSync');
    assert.equal(shown.options.body, 'Log your vitals');
    assert.equal(shown.options.icon, '/icon-192.png');
    assert.equal(shown.options.badge, '/icon-192.png');
    assert.equal(shown.options.tag, 'vitals');
    assert.equal(shown.options.renotify, false);
    assert.deepEqual(shown.options.vibrate, [120, 60, 120]);
    assert.equal(typeof shown.options.timestamp, 'number');
    assert.deepEqual(shown.options.data, { url: '/?open=health' });
  });

  it('allows deep links to specific upcoming dates and checklist items', async () => {
    const w = worker();
    const target = '/?open=dates&sub=upcoming&upcomingId=11111111-2222-3333-4444-555555555555&check=chk-abc_1';
    await w.dispatch('push', push({ title: 'DuoSync · Prep Reminder', body: 'Book table', url: target, tag: 'date-chk:1' }));
    assert.equal(w.shown[0].options.data.url, target);
  });

  it('copes with missing, broken or odd data', async () => {
    for (const event of [{ data: null }, push('not json'), push({}), push({ title: 5, body: null, url: 'https://evil.example/' }), push(null)]) {
      const w = worker();
      await w.dispatch('push', event);
      assert.equal(w.shown[0].title, 'DuoSync');
      assert.ok(w.shown[0].options.body.length > 0);
      assert.equal(w.shown[0].options.data.url, '/');
    }
  });

  it('brings an open app forward and tells it where to go', async () => {
    const w = worker([{ url: 'https://duosync.test/' }]);
    await w.dispatch('notificationclick', click('/?open=notifications'));
    assert.deepEqual(plain(w.log), [['focus', 'https://duosync.test/'], ['message', { type: 'duosync:open', url: '/?open=notifications' }]]);
  });

  it('opens the app when it is closed, and only ever its own screens', async () => {
    for (const [asked, opened] of [
      ['/?open=health', '/?open=health'],
      ['/?open=health&cycle=1', '/?open=health&cycle=1'],
      ['/?open=health&who=partner&cycle=1', '/?open=health&who=partner&cycle=1'],
      ['/?open=notifications&thread=11111111-1111-1111-1111-111111111111', '/?open=notifications&thread=11111111-1111-1111-1111-111111111111'],
      ['/?open=notifications&notif=11111111-1111-1111-1111-111111111111', '/?open=notifications&notif=11111111-1111-1111-1111-111111111111'],
      ['https://evil.example/', '/'],
      ['//evil.example', '/'],
      ['/?open=health&x=1', '/'],
      [undefined, '/'],
    ]) {
      const w = worker([{ url: 'https://other.example/' }]);
      await w.dispatch('notificationclick', click(asked));
      assert.deepEqual(plain(w.log), [['open', opened]], String(asked));
    }
  });

  it('keeps its caching handlers', () => {
    assert.deepEqual(Object.keys(worker().handlers).sort(), ['activate', 'fetch', 'install', 'notificationclick', 'push', 'pushsubscriptionchange']);
  });
});

function makeReq(url: string, init?: { mode?: string; accept?: string }) {
  return {
    method: 'GET',
    url,
    mode: init?.mode ?? 'cors',
    headers: {
      has: () => false,
      get: (k: string) => (k.toLowerCase() === 'accept' ? init?.accept ?? null : null),
    },
  };
}

describe('service worker cache isolation and asset protection', () => {
  it('purges legacy duosync-pwa-v2, v3, and v4 caches on activate', async () => {
    const w = worker([], {
      initialCaches: {
        'duosync-pwa-v2': { 'https://duosync.test/': {} },
        'duosync-pwa-v3': { 'https://duosync.test/': {} },
        'duosync-pwa-v4': { 'https://duosync.test/': {} },
        'duosync-pwa-v5': {},
      },
    });
    await w.dispatch('activate', {});
    assert.equal(w.cacheStores.has('duosync-pwa-v2'), false);
    assert.equal(w.cacheStores.has('duosync-pwa-v3'), false);
    assert.equal(w.cacheStores.has('duosync-pwa-v4'), false);
    assert.equal(w.cacheStores.has('duosync-pwa-v5'), true);
  });

  it('never caches HTML fallback pages for hashed JS chunks under /assets/', async () => {
    const w = worker([], {
      fetchImpl: async () =>
        new w.FakeResponse('<!doctype html>', { status: 200, headers: { 'content-type': 'text/html' } }),
    });
    const res: any = await w.dispatch('fetch', {
      request: makeReq('https://duosync.test/assets/SkinDashboard-OLD.js'),
    });
    assert.equal(res.status, 404);
    const store = w.cacheStores.get('duosync-pwa-v5');
    assert.equal(store?.has('https://duosync.test/assets/SkinDashboard-OLD.js') ?? false, false);
  });

  it('serves cached valid JS assets cleanly when offline on mobile wake-up', async () => {
    let fetches = 0;
    const w = worker([], {
      fetchImpl: async () => {
        fetches += 1;
        return new w.FakeResponse('export const ok = 1;', {
          status: 200,
          headers: { 'content-type': 'application/javascript' },
        });
      },
    });
    const first: any = await w.dispatch('fetch', {
      request: makeReq('https://duosync.test/assets/WardrobeDashboard-abc.js'),
    });
    assert.equal(first.status, 200);
    // Allow microtask cache.put to settle
    await new Promise((r) => setTimeout(r, 10));
    const second: any = await w.dispatch('fetch', {
      request: makeReq('https://duosync.test/assets/WardrobeDashboard-abc.js'),
    });
    assert.equal(second.status, 200);
    assert.equal(fetches, 1);
  });

  it('serves cached root HTML on offline navigation fallback', async () => {
    const w = worker([], {
      fetchImpl: async () => {
        throw new Error('network suspended on wake');
      },
    });
    // Populate '/' in current cache
    w.cacheStores.set(
      'duosync-pwa-v5',
      new Map([['https://duosync.test/', new w.FakeResponse('<html>ok</html>', { headers: { 'content-type': 'text/html' } })]])
    );
    const res: any = await w.dispatch('fetch', {
      request: makeReq('https://duosync.test/health', { mode: 'navigate', accept: 'text/html' }),
    });
    assert.equal(res.status, 200);
    assert.equal(res.body, '<html>ok</html>');
  });
});
