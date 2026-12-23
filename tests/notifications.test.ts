import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Client, PASSWORD, pairedCouple, signUp, startServer } from './helpers.ts';

let srv: Awaited<ReturnType<typeof startServer>>;
let him: Client;
let her: Client;
before(async () => {
  srv = await startServer();
  ({ a: him, b: her } = await pairedCouple(srv.base, { email: 'del.him@example.com', name: 'Kavy', gender: 'male' }, { email: 'del.her@example.com', name: 'Sneha', gender: 'female' }));
});
after(async () => srv.close());

const inbox = async (c: Client) => (await c.get('/api/notifications')).body;
const suggest = async (name: string) => {
  const item = (await him.post('/api/data/wardrobe-items', { name: `${name} shirt`, category: 'Shirts' })).body.item;
  const outfit = (await him.post('/api/data/outfits', { name, itemIds: [item.id] })).body.outfit;
  const sent = await him.post('/api/notifications/outfit-suggestions', { outfitId: outfit.id, message: name });
  return (await inbox(her)).notifications.find((n: any) => n.suggestion?.id === sent.body.id);
};

describe('deleting a notification', () => {
  it('removes only that one, lowers the unread count and survives a new sign-in', async () => {
    const first = await suggest('First');
    const second = await suggest('Second');
    const before = await inbox(her);

    assert.equal((await her.del(`/api/notifications/${first.id}`)).status, 200);
    const after = await inbox(her);
    assert.equal(after.notifications.length, before.notifications.length - 1);
    assert.ok(after.notifications.some((n: any) => n.id === second.id));
    assert.equal(after.notifications.some((n: any) => n.id === first.id), false);
    assert.equal(after.unreadCount, before.unreadCount - 1);
    assert.equal((await her.get('/api/auth/me')).body.me.unreadNotifications, after.unreadCount);

    const again = new Client(srv.base);
    again.adopt(await again.post('/api/auth/login', { email: 'del.her@example.com', password: PASSWORD }));
    assert.equal((await inbox(again)).notifications.some((n: any) => n.id === first.id), false);
    // the row is kept, so the delete can never be undone by a re-created notice
    const row = (await srv.pg.query(`SELECT deleted_at FROM notifications WHERE id = '${first.id}'`)).rows[0] as any;
    assert.ok(row.deleted_at);
  });

  it('is only possible for the recipient, and repeating it is harmless', async () => {
    const n = await suggest('Mine only');
    assert.equal((await him.del(`/api/notifications/${n.id}`)).status, 404);
    const stranger = await signUp(srv.base, 'del.stranger@example.com', 'S', 'male');
    assert.equal((await stranger.del(`/api/notifications/${n.id}`)).status, 404);
    assert.equal((await new Client(srv.base).del(`/api/notifications/${n.id}`)).status, 401);
    assert.equal((await her.del('/api/notifications/not-a-uuid')).status, 400);
    assert.ok((await inbox(her)).notifications.some((x: any) => x.id === n.id));
    assert.equal((await her.del(`/api/notifications/${n.id}`)).status, 200);
    assert.equal((await her.del(`/api/notifications/${n.id}`)).status, 200);
  });

  it('tells the other devices to refresh', async () => {
    const n = await suggest('Versioned delete');
    const v1 = (await her.get('/api/sync/poll')).body.version;
    await her.del(`/api/notifications/${n.id}`);
    assert.ok((await her.get('/api/sync/poll')).body.version > v1);
  });

  it('a deleted expiry notice is not created again by the next sync', async () => {
    const soon = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    await her.post('/api/data/care-products', { segment: 'skincare', name: 'Expiring cream', units: [{ expiryOn: soon }] });
    await her.get('/api/sync/all');
    const notice = (await inbox(her)).notifications.find((n: any) => n.type === 'product_expiring');
    assert.ok(notice);
    await her.del(`/api/notifications/${notice.id}`);
    await her.get('/api/sync/all');
    assert.equal((await inbox(her)).notifications.some((n: any) => n.type === 'product_expiring'), false);
  });

  it('archives a notification into the Archive list and restores it cleanly via unarchive', async () => {
    const notice = await suggest('Archive target');
    assert.ok((await inbox(her)).notifications.some((n: any) => n.id === notice.id));

    assert.equal((await her.post(`/api/notifications/${notice.id}/archive`, {})).status, 200);
    const afterInbox = await inbox(her);
    assert.equal(afterInbox.notifications.some((n: any) => n.id === notice.id), false);
    assert.ok((afterInbox.archivedCount ?? 0) >= 1);

    const archivedRes = (await her.get('/api/notifications?archived=1')).body;
    assert.ok(archivedRes.notifications.some((n: any) => n.id === notice.id));

    assert.equal((await her.post(`/api/notifications/${notice.id}/unarchive`, {})).status, 200);
    assert.ok((await inbox(her)).notifications.some((n: any) => n.id === notice.id));
  });
});
