import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { collectMergedVibeTags, computeMemoryBentoPlacements } from '../src/components/dates/bentoLayout.ts';
import type { DateMemoryDoc, DateMemoryPhotoDoc } from '../src/types.ts';

function fakePhoto(id: string): DateMemoryPhotoDoc {
  return {
    id,
    memoryId: 'mem',
    uploadedBy: null,
    driveFileId: `df-${id}`,
    fileName: `${id}.jpg`,
    mimeType: 'image/jpeg',
    byteSize: 1000,
    width: null,
    height: null,
    thumbMediaId: null,
    thumbnailUrl: null,
    sortOrder: 0,
    createdAt: '2026-01-01T00:00:00Z',
  };
}

function fakeMemory(id: string, photoCount: number): DateMemoryDoc {
  return {
    id,
    workspaceId: 'ws',
    createdBy: null,
    title: `Memory ${id}`,
    memoryDate: '2026-11-14',
    memoryTime: '18:00',
    venue: 'Ahmedabad',
    whereWent: '',
    description: '',
    moments: '',
    driveFolderId: null,
    driveFolderUrl: null,
    coverPhotoId: null,
    sourceUpcomingId: null,
    chatThreadId: null,
    customFields: [],
    photos: Array.from({ length: photoCount }, (_, idx) => fakePhoto(`${id}-p${idx}`)),
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };
}

/** Verifies every 2-column grid row closes cleanly with zero orphan 1-column holes. */
function assertZeroOrphanRows(photoCounts: number[]) {
  const placements = computeMemoryBentoPlacements(
    photoCounts.map((c, idx) => fakeMemory(`m${idx}`, c))
  );
  let colUsed = 0;
  for (const p of placements) {
    const span = p.fullWidthLg ? 2 : 1;
    if (span === 2) {
      assert.equal(colUsed, 0, `Hero/fullWidth card encountered with half-filled prior row (${photoCounts.join(',')})`);
    } else {
      colUsed = (colUsed + 1) % 2;
    }
  }
  assert.equal(colUsed, 0, `Trailing row left half-empty for photoCounts=(${photoCounts.join(',')})`);
  return placements;
}

describe('computeMemoryBentoPlacements', () => {
  it('handles empty list cleanly', () => {
    assert.deepEqual(computeMemoryBentoPlacements([]), []);
  });

  it('closes rows without orphan holes across N = 1..7 and mixed photo counts', () => {
    const cases = [
      [0],
      [1],
      [2],
      [3],
      [1, 0],
      [1, 3, 2, 1, 1, 0], // exact seeded 2026 mix
      [3, 1, 0],
      [1, 1, 1, 3, 0],
      [2, 1, 3, 0, 1, 2, 1],
    ];
    for (const c of cases) {
      assertZeroOrphanRows(c);
    }
  });

  it('picks correct hero variants for 2 vs 3+ photos', () => {
    const out = computeMemoryBentoPlacements([
      fakeMemory('a', 4),
      fakeMemory('b', 2),
      fakeMemory('c', 1),
      fakeMemory('d', 0),
    ]);
    assert.equal(out[0].variant, 'hero-3plus');
    assert.equal(out[0].fullWidthLg, true);
    assert.equal(out[1].variant, 'hero-2');
    assert.equal(out[1].fullWidthLg, true);
    assert.equal(out[2].variant, 'row');
    assert.equal(out[2].fullWidthLg, false);
    assert.equal(out[3].variant, 'row');
    assert.equal(out[3].fullWidthLg, false);
  });
});

describe('collectMergedVibeTags', () => {
  it('deduplicates case-insensitively and retains extra idea tags', () => {
    const merged = collectMergedVibeTags(
      ['Cozy', 'Food & Coffee', 'Road Trip'],
      [{ vibeTags: ['cozy', 'heritage', 'morning'] }, { vibeTags: ['HERITAGE', 'Coffee'] }]
    );
    assert.deepEqual(merged, ['Cozy', 'Food & Coffee', 'Road Trip', 'heritage', 'morning', 'Coffee']);
  });
});
