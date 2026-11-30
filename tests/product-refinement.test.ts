import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { categoryError, dedupeCategories, formatSize, isAcceptableSize, packPills, parseSize,SIZE_MAX, stepSize } from '../shared/careProduct.ts';
import { bottleHistory, purchaseDateError } from '../shared/inventory.ts';
import { Client, memoryBucket, pairedCouple, startServer } from './helpers.ts';
import { pngDataUrl } from './png.ts';

const unit = (over: Record<string, unknown> = {}) => ({
  status: 'sealed' as const, orderedOn: null, deliveredOn: null, openedOn: null, expiryOn: null,
  finishedOn: null, discardedOn: null, estimatedFields: [] as string[], ...over,
});

describe('bottle size', () => {
  it('moves by exactly 5 in both directions and never goes negative', () => {
    assert.equal(stepSize(30, 1), 35);
    assert.equal(stepSize(30, -1), 25);
    assert.equal(stepSize(32, 1), 37, 'steps from the typed value, no snapping');
    assert.equal(stepSize(null, 1), 5);
    assert.equal(stepSize(null, -1), null, 'unset stays unset');
    assert.equal(stepSize(5, -1), null);
    assert.equal(stepSize(3, -1), null);
    assert.equal(stepSize(SIZE_MAX, 1), SIZE_MAX);
  });

  it('keeps the number when the unit switches, and is empty when unset', () => {
    const typed = parseSize('50 g')!;
    assert.equal(formatSize(typed.value, 'ml'), '50 ml');
    assert.equal(formatSize(parseSize('100 ML')!.value, 'g'), '100 g');
    assert.equal(formatSize(null, 'ml'), '');
    assert.equal(parseSize(''), null);
    assert.equal(parseSize('travel size'), null, 'free text from older records is left alone');
  });

  it('rejects negative and unreasonable sizes', () => {
    assert.equal(isAcceptableSize('30 ml'), true);
    assert.equal(isAcceptableSize(''), true);
    assert.equal(isAcceptableSize('pack of 2'), true);
    for (const bad of ['-5 ml', '0 g', '999999 ml', '-1']) assert.equal(isAcceptableSize(bad), false, bad);
  });
});

describe('categories', () => {
  it('blocks case- and spacing-insensitive duplicates and blank or long names', () => {
    const list = ['Serum', 'Lip Care'];
    assert.match(categoryError(list, 'serum')!, /already exists/);
    assert.match(categoryError(list, '  lip   care ')!, /already exists/);
    assert.ok(categoryError(list, '   '));
    assert.ok(categoryError(list, 'x'.repeat(41)));
    assert.equal(categoryError(list, 'Essence'), null);
    assert.deepEqual(dedupeCategories(['Serum', 'SERUM', ' Toner ', 'toner']), ['Serum', 'Toner']);
  });
});

describe('category pill packing', () => {
  /** How a flex-wrap container would break the given order into rows. */
  const rows = (order: number[], widths: number[], rowWidth: number, gap: number) => {
    const out: number[][] = [[]];
    let used = -gap;
    for (const i of order) {
      if (used + gap + widths[i] > rowWidth && out[out.length - 1].length) {
        out.push([]);
        used = -gap;
      }
      used += gap + widths[i];
      out[out.length - 1].push(i);
    }
    return out;
  };

  it('pulls a later short pill into an earlier gap, keeping every pill once', () => {
    const widths = [100, 100, 120, 70];
    const order = packPills(widths, 290, 6);
    assert.deepEqual([...order].sort(), [0, 1, 2, 3]);
    assert.deepEqual(rows(order, widths, 290, 6), [[0, 1, 3], [2]]);
  });

  it('keeps the add pill in a row with room instead of alone', () => {
    const widths = [100, 100, 280];
    assert.deepEqual(rows(packPills(widths, 290, 6, 36), [...widths, 36], 290, 6), [[0, 1, 3], [2]]);
    assert.deepEqual(rows(packPills([290], 290, 6, 36), [290, 36], 290, 6), [[0], [1]], 'its own row only when nothing fits');
  });

  it('copes with a pill wider than the row and with no pills', () => {
    assert.deepEqual(packPills([400, 50], 290, 6), [0, 1]);
    assert.deepEqual(packPills([], 290, 6, 36), [0]);
  });
});

