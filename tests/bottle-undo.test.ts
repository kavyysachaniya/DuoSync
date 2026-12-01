import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Client, pairedCouple, signUp, startServer } from './helpers.ts';

let srv: Awaited<ReturnType<typeof startServer>>;
let him: Client;
let her: Client;
before(async () => {
  srv = await startServer();
  ({ a: him, b: her } = await pairedCouple(srv.base, { email: 'undo.him@example.com', name: 'Kavy', gender: 'male' }, { email: 'undo.her@example.com', name: 'Sneha', gender: 'female' }));
});
after(async () => srv.close());

/** A product with one bottle in use and `backups` sealed ones. */
async function stock(c: Client, name: string, backups = 0, extra: Record<string, unknown> = {}) {
  const units = [{ status: 'in_use', quantity: 1, openedOn: '2026-03-01', ...extra }, ...(backups ? [{ status: 'sealed', quantity: backups }] : [])];
  const r = await c.post('/api/data/care-products', { segment: 'skincare', name, units });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.product;
}
const load = async (c: Client, id: string) => (await c.get('/api/sync/all')).body.careProducts.find((p: any) => p.id === id);
const byStatus = (p: any, status: string) => p.units.filter((u: any) => u.status === status);
const events = async (productId: string) => (await srv.pg.query(`SELECT unit_id, type, detail FROM care_product_events WHERE product_id = '${productId}' ORDER BY created_at`)).rows as any[];
const lowNotices = async (unitId: string) => (await srv.pg.query(`SELECT 1 FROM notifications WHERE dedupe_key = 'inventory_low:${unitId}'`)).rows.length;

describe('undoing a finished bottle', () => {
  it('puts the same bottle back in use with what it had, keeps history and drops the false notice', async () => {
    const p = await stock(him, 'Cleanser');
    const bottle = p.units[0];
    await him.patch(`/api/data/care-units/${bottle.id}`, { remainingPct: 35 });
    await him.post(`/api/data/care-units/${bottle.id}/finish`, { date: '2026-04-01' });
    assert.equal(await lowNotices(bottle.id), 1);

    const r = await him.post(`/api/data/care-units/${bottle.id}/reopen`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const after = await load(him, p.id);
    assert.equal(after.units.length, 1, 'no new bottle');
    const u = after.units[0];
    assert.deepEqual([u.id, u.status, u.openedOn, u.finishedOn, u.remainingPct], [bottle.id, 'in_use', '2026-03-01', null, 35]);
    assert.equal(await lowNotices(bottle.id), 0);

    const log = await events(p.id);
    assert.ok(log.some((e) => e.type === 'finished' && e.unit_id === bottle.id), 'original event kept');
    const fix = log.find((e) => e.detail.correction === 'finish_undone');
    assert.equal(fix.type, 'edited');
    assert.equal(fix.detail.finishedOn, '2026-04-01');

    // finishing again afterwards warns again
    await him.post(`/api/data/care-units/${bottle.id}/finish`, { date: '2026-05-01' });
    assert.equal(await lowNotices(bottle.id), 1);
  });

  it('is safe to repeat', async () => {
    const p = await stock(him, 'Toner');
    const id = p.units[0].id;
    await him.post(`/api/data/care-units/${id}/finish`, { date: '2026-04-01' });
    const [one, two] = await Promise.all([him.post(`/api/data/care-units/${id}/reopen`), him.post(`/api/data/care-units/${id}/reopen`)]);
    assert.deepEqual([one.status, two.status], [200, 200]);
    assert.equal((await events(p.id)).filter((e) => e.detail.correction === 'finish_undone').length, 1);
    assert.equal(byStatus(await load(him, p.id), 'in_use').length, 1);
  });

  it('asks before touching a bottle opened since, then swaps so only one is in use', async () => {
    const p = await stock(him, 'Serum', 2);
    const first = byStatus(p, 'in_use')[0];
    const backup = byStatus(p, 'sealed')[0];
    await him.post(`/api/data/care-units/${first.id}/finish`, { date: '2026-04-01' });
    await him.post(`/api/data/care-units/${backup.id}/open`, { date: '2026-04-02' });

    const blocked = await him.post(`/api/data/care-units/${first.id}/reopen`);
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.code, 'current_in_use');
    let now = await load(him, p.id);
    assert.equal(byStatus(now, 'in_use')[0].id, backup.id, 'nothing changed');

    assert.equal((await him.post(`/api/data/care-units/${first.id}/reopen`, { swap: true })).status, 200);
    now = await load(him, p.id);
    assert.equal(now.units.length, 3);
    assert.deepEqual(byStatus(now, 'in_use').map((u: any) => u.id), [first.id]);
    const resealed = now.units.find((u: any) => u.id === backup.id);
    assert.deepEqual([resealed.status, resealed.openedOn], ['sealed', null]);
    const undone = (await events(p.id)).find((e) => e.detail.correction === 'open_undone');
    assert.equal(undone.detail.openedOn, '2026-04-02', 'the opening date stays in the history');
  });

  it('reverses "finish & open" in one step', async () => {
    const p = await stock(him, 'Cream', 1);
    const first = byStatus(p, 'in_use')[0];
    const backup = byStatus(p, 'sealed')[0];
    await him.post(`/api/data/care-units/${backup.id}/open`, { date: '2026-04-02', replaceCurrent: true });
    await him.post(`/api/data/care-units/${first.id}/reopen`, { swap: true });
    const now = await load(him, p.id);
    assert.deepEqual([byStatus(now, 'in_use')[0].id, byStatus(now, 'sealed')[0].id], [first.id, backup.id]);
  });

  it('only applies to finished bottles', async () => {
    const p = await stock(him, 'Sunscreen', 2);
    const [sealed, other] = byStatus(p, 'sealed');
    const bad = await him.post(`/api/data/care-units/${sealed.id}/reopen`);
    assert.equal(bad.status, 409);
    assert.equal(bad.body.code, 'invalid_transition');
    await him.post(`/api/data/care-units/${other.id}/discard`, { date: '2026-04-01' });
    assert.equal((await him.post(`/api/data/care-units/${other.id}/reopen`, { swap: true })).status, 409);
    assert.equal(byStatus(await load(him, p.id), 'in_use').length, 1);
  });

  it('follows ownership: the partner and outsiders cannot, unless the product is shared', async () => {
    const mine = await stock(him, 'Mine only');
    const id = mine.units[0].id;
    await him.post(`/api/data/care-units/${id}/finish`, { date: '2026-04-01' });
    assert.equal((await her.post(`/api/data/care-units/${id}/reopen`)).status, 403);
    const stranger = await signUp(srv.base, 'undo.stranger@example.com', 'S', 'male');
    assert.ok([403, 404].includes((await stranger.post(`/api/data/care-units/${id}/reopen`)).status));
    assert.equal((await new Client(srv.base).post(`/api/data/care-units/${id}/reopen`)).status, 401);
    assert.equal(byStatus(await load(him, mine.id), 'finished').length, 1);

    const shared = (await him.post('/api/data/care-products', { segment: 'skincare', name: 'Shared balm', shared: true, units: [{ status: 'in_use', quantity: 1 }] })).body.product;
    await him.post(`/api/data/care-units/${shared.units[0].id}/finish`);
    assert.equal((await her.post(`/api/data/care-units/${shared.units[0].id}/reopen`)).status, 200);
  });
});
