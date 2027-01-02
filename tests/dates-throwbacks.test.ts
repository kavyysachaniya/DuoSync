import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { DateMemoryDoc, UpcomingDateDoc } from '../shared/dates';
import { isExpiredCompletedUpcoming } from '../shared/dates';
import { getMonthCalendarCells, getOnThisDayMemories } from '../src/utils/dateThrowbacks';

function mem(id: string, memoryDate: string, title = 'Date'): DateMemoryDoc {
  return {
    id,
    workspaceId: 'w1',
    createdBy: 'u1',
    title,
    memoryDate,
    memoryTime: null,
    venue: 'Cafe',
    whereWent: '',
    description: '',
    moments: '',
    driveFolderId: null,
    driveFolderUrl: null,
    coverPhotoId: null,
    plannedOutfits: {},
    memoryOutfits: {},
    sourceUpcomingId: null,
    chatThreadId: null,
    customFields: [],
    photos: [],
    createdAt: `${memoryDate}T10:00:00Z`,
    updatedAt: `${memoryDate}T10:00:00Z`,
  };
}

function up(id: string, plannedDate: string, title = 'Plan', status: UpcomingDateDoc['status'] = 'confirmed'): UpcomingDateDoc {
  return {
    id,
    workspaceId: 'w1',
    createdBy: 'u1',
    title,
    plannedDate,
    plannedTime: null,
    venue: 'Park',
    description: '',
    status,
    remindDayBefore: true,
    remindSameDay: true,
    isSurprise: false,
    checklist: [],
    plannedOutfits: {},
    fitRequest: null,
    sourceIdeaId: null,
    linkedMemoryId: null,
    chatThreadId: null,
    customFields: [],
    createdAt: `${plannedDate}T10:00:00Z`,
    updatedAt: `${plannedDate}T10:00:00Z`,
  };
}

describe('dates throwbacks & unified calendar', () => {
  it('matches yearly anniversaries, leap-day Feb 29 -> Feb 28 fallback, and 1/3/6-month milestones', () => {
    const memories = [
      mem('today', '2027-01-02', 'Same day shouldn’t trigger'),
      mem('future', '2028-01-02', 'Future shouldn’t trigger'),
      mem('y2', '2025-01-02', 'Two years ago'),
      mem('y1', '2026-01-02', 'One year ago'),
      mem('m6', '2026-07-02', 'Six months ago'),
      mem('m3', '2026-10-02', 'Three months ago'),
      mem('m1', '2026-12-02', 'One month ago'),
      mem('m2', '2026-11-02', 'Two months ignored'),
    ];

    const res = getOnThisDayMemories(memories, '2027-01-02');
    assert.deepEqual(
      res.map((r) => [r.memory.id, r.badge]),
      [
        ['y1', '1 Year Ago'],
        ['y2', '2 Years Ago'],
        ['m6', '6 Months Ago'],
        ['m3', '3 Months Ago'],
        ['m1', '1 Month Ago'],
      ]
    );

    // Leap day Feb 29, 2024 should surface on Feb 28 in non-leap year 2027
    const leap = getOnThisDayMemories([mem('leap', '2024-02-29', 'Leap Date')], '2027-02-28');
    assert.equal(leap.length, 1);
    assert.equal(leap[0].badge, '3 Years Ago');
  });

  it('builds a Monday-first month grid with memories, upcoming dates, and clamped anniversaries', () => {
    const cells = getMonthCalendarCells({
      year: 2027,
      month: 2,
      todayDate: '2027-02-14',
      anniversaryDate: '2025-01-31',
      memories: [mem('m1', '2027-02-14', 'Valentines')],
      upcoming: [
        up('u1', '2027-02-20', 'Dinner', 'confirmed'),
        up('uDone', '2027-02-14', 'Completed Valentines', 'completed'),
      ],
    });

    const feb14 = cells.find((c) => c.ymd === '2027-02-14')!;
    assert.equal(feb14.isToday, true);
    assert.equal(feb14.inCurrentMonth, true);
    assert.equal(feb14.memories.length, 1);
    assert.equal(feb14.upcoming.length, 0);

    const feb20 = cells.find((c) => c.ymd === '2027-02-20')!;
    assert.equal(feb20.upcoming.length, 1);

    // Jan 31 anniversary clamps to Feb 28 in Feb 2027
    const feb28 = cells.find((c) => c.ymd === '2027-02-28')!;
    assert.equal(feb28.anniversaryKind, 'monthly');
    assert.equal(cells.length % 7, 0);
  });

  it('uses completedAt (not updatedAt) for 24-hour completed date expiry', () => {
    const now = Date.parse('2027-01-02T14:00:00Z');
    // Completed 36h ago, updated 2h ago -> must expire because completedAt >= 24h
    assert.equal(
      isExpiredCompletedUpcoming(
        {
          status: 'completed',
          completedAt: '2027-01-01T01:00:00Z',
          updatedAt: '2027-01-02T12:00:00Z',
        },
        now
      ),
      true
    );
    // Completed 10h ago -> still visible
    assert.equal(
      isExpiredCompletedUpcoming(
        {
          status: 'completed',
          completedAt: '2027-01-02T04:00:00Z',
          updatedAt: '2027-01-02T04:00:00Z',
        },
        now
      ),
      false
    );
    // Non-completed never expires
    assert.equal(
      isExpiredCompletedUpcoming(
        {
          status: 'confirmed',
          completedAt: '2026-12-01T00:00:00Z',
          updatedAt: '2026-12-01T00:00:00Z',
        },
        now
      ),
      false
    );
  });
});
