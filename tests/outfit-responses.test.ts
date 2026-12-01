import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Client, pairedCouple, signUp, startServer } from './helpers.ts';

let srv: Awaited<ReturnType<typeof startServer>>;
let him: Client;
let her: Client;
before(async () => {
  srv = await startServer();
  ({ a: him, b: her } = await pairedCouple(srv.base, { email: 'resp.him@example.com', name: 'Kavy', gender: 'male' }, { email: 'resp.her@example.com', name: 'Sneha', gender: 'female' }));
});
after(async () => srv.close());
beforeEach(async () => {
  await srv.pg.query('DELETE FROM rate_limits');
});

const inbox = async (c: Client) => (await c.get('/api/notifications')).body;
const inAnHour = () => new Date(Date.now() + 3_600_000).toISOString();

/** `from` suggests a new fit of theirs; returns the ids. */
async function suggest(from: Client, name: string, message = `Wear ${name}`) {
  const item = (await from.post('/api/data/wardrobe-items', { name: `${name} top`, category: 'Shirts' })).body.item;
  const outfit = (await from.post('/api/data/outfits', { name, itemIds: [item.id] })).body.outfit;
  const sent = await from.post('/api/notifications/outfit-suggestions', { outfitId: outfit.id, message });
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  return { id: sent.body.id as string, outfitId: outfit.id as string, message };
}
const respond = (c: Client, id: string, response: string, remindAt?: string) =>
  c.post(`/api/notifications/outfit-suggestions/${id}/respond`, { response, ...(remindAt ? { remindAt } : {}) });
const responseNotices = async (c: Client, id: string) => (await inbox(c)).notifications.filter((n: any) => n.type === 'outfit_response' && n.suggestion?.id === id);
const history = async (id: string) => (await srv.pg.query(`SELECT response, responder_id, remind_at, cancelled_at, reminded_at FROM outfit_suggestion_responses WHERE suggestion_id = '${id}' ORDER BY created_at`)).rows as any[];

