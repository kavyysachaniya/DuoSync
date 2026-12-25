import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fromParts, minuteChoices, toParts } from '../src/utils/timeParts.ts';
import { computeSleepWindowMinutes } from '../shared/healthTimeline.ts';

describe('time picker parts', () => {
  it('round-trips every minute of the day', () => {
    for (let t = 0; t < 24 * 60; t++) {
      const time = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
      assert.equal(fromParts(toParts(time)), time);
    }
  });

  it('shows midnight and noon as 12', () => {
    assert.deepEqual(toParts('00:05'), { hour: 12, minute: 5, period: 'AM' });
    assert.deepEqual(toParts('12:00'), { hour: 12, minute: 0, period: 'PM' });
    assert.equal(fromParts({ hour: 12, minute: 0, period: 'AM' }), '00:00');
  });

  it('offers five-minute steps and keeps an in-between minute', () => {
    assert.equal(minuteChoices(25).length, 12);
    assert.deepEqual(minuteChoices(47).slice(8, 11), [40, 45, 47]);
  });

  it('computes sleep duration across midnight and daytime naps cleanly', () => {
    assert.equal(computeSleepWindowMinutes('23:15', '06:45'), 450); // 7h 30m overnight
    assert.equal(computeSleepWindowMinutes('14:00', '15:30'), 90);  // 1h 30m afternoon nap
    assert.equal(computeSleepWindowMinutes('00:00', '08:00'), 480); // midnight to 8am
    assert.equal(computeSleepWindowMinutes('08:00', '08:00'), 0);
  });
});
