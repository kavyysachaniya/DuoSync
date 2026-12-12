import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHealthSyncQueue, type HealthLogUpdates } from '../src/state/healthSyncQueue.ts';
import type { HealthLogDoc } from '../src/types.ts';

function makeLog(date: string, overrides?: Partial<HealthLogDoc>): HealthLogDoc {
  return {
    id: `log-${date}`,
    ownerUserId: 'user-1',
    profileSlot: 'self',
    date,
    weight: 0,
    steps: 0,
    sleepMinutes: 0,
    waterMl: 0,
    note: '',
    ...overrides,
  };
}

describe('health sync queue (rapid clicks & poll safety)', () => {
  it('coalesces 10 rapid +250ml clicks into a single serialized final save of 2500ml', async () => {
    let logs = [makeLog('2026-12-12')];
    const sentPayloads: HealthLogUpdates[] = [];
    let settled = 0;

    const queue = createHealthSyncQueue({
      debounceMs: 25,
      onPatchSelfLog: (date, updates, serverLog) => {
        const base = serverLog ?? logs.find((l) => l.date === date) ?? makeLog(date);
        const merged = { ...base, ...updates };
        logs = [merged, ...logs.filter((l) => l.date !== date)];
      },
      persist: async (date, updates) => {
        sentPayloads.push(updates);
        return { log: makeLog(date, updates) };
      },
      onSettled: () => {
        settled += 1;
      },
    });

    const promises: Promise<void>[] = [];
    for (let i = 1; i <= 10; i += 1) {
      promises.push(queue.enqueue('2026-12-12', { waterMl: i * 250 }));
      assert.equal(logs[0].waterMl, i * 250);
    }

    await Promise.all(promises);
    assert.deepEqual(sentPayloads, [{ waterMl: 2500 }]);
    assert.equal(logs[0].waterMl, 2500);
    assert.equal(settled, 1);
    assert.equal(queue.isIdle(), true);
  });

  it('prevents mid-flight background poll and earlier response from pulling newer taps backwards', async () => {
    let logs = [makeLog('2026-12-12', { waterMl: 500 })];
    let releaseFirst!: () => void;
    let calls = 0;

    const queue = createHealthSyncQueue({
      debounceMs: 10,
      onPatchSelfLog: (date, updates, serverLog) => {
        const base = serverLog ?? logs.find((l) => l.date === date) ?? makeLog(date);
        logs = [{ ...base, ...updates }, ...logs.filter((l) => l.date !== date)];
      },
      persist: async (date, updates) => {
        calls += 1;
        if (calls === 1) {
          await new Promise<void>((r) => {
            releaseFirst = r;
          });
        }
        return { log: makeLog(date, updates) };
      },
    });

    // Batch 1 starts with 1000ml
    const p1 = queue.enqueue('2026-12-12', { waterMl: 1000 });
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(calls, 1);

    // User clicks twice more while Batch 1 is still in flight
    const p2 = queue.enqueue('2026-12-12', { waterMl: 1250 });
    const p3 = queue.enqueue('2026-12-12', { waterMl: 1500 });
    assert.equal(logs[0].waterMl, 1500);

    // Background 4s poll returns stale server value (500ml) -> overlayPending must keep 1500ml
    const overlaid = queue.overlayPending([makeLog('2026-12-12', { waterMl: 500 })], 'user-1');
    assert.equal(overlaid[0].waterMl, 1500);

    // Batch 1 finishes with 1000ml -> UI must STILL stay at 1500ml!
    releaseFirst();
    await p1;
    assert.equal(logs[0].waterMl, 1500);

    await Promise.all([p2, p3]);
    assert.equal(calls, 2);
    assert.equal(logs[0].waterMl, 1500);
    assert.equal(queue.isIdle(), true);
  });

  it('merges distinct health metrics cleanly in one burst', async () => {
    const sent: HealthLogUpdates[] = [];
    const queue = createHealthSyncQueue({
      debounceMs: 15,
      onPatchSelfLog: () => {},
      persist: async (date, updates) => {
        sent.push(updates);
        return { log: makeLog(date, updates) };
      },
    });

    await Promise.all([
      queue.enqueue('2026-12-12', { waterMl: 750 }),
      queue.enqueue('2026-12-12', { sleepMinutes: 450 }),
      queue.enqueue('2026-12-12', { weight: 64.2 }),
    ]);

    assert.deepEqual(sent, [{ waterMl: 750, sleepMinutes: 450, weight: 64.2 }]);
  });
});