describe('answering an outfit suggestion', () => {
  it('stores the answer and tells the sender, who can open the original with it', async () => {
    for (const [from, to, name] of [[him, her, 'Sneha'], [her, him, 'Kavy']] as const) {
      const s = await suggest(from, `${name} pick`);
      assert.equal((await respond(to, s.id, 'love')).status, 200);

      const [notice] = await responseNotices(from, s.id);
      assert.ok(notice, 'sender is told');
      assert.equal(notice.read, false);
      assert.equal(notice.sender.displayName, name);
      assert.equal(notice.payload.response, 'love');
      assert.equal(notice.suggestion.direction, 'sent');
      assert.equal(notice.suggestion.message, s.message);
      assert.equal(notice.suggestion.outfit.items.length, 1);
      assert.deepEqual(notice.suggestion.responses.map((r: any) => r.response), ['love']);
      // The recipient's own row is the suggestion, now read, and clearly the other kind.
      const mine = (await inbox(to)).notifications.find((n: any) => n.suggestion?.id === s.id);
      assert.equal(mine.type, 'outfit_suggestion');
      assert.equal(mine.suggestion.direction, 'received');
      assert.equal(mine.read, true);
      assert.equal((await responseNotices(to, s.id)).length, 0, 'the responder gets no notice about their own answer');
    }
  });

  it('keeps every changed answer, with one notice that becomes new again', async () => {
    const s = await suggest(him, 'Changing mind');
    await respond(her, s.id, 'maybe_later');
    const [first] = await responseNotices(him, s.id);
    await him.post(`/api/notifications/${first.id}/read`);
    await respond(her, s.id, 'not_this_one');
    await respond(her, s.id, 'love');

    const notices = await responseNotices(him, s.id);
    assert.equal(notices.length, 1);
    assert.equal(notices[0].id, first.id);
    assert.equal(notices[0].read, false);
    assert.equal(notices[0].payload.response, 'love');
    assert.equal(notices[0].suggestion.reaction, 'love');
    assert.deepEqual((await history(s.id)).map((h) => h.response), ['maybe_later', 'not_this_one', 'love']);
    const stored = (await srv.pg.query(`SELECT message, message_source FROM outfit_suggestions WHERE id = '${s.id}'`)).rows[0] as any;
    assert.deepEqual([stored.message, stored.message_source], [s.message, 'custom'], 'original message untouched');
  });

  it('ignores a repeated answer, even sent twice at once', async () => {
    const s = await suggest(him, 'Double tap');
    const both = await Promise.all([respond(her, s.id, 'love'), respond(her, s.id, 'love')]);
    assert.deepEqual(both.map((r) => r.status), [200, 200]);
    const [notice] = await responseNotices(him, s.id);
    await him.post(`/api/notifications/${notice.id}/read`);
    const again = await respond(her, s.id, 'love');
    assert.equal(again.body.duplicate, true);
    assert.equal((await history(s.id)).length, 1);
    assert.equal((await responseNotices(him, s.id))[0].read, true, 'no new alert');
  });

  it('brings a deleted response notice back only when the answer changes', async () => {
    const s = await suggest(him, 'Deleted notice');
    await respond(her, s.id, 'love');
    await him.del(`/api/notifications/${(await responseNotices(him, s.id))[0].id}`);
    await respond(her, s.id, 'love');
    assert.equal((await responseNotices(him, s.id)).length, 0);
    await respond(her, s.id, 'maybe_later');
    assert.equal((await responseNotices(him, s.id)).length, 1);
  });

  it('schedules a reminder, fires it once when due, and not before', async () => {
    const s = await suggest(him, 'Remind');
    const when = inAnHour();
    assert.equal((await respond(her, s.id, 'remind_me', when)).status, 200);
    assert.equal((await respond(her, s.id, 'remind_me', when)).body.duplicate, true);
    assert.equal((await responseNotices(him, s.id))[0].payload.response, 'remind_me');
    const reminders = async () => (await inbox(her)).notifications.filter((n: any) => n.type === 'outfit_reminder' && n.suggestion?.id === s.id);
    await her.get('/api/sync/poll');
    assert.equal((await reminders()).length, 0, 'not due yet');
    const shown = (await inbox(her)).notifications.find((n: any) => n.suggestion?.id === s.id);
    assert.equal(shown.suggestion.responses.at(-1).remindAt, when);

    await srv.pg.query(`UPDATE outfit_suggestion_responses SET remind_at = now() - interval '1 minute' WHERE suggestion_id = '${s.id}'`);
    const v1 = Number((await srv.pg.query(`SELECT data_version AS v FROM users WHERE email = 'resp.her@example.com'`)).rows.map((r: any) => r.v)[0]);
    await Promise.all([her.get('/api/sync/poll'), her.get('/api/sync/poll')]);
    const [fired, ...extra] = await reminders();
    assert.ok(fired && extra.length === 0, 'exactly one');
    assert.equal(fired.read, false);
    assert.equal(fired.sender.displayName, 'Kavy');
    assert.equal(fired.suggestion.direction, 'received');
    assert.equal(fired.suggestion.message, s.message);
    assert.ok((await her.get('/api/sync/poll')).body.version > v1);
    // answering again marks the reminder as seen
    await respond(her, s.id, 'love');
    assert.equal((await reminders())[0].read, true);
  });

  it('cancels a waiting reminder when a different answer is given', async () => {
    const s = await suggest(him, 'Cancelled');
    await respond(her, s.id, 'remind_me', inAnHour());
    await respond(her, s.id, 'not_this_one');
    await srv.pg.query(`UPDATE outfit_suggestion_responses SET remind_at = now() - interval '1 minute' WHERE suggestion_id = '${s.id}' AND remind_at IS NOT NULL`);
    await her.get('/api/sync/poll');
    assert.equal((await inbox(her)).notifications.some((n: any) => n.type === 'outfit_reminder' && n.suggestion?.id === s.id), false);
    assert.ok((await history(s.id))[0].cancelled_at);
  });

  it('validates answers and reminder times', async () => {
    const s = await suggest(him, 'Validation');
    for (const [response, remindAt] of [
      ['remind_me', undefined],
      ['love', inAnHour()],
      ['remind_me', new Date(Date.now() - 1000).toISOString()],
      ['remind_me', new Date(Date.now() + 40 * 86_400_000).toISOString()],
      ['remind_me', 'tomorrow'],
      ['adore', undefined],
    ] as const) {
      assert.equal((await respond(her, s.id, response, remindAt)).status, 400, `${response} ${remindAt}`);
    }
    assert.equal((await history(s.id)).length, 0);
  });

  it('only lets the recipient answer, and shows nothing to outsiders', async () => {
    const s = await suggest(him, 'Private');
    assert.equal((await respond(him, s.id, 'love')).status, 404, 'sender cannot answer');
    const stranger = await signUp(srv.base, 'resp.stranger@example.com', 'S', 'male');
    assert.equal((await respond(stranger, s.id, 'love')).status, 404);
    assert.equal((await respond(new Client(srv.base), s.id, 'love')).status, 401);
    await respond(her, s.id, 'love');
    assert.equal((await inbox(stranger)).notifications.length, 0);
    const row = (await srv.pg.query(`SELECT u.email FROM outfit_suggestion_responses r JOIN users u ON u.id = r.responder_id WHERE r.suggestion_id = '${s.id}'`)).rows[0] as any;
    assert.equal(row.email, 'resp.her@example.com');
  });

  it('keeps the older react call working, and deleting the outfit removes every related notice', async () => {
    const s = await suggest(him, 'Legacy');
    assert.equal((await her.post(`/api/notifications/outfit-suggestions/${s.id}/react`, { reaction: 'love' })).status, 200);
    assert.equal((await responseNotices(him, s.id)).length, 1);
    await respond(her, s.id, 'remind_me', inAnHour());
    await srv.pg.query(`UPDATE outfit_suggestion_responses SET remind_at = now() - interval '1 minute' WHERE suggestion_id = '${s.id}' AND remind_at IS NOT NULL`);
    await her.get('/api/sync/poll');
    await him.del(`/api/data/outfits/${s.outfitId}`);
    for (const who of [him, her]) {
      assert.equal((await inbox(who)).notifications.some((n: any) => n.payload?.outfitId === s.outfitId), false);
    }
  });
});
