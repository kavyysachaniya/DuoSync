import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Client, pairedCouple, signUp, startServer } from './helpers.ts';
import { OCCASIONS } from '../server/messageTemplates.ts';

let srv: Awaited<ReturnType<typeof startServer>>;
let him: Client; // male sender
let her: Client; // female recipient
before(async () => {
  srv = await startServer();
  ({ a: him, b: her } = await pairedCouple(srv.base, { email: 'fits.him@example.com', name: 'Kavy', gender: 'male' }, { email: 'fits.her@example.com', name: 'Sneha', gender: 'female' }));
});
after(async () => srv.close());

const makeOutfit = async (c: Client, name: string) => {
  const item = await c.post('/api/data/wardrobe-items', { name: `${name} shirt`, category: 'Shirts' });
  return (await c.post('/api/data/outfits', { name, itemIds: [item.body.item.id] })).body.outfit;
};
const inbox = async (c: Client) => (await c.get('/api/notifications')).body;

describe('outfit suggestions & notifications', () => {
  beforeEach(async () => {
    await srv.pg.query('DELETE FROM rate_limits');
  });

  it('sends a suggestion with a custom message; recipient gets a persistent unread notification', async () => {
    const outfit = await makeOutfit(him, 'Dinner look');
    const r = await him.post('/api/notifications/outfit-suggestions', { outfitId: outfit.id, occasion: 'Dinner', message: 'Wear this tonight 🤍' });
    assert.equal(r.status, 201);
    assert.equal(r.body.message, 'Wear this tonight 🤍');

    const box = await inbox(her);
    assert.equal(box.unreadCount, 1);
    const n = box.notifications.find((x: any) => x.type === 'outfit_suggestion');
    assert.equal(n.read, false);
    assert.equal(n.sender.displayName, 'Kavy');
    assert.equal(n.suggestion.occasion, 'Dinner');
    assert.equal(n.suggestion.message, 'Wear this tonight 🤍');
    assert.equal(n.suggestion.outfit.name, 'Dinner look');
    assert.equal(n.suggestion.outfit.items.length, 1);

    // the badge value that travels in /me and survives a cold start
    assert.equal((await her.get('/api/auth/me')).body.me.unreadNotifications, 1);
    // sender's own inbox is untouched
    assert.equal((await inbox(him)).notifications.filter((x: any) => x.type === 'outfit_suggestion').length, 0);
  });

  it('read state: only the recipient can mark it read, and the badge drops', async () => {
    const box = await inbox(her);
    const n = box.notifications.find((x: any) => x.type === 'outfit_suggestion');
    assert.equal((await him.post(`/api/notifications/${n.id}/read`)).status, 404, 'sender cannot touch the recipient inbox');
    const stranger = await signUp(srv.base, 'fits.stranger@example.com', 'S', 'male');
    assert.equal((await stranger.post(`/api/notifications/${n.id}/read`)).status, 404);
    assert.equal((await inbox(her)).unreadCount, 1);
    assert.equal((await her.post(`/api/notifications/${n.id}/read`)).status, 200);
    const after = await inbox(her);
    assert.equal(after.unreadCount, 0);
    assert.equal(after.notifications.find((x: any) => x.id === n.id).read, true);
    assert.equal((await stranger.get('/api/notifications')).body.notifications.length, 0, 'account isolation');
  });

  it('without a custom message, a stored template from the sender collection is used and never regenerated', async () => {
    const outfit = await makeOutfit(him, 'Party look');
    const r = await him.post('/api/notifications/outfit-suggestions', { outfitId: outfit.id, occasion: 'Party' });
    assert.equal(r.status, 201);
    const stored = (await srv.pg.query(`SELECT s.message, s.message_source, t.sender_gender, t.occasion, t.body FROM outfit_suggestions s JOIN notification_templates t ON t.id = s.template_id WHERE s.id = '${r.body.id}'`)).rows[0] as any;
    assert.equal(stored.message_source, 'template');
    assert.equal(stored.sender_gender, 'male');
    assert.equal(stored.message, stored.body);
    assert.ok(stored.occasion === null || stored.occasion === 'Party');

    const first = (await inbox(her)).notifications.find((n: any) => n.suggestion?.id === r.body.id).suggestion.message;
    // template wording changes later in the catalogue; the delivered message must not
    await srv.pg.query('UPDATE notification_templates SET body = body || \' (edited)\'');
    const second = (await inbox(her)).notifications.find((n: any) => n.suggestion?.id === r.body.id).suggestion.message;
    assert.equal(first, stored.message);
    assert.equal(second, first);
  });

  it('female sender uses the female collection', async () => {
    const outfit = await makeOutfit(her, 'Her look');
    const r = await her.post('/api/notifications/outfit-suggestions', { outfitId: outfit.id, occasion: 'Coffee Date' });
    const t = (await srv.pg.query(`SELECT t.sender_gender FROM outfit_suggestions s JOIN notification_templates t ON t.id = s.template_id WHERE s.id = '${r.body.id}'`)).rows[0] as any;
    assert.equal(t.sender_gender, 'female');
    assert.equal((await inbox(him)).notifications.some((n: any) => n.suggestion?.id === r.body.id), true);
  });

  it('suggested messages vary and avoid repeating to the same recipient', async () => {
    const used: string[] = [];
    for (let i = 0; i < 10; i++) {
      const o = await makeOutfit(him, `Variety ${i}`);
      const r = await him.post('/api/notifications/outfit-suggestions', { outfitId: o.id, occasion: 'Casual Outing' });
      used.push(r.body.message);
    }
    // 12 most recent templates are excluded from selection, so ten sends can never repeat
    assert.equal(new Set(used).size, 10);
    assert.ok(used.every((m) => m.length > 0));
  });

  it('preview-message returns a template that can be sent verbatim by id; custom text overrides it', async () => {
    const o = await makeOutfit(him, 'Preview look');
    const p = await him.post('/api/notifications/outfit-suggestions/preview-message', { occasion: 'Wedding' });
    assert.equal(p.status, 200);
    const sent = await him.post('/api/notifications/outfit-suggestions', { outfitId: o.id, occasion: 'Wedding', templateId: p.body.templateId });
    assert.equal(sent.body.message, p.body.message);
    const o2 = await makeOutfit(him, 'Override look');
    const custom = await him.post('/api/notifications/outfit-suggestions', { outfitId: o2.id, occasion: 'Wedding', templateId: p.body.templateId, message: 'My own words' });
    assert.equal(custom.body.message, 'My own words');
    // a template from the other gender's collection is not accepted
    const herTemplate = (await srv.pg.query("SELECT id FROM notification_templates WHERE sender_gender = 'female' LIMIT 1")).rows[0] as any;
    const o3 = await makeOutfit(him, 'Wrong collection');
    assert.equal((await him.post('/api/notifications/outfit-suggestions', { outfitId: o3.id, occasion: 'Wedding', templateId: herTemplate.id })).status, 400);
  });

  it('supports every listed occasion and custom occasions', async () => {
    const o = await makeOutfit(him, 'Occasions');
    for (const occasion of [...OCCASIONS, 'Anniversary brunch']) {
      const r = await him.post('/api/notifications/outfit-suggestions', { outfitId: o.id, occasion, message: `For ${occasion}` });
      assert.ok([200, 201].includes(r.status), `${occasion}: ${JSON.stringify(r.body)}`);
    }
    const rows = (await srv.pg.query("SELECT occasion FROM outfit_suggestions WHERE outfit_id = '" + o.id + "'")).rows as any[];
    assert.ok(rows.some((r) => r.occasion === 'Anniversary brunch'));
    assert.equal((await him.post('/api/notifications/outfit-suggestions', { outfitId: o.id, occasion: 'x'.repeat(61), message: 'x' })).status, 400);
  });

  it('the occasion is optional; saving then keeps the fit’s own occasion', async () => {
    const o = await makeOutfit(him, 'No occasion');
    const preview = await him.post('/api/notifications/outfit-suggestions/preview-message', {});
    assert.equal(preview.status, 200);
    for (const body of [{ templateId: preview.body.templateId }, { occasion: '  ', message: 'blank occasion' }]) {
      const r = await him.post('/api/notifications/outfit-suggestions', { outfitId: o.id, ...body });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      const n = (await inbox(her)).notifications.find((x: any) => x.suggestion?.id === r.body.id);
      assert.equal(n.suggestion.occasion, '');
      const saved = await her.post(`/api/notifications/outfit-suggestions/${r.body.id}/save`);
      const copy = (await her.get('/api/sync/all')).body.outfits.find((x: any) => x.id === saved.body.savedOutfitId);
      assert.equal(copy.occasion, o.occasion);
    }
  });

  it('every piece of the fit reaches the recipient', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) ids.push((await him.post('/api/data/wardrobe-items', { name: `Layer ${i}`, category: 'Shirts' })).body.item.id);
    const o = (await him.post('/api/data/outfits', { name: 'Six layers', itemIds: ids })).body.outfit;
    const r = await him.post('/api/notifications/outfit-suggestions', { outfitId: o.id, message: 'all of it' });
    const n = (await inbox(her)).notifications.find((x: any) => x.suggestion?.id === r.body.id);
    assert.deepEqual(n.suggestion.outfit.items.map((i: any) => i.id), ids);
  });

  it('prevents duplicates from double-taps; distinct suggestions still go through', async () => {
    const o = await makeOutfit(him, 'Double tap');
    const before = (await inbox(her)).notifications.length;
    const body = { outfitId: o.id, occasion: 'Dinner', message: 'Same message' };
    const [r1, r2] = await Promise.all([him.post('/api/notifications/outfit-suggestions', body), him.post('/api/notifications/outfit-suggestions', body)]);
    const again = await him.post('/api/notifications/outfit-suggestions', body);
    assert.equal(again.status, 200);
    assert.equal(again.body.duplicate, true);
    assert.equal((await inbox(her)).notifications.length - before, 1, `got ${r1.status}/${r2.status}`);
    const other = await him.post('/api/notifications/outfit-suggestions', { ...body, message: 'A different note' });
    assert.equal(other.status, 201);
  });

  it('identity safety: recipient cannot be chosen, only own outfits can be sent, partner required', async () => {
    const hers = await makeOutfit(her, 'Hers only');
    const mine = await makeOutfit(him, 'Mine');
    // He cannot claim to be wearing HER private outfit.
    assert.equal((await him.post('/api/notifications/outfit-suggestions', { intent: 'wearing', outfitId: hers.id, occasion: 'Work' })).status, 404);
    // Nobody outside the couple can send it, as either kind.
    const outsider = await pairedCouple(srv.base, { email: 'fits.other.a@example.com', name: 'A', gender: 'male' }, { email: 'fits.other.b@example.com', name: 'B', gender: 'female' });
    for (const intent of ['suggest', 'wearing']) {
      assert.equal((await outsider.a.post('/api/notifications/outfit-suggestions', { intent, outfitId: hers.id, occasion: 'Work', message: 'x' })).status, 404, intent);
    }
    // Supplying a recipient or sender is ignored: delivery is always to the workspace partner.
    const spoof = await him.post('/api/notifications/outfit-suggestions', { outfitId: mine.id, occasion: 'Work', message: 'spoof', recipientId: 'someone-else', senderId: 'x' });
    assert.equal(spoof.status, 201);
    const row = (await srv.pg.query(`SELECT sender_id, recipient_id FROM outfit_suggestions WHERE id = '${spoof.body.id}'`)).rows[0] as any;
    const ids = (await srv.pg.query("SELECT id, email FROM users")).rows as any[];
    assert.equal(ids.find((u) => u.id === row.sender_id).email, 'fits.him@example.com');
    assert.equal(ids.find((u) => u.id === row.recipient_id).email, 'fits.her@example.com');
    // Someone with no partner cannot send at all.
    const loner = await signUp(srv.base, 'fits.loner@example.com', 'Loner', 'male');
    await loner.post('/api/workspace/create');
    const lo = await makeOutfit(loner, 'Solo');
    const r = await loner.post('/api/notifications/outfit-suggestions', { outfitId: lo.id, occasion: 'Work', message: 'hi' });
    assert.equal(r.status, 409);
    assert.equal(r.body.code, 'no_partner');
  });

  it('"I am wearing this" reaches the partner with a default note, for either person', async () => {
    for (const [from, to, name] of [[him, her, 'Kavy'], [her, him, 'Sneha']] as const) {
      const o = await makeOutfit(from, `${name} today`);
      const r = await from.post('/api/notifications/outfit-suggestions', { intent: 'wearing', outfitId: o.id, occasion: 'Casual' });
      assert.equal(r.status, 201);
      assert.match(r.body.message, /wearing this/);
      const n = (await inbox(to)).notifications.find((x: any) => x.suggestion?.id === r.body.id);
      assert.equal(n.sender.displayName, name);
      assert.equal(n.read, false);
      assert.equal(n.suggestion.intent, 'wearing');
      assert.equal(n.suggestion.ownOutfit, false);
      assert.equal(n.suggestion.outfit.name, `${name} today`);
    }
  });

  it('either person can suggest one of the partner’s own fits back to them', async () => {
    for (const [from, to, name] of [[him, her, 'Kavy'], [her, him, 'Sneha']] as const) {
      const o = await makeOutfit(to, `Picked by ${name}`);
      const r = await from.post('/api/notifications/outfit-suggestions', { intent: 'suggest', outfitId: o.id, occasion: 'Party' });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      const n = (await inbox(to)).notifications.find((x: any) => x.suggestion?.id === r.body.id);
      assert.equal(n.suggestion.intent, 'suggest');
      assert.equal(n.suggestion.ownOutfit, true);
      assert.equal(n.suggestion.outfit.items.length, 1);
      // Saving a fit that is already yours must not duplicate it.
      const before = (await to.get('/api/sync/all')).body.outfits.length;
      const saved = await to.post(`/api/notifications/outfit-suggestions/${r.body.id}/save`);
      assert.equal(saved.body.savedOutfitId, o.id);
      assert.equal((await to.get('/api/sync/all')).body.outfits.length, before);
    }
  });

  it('recipient can react and save; only the recipient may', async () => {
    const o = await makeOutfit(him, 'Reactable');
    const s = await him.post('/api/notifications/outfit-suggestions', { outfitId: o.id, occasion: 'Date Night', message: 'Wear it' });
    assert.equal((await him.post(`/api/notifications/outfit-suggestions/${s.body.id}/react`, { reaction: 'love' })).status, 404, 'sender cannot react to own suggestion');
    assert.equal((await her.post(`/api/notifications/outfit-suggestions/${s.body.id}/react`, { reaction: 'love' })).status, 200);
    assert.equal((await her.post(`/api/notifications/outfit-suggestions/${s.body.id}/react`, { reaction: 'nonsense' })).status, 400);
    const save = await her.post(`/api/notifications/outfit-suggestions/${s.body.id}/save`);
    assert.equal(save.status, 200);
    const again = await her.post(`/api/notifications/outfit-suggestions/${s.body.id}/save`);
    assert.equal(again.body.already, true);
    assert.equal(again.body.savedOutfitId, save.body.savedOutfitId);
    const mineNow = (await her.get('/api/sync/all')).body.outfits.find((x: any) => x.id === save.body.savedOutfitId);
    assert.equal(mineNow.profileSlot, 'self');
    const n = (await inbox(her)).notifications.find((x: any) => x.suggestion?.id === s.body.id);
    assert.equal(n.read, true, 'reacting or saving clears the unread state');
    assert.equal(n.suggestion.reaction, 'love');
  });

  it('read-all clears every unread; deleting an outfit removes its suggestion from the inbox', async () => {
    const o = await makeOutfit(him, 'Doomed');
    await him.post('/api/notifications/outfit-suggestions', { outfitId: o.id, occasion: 'Work', message: 'soon gone' });
    assert.ok((await inbox(her)).unreadCount > 0);
    await him.del(`/api/data/outfits/${o.id}`);
    assert.equal((await inbox(her)).notifications.some((n: any) => n.payload?.outfitId === o.id), false);
    await her.post('/api/notifications/read-all');
    assert.equal((await inbox(her)).unreadCount, 0);
  });

  it('poll version moves when a notification arrives so the other device refreshes', async () => {
    const v1 = (await her.get('/api/sync/poll')).body.version;
    const o = await makeOutfit(him, 'Versioned');
    const v2 = (await her.get('/api/sync/poll')).body.version;
    assert.ok(v2 > v1, 'partner dashboard changed');
    await him.post('/api/notifications/outfit-suggestions', { outfitId: o.id, occasion: 'Work', message: 'v' });
    const v3 = (await her.get('/api/sync/poll')).body.version;
    assert.ok(v3 > v2);
  });

  it('suggestion sending is rate limited', async () => {
    const o = await makeOutfit(him, 'Spam');
    let last = 0;
    for (let i = 0; i < 32; i++) last = (await him.post('/api/notifications/outfit-suggestions', { outfitId: o.id, occasion: 'Work', message: 'm' + i })).status;
    assert.equal(last, 429);
  });

  it('wardrobe & outfit ownership follows the same rules as everything else', async () => {
    const item = (await her.post('/api/data/wardrobe-items', { name: 'Her dress', category: 'Dresses' })).body.item;
    assert.equal((await him.put(`/api/data/wardrobe-items/${item.id}`, { name: 'x' })).status, 403);
    assert.equal((await him.del(`/api/data/wardrobe-items/${item.id}`)).status, 403);
    // He cannot build an outfit out of her private pieces.
    const bad = await him.post('/api/data/outfits', { name: 'Borrowed', itemIds: [item.id] });
    assert.equal(bad.status, 400);
    const sync = (await him.get('/api/sync/all')).body;
    assert.equal(sync.wardrobeItems.find((i: any) => i.id === item.id).profileSlot, 'partner');
  });
});