describe('purchase dates and bottle history', () => {
  it('refuses impossible orderings but accepts unknown dates', () => {
    assert.ok(purchaseDateError({ orderedOn: '2026-05-10', deliveredOn: '2026-05-01' }));
    assert.ok(purchaseDateError({ deliveredOn: '2026-05-10', openedOn: '2026-05-01' }));
    assert.ok(purchaseDateError({ orderedOn: '2026-05-10', openedOn: '2026-05-01' }));
    assert.equal(purchaseDateError({ openedOn: '2026-05-01' }), null);
    assert.equal(purchaseDateError({}), null);
  });

  it('lists lifecycle steps in order, flags estimates, and never invents a date', () => {
    const h = bottleHistory(unit({ status: 'finished', orderedOn: '2026-09-12', deliveredOn: '2026-09-14', finishedOn: '2026-10-20', estimatedFields: ['finishedOn'] }));
    assert.deepEqual(h.map((s) => [s.kind, s.date, s.estimated]), [
      ['ordered', '2026-09-12', false],
      ['delivered', '2026-09-14', false],
      ['opened', null, false],
      ['finished', '2026-10-20', true],
    ]);
    assert.deepEqual(bottleHistory(unit()), [], 'a sealed bottle with no dates has no events');
    assert.deepEqual(bottleHistory(unit({ status: 'in_use', openedOn: '2026-01-01', expiryOn: '2026-01-02' })).map((s) => s.kind), ['opened'], 'elapsed time never implies finished');
  });
});

let srv: Awaited<ReturnType<typeof startServer>>;
let a: Client;
let b: Client;
before(async () => {
  srv = await startServer();
  ({ a, b } = await pairedCouple(srv.base, { email: 'pr.a@example.com', name: 'A', gender: 'female' }, { email: 'pr.b@example.com', name: 'B', gender: 'male' }));
});
after(async () => srv.close());
beforeEach(async () => {
  await srv.pg.query('DELETE FROM rate_limits');
});

const create = async (body: Record<string, unknown>) => a.post('/api/data/care-products', { segment: 'skincare', name: 'Serum', ...body });
const fromSync = async (c: Client, id: string) => (await c.get('/api/sync/all')).body.careProducts.find((p: any) => p.id === id);
const events = async (id: string, type: string) => (await a.get(`/api/data/care-products/${id}/events`)).body.events.filter((e: any) => e.type === type);

describe('size persistence', () => {
  it('survives create, edit, sync and reload in g and ml', async () => {
    for (const size of ['50 g', '30 ml']) {
      const r = await create({ name: `Size ${size}`, size });
      assert.equal(r.status, 201);
      assert.equal(r.body.product.size, size);
      assert.equal((await fromSync(a, r.body.product.id)).size, size);
    }
    const p = (await create({ name: 'Resize', size: '30 ml' })).body.product;
    assert.equal((await a.put(`/api/data/care-products/${p.id}`, { size: '35 g' })).body.product.size, '35 g');
    assert.equal((await fromSync(a, p.id)).size, '35 g');
    assert.equal((await a.put(`/api/data/care-products/${p.id}`, { notes: 'n' })).body.product.size, '35 g', 'unrelated edits keep it');
    assert.equal((await a.put(`/api/data/care-products/${p.id}`, { size: '' })).body.product.size, '', 'can be cleared');
  });

  it('is validated by the server too', async () => {
    assert.equal((await create({ size: '-5 ml' })).status, 400);
    assert.equal((await create({ size: '100000 ml' })).status, 400);
  });
});

describe('workspace categories', () => {
  it('stores a new category once, however it is typed', async () => {
    const r = await a.patch('/api/workspace/settings', { skincareCategories: ['Serum', 'serum', 'Essence ', 'ESSENCE'] });
    assert.deepEqual(r.body.me.workspace.skincareCategories, ['Serum', 'Essence']);
    assert.deepEqual((await b.get('/api/auth/me')).body.me.workspace.skincareCategories, ['Serum', 'Essence']);
  });
});

