import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Client, pairedCouple, signUp, startServer } from './helpers.ts';
import { buildHealthTimelineDates, formatCompactSleep, formatCompactSteps } from '../shared/healthTimeline.ts';

let srv: Awaited<ReturnType<typeof startServer>>;
let him: Client;
let her: Client;

before(async () => {
  srv = await startServer();
  ({ a: him, b: her } = await pairedCouple(
    srv.base,
    { email: 'pfit.him@example.com', name: 'Kavy', gender: 'male' },
    { email: 'pfit.her@example.com', name: 'Sneha', gender: 'female' }
  ));
});
after(async () => srv.close());

beforeEach(async () => {
  await srv.pg.query('DELETE FROM rate_limits');
});

const inbox = async (c: Client) => (await c.get('/api/notifications')).body;
const syncedOutfits = async (c: Client) => (await c.get('/api/sync/all')).body.outfits as any[];

describe('temporary partner fit creation', () => {
  it('creates a temporary fit for the partner using their clothes, hides it from both Fits tabs, and saves only if accepted', async () => {
    const herDress = (await her.post('/api/data/wardrobe-items', { name: 'Silk Midi Dress', category: 'Dresses' })).body.item;
    const herHeels = (await her.post('/api/data/wardrobe-items', { name: 'Strappy Heels', category: 'Heels' })).body.item;

    const created = await him.post('/api/notifications/partner-fit-suggestions', {
      name: 'Anniversary Dinner',
      occasion: 'Dinner',
      itemIds: [herDress.id, herHeels.id],
      notes: 'Gold earrings match well',
      message: 'Put this together for you 🤍',
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.message, 'Put this together for you 🤍');

    // Temporary fit must NEVER appear in either user's Fits tab before acceptance
    assert.equal((await syncedOutfits(him)).some((o) => o.id === created.body.outfitId), false);
    assert.equal((await syncedOutfits(her)).some((o) => o.id === created.body.outfitId), false);

    // It arrives via notification with all pieces and isTemporary = true
    const box = await inbox(her);
    const notice = box.notifications.find((n: any) => n.suggestion?.id === created.body.id);
    assert.ok(notice, 'notification delivered to partner');
    assert.equal(notice.read, false);
    assert.equal(notice.suggestion.isTemporary, true);
    assert.equal(notice.suggestion.ownOutfit, false);
    assert.equal(notice.suggestion.outfit.name, 'Anniversary Dinner');
    assert.deepEqual(notice.suggestion.outfit.items.map((i: any) => i.id), [herDress.id, herHeels.id]);

    // When she saves it, a permanent fit is added to her Fits (using her items and preserving notes)
    const saved = await her.post(`/api/notifications/outfit-suggestions/${created.body.id}/save`);
    assert.equal(saved.status, 200);
    assert.equal(saved.body.already, false);
    const herOutfits = await syncedOutfits(her);
    const permanent = herOutfits.find((o) => o.id === saved.body.savedOutfitId);
    assert.ok(permanent, 'saved fit now appears in her Fits');
    assert.equal(permanent.profileSlot, 'self');
    assert.equal(permanent.name, 'Anniversary Dinner');
    assert.equal(permanent.occasion, 'Dinner');
    assert.equal(permanent.notes, 'Gold earrings match well');
    assert.deepEqual(permanent.itemIds, [herDress.id, herHeels.id]);
    // Temporary source stays hidden
    assert.equal(herOutfits.some((o) => o.id === created.body.outfitId), false);
    assert.equal((await syncedOutfits(him)).some((o) => o.id === created.body.outfitId), false);
  });

  it('works symmetrically and keeps un-saved declined notifications out of saved Fits while preserving sender reactions', async () => {
    const hisJacket = (await him.post('/api/data/wardrobe-items', { name: 'Linen Jacket', category: 'Jackets' })).body.item;
    const sharedScarf = (await her.post('/api/data/wardrobe-items', { name: 'Cashmere Scarf', category: 'Accessories', shared: true })).body.item;

    const beforeHim = (await syncedOutfits(him)).length;
    const created = await her.post('/api/notifications/partner-fit-suggestions', {
      name: 'Coffee Walk',
      occasion: 'Coffee Date',
      itemIds: [hisJacket.id, sharedScarf.id],
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));

    const himInbox = await inbox(him);
    const notice = himInbox.notifications.find((n: any) => n.suggestion?.id === created.body.id);
    assert.ok(notice);
    assert.equal(notice.suggestion.isTemporary, true);

    // Recipient reacts "not_this_one" and dismisses ("Don't save") without saving
    assert.equal((await him.post(`/api/notifications/outfit-suggestions/${created.body.id}/respond`, { response: 'not_this_one' })).status, 200);
    assert.equal((await him.del(`/api/notifications/${notice.id}`)).status, 200);

    // Fit was never added to either person's Fits
    assert.equal((await syncedOutfits(him)).length, beforeHim);
    // Creator still receives the response notification cleanly
    const herResp = (await inbox(her)).notifications.find((n: any) => n.type === 'outfit_response' && n.suggestion?.id === created.body.id);
    assert.ok(herResp);
    assert.equal(herResp.suggestion.isTemporary, true);
    assert.equal(herResp.payload.response, 'not_this_one');
  });

  it('rejects own private pieces, empty item lists, outsider items, and unpaired accounts', async () => {
    const hisOwnShirt = (await him.post('/api/data/wardrobe-items', { name: 'My Tee', category: 'T-Shirts' })).body.item;
    assert.equal((await him.post('/api/notifications/partner-fit-suggestions', { name: 'Bad', itemIds: [hisOwnShirt.id] })).status, 400);
    assert.equal((await him.post('/api/notifications/partner-fit-suggestions', { name: 'Empty', itemIds: [] })).status, 400);

    const outsider = await signUp(srv.base, 'pfit.outsider@example.com', 'Out', 'female');
    await outsider.post('/api/workspace/create');
    const outItem = (await outsider.post('/api/data/wardrobe-items', { name: 'Outside Top', category: 'Shirts' })).body.item;
    assert.equal((await him.post('/api/notifications/partner-fit-suggestions', { name: 'Cross', itemIds: [outItem.id] })).status, 400);
    assert.equal((await outsider.post('/api/notifications/partner-fit-suggestions', { name: 'Solo', itemIds: [outItem.id] })).status, 409);
  });
});

describe('health timeline helpers & partner compact labels', () => {
  it('builds a scrollable history covering 90+ days back and extends older logged/selected dates', () => {
    const base = buildHealthTimelineDates('2026-12-05', '2026-12-05', []);
    assert.equal(base.dateStrip[base.dateStrip.length - 1], '2026-12-07');
    assert.equal(base.trendDates[base.trendDates.length - 1], '2026-12-05');
    assert.ok(base.dateStrip.length >= 92);
    assert.ok(base.trendDates.includes('2026-10-01'));

    const extended = buildHealthTimelineDates('2026-12-05', '2026-06-15', ['2026-05-20']);
    assert.equal(extended.dateStrip[0], '2026-05-17');
    assert.ok(extended.trendDates.includes('2026-06-15'));
    assert.ok(extended.dateStrip.includes('2026-06-15'));
  });

  it('formats steps and sleep compactly for partner bar top labels', () => {
    assert.equal(formatCompactSteps(0), '—');
    assert.equal(formatCompactSteps(850), '850');
    assert.equal(formatCompactSteps(8000), '8k');
    assert.equal(formatCompactSteps(8540), '8.5k');
    assert.equal(formatCompactSleep(0), '—');
    assert.equal(formatCompactSleep(45), '45m');
    assert.equal(formatCompactSleep(480), '8h');
    assert.equal(formatCompactSleep(450), '7h30');
    assert.equal(formatCompactSleep(365), '6h05');
  });
});
