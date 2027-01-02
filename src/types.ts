import type {
  CycleBundle,
  CycleDailyLogData,
  CycleFlow,
  CyclePeriodData,
  CycleSettingsData,
} from '../shared/cycle';

export type {
  CycleBundle,
  CycleDailyLogData,
  CycleFlow,
  CyclePeriodData,
  CycleSettingsData,
};

export type AppTimestamp = string | Date | number | { seconds: number; nanoseconds: number };
export type Timestamp = AppTimestamp;

export type ProfileSlot = 'self' | 'partner';
export type ProductOwnerSlot = 'self' | 'partner' | 'shared';
export type CareSegment = 'skincare' | 'haircare' | 'bodycare';
export type UnitStatus = 'sealed' | 'in_use' | 'finished' | 'discarded';
export type RoutineTime = 'am' | 'pm' | 'both' | 'weekly';
export type TopNavSection = 'health' | 'skin' | 'wardrobe' | 'dates' | 'questions';
export type {
  IntimacyLevel,
  QuestionAnswerDoc,
  QuestionCatalogItem,
  QuestionCollectionMeta,
  QuestionSessionDoc,
  QuestionSessionSource,
  QuestionSessionStatus,
  QuestionStreakDoc,
  QuestionSubcategoryMeta,
  QuestionType,
  QuestionsOverviewDoc,
} from '../shared/questions';
export type {
  DatesSubTab,
  DateCustomField,
  DateChecklistItem,
  DateChecklistNotifyScope,
  DateChecklistReminderDoc,
  DatePlannedOutfitDoc,
  DateFitRequestDoc,
  RelationshipMilestoneInfo,
  UpcomingDateStatus,
  DateIdeaStatus,
  DateRequestStatus,
  DateRequestAction,
  DriveConnectionStatus,
  WorkspaceDriveMigrationInfo,
  WorkspaceDriveInfo,
  DateMemoryPhotoDoc,
  SafePhotoDoc,
  DateMemoryDoc,
  UpcomingDateDoc,
  DateIdeaDoc,
  DateIdeaRequestDoc,
  DatesBundle,
} from '../shared/dates';
export type FitnessAppId = 'manual';

export interface FitnessAppOption {
  id: FitnessAppId;
  name: string;
  shortLabel: string;
  ecosystem: string;
  supportsDirectCloudSync: boolean;
  description: string;
  accentColor: string;
}

// Manual daily health logging is the only supported tracking method.
export const FITNESS_APP_CATALOG: FitnessAppOption[] = [
  {
    id: 'manual',
    name: 'Manual Daily Tracking',
    shortLabel: 'Manual',
    ecosystem: 'Direct Input',
    supportsDirectCloudSync: false,
    description: 'Log your daily steps, weight, sleep, and water directly on the dashboard.',
    accentColor: '#10B981',
  },
];

export function getFitnessAppMeta(_id?: unknown): FitnessAppOption {
  return FITNESS_APP_CATALOG[0];
}


export type Gender = 'male' | 'female';

/** One authenticated account's own bundle. "Self" is whoever is signed in; "partner" is the other workspace member. */
export interface MeProfile {
  userId: string;
  displayName: string;
  gender: Gender | null;
  weightUnit: 'kg' | 'lbs';
  startWeight: number;
  targetWeight: number;
  stepsGoal: number;
  sleepGoalMinutes: number;
  waterGoalMl: number;
  /** Short-lived signed URL to the private profile photo, if any. */
  avatarUrl: string | null;
}

export interface WardrobeColorOption {
  name: string;
  hex: string;
}

export interface MeWorkspace {
  id: string;
  role: 'owner' | 'member';
  coupleName?: string;
  anniversaryDate?: string | null;
  skincareCategories: string[];
  haircareCategories: string[];
  bodycareCategories: string[];
  wardrobeCategories: string[];
  wardrobeColors?: WardrobeColorOption[];
}

export interface Me {
  user: { id: string; email: string; emailVerified: boolean };
  profile: MeProfile | null;
  onboardingStep: 'profile' | 'workspace' | 'done';
  needsGender: boolean;
  workspace: MeWorkspace | null;
  partner: (MeProfile & { present: true }) | null;
  unreadNotifications: number;
}

/** "His Dashboard" / "Her Dashboard" is presentation derived from the viewed person's saved gender. */
export function dashboardLabel(gender: Gender | null | undefined): string {
  if (gender === 'male') return 'His Dashboard';
  if (gender === 'female') return 'Her Dashboard';
  return 'Dashboard';
}

export function possessive(name: string): string {
  const n = name.trim();
  if (!n) return '';
  return /s$/i.test(n) ? `${n}’` : `${n}’s`;
}

