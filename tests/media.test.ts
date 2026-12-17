import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Client, memoryBucket, pairedCouple, signUp, startServer } from './helpers.ts';
import { pngDataUrl, solidPng } from './png.ts';

let srv: Awaited<ReturnType<typeof startServer>>;
let a: Client;
let b: Client;
let stranger: Client;
before(async () => {
  srv = await startServer();
  ({ a, b } = await pairedCouple(srv.base, { email: 'm.a@example.com', name: 'A', gender: 'male' }, { email: 'm.b@example.com', name: 'B', gender: 'female' }));
  stranger = await signUp(srv.base, 'm.s@example.com', 'S', 'female');
});
after(async () => srv.close());
beforeEach(async () => {
  await srv.pg.query('DELETE FROM rate_limits');
});

const upload = (c: Client, kind: string, data = pngDataUrl([200, 30, 60])) => c.post('/api/media', { kind, data });

describe('media storage', () => {
  it('stores the image in the bucket under kind/userId/fileId and only metadata in Postgres', async () => {
    const r = await upload(a, 'wardrobe');
    assert.equal(r.status, 201);
    const [row] = (await srv.pg.query(`SELECT * FROM media_objects WHERE id = '${r.body.media.id}'`)).rows as any[];
    const [owner] = (await srv.pg.query(`SELECT id FROM users WHERE email = 'm.a@example.com'`)).rows as any[];
    assert.match(row.object_key, new RegExp(`^wardrobe/${owner.id}/[0-9a-f-]{36}\\.png$`));
    assert.equal(row.content_type, 'image/png');
    assert.ok(memoryBucket.has(row.object_key), 'object is in the bucket');
    assert.ok(!JSON.stringify(row).includes('base64'), 'no binary in the database');
    assert.match(r.body.media.url, /^memory:\/\/duosync-media\//);
  });

  it('rejects non-images, disguised files, unknown kinds and oversized uploads', async () => {
    const svg = `data:image/png;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64')}`;
    assert.equal((await upload(a, 'wardrobe', svg)).status, 415, 'declared PNG but really SVG');
    assert.equal((await upload(a, 'wardrobe', 'data:image/png;base64,AAAA')).status, 415);
    assert.equal((await upload(a, 'avatar-x')).status, 400);
    const big = `data:image/png;base64,${Buffer.concat([solidPng(1, 1, [0, 0, 0]), Buffer.alloc(2_600_000)]).toString('base64')}`;
    assert.ok([400, 413].includes((await upload(a, 'wardrobe', big)).status));
    assert.equal((await new Client(srv.base).post('/api/media', { kind: 'wardrobe', data: pngDataUrl([1, 2, 3]) })).status, 401);
  });

  it('attaches media to records; others cannot attach your media; partner sees it, strangers do not', async () => {
    const m = (await upload(a, 'wardrobe')).body.media;
    const theirs = (await upload(b, 'wardrobe')).body.media;
    const bad = await a.post('/api/data/wardrobe-items', { name: 'Stolen', category: 'Shirts', imageMediaId: theirs.id });
    assert.equal(bad.status, 400, 'cannot attach another account’s upload');
    const wrongKind = (await upload(a, 'skincare')).body.media;
    assert.equal((await a.post('/api/data/wardrobe-items', { name: 'X', category: 'Shirts', imageMediaId: wrongKind.id })).status, 400);

    const item = (await a.post('/api/data/wardrobe-items', { name: 'Shirt', category: 'Shirts', imageMediaId: m.id })).body.item;
    assert.equal(item.imageMediaId, m.id);
    assert.ok(item.imageUrl);

    const partnerView = (await b.get('/api/sync/all')).body.wardrobeItems.find((i: any) => i.id === item.id);
    assert.ok(partnerView.imageUrl, 'partner gets a signed URL');
    assert.equal((await b.get(`/api/media/${m.id}/url`)).status, 200);

    const fileResOwner = await fetch(`${srv.base}/api/media/${m.id}/file`, { headers: { Authorization: `Bearer ${a.accessToken}` } });
    assert.equal(fileResOwner.status, 200);
    assert.equal(fileResOwner.headers.get('content-type'), 'image/png');
    assert.ok((await fileResOwner.arrayBuffer()).byteLength > 0);
    const fileResPartner = await fetch(`${srv.base}/api/media/${m.id}/file`, { headers: { Authorization: `Bearer ${b.accessToken}` } });
    assert.equal(fileResPartner.status, 200, 'partner can read same-origin image bytes');
    const fileResStranger = await fetch(`${srv.base}/api/media/${m.id}/file`, { headers: { Authorization: `Bearer ${stranger.accessToken}` } });
    assert.equal(fileResStranger.status, 404, 'stranger cannot fetch same-origin image bytes');

    assert.equal((await stranger.get(`/api/media/${m.id}/url`)).status, 404, 'unrelated account cannot read it');
    assert.equal((await stranger.get('/api/sync/all')).body.wardrobeItems.length, 0);
    assert.equal((await b.del(`/api/media/${m.id}`)).status, 404, 'only the owner may delete');

    // Verify signed same-origin proxy path (/api/media/:id/img)
    const { createSignedMediaPath } = await import('../server/media.js');
    const signedPath = createSignedMediaPath(m.id);
    const imgRes = await fetch(`${srv.base}${signedPath}`);
    assert.equal(imgRes.status, 200);
    assert.equal(imgRes.headers.get('content-type'), 'image/png');
    assert.ok((await imgRes.arrayBuffer()).byteLength > 0);
    const badSig = await fetch(`${srv.base}${signedPath}tampered`);
    assert.equal(badSig.status, 403);
  });

  it('replacing or deleting removes the old object from the bucket', async () => {
    const first = (await upload(a, 'skincare')).body.media;
    const product = (await a.post('/api/data/care-products', { segment: 'skincare', name: 'Serum', imageMediaId: first.id })).body.product;
    const firstKey = ((await srv.pg.query(`SELECT object_key FROM media_objects WHERE id = '${first.id}'`)).rows[0] as any).object_key;
    const second = (await upload(a, 'skincare')).body.media;
    const upd = await a.put(`/api/data/care-products/${product.id}`, { imageMediaId: second.id });
    assert.equal(upd.body.product.imageMediaId, second.id);
    assert.equal(memoryBucket.has(firstKey), false, 'replaced image is deleted');
    const secondKey = ((await srv.pg.query(`SELECT object_key FROM media_objects WHERE id = '${second.id}'`)).rows[0] as any).object_key;
    await a.del(`/api/data/care-products/${product.id}`);
    assert.equal(memoryBucket.has(secondKey), false, 'deleting the product deletes its image');
    assert.equal((await srv.pg.query(`SELECT 1 FROM media_objects WHERE id = '${second.id}'`)).rows.length, 0);
  });

  it('a missing object is reported, not served', async () => {
    const m = (await upload(a, 'outfit')).body.media;
    const key = ((await srv.pg.query(`SELECT object_key FROM media_objects WHERE id = '${m.id}'`)).rows[0] as any).object_key;
    memoryBucket.delete(key);
    const r = await a.get(`/api/media/${m.id}/url`);
    assert.equal(r.status, 404);
    assert.equal(r.body.code, 'missing_object');
  });

  it('profile photos are visible to self and partner only', async () => {
    const m = (await upload(b, 'profile')).body.media;
    assert.equal((await b.put('/api/media/avatar', { mediaId: m.id })).status, 200);
    assert.ok((await b.get('/api/auth/me')).body.me.profile.avatarUrl);
    assert.ok((await a.get('/api/auth/me')).body.me.partner.avatarUrl, 'partner sees it');
    const wardrobePic = (await upload(b, 'wardrobe')).body.media;
    assert.equal((await b.put('/api/media/avatar', { mediaId: wardrobePic.id })).status, 400, 'kind must match');
  });

  it('deleting an account removes its stored files', async () => {
    const temp = await signUp(srv.base, 'm.temp@example.com', 'T', 'male');
    const m = (await upload(temp, 'wardrobe')).body.media;
    const key = ((await srv.pg.query(`SELECT object_key FROM media_objects WHERE id = '${m.id}'`)).rows[0] as any).object_key;
    assert.ok(memoryBucket.has(key));
    assert.equal((await temp.post('/api/auth/reauth', { password: 'correct horse battery staple' })).status, 200);
    assert.equal((await temp.del('/api/auth/account', { confirm: 'DELETE MY ACCOUNT', confirmName: 'T' })).status, 200);
    assert.equal(memoryBucket.has(key), false);
  });

  it('supports multiple photos per wardrobe piece with ordered primary sync, shared edits, and full purge on delete', async () => {
    const m1 = (await upload(a, 'wardrobe')).body.media;
    const m2 = (await upload(a, 'wardrobe')).body.media;
    const m3 = (await upload(a, 'wardrobe')).body.media;
    const mB = (await upload(b, 'wardrobe')).body.media;
    const k1 = ((await srv.pg.query(`SELECT object_key FROM media_objects WHERE id = '${m1.id}'`)).rows[0] as any).object_key;
    const k2 = ((await srv.pg.query(`SELECT object_key FROM media_objects WHERE id = '${m2.id}'`)).rows[0] as any).object_key;
    const k3 = ((await srv.pg.query(`SELECT object_key FROM media_objects WHERE id = '${m3.id}'`)).rows[0] as any).object_key;
    const kB = ((await srv.pg.query(`SELECT object_key FROM media_objects WHERE id = '${mB.id}'`)).rows[0] as any).object_key;

    // Create with 3 ordered photos + reject unowned mixed in
    assert.equal((await a.post('/api/data/wardrobe-items', { name: 'Bad', category: 'Shirts', imageMediaIds: [m1.id, mB.id] })).status, 400);
    const created = await a.post('/api/data/wardrobe-items', {
      name: 'Multi Jacket',
      category: 'Jackets',
      shared: true,
      imageMediaIds: [m1.id, m2.id, m3.id],
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const item = created.body.item;
    assert.deepEqual(item.imageMediaIds, [m1.id, m2.id, m3.id]);
    assert.equal(item.imageMediaId, m1.id);
    assert.equal(item.imageUrls.length, 3);
    assert.equal(item.imageUrl, item.imageUrls[0]);

    // Partner sees all 3 signed URLs in sync snapshot
    const partnerSync = (await b.get('/api/sync/all')).body.wardrobeItems.find((w: any) => w.id === item.id);
    assert.deepEqual(partnerSync.imageMediaIds, [m1.id, m2.id, m3.id]);
    assert.equal(partnerSync.imageUrls.length, 3);

    // Partial update preserves all photos
    const renamed = await a.put(`/api/data/wardrobe-items/${item.id}`, { name: 'Oversized Jacket' });
    assert.equal(renamed.status, 200);
    assert.deepEqual(renamed.body.item.imageMediaIds, [m1.id, m2.id, m3.id]);

    // Partner editing shared piece can keep existing photos + append their own, dropping m2
    const partnerUpd = await b.put(`/api/data/wardrobe-items/${item.id}`, { imageMediaIds: [m3.id, m1.id, mB.id] });
    assert.equal(partnerUpd.status, 200, JSON.stringify(partnerUpd.body));
    assert.deepEqual(partnerUpd.body.item.imageMediaIds, [m3.id, m1.id, mB.id]);
    assert.equal(partnerUpd.body.item.imageMediaId, m3.id, 'primary photo updates to first element');
    assert.equal(memoryBucket.has(k2), false, 'removed image is purged from bucket');

    // Deleting a single media object clears it from array and promotes next primary cleanly
    assert.equal((await a.del(`/api/media/${m3.id}`)).status, 200);
    assert.equal(memoryBucket.has(k3), false);
    const afterSingleDel = (await a.get('/api/sync/all')).body.wardrobeItems.find((w: any) => w.id === item.id);
    assert.deepEqual(afterSingleDel.imageMediaIds, [m1.id, mB.id]);
    assert.equal(afterSingleDel.imageMediaId, m1.id);

    // Deleting the clothing item purges all remaining attached photos
    assert.equal((await a.del(`/api/data/wardrobe-items/${item.id}`)).status, 200);
    assert.equal(memoryBucket.has(k1), false);
    assert.equal(memoryBucket.has(kB), false);
  });
});
