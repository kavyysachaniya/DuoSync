// Shared Dates Section domain types and UI metadata (used by both Express server and React client).

export type DatesSubTab = 'memories' | 'upcoming' | 'ideas';
export type UpcomingDateStatus = 'planned' | 'confirmed' | 'completed';
export type DateIdeaStatus = 'wishlist' | 'requested' | 'scheduled';
export type DateRequestStatus = 'pending' | 'countered' | 'accepted' | 'declined' | 'cancelled';
export type DateRequestAction = 'accept' | 'counter' | 'decline' | 'cancel';
export type DriveConnectionStatus = 'connected' | 'needs_reauth' | 'disconnected';

export const DATE_VIBE_TAGS = [
  'Cozy',
  'Food & Coffee',
  'Outdoors',
  'Night Out',
  'Creative',
  'Road Trip',
  'Surprise',
  'Movie Night',
] as const;

export interface DateCustomField {
  label: string;
  value: string;
}

export interface DateChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export type DateChecklistNotifyScope = 'self' | 'both';

export interface DateChecklistReminderDoc {
  id: string;
  upcomingDateId: string;
  checklistItemId: string;
  itemText: string;
  createdBy: string | null;
  remindAt: string; // ISO UTC timestamp
  timezone: string;
  notifyScope: DateChecklistNotifyScope;
  notifiedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DatePlannedOutfitPieceDoc {
  id: string;
  name: string;
  category: string;
  imageUrl: string | null;
}

export interface DatePlannedOutfitDoc {
  userId: string;
  outfitId: string;
  outfitName: string;
  occasion: string;
  coverUrl: string | null;
  pieceCount: number;
  isTemporary: boolean;
  pieces: DatePlannedOutfitPieceDoc[];
}

export interface DateFitRequestDoc {
  requestedBy: string;
  requestedAt: string;
  note: string;
}

export interface WorkspaceDriveMigrationInfo {
  targetEmail: string;
  status: 'authorized' | 'migrating' | 'verified' | 'completed' | 'failed';
  totalCount: number;
  migratedCount: number;
  verifiedCount: number;
  failedCount: number;
  lastError?: string;
  completedAt?: string;
}

export interface WorkspaceDriveInfo {
  oauthConfigured: boolean;
  status: DriveConnectionStatus;
  googleEmail: string;
  rootFolderId: string | null;
  rootFolderUrl: string | null;
  lastError: string;
  pendingMigration?: WorkspaceDriveMigrationInfo | null;
}

export interface DateMemoryPhotoDoc {
  id: string;
  memoryId: string;
  uploadedBy: string | null;
  uploadedByName?: string | null;
  caption?: string;
  driveFileId: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
  width: number | null;
  height: number | null;
  thumbMediaId: string | null;
  thumbnailUrl: string | null;
  sortOrder: number;
  version?: number;
  createdAt: string;
  updatedAt?: string;
}

export interface SafePhotoDoc extends DateMemoryPhotoDoc {
  memoryTitle: string;
  memoryDate: string;
  safeMovedAt: string | null;
}

export interface DateMemoryDoc {
  id: string;
  workspaceId: string;
  createdBy: string | null;
  title: string;
  memoryDate: string; // YYYY-MM-DD
  memoryTime: string | null; // HH:MM
  venue: string;
  whereWent: string;
  description: string;
  moments: string;
  driveFolderId: string | null;
  driveFolderUrl: string | null;
  coverPhotoId: string | null;
  sourceUpcomingId: string | null;
  chatThreadId: string | null;
  plannedOutfits?: Record<string, DatePlannedOutfitDoc>;
  memoryOutfits?: Record<string, DatePlannedOutfitDoc[]>;
  isSafe?: boolean;
  customFields: DateCustomField[];
  photos: DateMemoryPhotoDoc[];
  createdAt: string;
  updatedAt: string;
}

export interface UpcomingDateDoc {
  id: string;
  workspaceId: string;
  createdBy: string | null;
  title: string;
  plannedDate: string; // YYYY-MM-DD
  plannedTime: string | null; // HH:MM
  venue: string;
  description: string;
  status: UpcomingDateStatus;
  remindDayBefore: boolean;
  remindSameDay: boolean;
  isSurprise: boolean;
  surpriseHiddenForViewer?: boolean;
  checklist: DateChecklistItem[];
  checklistReminders?: Record<string, DateChecklistReminderDoc>;
  plannedOutfits: Record<string, DatePlannedOutfitDoc>;
  fitRequest: DateFitRequestDoc | null;
  sourceIdeaId: string | null;
  linkedMemoryId: string | null;
  chatThreadId: string | null;
  customFields: DateCustomField[];
  completedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DateIdeaDoc {
  id: string;
  workspaceId: string;
  createdBy: string | null;
  title: string;
  description: string;
  estimatedBudget: string;
  notes: string;
  vibeTags: string[];
  status: DateIdeaStatus;
  refDriveFolderId: string | null;
  refDriveFileId: string | null;
  refDriveFolderUrl: string | null;
  refThumbMediaId: string | null;
  refThumbnailUrl: string | null;
  refPhotoVersion?: number;
  chatThreadId: string | null;
  customFields: DateCustomField[];
  createdAt: string;
  updatedAt: string;
}

export interface DateIdeaRequestDoc {
  id: string;
  workspaceId: string;
  ideaId: string;
  ideaTitle: string;
  requesterId: string;
  recipientId: string;
  awaitingUserId: string;
  proposedDate: string; // YYYY-MM-DD
  proposedTime: string | null; // HH:MM
  message: string;
  responseNote: string;
  status: DateRequestStatus;
  convertedUpcomingId: string | null;
  chatThreadId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DatesBundle {
  drive: WorkspaceDriveInfo;
  memories: DateMemoryDoc[];
  upcoming: UpcomingDateDoc[];
  ideas: DateIdeaDoc[];
  requests: DateIdeaRequestDoc[];
}

export function driveFolderWebUrl(folderId: string | null | undefined): string | null {
  return folderId ? `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}` : null;
}

export function formatShortDateLabel(ymd: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd;
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatTime12h(hhmm: string | null | undefined): string {
  if (!hhmm || !/^\d{2}:\d{2}$/.test(hhmm)) return '';
  const [h, m] = hhmm.split(':').map(Number);
  if (h < 0 || h > 23 || m < 0 || m > 59) return '';
  const period = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${String(m).padStart(2, '0')} ${period}`;
}

export function formatYmdCalendarParts(ymd: string): {
  monthShort: string;
  day: string;
  weekday: string;
  year: string;
} {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
    return { monthShort: 'DATE', day: '—', weekday: '', year: '' };
  }
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return {
    monthShort: dt.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }).toUpperCase(),
    day: String(d).padStart(2, '0'),
    weekday: dt.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
    year: String(y),
  };
}

export function googleMapsSearchUrl(venue: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(venue.trim())}`;
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function foldIcsLine(line: string): string {
  if (line.length <= 75) return line;
  const parts: string[] = [line.slice(0, 75)];
  let idx = 75;
  while (idx < line.length) {
    parts.push(' ' + line.slice(idx, idx + 74));
    idx += 74;
  }
  return parts.join('\r\n');
}

export function buildDateIcsContent(opts: {
  id: string;
  title: string;
  plannedDate: string; // YYYY-MM-DD
  plannedTime?: string | null;
  venue?: string;
  description?: string;
}): string {
  const safePlannedDate = /^\d{4}-\d{2}-\d{2}$/.test(opts.plannedDate)
    ? opts.plannedDate
    : new Date().toISOString().slice(0, 10);
  const yyyymmdd = safePlannedDate.replace(/-/g, '');
  const nowStamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//DuoSync//Dates//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:duosync-date-${opts.id}@duosync`,
    `DTSTAMP:${nowStamp}`,
  ];
  let isValidTime = false;
  if (opts.plannedTime && /^\d{2}:\d{2}$/.test(opts.plannedTime)) {
    const [h, m] = opts.plannedTime.split(':').map(Number);
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      isValidTime = true;
      const startHhmmss = `${String(h).padStart(2, '0')}${String(m).padStart(2, '0')}00`;
      const endHour = (h + 2) % 24;
      const endDate =
        h + 2 >= 24
          ? new Date(Date.parse(`${safePlannedDate}T12:00:00Z`) + 86_400_000)
              .toISOString()
              .slice(0, 10)
              .replace(/-/g, '')
          : yyyymmdd;
      const endHhmmss = `${String(endHour).padStart(2, '0')}${String(m).padStart(2, '0')}00`;
      lines.push(`DTSTART:${yyyymmdd}T${startHhmmss}`);
      lines.push(`DTEND:${endDate}T${endHhmmss}`);
    }
  }
  if (!isValidTime) {
    const nextDay = new Date(Date.parse(`${safePlannedDate}T12:00:00Z`) + 86_400_000)
      .toISOString()
      .slice(0, 10)
      .replace(/-/g, '');
    lines.push(`DTSTART;VALUE=DATE:${yyyymmdd}`);
    lines.push(`DTEND;VALUE=DATE:${nextDay}`);
  }
  lines.push(`SUMMARY:${escapeIcsText(opts.title || 'DuoSync Date')}`);
  if (opts.venue?.trim()) lines.push(`LOCATION:${escapeIcsText(opts.venue.trim())}`);
  if (opts.description?.trim()) lines.push(`DESCRIPTION:${escapeIcsText(opts.description.trim())}`);
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return lines.map(foldIcsLine).join('\r\n') + '\r\n';
}

export interface RelationshipMilestoneInfo {
  totalDays: number;
  years: number;
  months: number;
  days: number;
  label: string;
  nextMilestoneLabel: string;
  nextMilestoneDate: string;
  daysUntilNext: number;
}

function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

export function computeRelationshipMilestones(
  anniversaryDate: string,
  todayDate: string
): RelationshipMilestoneInfo | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(anniversaryDate) || !/^\d{4}-\d{2}-\d{2}$/.test(todayDate)) {
    return null;
  }
  const startMs = Date.parse(`${anniversaryDate}T12:00:00Z`);
  const todayMs = Date.parse(`${todayDate}T12:00:00Z`);
  const totalDays = Math.max(0, Math.round((todayMs - startMs) / 86_400_000));