export interface HealthLogDoc {
  id: string;
  ownerUserId: string;
  profileSlot: ProfileSlot;
  date: string; // YYYY-MM-DD
  weight: number;
  steps: number;
  sleepMinutes: number;
  waterMl: number;
  note: string;
  updatedAt?: Timestamp | null;
}

export interface CareUnit {
  id: string;
  productId: string;
  status: UnitStatus;
  orderedOn: string | null;
  deliveredOn: string | null;
  openedOn: string | null;
  expiryOn: string | null;
  finishedOn: string | null;
  discardedOn: string | null;
  remainingPct: number | null;
  batchNo: string;
  price: number | null;
  originalPrice: number | null;
  store: string;
  orderRef: string;
  notes: string;
  estimatedFields: string[];
  createdAt?: string | null;
  updatedAt?: string | null;
}

/** A product in the catalogue. Its physical bottles live in `units`. */
export interface CareProduct {
  id: string;
  ownerUserId: string;
  profileSlot: ProductOwnerSlot;
  shared: boolean;
  segment: CareSegment;
  subCategory: string;
  name: string;
  brand: string;
  productType: string;
  size: string;
  imageMediaId: string | null;
  /** Short-lived signed URL (empty when there is no photo). */
  imageUrl: string;
  thumbnailUrl: string;
  notes: string;
  routineTime: RoutineTime;
  scheduleType: 'daily' | 'weekly';
  scheduledDays: WeekDay[];
  archivedAt: string | null;
  sortOrder?: number;
  units: CareUnit[];
  createdAt?: string | null;
  updatedAt?: string | null;
}

export type WeekDay =
  | 'monday'
  | 'tuesday'
  | 'wednesday'
  | 'thursday'
  | 'friday'
  | 'saturday'
  | 'sunday';

export const WEEKDAY_OPTIONS: { id: WeekDay; label: string; shortLabel: string }[] = [
  { id: 'monday', label: 'Monday', shortLabel: 'Mon' },
  { id: 'tuesday', label: 'Tuesday', shortLabel: 'Tue' },
  { id: 'wednesday', label: 'Wednesday', shortLabel: 'Wed' },
  { id: 'thursday', label: 'Thursday', shortLabel: 'Thu' },
  { id: 'friday', label: 'Friday', shortLabel: 'Fri' },
  { id: 'saturday', label: 'Saturday', shortLabel: 'Sat' },
  { id: 'sunday', label: 'Sunday', shortLabel: 'Sun' },
];

export function getWeekdayFromDate(dateStr: string): WeekDay {
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const days: WeekDay[] = [
    'sunday',
    'monday',
    'tuesday',
    'wednesday',
    'thursday',
    'friday',
    'saturday',
  ];
  return days[date.getDay()];
}

export function getDayDisplayName(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return date.toLocaleDateString('en-US', { weekday: 'long' });
}

export type CareRoutineSlot = 'day' | 'night';

export interface CareRoutineDayPlan {
  selectedProductIds: string[];
  highlightedProductId: string | null;
}

export interface CareRoutineSchedule {
  slot: CareRoutineSlot;
  enabled: boolean;
  remindEnabled: boolean;
  timeHhmm: string; // HH:MM in user timezone
  daysOfWeek: number[]; // 0 (Sun)..6 (Sat)
  selectedProductIds: string[];
  highlightedProductId: string | null;
  dayPlans?: Record<string, CareRoutineDayPlan>;
}

export interface SyncCareRoutines {
  self: CareRoutineSchedule[];
  partner: CareRoutineSchedule[];
}

export interface RoutineCompletionDoc {
  userId: string;
  profileSlot: ProfileSlot;
  productId: string;
  date: string; // YYYY-MM-DD
  slot?: CareRoutineSlot;
}

export function completionKey(slot: ProfileSlot, productId: string, date: string, routineSlot?: CareRoutineSlot): string {
  return routineSlot ? `${slot}_${productId}_${date}_${routineSlot}` : `${slot}_${productId}_${date}`;
}

export type WardrobeCategory = string;

export const DEFAULT_WARDROBE_CATEGORIES: string[] = [
  // Tops & Upper Wear
  'Shirts',
  'T-Shirts',
  'Polos',
  'Hoodies',
  'Sweatshirts',
  'Knitwear & Sweaters',
  // Bottoms & Lower Wear
  'Jeans',
  'Trousers & Pants',
  'Chinos',
  'Shorts',
  'Cargo Pants',
  'Skirts',
  // Winter & Outerwear
  'Jackets',
  'Coats & Trench',
  'Puffers & Parkas',
  'Blazers & Suits',
  // Footwear
  'Sneakers',
  'Boots',
  'Loafers & Formals',
  // Accessories & Essentials
  'Accessories',
  'Bags & Backpacks',
  'Watches',
];

