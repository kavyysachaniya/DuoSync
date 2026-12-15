import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Client, pairedCouple, signUp, startServer } from './helpers.ts';
import { PRESET_COLORS, isPresetColorName, mergeWardrobeColors } from '../src/components/wardrobe/colours.ts';
import { filterCareProducts, filterOutfits } from '../shared/filters.ts';
import {
  arrayMove,
  computeEdgeScrollSpeed,
  mergeReorderedSubset,
  sortCareProducts,
  sortOutfits,
  sortWardrobeItems,
} from '../shared/sorting.ts';

let srv: Awaited<ReturnType<typeof startServer>>;
let a: Client;
let b: Client;
let stranger: Client;

before(async () => {
  srv = await startServer();
  ({ a, b } = await pairedCouple(
    srv.base,
    { email: 'sc.a@example.com', name: 'A', gender: 'male' },
    { email: 'sc.b@example.com', name: 'B', gender: 'female' }
  ));
  stranger = await signUp(srv.base, 'sc.s@example.com', 'S', 'female');
});

after(async () => srv.close());

describe('wardrobe default colours, DB custom colours, and card sorting/reorder', () => {
  it('defines the 12 exact default wardrobe colours and merges custom colours cleanly', () => {
    assert.deepEqual(
      PRESET_COLORS.map((c) => c.name),
      [
        'White',
        'Beige',
        'Black',
        'Navy Blue',
        'Olive Green',
        'Sage Green',
        'Light Blue',
        'Pastel Yellow',
        'Baby Pink',
        'Maroon',
        'Dark Brown',
        'Earth Brown',
      ]
    );
    const merged = mergeWardrobeColors([
      { name: 'Sage Green', hex: '#000000' }, // collides with default -> ignored
      { name: 'Terracotta', hex: '#a3523a' },
      { name: 'Invalid', hex: 'not-a-hex' },
    ]);
    assert.equal(merged.length, 13);
    assert.deepEqual(merged[12], { name: 'Terracotta', hex: '#A3523A' });
  });

  it('persists custom named wardrobe colours to the workspace database without saving hex as name', async () => {
    const res = await a.patch('/api/workspace/settings', {
      wardrobeColors: [
        { name: 'Terracotta', hex: '#a3523a' },
        { name: 'terracotta', hex: '#b45c42' }, // deduped case-insensitively
        { name: 'Butter Cream', hex: '#f4e3b2' },
      ],
    });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.me.workspace.wardrobeColors, [
      { name: 'terracotta', hex: '#B45C42' },
      { name: 'Butter Cream', hex: '#F4E3B2' },
    ]);

    // Partner sees the saved custom colours via /api/auth/me and /api/sync/all
    const partnerSync = await b.get('/api/sync/all');
    assert.equal(partnerSync.status, 200);
    assert.deepEqual(partnerSync.body.me.workspace.wardrobeColors, [
      { name: 'terracotta', hex: '#B45C42' },
      { name: 'Butter Cream', hex: '#F4E3B2' },
    ]);

    // Deleting one custom colour removes it without disturbing the rest; deleting all stores [] cleanly
    const deletedOne = await a.patch('/api/workspace/settings', {
      wardrobeColors: [{ name: 'Butter Cream', hex: '#F4E3B2' }],
    });
    assert.equal(deletedOne.status, 200);
    assert.deepEqual(deletedOne.body.me.workspace.wardrobeColors, [
      { name: 'Butter Cream', hex: '#F4E3B2' },
    ]);

    const clearedAll = await a.patch('/api/workspace/settings', { wardrobeColors: [] });
    assert.equal(clearedAll.status, 200);
    assert.deepEqual(clearedAll.body.me.workspace.wardrobeColors, []);
  });

  it('persists drag-and-reorder positions across care products, closet items, and fits', async () => {
    const p1 = (await a.post('/api/data/care-products', { segment: 'skincare', name: 'A Cleanser', brand: 'CeraVe', routineTime: 'am' })).body.product;
    const p2 = (await a.post('/api/data/care-products', { segment: 'skincare', name: 'Z Moisturizer', brand: 'Aveeno', routineTime: 'pm' })).body.product;
    const p3 = (await a.post('/api/data/care-products', { segment: 'skincare', name: 'M Serum', brand: 'Ordinary', routineTime: 'both' })).body.product;

    assert.equal((await a.put('/api/data/reorder', { kind: 'care_products', orderedIds: [p2.id, p3.id, p1.id] })).status, 200);
    // Stranger cannot reorder another account's cards
    assert.equal((await stranger.put('/api/data/reorder', { kind: 'care_products', orderedIds: [p1.id, p2.id] })).status, 404);

    const w1 = (await a.post('/api/data/wardrobe-items', { name: 'Linen Shirt', category: 'Shirts', color: 'Beige' })).body.item;
    const w2 = (await a.post('/api/data/wardrobe-items', { name: 'Wool Coat', category: 'Coats & Trench', color: 'Dark Brown' })).body.item;
    assert.equal((await a.put('/api/data/reorder', { kind: 'wardrobe_items', orderedIds: [w1.id, w2.id] })).status, 200);

    const o1 = (await a.post('/api/data/outfits', { name: 'Date Look', occasion: 'Date Night', itemIds: [w1.id] })).body.outfit;
    const o2 = (await a.post('/api/data/outfits', { name: 'Campus Fit', occasion: 'College', itemIds: [w1.id, w2.id] })).body.outfit;
    assert.equal((await a.put('/api/data/reorder', { kind: 'outfits', orderedIds: [o1.id, o2.id] })).status, 200);

    const snap = (await a.get('/api/sync/all')).body;
    assert.deepEqual(
      snap.careProducts.slice(0, 3).map((p: any) => p.id),
      [p2.id, p3.id, p1.id]
    );
    assert.deepEqual(
      snap.wardrobeItems.slice(0, 2).map((w: any) => w.id),
      [w1.id, w2.id]
    );
    assert.deepEqual(
      snap.outfits.slice(0, 2).map((o: any) => o.id),
      [o1.id, o2.id]
    );
  });

  it('sorts and splices filtered subsets cleanly without disturbing hidden items', () => {
    assert.deepEqual(arrayMove(['a', 'b', 'c', 'd'], 0, 2), ['b', 'c', 'a', 'd']);
    assert.deepEqual(
      mergeReorderedSubset(['j1', 's1', 't1', 's2', 's3'], ['s3', 's1', 's2']),
      ['j1', 's3', 't1', 's1', 's2']
    );

    const care = [
      { sortOrder: 2, createdAt: '2026-12-01T10:00:00Z', name: 'Serum', brand: 'Zeta', routineTime: 'pm' },
      { sortOrder: 1, createdAt: '2026-12-02T10:00:00Z', name: 'Cleanser', brand: 'Alpha', routineTime: 'am' },
    ];
    assert.deepEqual(sortCareProducts(care, 'custom').map((c) => c.name), ['Cleanser', 'Serum']);
    assert.deepEqual(sortCareProducts(care, 'routine').map((c) => c.name), ['Cleanser', 'Serum']);
    assert.deepEqual(sortCareProducts(care, 'name').map((c) => c.name), ['Cleanser', 'Serum']);

    const items = [
      { sortOrder: 2, createdAt: '2026-12-01T10:00:00Z', name: 'Boots', category: 'Boots' },
      { sortOrder: 1, createdAt: '2026-12-02T10:00:00Z', name: 'Tee 1', category: 'T-Shirts' },
      { sortOrder: 3, createdAt: '2026-12-03T10:00:00Z', name: 'Tee 2', category: 'T-Shirts' },
    ];
    assert.deepEqual(sortWardrobeItems(items, 'name').map((i) => i.name), ['Boots', 'Tee 1', 'Tee 2']);
    assert.deepEqual(sortWardrobeItems(items, 'custom').map((i) => i.name), ['Tee 1', 'Boots', 'Tee 2']);
    assert.deepEqual(sortWardrobeItems(items, 'newest').map((i) => i.name), ['Tee 2', 'Tee 1', 'Boots']);
    assert.deepEqual(sortWardrobeItems(items, 'oldest').map((i) => i.name), ['Boots', 'Tee 1', 'Tee 2']);
    // Most-populated category ("T-Shirts" with 2) sorts above smaller categories ("Boots" with 1)
    assert.deepEqual(sortWardrobeItems(items, 'category').map((i) => i.name), ['Tee 1', 'Tee 2', 'Boots']);

    const fits = [
      { sortOrder: 2, createdAt: '2026-12-01T10:00:00Z', name: 'Weekend', occasion: 'Casual', itemIds: ['1'] },
      { sortOrder: 1, createdAt: '2026-12-02T10:00:00Z', name: 'Formal', occasion: 'Formal', itemIds: ['1', '2', '3'] },
    ];
    assert.deepEqual(sortOutfits(fits, 'pieces').map((f) => f.name), ['Formal', 'Weekend']);
    assert.deepEqual(sortOutfits(fits, 'name').map((f) => f.name), ['Formal', 'Weekend']);

    // Edge auto-scroll velocity when dragging a card near top or bottom viewport edge
    assert.ok(computeEdgeScrollSpeed(20, 800) < 0);
    assert.equal(computeEdgeScrollSpeed(400, 800), 0);
    assert.ok(computeEdgeScrollSpeed(780, 800) > 0);
    assert.equal(isPresetColorName('olive green'), true);
    assert.equal(isPresetColorName('Terracotta'), false);
  });

  it('filters care products and outfits across search, routine/stock, occasion, and piece colour', () => {
    const today = '2026-12-06';
    const baseUnit = {
      orderedOn: null,
      deliveredOn: null,
      openedOn: '2026-11-01',
      finishedOn: null,
      discardedOn: null,
      estimatedFields: [],
    };
    const careProducts = [
      {
        id: 'c1',
        name: 'Gentle Cleanser',
        brand: 'CeraVe',
        subCategory: 'Cleanser',
        notes: 'hydrating',
        routineTime: 'both' as const,
        scheduleType: 'daily' as const,
        units: [{ ...baseUnit, status: 'in_use' as const, expiryOn: '2027-06-01' }],
      },
      {
        id: 'c2',
        name: 'Retinol Serum',
        brand: 'Ordinary',
        subCategory: 'Serum',
        notes: 'night only',
        routineTime: 'pm' as const,
        scheduleType: 'daily' as const,
        units: [
          { ...baseUnit, status: 'sealed' as const, openedOn: null, expiryOn: '2026-12-20' },
        ],
      },
      {
        id: 'c3',
        name: 'AHA Mask',
        brand: 'Ordinary',
        subCategory: 'Face Mask',
        notes: 'sundays',
        routineTime: 'weekly' as const,
        scheduleType: 'weekly' as const,
        units: [{ ...baseUnit, status: 'finished' as const, finishedOn: '2026-11-20', expiryOn: null }],
      },
    ];

    assert.deepEqual(
      filterCareProducts(careProducts, {
        subCategory: 'all',
        searchQuery: 'ordinary',
        routineFilter: 'pm',
        stockFilter: 'expiring',
        todayDate: today,
      }).map((p) => p.id),
      ['c2']
    );
    assert.deepEqual(
      filterCareProducts(careProducts, {
        subCategory: 'all',
        routineFilter: 'am',
        stockFilter: 'in_use',
        todayDate: today,
      }).map((p) => p.id),
      ['c1']
    );
    assert.deepEqual(
      filterCareProducts(careProducts, {
        subCategory: 'all',
        routineFilter: 'weekly',
        stockFilter: 'low',
        todayDate: today,
      }).map((p) => p.id),
      ['c3']
    );

    const piecesById = new Map([
      ['p1', { id: 'p1', name: 'Linen Shirt', brand: 'Zara', category: 'Shirts', color: 'Moss' }],
      ['p2', { id: 'p2', name: 'Black Chinos', brand: 'Uniqlo', category: 'Chinos', color: 'Black' }],
    ]);
    const customPalette = [{ name: 'Moss', hex: '#5E6F3A' }];
    const outfitsList = [
      { id: 'o1', name: 'Coffee Look', occasion: 'Casual', notes: 'roll sleeves', itemIds: ['p1', 'p2'] },
      { id: 'o2', name: 'Office Crisp', occasion: 'Work', notes: 'tucked in', itemIds: ['p2'] },
    ];

    assert.deepEqual(
      filterOutfits(outfitsList, piecesById, {
        occasion: 'Casual',
        color: 'Olive Green',
        customPalette,
        basePresets: PRESET_COLORS,
      }).map((o) => o.id),
      ['o1']
    );
    assert.deepEqual(
      filterOutfits(outfitsList, piecesById, {
        occasion: 'All',
        color: 'All',
        searchQuery: 'zara',
        customPalette,
        basePresets: PRESET_COLORS,
      }).map((o) => o.id),
      ['o1']
    );
  });
});