  const [sy, sm, sd] = anniversaryDate.split('-').map(Number);
  const [ty, tm, td] = todayDate.split('-').map(Number);

  let years = ty - sy;
  let months = tm - sm;
  let days = td - sd;
  if (days < 0) {
    months -= 1;
    const prevMonthEndDay = new Date(Date.UTC(ty, tm - 1, 0)).getUTCDate();
    days = Math.max(0, prevMonthEndDay - Math.min(sd, prevMonthEndDay) + td);
  }
  if (months < 0) {
    years -= 1;
    months += 12;
  }
  if (years < 0) {
    years = 0;
    months = 0;
    days = 0;
  }

  const label =
    years > 0
      ? months > 0
        ? `${years}y ${months}m`
        : `${years} ${years === 1 ? 'year' : 'years'}`
      : months > 0
        ? `${months}m ${days}d`
        : `${totalDays} ${totalDays === 1 ? 'day' : 'days'}`;

  // Compare next round-day milestone (100, 200, ..., 500, 1000, 1500, 2000...) vs next annual anniversary
  const dayTargets = [100, 200, 300, 500, 750, 1000, 1500, 2000, 2500, 3000, 3650, 5000];
  const nextRoundDays = dayTargets.find((n) => n > totalDays);
  const roundCandidate =
    nextRoundDays !== undefined
      ? {
          label: `${nextRoundDays} Days`,
          daysUntil: nextRoundDays - totalDays,
          date: new Date(startMs + nextRoundDays * 86_400_000).toISOString().slice(0, 10),
        }
      : null;