describe('bottles and history', () => {
  it('finish to zero, then add a new bottle: same product, all history and the routine kept', async () => {
    const p = (await create({ name: 'Vitamin C', scheduleType: 'weekly', routineTime: 'weekly', scheduledDays: ['monday'], units: [{ status: 'in_use', quantity: 1, orderedOn: '2026-09-12', openedOn: '2026-09-15' }] })).body.product;
    const first = p.units[0];
    const fin = await a.post(`/api/data/care-units/${first.id}/finish`, { date: '2026-10-20' });
    assert.equal(fin.body.needsBackup, true);
    assert.equal(fin.body.backupsAvailable, 0);

    const added = await a.post(`/api/data/care-products/${p.id}/units`, { status: 'in_use', quantity: 1, orderedOn: '2026-10-25', openedOn: '2026-10-26' });
    assert.equal(added.status, 201);
    const now = added.body.product;
    assert.equal(now.id, p.id);
    assert.deepEqual(now.units.map((u: any) => u.status), ['finished', 'in_use']);
    assert.equal(now.units[0].id, first.id, 'bottle 1 stays bottle 1');
    assert.equal(now.units[0].finishedOn, '2026-10-20');
    assert.deepEqual(now.scheduledDays, ['monday']);
    assert.equal(now.routineTime, 'weekly');
    assert.equal((await a.get('/api/sync/all')).body.careProducts.filter((x: any) => x.name === 'Vitamin C').length, 1, 'no duplicate product');
  });

  it('keeps bottle order stable across open, finish and edits (API and sync agree)', async () => {
    const p = (await create({ name: 'Order', units: [{ status: 'in_use', quantity: 4 }] })).body.product;
    const ids = p.units.map((u: any) => u.id);
    assert.equal(p.units[0].status, 'in_use', 'the opened bottle is bottle 1');
    await a.post(`/api/data/care-units/${ids[2]}/open`, { date: '2026-03-01', replaceCurrent: true });
    await a.patch(`/api/data/care-units/${ids[3]}`, { orderedOn: '2020-01-01' });
    const later = (await a.post(`/api/data/care-products/${p.id}/units`, { quantity: 1, orderedOn: '2019-01-01' })).body.product;
    assert.deepEqual(later.units.slice(0, 4).map((u: any) => u.id), ids);
    assert.deepEqual((await fromSync(a, p.id)).units.map((u: any) => u.id), later.units.map((u: any) => u.id));
  });

  it('a retried purchase or creation records nothing twice', async () => {
    const requestId = crypto.randomUUID();
    const body = { name: 'Retry', requestId, units: [{ quantity: 2 }] };
    const [one, two] = [await create(body), await create(body)];
    assert.equal(one.body.product.id, two.body.product.id);
    assert.equal(two.body.product.units.length, 2);

    const rid = crypto.randomUUID();
    const url = `/api/data/care-products/${one.body.product.id}/units`;
    const [x, y] = await Promise.all([a.post(url, { quantity: 1, requestId: rid }), a.post(url, { quantity: 1, requestId: rid })]);
    assert.ok([x.status, y.status].every((s) => s === 201), `${x.status} ${y.status}`);
    assert.equal((await fromSync(a, one.body.product.id)).units.length, 3);
    assert.equal((await events(one.body.product.id, 'purchased')).length, 3);
    assert.equal((await a.post(url, { quantity: 1, requestId: crypto.randomUUID() })).body.product.units.length, 4, 'a new purchase still counts');
  });

  it('repeated finish, archive and no-op edits add no duplicate events', async () => {
    const p = (await create({ name: 'Events', units: [{ status: 'in_use', quantity: 1, openedOn: '2026-01-01' }] })).body.product;
    const u = p.units[0];
    await a.post(`/api/data/care-units/${u.id}/finish`, { date: '2026-02-01' });
    assert.equal((await a.post(`/api/data/care-units/${u.id}/finish`, { date: '2026-02-01' })).status, 409);
    assert.equal((await events(p.id, 'finished')).length, 1);
    await a.post(`/api/data/care-products/${p.id}/archive`);
    await a.post(`/api/data/care-products/${p.id}/archive`);
    assert.equal((await events(p.id, 'archived')).length, 1);
    await a.patch(`/api/data/care-units/${u.id}`, { store: 'Nykaa' });
    await a.patch(`/api/data/care-units/${u.id}`, { store: 'Nykaa' });
    assert.equal((await events(p.id, 'edited')).length, 1);
    const kept = (await fromSync(a, p.id)).units[0];
    assert.equal(kept.finishedOn, '2026-02-01', 'editing keeps the lifecycle');
  });

  it('approximate flags never leak onto dates recorded later', async () => {
    const p = (await create({ name: 'Estimates', units: [{ status: 'sealed', quantity: 2, orderedOn: '2026-01-01', estimatedFields: ['orderedOn', 'openedOn'] }] })).body.product;
    assert.deepEqual(p.units[0].estimatedFields, ['orderedOn']);
    const opened = (await a.post(`/api/data/care-units/${p.units[0].id}/open`, { date: '2026-02-01' })).body.product.units[0];
    assert.deepEqual(opened.estimatedFields, ['orderedOn']);
    const marked = (await a.patch(`/api/data/care-units/${opened.id}`, { estimatedFields: ['orderedOn', 'openedOn'] })).body.product.units[0];
    assert.deepEqual(marked.estimatedFields, ['orderedOn', 'openedOn'], 'the owner can still mark it approximate');
  });

  it('rejects impossible purchase dates on create, purchase and edit', async () => {
    assert.equal((await create({ units: [{ quantity: 1, orderedOn: '2026-05-10', deliveredOn: '2026-05-01' }] })).status, 400);
    assert.equal((await create({ units: [{ status: 'in_use', quantity: 1, orderedOn: '2026-05-10', openedOn: '2026-05-01' }] })).status, 400);
    const p = (await create({ name: 'Dates', units: [{ status: 'in_use', quantity: 1, orderedOn: '2026-05-10' }] })).body.product;
    assert.equal((await a.patch(`/api/data/care-units/${p.units[0].id}`, { openedOn: '2026-05-01' })).status, 400);
    assert.equal((await a.patch(`/api/data/care-units/${p.units[0].id}`, { openedOn: '2026-05-12' })).status, 200);
  });

  it('attaches and removes a product photo without touching bottles', async () => {
    const media = (await a.post('/api/media', { kind: 'skincare', data: pngDataUrl([1, 2, 3]) })).body.media;
    const p = (await create({ name: 'Photo', imageMediaId: media.id, units: [{ status: 'in_use', quantity: 2 }] })).body.product;
    assert.ok(p.imageUrl);
    const objects = memoryBucket.size;
    const removed = (await a.put(`/api/data/care-products/${p.id}`, { imageMediaId: null })).body.product;
    assert.equal(removed.imageUrl, '');
    assert.equal(memoryBucket.size, objects - 1);
    assert.deepEqual(removed.units.map((u: any) => [u.id, u.status]), p.units.map((u: any) => [u.id, u.status]));
  });

  it('bottle actions work on a product that has a photo', { timeout: 20000 }, async () => {
    const media = (await a.post('/api/media', { kind: 'skincare', data: pngDataUrl([9, 9, 9]) })).body.media;
    const p = (await create({ name: 'With photo', imageMediaId: media.id, units: [{ status: 'in_use', quantity: 2 }] })).body.product;
    const fin = await a.post('/api/data/care-units/' + p.units[0].id + '/finish', { date: '2026-02-01' });
    assert.equal(fin.status, 200);
    assert.ok(fin.body.product.imageUrl);
    assert.equal((await a.post('/api/data/care-units/' + p.units[1].id + '/open', { date: '2026-02-02' })).status, 200);
  });

  it('the partner sees size and history but cannot change or add bottles', async () => {
    const p = (await create({ name: 'Partner view', size: '100 ml', units: [{ status: 'in_use', quantity: 2 }] })).body.product;
    const seen = await fromSync(b, p.id);
    assert.equal(seen.size, '100 ml');
    assert.equal(seen.units.length, 2);
    assert.equal((await b.post(`/api/data/care-products/${p.id}/units`, { quantity: 1 })).status, 403);
    assert.equal((await b.put(`/api/data/care-products/${p.id}`, { size: '5 g' })).status, 403);
  });
});
