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

export interface DatePlannedOutfitDoc {
  userId: string;
  outfitId: string;
  outfitName: string;
  occasion: string;
  coverUrl: string | null;
  pieceCount: number;
  isTemporary: boolean;
}

export interface DateFitRequestDoc {
  requestedBy: string;
  requestedAt: string;
  note: string;
}

export interface WorkspaceDriveInfo {
  oauthConfigured: boolean;
  status: DriveConnectionStatus;
  googleEmail: string;
  rootFolderId: string | null;
  rootFolderUrl: string | null;
  lastError: string;
}

export interface DateMemoryPhotoDoc {
  id: string;
  memoryId: string;
  uploadedBy: string | null;
  driveFileId: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
  width: number | null;
  height: number | null;
  thumbMediaId: string | null;
  thumbnailUrl: string | null;
  sortOrder: number;
  createdAt: string;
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
  plannedOutfits: Record<string, DatePlannedOutfitDoc>;
  fitRequest: DateFitRequestDoc | null;
  sourceIdeaId: string | null;
  linkedMemoryId: string | null;
  chatThreadId: string | null;
  customFields: DateCustomField[];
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
  const period = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${String(m).padStart(2, '0')} ${period}`;
}

export function googleMapsSearchUrl(venue: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(venue.trim())}`;
}

function escapeIcsText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,');
}

export function buildDateIcsContent(opts: {
  id: string;
  title: string;
  plannedDate: string; // YYYY-MM-DD
  plannedTime?: string | null;
  venue?: string;
  description?: string;
}): string {
  const yyyymmdd = opts.plannedDate.replace(/-/g, '');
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
  if (opts.plannedTime && /^\d{2}:\d{2}$/.test(opts.plannedTime)) {
    const [h, m] = opts.plannedTime.split(':').map(Number);
    const startHhmmss = `${String(h).padStart(2, '0')}${String(m).padStart(2, '0')}00`;
    const endHour = (h + 2) % 24;
    const endDate =
      h + 2 >= 24
        ? new Date(Date.parse(`${opts.plannedDate}T12:00:00Z`) + 86_400_000)
            .toISOString()
            .slice(0, 10)
            .replace(/-/g, '')
        : yyyymmdd;
    const endHhmmss = `${String(endHour).padStart(2, '0')}${String(m).padStart(2, '0')}00`;
    lines.push(`DTSTART:${yyyymmdd}T${startHhmmss}`);
    lines.push(`DTEND:${endDate}T${endHhmmss}`);
  } else {
    const nextDay = new Date(Date.parse(`${opts.plannedDate}T12:00:00Z`) + 86_400_000)
      .toISOString()
      .slice(0, 10)
      .replace(/-/g, '');
    lines.push(`DTSTART;VALUE=DATE:${yyyymmdd}`);
    lines.push(`DTEND;VALUE=DATE:${nextDay}`);
  }
  lines.push(`SUMMARY:${escapeIcsText(opts.title || 'DuoSync Date')}`);
  if (opts.venue?.trim()) lines.push(`LOCATION:${escapeIcsText(opts.venue.trim())}`);
  if (opts.description?.trim()) lines.push(`DESCRIPTION:${escapeIcsText(opts.description.trim())}`);
  lines.push('END:VEVENT', 'END:VCALENDAR', '');
  return lines.join('\r\n');
}
