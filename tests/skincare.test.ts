import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { applyAction, buildTimeline, isExpired, isExpiringSoon, summarizeUnits, usageDuration } from '../shared/inventory.ts';
import { getDefaultProductIdsForDay, resolveCareDayPlan } from '../shared/careRoutines.ts';
import { Client, pairedCouple, startServer } from './helpers.ts';

const unit = (over: Record<string, unknown> = {}) => ({
  status: 'sealed' as const, orderedOn: null, deliveredOn: null, openedOn: null, expiryOn: null,
  finishedOn: null, discardedOn: null, estimatedFields: [] as string[], ...over,
});

describe('inventory rules (pure)', () => {
  it('allows only valid lifecycle transitions', () => {
    assert.deepEqual(applyAction(unit(), 'open', '2026-03-01'), { status: 'in_use', openedOn: '2026-03-01' });
    assert.equal(applyAction(unit({ status: 'in_use', openedOn: '2026-03-01' }), 'finish', '2026-05-01').status, 'finished');
    assert.equal(applyAction(unit(), 'discard', '2026-03-01').status, 'discarded');
    assert.throws(() => applyAction(unit(), 'finish', '2026-03-01'), /Open it first/);
    assert.throws(() => applyAction(unit({ status: 'finished', finishedOn: '2026-04-01' }), 'open', '2026-05-01'));
    assert.throws(() => applyAction(unit({ status: 'finished', finishedOn: '2026-04-01' }), 'discard', '2026-05-01'));
    assert.throws(() => applyAction(unit({ status: 'in_use' }), 'open', '2026-05-01'));
  });

  it('refuses impossible dates', () => {
    assert.throws(() => applyAction(unit({ status: 'in_use', openedOn: '2026-03-10' }), 'finish', '2026-03-01'), /before it was opened/);
    assert.throws(() => applyAction(unit({ orderedOn: '2026-03-10' }), 'open', '2026-03-01'), /before it was ordered/);
  });

  it('computes usage duration only from recorded dates and flags estimates', () => {
    const done = unit({ status: 'finished', openedOn: '2026-01-01', finishedOn: '2026-03-02' });
    assert.deepEqual(usageDuration(done), { days: 60, estimated: false });
    assert.deepEqual(usageDuration({ ...done, estimatedFields: ['openedOn'] }), { days: 60, estimated: true });
    assert.equal(usageDuration(unit({ status: 'finished', finishedOn: '2026-03-02' })), null, 'no opening date: nothing invented');
    assert.equal(usageDuration(unit({ status: 'in_use', openedOn: '2026-01-01' })), null, 'not finished: no duration');
  });

  it('summarises counts, backups, expiry, and averages only what is known', () => {
    const units = [
      unit({ status: 'in_use', openedOn: '2026-05-01', expiryOn: '2026-06-10' }),
      unit({ status: 'sealed', orderedOn: '2026-05-02' }),
      unit({ status: 'sealed', orderedOn: '2026-05-02', expiryOn: '2026-01-01' }),
      unit({ status: 'finished', orderedOn: '2026-01-01', openedOn: '2026-01-05', finishedOn: '2026-02-04' }),
      unit({ status: 'finished', openedOn: '2025-11-01', finishedOn: '2025-12-31' }),
      unit({ status: 'finished', finishedOn: '2025-10-01' }),
      unit({ status: 'discarded', discardedOn: '2025-09-01' }),
    ];
    const s = summarizeUnits(units, '2026-06-01');
    assert.equal(s.total, 7);
    assert.equal(s.inUse, 1);
    assert.equal(s.sealed, 2);
    assert.equal(s.finished, 3);
    assert.equal(s.discarded, 1);
    assert.equal(s.backupLevel, 'multiple');
    assert.equal(s.expired, 1);
    assert.equal(s.expiringSoon, 1);
    assert.equal(s.averageBasedOn, 2, 'the bottle without an opening date is excluded');
    assert.equal(s.averageUsageDays, 45);
    assert.equal(s.lastOrderedOn, '2026-05-02');
    assert.equal(s.lastFinishedOn, '2026-02-04');
    assert.equal(summarizeUnits([unit({ status: 'finished', finishedOn: '2026-01-01' })], '2026-06-01').averageUsageDays, null);
    assert.equal(summarizeUnits([], '2026-06-01').backupLevel, 'none');
    assert.equal(summarizeUnits([unit(), unit({ status: 'in_use' })], '2026-06-01').backupLevel, 'one');
  });

  it('derives expiry status', () => {
    assert.equal(isExpired({ status: 'sealed', expiryOn: '2026-05-31' }, '2026-06-01'), true);
    assert.equal(isExpired({ status: 'finished', expiryOn: '2026-05-31' }, '2026-06-01'), false);
    assert.equal(isExpiringSoon({ status: 'in_use', expiryOn: '2026-06-20' }, '2026-06-01'), true);
    assert.equal(isExpiringSoon({ status: 'in_use', expiryOn: '2026-09-20' }, '2026-06-01'), false);
  });

  it('builds a chronological timeline without inventing dates', () => {
    const t = buildTimeline([{ id: 'u1', ...unit({ status: 'finished', orderedOn: '2026-08-12', deliveredOn: '2026-08-14', openedOn: '2026-08-18', finishedOn: '2026-10-25' }) }]);
    assert.deepEqual(t.map((e) => `${e.date} ${e.kind}`), ['2026-08-12 ordered', '2026-08-14 delivered', '2026-08-18 opened', '2026-10-25 finished']);
    assert.deepEqual(buildTimeline([{ id: 'u2', ...unit({ status: 'in_use' }) }]), []);
  });
});