  const annivDateForYear = (year: number) => {
    const lastDay = new Date(Date.UTC(year, sm, 0)).getUTCDate();
    return `${year}-${String(sm).padStart(2, '0')}-${String(Math.min(sd, lastDay)).padStart(2, '0')}`;
  };
  let nextAnnivYear = ty;
  let annivIso = annivDateForYear(nextAnnivYear);
  if (annivIso <= todayDate) {
    nextAnnivYear += 1;
    annivIso = annivDateForYear(nextAnnivYear);
  }
  const annivNum = Math.max(1, nextAnnivYear - sy);
  const annivDaysUntil = Math.max(0, Math.round((Date.parse(`${annivIso}T12:00:00Z`) - todayMs) / 86_400_000));
  const annivCandidate = {
    label: `${ordinal(annivNum)} Anniversary`,
    daysUntil: annivDaysUntil,
    date: annivIso,
  };

  const chosen =
    roundCandidate && roundCandidate.daysUntil < annivCandidate.daysUntil
      ? roundCandidate
      : annivCandidate;

  return {
    totalDays,
    years,
    months,
    days,
    label,
    nextMilestoneLabel: chosen.label,
    nextMilestoneDate: chosen.date,
    daysUntilNext: chosen.daysUntil,
  };
}

export const COMPLETED_UPCOMING_HIDE_MS = 24 * 60 * 60 * 1000;

/**
 * Completed upcoming dates stay visible for 24 hours so both partners see completion,
 * then automatically clear from the Upcoming tab while remaining in Postgres and linked Memories.
 */
export function isExpiredCompletedUpcoming(
  item: { status: string; completedAt?: string | null; updatedAt?: string | null },
  nowMs: number = Date.now()
): boolean {
  if (item.status !== 'completed') return false;
  const stamp = item.completedAt ?? item.updatedAt;
  if (!stamp) return false;
  const completedMs = Date.parse(stamp);
  if (!Number.isFinite(completedMs)) return false;
  return nowMs - completedMs >= COMPLETED_UPCOMING_HIDE_MS;
}
