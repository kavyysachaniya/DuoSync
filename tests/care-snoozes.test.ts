import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { addDaysToYmd, resolveChecklistWithSnoozes } from '../shared/careRoutines.ts';

const cleanser = { id: 'p-cleanser', name: 'Cleanser' };
const retinol = { id: 'p-retinol', name: 'Retinol' };
const moisturizer = { id: 'p-moisturizer', name: 'Moisturizer' };
const allProducts = [cleanser, retinol, moisturizer];

describe('resolveChecklistWithSnoozes', () => {
  it('sorts completed items to the bottom so the next pending item slides up', () => {
    const done = new Set(['p-cleanser']);
    const res = resolveChecklistWithSnoozes({
      scheduledProducts: [cleanser, retinol, moisturizer],
      allActiveProducts: allProducts,
      snoozes: [],
      isDone: (id) => done.has(id),
      todayDate: '2026-12-21',
      slot: 'night',
    });

    assert.deepEqual(res.pendingItems.map((p) => p.id), ['p-retinol', 'p-moisturizer']);
    assert.deepEqual(res.completedItems.map((p) => p.id), ['p-cleanser']);
    assert.deepEqual(res.allTodayItems.map((p) => p.id), ['p-retinol', 'p-moisturizer', 'p-cleanser']);
  });

  it('hides snoozed items from today and shows them once tomorrow without duplicates', () => {
    const today = '2026-12-21';
    const tomorrow = addDaysToYmd(today, 1);
    const snoozes = [
      { productId: 'p-cleanser', slot: 'night' as const, fromDate: today, targetDate: tomorrow },
      { productId: 'p-retinol', slot: 'night' as const, fromDate: today, targetDate: tomorrow },
    ];

    // Today: both snoozed away
    const day1 = resolveChecklistWithSnoozes({
      scheduledProducts: [cleanser, retinol, moisturizer],
      allActiveProducts: allProducts,
      snoozes,
      isDone: () => false,
      todayDate: today,
      slot: 'night',
    });
    assert.deepEqual(day1.pendingItems.map((p) => p.id), ['p-moisturizer']);
    assert.deepEqual(day1.snoozedAwayItems.map((p) => p.id), ['p-cleanser', 'p-retinol']);

    // Tomorrow: cleanser is already scheduled (Everyday), retinol is weekly & NOT scheduled tomorrow
    const day2 = resolveChecklistWithSnoozes({
      scheduledProducts: [cleanser, moisturizer],
      allActiveProducts: allProducts,
      snoozes,
      isDone: () => false,
      todayDate: tomorrow,
      slot: 'night',
    });
    // Zero duplicates!
    assert.deepEqual(day2.pendingItems.map((p) => p.id), ['p-cleanser', 'p-moisturizer', 'p-retinol']);
    assert.equal(day2.fromYesterdayIds.has('p-cleanser'), true);
    assert.equal(day2.fromYesterdayIds.has('p-retinol'), true);
    assert.equal(day2.fromYesterdayIds.has('p-moisturizer'), false);

    // Day slot is completely unaffected
    const daySlot = resolveChecklistWithSnoozes({
      scheduledProducts: [cleanser, moisturizer],
      allActiveProducts: allProducts,
      snoozes,
      isDone: () => false,
      todayDate: today,
      slot: 'day',
    });
    assert.deepEqual(daySlot.pendingItems.map((p) => p.id), ['p-cleanser', 'p-moisturizer']);
    assert.equal(daySlot.snoozedAwayItems.length, 0);
  });
});
