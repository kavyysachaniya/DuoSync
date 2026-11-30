import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { matchesColour } from '../shared/colour.ts';

describe('closet colour filter', () => {
  it('matches typed colours to the preset names', () => {
    for (const [typed, preset] of [['Navy', 'Navy Blue'], ['cream', 'Beige / Cream'], ['Beige', 'Beige / Cream'], ['Off-White', 'White'], ['Black', 'Black'], ['Grey', 'Heather Grey'], ['Wine', 'Burgundy / Wine']]) {
      assert.equal(matchesColour(typed, preset), true, `${typed} should match ${preset}`);
    }
  });

  it('keeps different colours apart and ignores blanks', () => {
    for (const [typed, preset] of [['Sky Blue', 'Navy Blue'], ['Black', 'White'], ['', 'Black'], ['a', 'Black']]) {
      assert.equal(matchesColour(typed, preset), false, `${typed} should not match ${preset}`);
    }
  });
});