let srv: Awaited<ReturnType<typeof startServer>>;
let a: Client;
let b: Client;
before(async () => {
  srv = await startServer();
  ({ a, b } = await pairedCouple(srv.base, { email: 'sk.a@example.com', name: 'A', gender: 'female' }, { email: 'sk.b@example.com', name: 'B', gender: 'male' }));
});
after(async () => srv.close());

const newProduct = async (extra: Record<string, unknown> = {}) =>
  (await a.post('/api/data/care-products', { segment: 'skincare', name: 'Vitamin C Serum', brand: 'Minimalist', ...extra })).body.product;

describe('skincare inventory API', () => {
  it('one product with several physical bottles: 1 in use, 2 sealed backups', async () => {
    const r = await a.post('/api/data/care-products', {
      segment: 'skincare', name: 'Vitamin C Serum', brand: 'Minimalist', size: '30 ml',
      units: [{ status: 'in_use', quantity: 3, orderedOn: '2026-08-12', deliveredOn: '2026-08-14', openedOn: '2026-08-18', price: 599, store: 'Nykaa', expiryOn: '2027-08-01' }],
    });
    assert.equal(r.status, 201);
    const p = r.body.product;
    assert.equal(p.units.length, 3, 'three physical units, one product');
    assert.deepEqual(p.units.map((u: any) => u.status).sort(), ['in_use', 'sealed', 'sealed']);
    const open = p.units.find((u: any) => u.status === 'in_use');
    assert.equal(open.openedOn, '2026-08-18');
    assert.equal(p.units.find((u: any) => u.status === 'sealed').openedOn, null, 'sealed backups have no opening date');
    const sync = (await a.get('/api/sync/all')).body;
    assert.equal(sync.careProducts.filter((x: any) => x.name === 'Vitamin C Serum').length, 1);
  });

  it('records a later purchase of several bottles in one action', async () => {
    const p = await newProduct({ name: 'Moisturizer' });
    const r = await a.post(`/api/data/care-products/${p.id}/units`, { quantity: 3, orderedOn: '2026-11-02', price: 450, store: 'Amazon', orderRef: '404-1' });
    assert.equal(r.status, 201);
    assert.equal(r.body.product.units.length, 3);
    assert.ok(r.body.product.units.every((u: any) => u.status === 'sealed' && u.store === 'Amazon' && u.price === 450));
    const more = await a.post(`/api/data/care-products/${p.id}/units`, { quantity: 1, orderedOn: '2026-12-02' });
    assert.equal(more.body.product.units.length, 4);
  });

  it('full lifecycle: open -> finish keeps history; backup moves into use', async () => {
    const p = await newProduct({
      name: 'Sunscreen',
      units: [{ status: 'in_use', quantity: 2, orderedOn: '2026-01-01', openedOn: '2026-01-10' }],
    });
    const current = p.units.find((u: any) => u.status === 'in_use');
    const backup = p.units.find((u: any) => u.status === 'sealed');

    // cannot open a backup while another is in use, unless retiring the current one
    const blocked = await a.post(`/api/data/care-units/${backup.id}/open`, { date: '2026-03-01' });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.code, 'current_in_use');

    const fin = await a.post(`/api/data/care-units/${current.id}/finish`, { date: '2026-03-01' });
    assert.equal(fin.status, 200);
    assert.equal(fin.body.needsBackup, true, 'UI should prompt to open the backup');
    assert.equal(fin.body.backupsAvailable, 1);

    const opened = await a.post(`/api/data/care-units/${backup.id}/open`, { date: '2026-03-02' });
    assert.equal(opened.status, 200);
    const units = opened.body.product.units;
    assert.equal(units.find((u: any) => u.id === current.id).status, 'finished');
    assert.equal(units.find((u: any) => u.id === current.id).finishedOn, '2026-03-01', 'finished bottle stays in history');
    assert.equal(units.find((u: any) => u.id === backup.id).status, 'in_use');
    assert.equal(units.find((u: any) => u.id === backup.id).openedOn, '2026-03-02');
  });

  it('replaceCurrent finishes the old bottle and opens the backup in one transaction', async () => {
    const p = await newProduct({ name: 'Toner', units: [{ status: 'in_use', quantity: 2, openedOn: '2026-01-10' }] });
    const backup = p.units.find((u: any) => u.status === 'sealed');
    const r = await a.post(`/api/data/care-units/${backup.id}/open`, { date: '2026-02-01', replaceCurrent: true });
    assert.equal(r.status, 200);
    const s = r.body.product.units.map((u: any) => u.status).sort();
    assert.deepEqual(s, ['finished', 'in_use']);
  });

  it('rejects impossible transitions and dates', async () => {
    const p = await newProduct({ name: 'Cleanser', units: [{ quantity: 1 }] });
    const sealed = p.units[0];
    assert.equal((await a.post(`/api/data/care-units/${sealed.id}/finish`, {})).status, 409, 'sealed cannot be finished');
    const opened = (await a.post(`/api/data/care-units/${sealed.id}/open`, { date: '2026-04-10' })).body.product.units[0];
    assert.equal((await a.post(`/api/data/care-units/${opened.id}/open`, { date: '2026-04-11' })).status, 409, 'cannot open twice');
    assert.equal((await a.post(`/api/data/care-units/${opened.id}/finish`, { date: '2026-04-01' })).status, 400, 'cannot finish before opening');
    assert.equal((await a.post(`/api/data/care-units/${opened.id}/finish`, { date: '2026-05-10' })).status, 200);
    assert.equal((await a.post(`/api/data/care-units/${opened.id}/discard`, {})).status, 409, 'finished cannot be discarded');
    assert.equal((await a.post(`/api/data/care-units/${opened.id}/open`, {})).status, 409, 'finished cannot be reopened');
  });

  it('the database itself forbids contradictory states (sealed AND finished)', async () => {
    const p = await newProduct({ name: 'Eye cream', units: [{ quantity: 1 }] });
    await assert.rejects(
      srv.pg.query(`UPDATE care_product_units SET finished_on = '2026-01-01' WHERE id = '${p.units[0].id}'`),
      /unit_sealed_clean|violates check/
    );
    await assert.rejects(
      srv.pg.query(`UPDATE care_product_units SET status = 'finished' WHERE id = '${p.units[0].id}'`),
      /unit_finished_dated|violates check/
    );
  });

  it('only one bottle per product can be in use', async () => {
    const p = await newProduct({ name: 'Lip balm', units: [{ status: 'in_use', quantity: 1 }] });
    const r = await a.post(`/api/data/care-products/${p.id}/units`, { status: 'in_use', quantity: 1 });
    assert.equal(r.status, 409);
    assert.equal(r.body.code, 'current_in_use');
  });

  it('low-stock notice appears once when the last bottle is finished with no backup', async () => {
    const p = await newProduct({ name: 'Shampoo', segment: 'haircare', units: [{ status: 'in_use', quantity: 1, openedOn: '2026-01-01' }] });
    const fin = await a.post(`/api/data/care-units/${p.units[0].id}/finish`, { date: '2026-02-01' });
    assert.equal(fin.body.backupsAvailable, 0);
    const inbox = (await a.get('/api/notifications')).body;
    const low = inbox.notifications.filter((n: any) => n.type === 'inventory_low' && n.payload.productName === 'Shampoo');
    assert.equal(low.length, 1);
    assert.equal((await b.get('/api/notifications')).body.notifications.filter((n: any) => n.type === 'inventory_low').length, 0, 'not shown to the partner');
    // the product stays in the routine even though the bottle is finished
    const sync = (await a.get('/api/sync/all')).body;
    const still = sync.careProducts.find((x: any) => x.id === p.id);
    assert.ok(still && still.routineTime && !still.archivedAt);
  });

  it('corrects dates, keeps unknown dates empty, and marks estimates', async () => {
    const p = await newProduct({ name: 'Legacy cream', units: [{ status: 'in_use', quantity: 1 }] });
    const u = p.units[0];
    assert.equal(u.openedOn, null, 'unknown opening date is left empty, not invented');
    const fix = await a.patch(`/api/data/care-units/${u.id}`, { openedOn: '2026-02-01', estimatedFields: ['openedOn'], price: 300 });
    assert.equal(fix.status, 200);
    const fixed = fix.body.product.units[0];
    assert.equal(fixed.openedOn, '2026-02-01');
    assert.deepEqual(fixed.estimatedFields, ['openedOn']);
    assert.equal(fixed.price, 300);
    await a.post(`/api/data/care-units/${u.id}/finish`, { date: '2026-04-02' });
    const bad = await a.patch(`/api/data/care-units/${u.id}`, { finishedOn: '2026-01-01' });
    assert.equal(bad.status, 400, 'finish date before opening is rejected');
    const clear = await a.patch(`/api/data/care-units/${u.id}`, { finishedOn: null });
    assert.equal(clear.status, 400, 'a finished bottle must keep its finish date');
    const sealedFix = await newProduct({ name: 'Backup only', units: [{ quantity: 1 }] });
    assert.equal((await a.patch(`/api/data/care-units/${sealedFix.units[0].id}`, { openedOn: '2026-02-01' })).status, 409);
  });

  it('archives and restores a product without losing bottles', async () => {
    const p = await newProduct({ name: 'Old serum', units: [{ quantity: 2 }] });
    const arch = await a.post(`/api/data/care-products/${p.id}/archive`);
    assert.ok(arch.body.product.archivedAt);
    assert.equal(arch.body.product.units.length, 2);
    const rest = await a.post(`/api/data/care-products/${p.id}/restore`);
    assert.equal(rest.body.product.archivedAt, null);
  });

  it('records an auditable event trail', async () => {
    const p = await newProduct({ name: 'Audit me', units: [{ status: 'in_use', quantity: 1, openedOn: '2026-01-01' }] });
    await a.post(`/api/data/care-units/${p.units[0].id}/finish`, { date: '2026-02-01' });
    const ev = (await a.get(`/api/data/care-products/${p.id}/events`)).body.events.map((e: any) => e.type);
    assert.ok(ev.includes('purchased') && ev.includes('finished'));
    assert.equal((await new Client(srv.base).get(`/api/data/care-products/${p.id}/events`)).status, 401);
  });

  it('partner can view the inventory (read-only) and cannot change bottles', async () => {
    const p = await newProduct({ name: 'Visible', units: [{ status: 'in_use', quantity: 2, openedOn: '2026-01-01' }] });
    const seen = (await b.get('/api/sync/all')).body.careProducts.find((x: any) => x.id === p.id);
    assert.equal(seen.units.length, 2);
    for (const act of ['open', 'finish', 'discard']) {
      const r = await b.post(`/api/data/care-units/${p.units[0].id}/${act}`, {});
      assert.equal(r.status, 403);
    }
  });

  it('shared products can be managed by both partners', async () => {
    const p = await newProduct({ name: 'Shared body wash', segment: 'bodycare', shared: true, units: [{ quantity: 1 }] });
    assert.equal(p.profileSlot, 'shared');
    const r = await b.post(`/api/data/care-units/${p.units[0].id}/open`, { date: '2026-03-03' });
    assert.equal(r.status, 200);
    assert.equal((await b.put(`/api/data/care-products/${p.id}`, { shared: false })).status, 403, 'only the owner can unshare');
  });

  it('routine completion is per account: each partner has their own tick for a shared product', async () => {
    const p = await newProduct({ name: 'Shared SPF', shared: true });
    await a.put('/api/data/routine-completion', { productId: p.id, date: new Date().toISOString().slice(0, 10), completed: true });
    const sa = (await a.get('/api/sync/all')).body.routineCompletions.filter((c: any) => c.productId === p.id);
    const sb = (await b.get('/api/sync/all')).body.routineCompletions.filter((c: any) => c.productId === p.id);
    assert.deepEqual(sa.map((c: any) => c.profileSlot), ['self']);
    assert.deepEqual(sb.map((c: any) => c.profileSlot), ['partner']);
    await b.put('/api/data/routine-completion', { productId: p.id, date: new Date().toISOString().slice(0, 10), completed: true });
    assert.equal((await a.get('/api/sync/all')).body.routineCompletions.filter((c: any) => c.productId === p.id).length, 2);
  });

  it('expiry reminders are generated once per bottle', async () => {
    const soon = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
    await newProduct({ name: 'Expiring soon', units: [{ quantity: 1, expiryOn: soon }] });
    await a.get('/api/sync/all');
    await a.get('/api/sync/all');
    const n = (await a.get('/api/notifications')).body.notifications.filter((x: any) => x.type === 'product_expiring' && x.payload.productName === 'Expiring soon');
    assert.equal(n.length, 1);
    assert.equal(n[0].payload.expired, false);
  });

  it('tracks Day and Night routine completions independently for the same product and date', async () => {
    const p = await newProduct({ name: 'Barrier Cream', segment: 'skincare', routineTime: 'both' });
    const today = new Date().toISOString().slice(0, 10);

    const dayRes = await a.put('/api/data/routine-completion', { productId: p.id, date: today, completed: true, slot: 'day' });
    assert.equal(dayRes.status, 200);

    const nightRes = await a.put('/api/data/routine-completion', { productId: p.id, date: today, completed: true, slot: 'night' });
    assert.equal(nightRes.status, 200);

    const bothSync = (await a.get('/api/sync/all')).body.routineCompletions.filter((c: any) => c.productId === p.id && c.date === today);
    assert.equal(bothSync.some((c: any) => c.slot === 'day'), true);
    assert.equal(bothSync.some((c: any) => c.slot === 'night'), true);

    // Toggling off day must leave night completed
    await a.put('/api/data/routine-completion', { productId: p.id, date: today, completed: false, slot: 'day' });
    const sync = (await a.get('/api/sync/all')).body;
    const rows = sync.routineCompletions.filter((c: any) => c.productId === p.id && c.date === today);
    assert.equal(rows.some((c: any) => c.slot === 'day'), false);
    assert.equal(rows.some((c: any) => c.slot === 'night'), true);
  });

  it('saves Day/Night care routine schedules with selected and highlighted products and syncs them', async () => {
    const serum = await newProduct({ name: 'Retinol 0.3%', segment: 'skincare', routineTime: 'pm' });
    const conditioner = await newProduct({ name: 'Bond Repair', segment: 'haircare', routineTime: 'pm' });

    const putRes = await a.put('/api/data/care-routines', {
      slot: 'night',
      enabled: true,
      remindEnabled: true,
      timeHhmm: '21:30',
      daysOfWeek: [1, 3, 5],
      selectedProductIds: [serum.id, conditioner.id],
      highlightedProductId: serum.id,
    });
    assert.equal(putRes.status, 200);
    const nightSched = putRes.body.schedule;
    assert.equal(nightSched.remindEnabled, true);
    assert.equal(nightSched.timeHhmm, '21:30');
    assert.deepEqual(nightSched.daysOfWeek, [1, 3, 5]);
    assert.deepEqual(nightSched.selectedProductIds, [serum.id, conditioner.id]);
    assert.equal(nightSched.highlightedProductId, serum.id);

    const getRes = await a.get('/api/data/care-routines');
    assert.equal(getRes.status, 200);
    assert.equal(getRes.body.schedules.find((s: any) => s.slot === 'night').highlightedProductId, serum.id);

    const sync = (await a.get('/api/sync/all')).body;
    const syncedNight = sync.careRoutineSchedules.self.find((s: any) => s.slot === 'night');
    assert.equal(syncedNight.highlightedProductId, serum.id);
    assert.equal(sync.careRoutineSchedules.partner.find((s: any) => s.slot === 'night').highlightedProductId, null);
  });

  it('sendDueCareRoutineReminders dispatches a Night Routine push with the highlighted product once per day', async () => {
    const cleanser = await newProduct({ name: 'Ceramide Cleanser', segment: 'skincare', routineTime: 'pm' });
    const oil = await newProduct({ name: 'Rosehip Oil', segment: 'bodycare', routineTime: 'pm' });

    // Configure VAPID & push transport + UTC timezone so schedule matching is deterministic
    const webpush = (await import('web-push')).default;
    const { setTestPushTransport } = await import('../server/pushDelivery.js');
    const { sendDueCareRoutineReminders } = await import('../server/reminders.js');
    const keys = webpush.generateVAPIDKeys();
    process.env.VAPID_PUBLIC_KEY = keys.publicKey;
    process.env.VAPID_PRIVATE_KEY = keys.privateKey;
    process.env.VAPID_SUBJECT = 'mailto:test@duosync.app';

    const subRes = await a.post('/api/push/subscriptions', {
      endpoint: 'https://fcm.googleapis.com/fcm/send/skincare-night',
      keys: {
        p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
        auth: 'tBHItJI5svbpez7KI4CCXg',
      },
      device: 'Test Chrome',
    });
    assert.equal(subRes.status, 201);
    const prefRes = await a.put('/api/push/preferences', { timezone: 'UTC', emailEnabled: false });
    assert.equal(prefRes.status, 200);

    // 2026-12-16 is a Wednesday (getUTCDay() === 3) at 21:35 UTC
    const dueNow = new Date('2026-12-16T21:35:00.000Z');
    await a.put('/api/data/care-routines', {
      slot: 'night',
      enabled: true,
      remindEnabled: true,
      timeHhmm: '21:30',
      daysOfWeek: [3],
      selectedProductIds: [cleanser.id, oil.id],
      highlightedProductId: oil.id,
    });

    const sent: Array<{ title: string; body: string; url: string }> = [];
    setTestPushTransport(async (_target, payload) => {
      sent.push(JSON.parse(payload));
    });
    try {
      await sendDueCareRoutineReminders(dueNow);
      await sendDueCareRoutineReminders(new Date('2026-12-16T21:50:00.000Z'));

      const routinePushes = sent.filter((m) => m.title.includes('Night Routine'));
      assert.equal(routinePushes.length, 1, 'fires exactly once per day after matching time');
      assert.match(routinePushes[0].body, /Rosehip Oil/);
      assert.equal(routinePushes[0].url, '/?open=skin&routine=night');
    } finally {
      setTestPushTransport(null);
    }
  });

  it('defaults daily products every day and weekly treatments (e.g. Retinal) only on their scheduled days unless customized', async () => {
    const products = [
      { id: 'cleanser', routineTime: 'both' as const, scheduleType: 'daily' as const, scheduledDays: [] },
      { id: 'sunscreen', routineTime: 'am' as const, scheduleType: 'daily' as const, scheduledDays: [] },
      { id: 'night-cream', routineTime: 'pm' as const, scheduleType: 'daily' as const, scheduledDays: [] },
      { id: 'retinal', routineTime: 'weekly' as const, scheduleType: 'weekly' as const, scheduledDays: ['sunday', 'wednesday'] },
    ];

    // Monday (1) Night: everyday both + pm only (no retinal, no sunscreen)
    assert.deepEqual(getDefaultProductIdsForDay(products, 'night', 1), ['cleanser', 'night-cream']);
    // Wednesday (3) Night: everyday both + pm + retinal
    assert.deepEqual(getDefaultProductIdsForDay(products, 'night', 3), ['cleanser', 'night-cream', 'retinal']);
    // Sunday (0) Night: everyday both + pm + retinal
    assert.deepEqual(getDefaultProductIdsForDay(products, 'night', 0), ['cleanser', 'night-cream', 'retinal']);
    // Wednesday (3) Day: everyday both + am only (retinal stays in Night by default)
    assert.deepEqual(getDefaultProductIdsForDay(products, 'day', 3), ['cleanser', 'sunscreen']);

    // Customizing Monday Night to explicitly add retinal keeps Tuesday Night unaffected
    const customSchedule = {
      slot: 'night' as const,
      selectedProductIds: [],
      highlightedProductId: null,
      dayPlans: {
        '1': { selectedProductIds: ['cleanser', 'night-cream', 'retinal'], highlightedProductId: 'retinal' },
      },
    };
    const mon = resolveCareDayPlan(customSchedule, products, 1, 'night');
    const tue = resolveCareDayPlan(customSchedule, products, 2, 'night');
    const wed = resolveCareDayPlan(customSchedule, products, 3, 'night');

    assert.equal(mon.isCustom, true);
    assert.deepEqual(mon.selectedProductIds, ['cleanser', 'night-cream', 'retinal']);
    assert.equal(mon.highlightedProductId, 'retinal');

    assert.equal(tue.isCustom, false);
    assert.deepEqual(tue.selectedProductIds, ['cleanser', 'night-cream']);

    assert.equal(wed.isCustom, false);
    assert.deepEqual(wed.selectedProductIds, ['cleanser', 'night-cream', 'retinal']);

    // Even when selectedProductIds was previously saved on the schedule, adding a new product or
    // resetting a customized day must align directly with current shelf products' days.
    const savedScheduleWithStaleIds = {
      slot: 'night' as const,
      selectedProductIds: ['cleanser'],
      highlightedProductId: null,
      dayPlans: {},
    };
    const wedAfterShelfEdit = resolveCareDayPlan(savedScheduleWithStaleIds, products, 3, 'night');
    assert.equal(wedAfterShelfEdit.isCustom, false);
    assert.deepEqual(wedAfterShelfEdit.selectedProductIds, ['cleanser', 'night-cream', 'retinal']);
  });

  it('persists per-weekday dayPlans and sends each weekday its own highlighted product', async () => {
    const balm = await newProduct({ name: 'Barrier Balm', segment: 'skincare', routineTime: 'pm', scheduleType: 'daily' });
    const retinal = await newProduct({
      name: 'Retinal 0.1%',
      segment: 'skincare',
      routineTime: 'weekly',
      scheduleType: 'weekly',
      scheduledDays: ['sunday', 'wednesday'],
    });

    const saveRes = await a.put('/api/data/care-routines', {
      slot: 'night',
      enabled: true,
      remindEnabled: true,
      timeHhmm: '21:30',
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      selectedProductIds: [balm.id],
      highlightedProductId: balm.id,
      dayPlans: {
        '2': { selectedProductIds: [balm.id], highlightedProductId: balm.id }, // Tuesday highlights Barrier Balm
        '3': { selectedProductIds: [balm.id, retinal.id], highlightedProductId: retinal.id }, // Wednesday highlights Retinal 0.1%
      },
    });
    assert.equal(saveRes.status, 200);
    assert.equal(saveRes.body.schedule.dayPlans['3'].highlightedProductId, retinal.id);

    const { setTestPushTransport } = await import('../server/pushDelivery.js');
    const { sendDueCareRoutineReminders } = await import('../server/reminders.js');
    const sent: Array<{ title: string; body: string; url: string }> = [];
    setTestPushTransport(async (_target, payload) => {
      sent.push(JSON.parse(payload));
    });
    try {
      // Clear last_sent_on and simulate Tuesday (2026-12-15) then Wednesday (2026-12-16)
      await srv.pg.query(`UPDATE care_routine_schedules SET last_sent_on = NULL`);
      await sendDueCareRoutineReminders(new Date('2026-12-15T21:40:00.000Z'));
      await sendDueCareRoutineReminders(new Date('2026-12-16T21:40:00.000Z'));

      const pushes = sent.filter((m) => m.title.includes('Night Routine'));
      assert.equal(pushes.length, 2);
      assert.match(pushes[0].body, /Tue Night Routine.*Barrier Balm/);
      assert.match(pushes[1].body, /Wed Night Routine.*Retinal 0\.1%/);
      assert.equal(pushes[1].url, '/?open=skin&routine=night');

      // Test push endpoint previews a specific weekday without mutating last_sent_on
      const testPushRes = await a.post('/api/data/care-routines/test-push', { slot: 'night', dayOfWeek: 3 });
      assert.equal(testPushRes.status, 200);
      assert.equal(testPushRes.body.sent, 1);
      assert.match(testPushRes.body.previewBody, /Wed Night Routine.*Retinal 0\.1%/);
    } finally {
      setTestPushTransport(null);
    }
  });
});
