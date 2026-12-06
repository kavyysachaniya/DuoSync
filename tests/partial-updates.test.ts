import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Client, memoryBucket, pairedCouple, startServer } from './helpers.ts';
import { pngDataUrl } from './png.ts';

let srv: Awaited<ReturnType<typeof startServer>>;
let a: Client;
let b: Client;
before(async () => {
  srv = await startServer();
  ({ a, b } = await pairedCouple(srv.base, { email: 'part.a@example.com', name: 'A', gender: 'male' }, { email: 'part.b@example.com', name: 'B', gender: 'female' }));
});
after(async () => srv.close());

const photo = async (kind: 'wardrobe' | 'outfit') => (await a.post('/api/media', { kind, data: pngDataUrl([10, 20, 30]) })).body.media.id as string;
const storedKey = async (id: string) => ((await srv.pg.query('SELECT object_key FROM media_objects WHERE id = $1', [id])).rows[0] as any)?.object_key as string | undefined;

describe('updates change only what they send', () => {
  it('editing a clothing piece keeps its photo, details and sharing', async () => {
    const media = await photo('wardrobe');
    const key = (await storedKey(media))!;
    const made = (await a.post('/api/data/wardrobe-items', { name: 'Knit top', category: 'Shirts', brand: 'Nuon', color: 'Navy', size: 'M', season: 'Winter', occasion: 'Party', notes: 'soft', imageMediaId: media, shared: true })).body.item;

    const r = await a.put(`/api/data/wardrobe-items/${made.id}`, { name: 'Knit polo' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const item = r.body.item;
    assert.equal(item.name, 'Knit polo');
    assert.equal(item.imageMediaId, media);
    assert.deepEqual([item.brand, item.color, item.size, item.season, item.occasion, item.notes, item.shared], ['Nuon', 'Navy', 'M', 'Winter', 'Party', 'soft', true]);
    assert.ok(memoryBucket.has(key), 'stored photo is still there');

    // An explicit null still removes the photo.
    const removed = await a.put(`/api/data/wardrobe-items/${made.id}`, { imageMediaId: null });
    assert.equal(removed.body.item.imageMediaId, null);
    assert.equal(memoryBucket.has(key), false);
  });

  it('renaming an outfit keeps its pieces, notes, cover and sharing', async () => {
    const piece = (await a.post('/api/data/wardrobe-items', { name: 'Jeans', category: 'Jeans' })).body.item;
    const cover = await photo('outfit');
    const made = (await a.post('/api/data/outfits', { name: 'Brunch', occasion: 'Party', itemIds: [piece.id], notes: 'roll sleeves', coverMediaId: cover, shared: true })).body.outfit;

    const r = await a.put(`/api/data/outfits/${made.id}`, { name: 'Sunday brunch' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const o = r.body.outfit;
    const coverKey = (await storedKey(cover))!;
    assert.deepEqual([o.name, o.occasion, o.itemIds, o.notes, o.coverMediaId, o.shared], ['Sunday brunch', 'Party', [piece.id], 'roll sleeves', cover, true]);
    assert.ok(memoryBucket.has(coverKey));

    // Suggestion inbox exposes the signed outfit coverUrl to the partner
    const sent = await a.post('/api/notifications/outfit-suggestions', { intent: 'wearing', outfitId: made.id, occasion: 'Party' });
    assert.equal(sent.status, 201, JSON.stringify(sent.body));
    const inbox = await b.get('/api/notifications');
    assert.equal(inbox.status, 200);
    const sug = inbox.body.notifications.find((n: any) => n.suggestion?.outfit?.id === made.id)?.suggestion;
    assert.ok(sug?.outfit?.coverUrl?.includes(coverKey), 'outfit coverUrl should be returned in notifications');
  });
});
