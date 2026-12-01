import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { reminderChoices } from '../src/utils/remindTimes.ts';

describe('reminder choices', () => {
  it('offers this evening only early enough in the day, and every time is in the future', () => {
    for (const [hour, ids] of [[9, 'hour,evening,tomorrow'], [17, 'hour,evening,tomorrow'], [18, 'hour,tomorrow'], [23, 'hour,tomorrow']] as const) {
      const now = new Date(2026, 11, 31, hour, 30);
      const choices = reminderChoices(now);
      assert.equal(choices.map((c) => c.id).join(), ids, `at ${hour}:30`);
      assert.ok(choices.every((c) => c.at > now));
    }
  });

  it('rolls tomorrow into the next year', () => {
    const tomorrow = reminderChoices(new Date(2026, 11, 31, 12)).at(-1)!.at;
    assert.deepEqual([tomorrow.getFullYear(), tomorrow.getMonth(), tomorrow.getDate(), tomorrow.getHours()], [2027, 0, 1, 9]);
  });
});