export const WARDROBE_CATEGORIES: string[] = DEFAULT_WARDROBE_CATEGORIES;

export type WardrobeOccasion =
  | 'Casual'
  | 'College'
  | 'Formal'
  | 'Party'
  | 'Date Night'
  | 'Work'
  | 'Athletic';

export const WARDROBE_OCCASIONS: WardrobeOccasion[] = [
  'Casual',
  'College',
  'Formal',
  'Party',
  'Date Night',
  'Work',
  'Athletic',
];

export type WardrobeSeason =
  | 'All Season'
  | 'Spring'
  | 'Summer'
  | 'Fall'
  | 'Winter';

export const WARDROBE_SEASONS: WardrobeSeason[] = [
  'All Season',
  'Spring',
  'Summer',
  'Fall',
  'Winter',
];

export interface WardrobeItemDoc {
  id: string;
  ownerUserId: string;
  profileSlot: ProductOwnerSlot;
  shared: boolean;
  name: string;
  category: string;
  brand: string;
  color: string;
  size: string;
  season: string;
  occasion: string;
  imageMediaId: string | null;
  imageMediaIds?: string[];
  imageUrl: string;
  imageUrls?: string[];
  thumbnailUrl?: string;
  notes: string;
  sortOrder?: number;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface OutfitDoc {
  id: string;
  ownerUserId: string;
  profileSlot: ProductOwnerSlot;
  shared: boolean;
  name: string;
  occasion: string;
  itemIds: string[];
  coverMediaId: string | null;
  coverUrl: string;
  notes: string;
  sortOrder?: number;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface PartnerProfileView {
  slot: ProfileSlot;
  userId: string;
  name: string;
  gender: Gender | null;
  /** Presentation label such as "His Dashboard". */
  role: string;
  weightUnit: 'kg' | 'lbs';
  targetWeight: number;
  startWeight: number;
  stepsGoal: number;
  sleepGoalMinutes: number;
  waterGoalMl: number;
  fitnessApp: FitnessAppId;
}

export type NotificationType =
  | 'outfit_suggestion'
  | 'partner_joined'
  | 'partner_left'
  | 'inventory_low'
  | 'product_expiring'
  | 'routine_update'
  | 'outfit_response'
  | 'outfit_reminder'
  | 'partner_cycle_alert'
  | 'cycle_care_checkin'
  | 'thread_message'
  | 'date_request'
  | 'date_request_reply'
  | 'date_reminder'
  | 'date_fit_request'
  | 'question_answered'
  | 'question_completed'
  | 'question_daily_ready'
  | 'question_expiring';

export type SuggestionResponse = 'love' | 'maybe_later' | 'not_this_one' | 'remind_me';

/** suggest: "wear this". wearing: "this is what I have on". */
export type SuggestionIntent = 'suggest' | 'wearing';

export interface ReminderPreferences {
  /** False until the question has been answered either way. */
  chosen: boolean;
  vitalsEnabled: boolean;
  /** HH:MM in the person's own timezone. */
  vitalsTime: string;
  timezone: string;
  datePushAlerts?: boolean;
  fitPushAlerts?: boolean;
  skinPushAlerts?: boolean;
  questionPushAlerts?: boolean;
  partnerCycleAlerts?: boolean;
  partnerCycleEmailAlerts?: boolean;
  chatNotificationsEnabled?: boolean;
}

export interface EmailReminderStatus {
  enabled: boolean;
  dateEmailsEnabled?: boolean;
  configured: boolean;
}

export interface ApiNotification {
  id: string;
  type: NotificationType;
  read: boolean;
  archivedAt?: string | null;
  createdAt: string;
  threadId?: string | null;
  sender: { userId: string; displayName: string; gender: Gender | null } | null;
  payload: Record<string, any>;
  dateRequestStatus?: 'pending' | 'accepted' | 'countered' | 'declined' | 'cancelled' | null;
  dateRequestAwaitingMe?: boolean;
  suggestion: {
    id: string;
    intent: SuggestionIntent;
    isTemporary?: boolean;
    /** The fit belongs to the person reading the notification. */
    ownOutfit: boolean;
    /** received: it was sent to me. sent: I sent it and this is about the answer. */
    direction: 'received' | 'sent';
    sentAt: string;
    /** Every answer in order. `remindAt` is set only while a reminder is still waiting. */
    responses: { response: SuggestionResponse; createdAt: string; remindAt: string | null }[];
    occasion: string;
    message: string;
    reaction: SuggestionResponse | 'like' | null;
    savedOutfitId: string | null;
    outfit: { id: string; name: string; coverUrl?: string; items: { id: string; name: string; thumbnailUrl: string; category: string }[] } | null;
  } | null;
}

export type ChatTopicType =
  | 'care_checkin'
  | 'general'
  | 'date_request'
  | 'upcoming_date'
  | 'date_memory'
  | 'date_idea'
  | 'question_session';

export interface ChatThreadSummary {
  id: string;
  topicType: ChatTopicType;
  title: string;
  contextRef: string;
  lastMessageAt: string;
  lastMessage: string | null;
  lastSenderId: string | null;
  partnerName: string;
  partnerGender: Gender | null;
  partnerPhotoUrl?: string | null;
  unreadCount: number;
}

export type ChatThemeId = 'default' | 'him_blue' | 'her_pink';

export interface AuthSessionInfo {
  id: string;
  userAgent: string;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string;
  isCurrent: boolean;
}

export interface ChatPreferences {
  chatTheme: ChatThemeId;
  chatNotificationsEnabled: boolean;
}

export interface ChatReplyRef {
  id: string;
  senderId: string;
  senderName: string;
  body: string;
}

export interface ChatMessageDoc {
  id: string;
  threadId: string;
  senderId: string;
  senderName: string;
  body: string;
  replyTo?: ChatReplyRef | null;
  createdAt: string;
}

export interface SyncCycleData {
  self: CycleBundle | null;
  partner: CycleBundle | null;
}

export interface SyncSnapshot {
  version: number;
  me: Me;
  healthLogs: HealthLogDoc[];
  careProducts: CareProduct[];
  routineCompletions: RoutineCompletionDoc[];
  careRoutineSchedules?: SyncCareRoutines;
  wardrobeItems: WardrobeItemDoc[];
  outfits: OutfitDoc[];
  cycleData?: SyncCycleData;
}

export const OCCASIONS = [
  'Date Night',
  'Dinner',
  'Casual Outing',
  'Coffee Date',
  'Wedding',
  'Party',
  'Vacation',
  'Work',
  'College',
  'Festive Occasion',
  'Special Event',
] as const;

export const DEFAULT_SKINCARE_CATEGORIES = [
  'Cleanser',
  'Toner',
  'Essence',
  'Serum',
  'Moisturizer',
  'Sunscreen',
  'Eye Cream',
  'Lip Care',
  'Face Mask',
  'Exfoliator',
];

export const DEFAULT_HAIRCARE_CATEGORIES = [
  'Shampoo',
  'Conditioner',
  'Hair Mask',
  'Hair Serum',
  'Scalp Oil',
  'Leave-In Cream',
  'Heat Protectant',
];

export const DEFAULT_BODYCARE_CATEGORIES = [
  'Body Wash',
  'Body Lotion',
  'Body Oil',
  'Body Scrub',
  'Deodorant',
  'Hand Cream',
  'Body Sunscreen',
];

export function formatLocalDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getLastNDates(n: number, referenceDateStr?: string): string[] {
  const base = referenceDateStr ? new Date(`${referenceDateStr}T12:00:00`) : new Date();
  const dates: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(base);
    d.setDate(base.getDate() - i);
    dates.push(formatLocalDate(d));
  }
  return dates;
}

export function formatSleepDuration(totalMinutes: number): string {
  if (!totalMinutes || totalMinutes <= 0) return '0h 00m';
  const hrs = Math.floor(totalMinutes / 60);
  const mins = Math.round(totalMinutes % 60);
  return `${hrs}h ${String(mins).padStart(2, '0')}m`;
}

export function formatShortDate(dateStr: string): string {
  if (!dateStr) return '—';
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** What the closet UI submits; ownership is decided by the server from the signed-in account. */
export interface WardrobeItemInput {
  name: string;
  category: string;
  brand: string;
  color: string;
  size: string;
  season: string;
  occasion: string;
  /** undefined = keep, null = remove, string = new stored object */
  imageMediaId?: string | null;
  /** Replaces the ordered list of photos (up to 8); omit to keep existing photos. */
  imageMediaIds?: string[];
  notes: string;
  /** Sent only when it changes; only the owner may change it. */
  shared?: boolean;
}

export interface OutfitInput {
  name: string;
  occasion: string;
  itemIds: string[];
  notes: string;
  /** undefined = keep, null = remove, string = new stored object */
  coverMediaId?: string | null;
  /** Sent only when it changes; only the owner may change it. */
  shared?: boolean;
}

export interface PartnerFitInput {
  name: string;
  occasion: string;
  itemIds: string[];
  notes: string;
  message?: string;
  dateUpcomingId?: string;
}
