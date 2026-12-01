// The service worker's push handling, run against a stand-in for the browser.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import vm from 'node:vm';

function worker(windows: { url: string }[] = []) {
  const handlers: Record<string, (event: any) => void> = {};
  const shown: { title: string; options: any }[] = [];
  const log: unknown[] = [];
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
  vm.runInNewContext(fs.readFileSync(path.resolve(import.meta.dirname, '../public/sw.js'), 'utf8'), { self, caches: {}, URL, fetch: () => {}, Response });
  const dispatch = async (type: string, event: Record<string, unknown>) => {
    let work: Promise<unknown> = Promise.resolve();
    handlers[type]({ ...event, waitUntil: (p: Promise<unknown>) => (work = p) });
    await work;
  };
  return { shown, log, dispatch, handlers };
}
const push = (payload: unknown) => ({ data: { json: () => (typeof payload === 'string' ? JSON.parse(payload) : payload) } });
const click = (url: unknown) => ({ notification: { data: { url }, close: () => {} } });
const plain = (v: unknown) => JSON.parse(JSON.stringify(v));

describe('service worker push', () => {
  it('shows the message it was sent', async () => {
    const w = worker();
    await w.dispatch('push', push({ title: 'DuoSync', body: 'Log your vitals', url: '/?open=health', tag: 'vitals' }));
    assert.deepEqual(plain(w.shown[0]), { title: 'DuoSync', options: { body: 'Log your vitals', icon: '/icon-192.png', badge: '/icon-192.png', tag: 'vitals', data: { url: '/?open=health' } } });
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
    for (const [asked, opened] of [['/?open=health', '/?open=health'], ['https://evil.example/', '/'], ['//evil.example', '/'], ['/?open=health&x=1', '/'], [undefined, '/']]) {
      const w = worker([{ url: 'https://other.example/' }]);
      await w.dispatch('notificationclick', click(asked));
      assert.deepEqual(plain(w.log), [['open', opened]], String(asked));
    }
  });

  it('keeps its caching handlers', () => {
    assert.deepEqual(Object.keys(worker().handlers).sort(), ['activate', 'fetch', 'install', 'notificationclick', 'push']);
  });
});
