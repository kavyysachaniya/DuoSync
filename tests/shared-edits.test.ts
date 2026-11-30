import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Client, pairedCouple, startServer } from './helpers.ts';

let srv: Awaited<ReturnType<typeof startServer>>;
let owner: Client;
let partner: Client;
before(async () => {
  srv = await startServer();
  ({ a: owner, b: partner } = await pairedCouple(srv.base, { email: 'share.a@example.com', name: 'A', gender: 'male' }, { email: 'share.b@example.com', name: 'B', gender: 'female' }));
});
after(async () => srv.close());

describe('shared closet pieces and fits', () => {
  it('the partner can edit a shared piece, but not change who it is shared with', async () => {
    const piece = (await owner.post('/api/data/wardrobe-items', { name: 'Hoodie', category: 'Shirts', shared: true })).body.item;

    // Editing forms send the unchanged sharing flag along with the other fields.
    const edit = await partner.put(`/api/data/wardrobe-items/${piece.id}`, { name: 'Soft hoodie', shared: true });
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    assert.equal(edit.body.item.name, 'Soft hoodie');
    assert.equal(edit.body.item.shared, true);

    const unshare = await partner.put(`/api/data/wardrobe-items/${piece.id}`, { shared: false });
    assert.equal(unshare.status, 403);
    assert.equal(unshare.body.code, 'read_only');
  });

  it("the partner can edit a shared fit that contains the owner's own pieces, but cannot add other private ones", async () => {
    const own = (await owner.post('/api/data/wardrobe-items', { name: 'Private jeans', category: 'Jeans' })).body.item;
    const other = (await owner.post('/api/data/wardrobe-items', { name: 'Private boots', category: 'Boots' })).body.item;
    const fit = (await owner.post('/api/data/outfits', { name: 'Brunch', itemIds: [own.id], shared: true })).body.outfit;

    const rename = await partner.put(`/api/data/outfits/${fit.id}`, { name: 'Sunday brunch', itemIds: [own.id], shared: true });
    assert.equal(rename.status, 200, JSON.stringify(rename.body));
    assert.deepEqual(rename.body.outfit.itemIds, [own.id]);

    const sneak = await partner.put(`/api/data/outfits/${fit.id}`, { itemIds: [own.id, other.id] });
    assert.equal(sneak.status, 400);
    assert.equal(sneak.body.code, 'invalid_items');
    assert.equal((await partner.put(`/api/data/outfits/${fit.id}`, { shared: false })).status, 403);
  });
});
