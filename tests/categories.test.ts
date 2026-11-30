import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { byUse, splitHoodies } from '../shared/categories.ts';

describe('clothing categories', () => {
  it('splits the old combined hoodie category once, in place', () => {
    assert.deepEqual(splitHoodies(['Shirts', 'Hoodies & Sweats', 'Jeans']), ['Shirts', 'Hoodies', 'Sweatshirts', 'Jeans']);
    assert.deepEqual(splitHoodies(['Hoodies', 'Hoodies & Sweats']), ['Hoodies', 'Sweatshirts']);
    assert.deepEqual(splitHoodies(['Shirts']), ['Shirts']);
  });

  it('orders by number of pieces, keeping list order for ties and keeping orphaned categories', () => {
    assert.deepEqual(byUse(['Shirts', 'Polos', 'Jeans', 'Boots'], ['Jeans', 'Jeans', 'Boots', 'Old', 'Old', 'Old']), ['Old', 'Jeans', 'Boots', 'Shirts', 'Polos']);
  });
});
