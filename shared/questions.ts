// Shared Questions & Connection domain types, taxonomy metadata, and pure Asia/Kolkata (IST) calendar math.

export const QUESTION_TYPES = ['text', 'wml', 'photo'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const INTIMACY_LEVELS = ['soft', 'romantic', 'spicy', 'deep_intimacy'] as const;
export type IntimacyLevel = (typeof INTIMACY_LEVELS)[number];

export type QuestionSessionSource = 'daily' | 'explore';
export type QuestionSessionStatus = 'available' | 'partial' | 'completed' | 'expired';

export interface QuestionCollectionMeta {
  slug: string;
  title: string;
  subtitle: string;
  sortOrder: number;
  isIntimacy: boolean;
}

export interface QuestionSubcategoryMeta {
  slug: string;
  collectionSlug: string;
  title: string;
  intimacyLevel: IntimacyLevel | null;
  sortOrder: number;
}

export const INTIMACY_LEVEL_META: Record<
  IntimacyLevel,
  { label: string; tagline: string; sortOrder: number }
> = {
  soft: { label: 'Soft', tagline: 'Affection, cuddles & gentle closeness', sortOrder: 1 },
  romantic: { label: 'Romantic', tagline: 'Attraction, chemistry & longing', sortOrder: 2 },
  spicy: { label: 'Spicy', tagline: 'Desires, fantasies & bold confessions', sortOrder: 3 },
  deep_intimacy: {
    label: 'Deep Intimacy',
    tagline: 'Trust, consent, boundaries & aftercare',
    sortOrder: 4,
  },
};

export const QUESTION_COLLECTIONS: ReadonlyArray<QuestionCollectionMeta> = [
  {
    slug: 'love-romance',
    title: 'Love & Romance',
    subtitle: 'First impressions, adoration, flirting & love languages',
    sortOrder: 1,
    isIntimacy: false,
  },
  {
    slug: 'deep-talks',
    title: 'Deep Talks',
    subtitle: 'Vulnerability, dreams, growth & unspoken feelings',
    sortOrder: 2,
    isIntimacy: false,
  },
  {
    slug: 'intimacy-desire',
    title: 'Intimacy & Desire',
    subtitle: 'Four open levels from gentle closeness to deep trust',
    sortOrder: 3,
    isIntimacy: true,
  },
  {
    slug: 'fun-playful',
    title: 'Fun & Playful',
    subtitle: 'Would you rather, who’s more likely & playful confessions',
    sortOrder: 4,
    isIntimacy: false,
  },
  {
    slug: 'our-memories',
    title: 'Our Memories',
    subtitle: 'Firsts, funniest moments, trips & moments to relive',
    sortOrder: 5,
    isIntimacy: false,
  },
  {
    slug: 'future-together',
    title: 'Future Together',
    subtitle: 'Commitment, dream home, bucket lists & shared goals',
    sortOrder: 6,
    isIntimacy: false,
  },
  {
    slug: 'everyday-us',
    title: 'Everyday Us',
    subtitle: 'Habits, communication, food, music & check-ins',
    sortOrder: 7,
    isIntimacy: false,
  },
];

export const QUESTION_SUBCATEGORIES: ReadonlyArray<QuestionSubcategoryMeta> = [
  // 1. Love & Romance
  { slug: 'lr-love-romance', collectionSlug: 'love-romance', title: 'Love & Romance', intimacyLevel: null, sortOrder: 1 },
  { slug: 'lr-first-impressions', collectionSlug: 'love-romance', title: 'First Impressions', intimacyLevel: null, sortOrder: 2 },
  { slug: 'lr-our-love-story', collectionSlug: 'love-romance', title: 'Our Love Story', intimacyLevel: null, sortOrder: 3 },
  { slug: 'lr-love-languages', collectionSlug: 'love-romance', title: 'Love Languages', intimacyLevel: null, sortOrder: 4 },
  { slug: 'lr-appreciation', collectionSlug: 'love-romance', title: 'Appreciation & Gratitude', intimacyLevel: null, sortOrder: 5 },
  { slug: 'lr-romantic-gestures', collectionSlug: 'love-romance', title: 'Romantic Gestures', intimacyLevel: null, sortOrder: 6 },
  { slug: 'lr-attraction-chemistry', collectionSlug: 'love-romance', title: 'Attraction & Chemistry', intimacyLevel: null, sortOrder: 7 },
  { slug: 'lr-flirting', collectionSlug: 'love-romance', title: 'Flirting', intimacyLevel: null, sortOrder: 8 },

  // 2. Deep Talks
  { slug: 'dt-deep-conversations', collectionSlug: 'deep-talks', title: 'Deep Conversations', intimacyLevel: null, sortOrder: 1 },
  { slug: 'dt-vulnerability', collectionSlug: 'deep-talks', title: 'Vulnerability', intimacyLevel: null, sortOrder: 2 },
  { slug: 'dt-fears-insecurities', collectionSlug: 'deep-talks', title: 'Fears & Insecurities', intimacyLevel: null, sortOrder: 3 },
  { slug: 'dt-dreams-aspirations', collectionSlug: 'deep-talks', title: 'Dreams & Aspirations', intimacyLevel: null, sortOrder: 4 },
  { slug: 'dt-childhood-memories', collectionSlug: 'deep-talks', title: 'Childhood & Memories', intimacyLevel: null, sortOrder: 5 },
  { slug: 'dt-personal-growth', collectionSlug: 'deep-talks', title: 'Personal Growth', intimacyLevel: null, sortOrder: 6 },
  { slug: 'dt-life-philosophy', collectionSlug: 'deep-talks', title: 'Life Philosophy', intimacyLevel: null, sortOrder: 7 },
  { slug: 'dt-unspoken-feelings', collectionSlug: 'deep-talks', title: 'Unspoken Feelings', intimacyLevel: null, sortOrder: 8 },

  // 3. Intimacy & Desire (4 immediately accessible levels)
  { slug: 'id-soft-affection', collectionSlug: 'intimacy-desire', title: 'Affection', intimacyLevel: 'soft', sortOrder: 1 },
  { slug: 'id-soft-cuddles', collectionSlug: 'intimacy-desire', title: 'Cuddles', intimacyLevel: 'soft', sortOrder: 2 },
  { slug: 'id-soft-comfort', collectionSlug: 'intimacy-desire', title: 'Comfort', intimacyLevel: 'soft', sortOrder: 3 },
  { slug: 'id-soft-closeness', collectionSlug: 'intimacy-desire', title: 'Physical Closeness', intimacyLevel: 'soft', sortOrder: 4 },
  { slug: 'id-soft-gestures', collectionSlug: 'intimacy-desire', title: 'Little Romantic Gestures', intimacyLevel: 'soft', sortOrder: 5 },

  { slug: 'id-rom-attraction', collectionSlug: 'intimacy-desire', title: 'Attraction', intimacyLevel: 'romantic', sortOrder: 6 },
  { slug: 'id-rom-chemistry', collectionSlug: 'intimacy-desire', title: 'Chemistry', intimacyLevel: 'romantic', sortOrder: 7 },
  { slug: 'id-rom-kissing', collectionSlug: 'intimacy-desire', title: 'Kissing', intimacyLevel: 'romantic', sortOrder: 8 },
  { slug: 'id-rom-desires', collectionSlug: 'intimacy-desire', title: 'Romantic Desires', intimacyLevel: 'romantic', sortOrder: 9 },
  { slug: 'id-rom-affection', collectionSlug: 'intimacy-desire', title: 'Physical Affection', intimacyLevel: 'romantic', sortOrder: 10 },

  { slug: 'id-spi-preferences', collectionSlug: 'intimacy-desire', title: 'Sexual Preferences', intimacyLevel: 'spicy', sortOrder: 11 },
  { slug: 'id-spi-fantasies', collectionSlug: 'intimacy-desire', title: 'Fantasies', intimacyLevel: 'spicy', sortOrder: 12 },
  { slug: 'id-spi-confessions', collectionSlug: 'intimacy-desire', title: 'Playful Confessions', intimacyLevel: 'spicy', sortOrder: 13 },
  { slug: 'id-spi-desires', collectionSlug: 'intimacy-desire', title: 'Desires', intimacyLevel: 'spicy', sortOrder: 14 },
  { slug: 'id-spi-experiences', collectionSlug: 'intimacy-desire', title: 'Intimate Experiences', intimacyLevel: 'spicy', sortOrder: 15 },

  { slug: 'id-deep-consent', collectionSlug: 'intimacy-desire', title: 'Consent', intimacyLevel: 'deep_intimacy', sortOrder: 16 },
  { slug: 'id-deep-boundaries', collectionSlug: 'intimacy-desire', title: 'Boundaries', intimacyLevel: 'deep_intimacy', sortOrder: 17 },
  { slug: 'id-deep-trust', collectionSlug: 'intimacy-desire', title: 'Trust', intimacyLevel: 'deep_intimacy', sortOrder: 18 },
  { slug: 'id-deep-emotional', collectionSlug: 'intimacy-desire', title: 'Emotional Intimacy', intimacyLevel: 'deep_intimacy', sortOrder: 19 },
  { slug: 'id-deep-comfort', collectionSlug: 'intimacy-desire', title: 'Comfort', intimacyLevel: 'deep_intimacy', sortOrder: 20 },
  { slug: 'id-deep-aftercare', collectionSlug: 'intimacy-desire', title: 'Aftercare', intimacyLevel: 'deep_intimacy', sortOrder: 21 },
  { slug: 'id-deep-needs', collectionSlug: 'intimacy-desire', title: 'Understanding Sexual Needs', intimacyLevel: 'deep_intimacy', sortOrder: 22 },

  // 4. Fun & Playful
  { slug: 'fp-fun-random', collectionSlug: 'fun-playful', title: 'Fun & Random', intimacyLevel: null, sortOrder: 1 },
  { slug: 'fp-would-you-rather', collectionSlug: 'fun-playful', title: 'Would You Rather', intimacyLevel: null, sortOrder: 2 },
  { slug: 'fp-this-or-that', collectionSlug: 'fun-playful', title: 'This or That', intimacyLevel: null, sortOrder: 3 },
  { slug: 'fp-whos-more-likely', collectionSlug: 'fun-playful', title: "Who's More Likely", intimacyLevel: null, sortOrder: 4 },
  { slug: 'fp-guess-my-answer', collectionSlug: 'fun-playful', title: 'Guess My Answer', intimacyLevel: null, sortOrder: 5 },
  { slug: 'fp-hypotheticals', collectionSlug: 'fun-playful', title: 'Hypothetical Situations', intimacyLevel: null, sortOrder: 6 },
  { slug: 'fp-unpopular-opinions', collectionSlug: 'fun-playful', title: 'Unpopular Opinions', intimacyLevel: null, sortOrder: 7 },
  { slug: 'fp-confessions', collectionSlug: 'fun-playful', title: 'Confessions', intimacyLevel: null, sortOrder: 8 },

  // 5. Our Memories
  { slug: 'om-first-date', collectionSlug: 'our-memories', title: 'First Date', intimacyLevel: null, sortOrder: 1 },
  { slug: 'om-first-kiss', collectionSlug: 'our-memories', title: 'First Kiss', intimacyLevel: null, sortOrder: 2 },
  { slug: 'om-favourite-memories', collectionSlug: 'our-memories', title: 'Favourite Memories', intimacyLevel: null, sortOrder: 3 },
  { slug: 'om-funniest-moments', collectionSlug: 'our-memories', title: 'Funniest Moments', intimacyLevel: null, sortOrder: 4 },
  { slug: 'om-embarrassing-moments', collectionSlug: 'our-memories', title: 'Embarrassing Moments', intimacyLevel: null, sortOrder: 5 },
  { slug: 'om-travel-memories', collectionSlug: 'our-memories', title: 'Travel Memories', intimacyLevel: null, sortOrder: 6 },
  { slug: 'om-things-to-relive', collectionSlug: 'our-memories', title: 'Things We Want to Relive', intimacyLevel: null, sortOrder: 7 },

  // 6. Future Together
  { slug: 'ft-future-plans', collectionSlug: 'future-together', title: 'Future Plans', intimacyLevel: null, sortOrder: 1 },
  { slug: 'ft-marriage-commitment', collectionSlug: 'future-together', title: 'Marriage & Commitment', intimacyLevel: null, sortOrder: 2 },
  { slug: 'ft-dream-home', collectionSlug: 'future-together', title: 'Dream Home', intimacyLevel: null, sortOrder: 3 },
  { slug: 'ft-travel-bucket-list', collectionSlug: 'future-together', title: 'Travel Bucket List', intimacyLevel: null, sortOrder: 4 },
  { slug: 'ft-family-parenthood', collectionSlug: 'future-together', title: 'Family & Parenthood', intimacyLevel: null, sortOrder: 5 },
  { slug: 'ft-financial-goals', collectionSlug: 'future-together', title: 'Financial Goals', intimacyLevel: null, sortOrder: 6 },
  { slug: 'ft-career-ambitions', collectionSlug: 'future-together', title: 'Career & Ambitions', intimacyLevel: null, sortOrder: 7 },
  { slug: 'ft-shared-lifestyle', collectionSlug: 'future-together', title: 'Shared Lifestyle', intimacyLevel: null, sortOrder: 8 },

  // 7. Everyday Us
  { slug: 'eu-daily-habits', collectionSlug: 'everyday-us', title: 'Daily Habits', intimacyLevel: null, sortOrder: 1 },
  { slug: 'eu-communication', collectionSlug: 'everyday-us', title: 'Communication', intimacyLevel: null, sortOrder: 2 },
  { slug: 'eu-trust-honesty', collectionSlug: 'everyday-us', title: 'Trust & Honesty', intimacyLevel: null, sortOrder: 3 },
  { slug: 'eu-food-cooking', collectionSlug: 'everyday-us', title: 'Food & Cooking', intimacyLevel: null, sortOrder: 4 },
  { slug: 'eu-music-entertainment', collectionSlug: 'everyday-us', title: 'Music & Entertainment', intimacyLevel: null, sortOrder: 5 },
  { slug: 'eu-lifestyle', collectionSlug: 'everyday-us', title: 'Lifestyle', intimacyLevel: null, sortOrder: 6 },
  { slug: 'eu-expectations', collectionSlug: 'everyday-us', title: 'Expectations', intimacyLevel: null, sortOrder: 7 },
  { slug: 'eu-check-ins', collectionSlug: 'everyday-us', title: 'Relationship Check-ins', intimacyLevel: null, sortOrder: 8 },
];

export interface QuestionAnswerDoc {
  id: string;
  sessionId: string;
  userId: string;
  userName: string;
  answerText: string;
  selectedPartnerId: string | null;
  selectedPartnerName: string | null;
  hasPhoto: boolean;
  driveFileId: string | null;
  fileName: string;
  mimeType: string;
  byteSize: number;
  width: number | null;
  height: number | null;
  thumbnailUrl: string | null;
  answeredAt: string;
  editedAt: string | null;
}

export interface QuestionChatPreviewMessage {
  id: string;
  senderId: string;
  senderName: string;
  body: string;
  createdAt: string;
}

export interface QuestionSessionDoc {
  id: string;
  workspaceId: string;
  questionId: string;
  prompt: string;
  questionType: QuestionType;
  collectionSlug: string;
  collectionTitle: string;
  subcategorySlug: string;
  subcategoryTitle: string;
  intimacyLevel: IntimacyLevel | null;
  source: QuestionSessionSource;
  allocatedDateIst: string | null;
  slotNumber: number | null;
  status: QuestionSessionStatus;
  firstAnsweredBy: string | null;
  firstAnsweredAt: string | null;
  completedAt: string | null;
  expiresAt: string | null;
  chatThreadId: string | null;
  myAnswer: QuestionAnswerDoc | null;
  partnerAnswer: QuestionAnswerDoc | null;
  partnerAnswered: boolean;
  canEditMine: boolean;
  chatMessages?: QuestionChatPreviewMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface QuestionCatalogItem {
  id: string;
  collectionSlug: string;
  subcategorySlug: string;
  questionType: QuestionType;
  intimacyLevel: IntimacyLevel | null;
  prompt: string;
  answeredCount?: number;
  activeSessionId?: string | null;
}

export interface QuestionStreakDoc {
  currentStreak: number;
  longestStreak: number;
  lastCompletedDateIst: string | null;
  recoveredUsedThisMonth: boolean;
  monthYm: string;
  activeRecoveryDateIst: string | null;
  recentDays: Array<{ dateIst: string; completed: boolean; recovered: boolean }>;
}

export interface QuestionsOverviewDoc {
  todayIst: string;
  dailyQuota: { used: number; limit: number; remaining: number };
  streak: QuestionStreakDoc;
  daily3: QuestionSessionDoc[];
  challengePool: QuestionCatalogItem[];
  pendingFromPartner: QuestionSessionDoc[];
  exploreActive: QuestionSessionDoc[];
  recentCompleted: QuestionSessionDoc[];
  bankVersion: number;
}

// ── Fixed Asia/Kolkata (IST) Date & Streak Math ─────────────────────────────

export const QUESTIONS_TZ = 'Asia/Kolkata';

/** Formats a Date into `YYYY-MM-DD` in Asia/Kolkata (UTC+05:30). */
export function istYmd(date: Date = new Date()): string {
  const istMs = date.getTime() + 330 * 60 * 1000;
  return new Date(istMs).toISOString().slice(0, 10);
}

/** Adds signed calendar days to a `YYYY-MM-DD` date cleanly in UTC-normalized date arithmetic. */
export function addIstDays(ymd: string, deltaDays: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd;
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

/** Signed whole-day difference (`bYmd - aYmd`). */
export function istDaysBetween(aYmd: string, bYmd: string): number {
  const [ay, am, ad] = aYmd.split('-').map(Number);
  const [by, bm, bd] = bYmd.split('-').map(Number);
  const aMs = Date.UTC(ay, am - 1, ad);
  const bMs = Date.UTC(by, bm - 1, bd);
  return Math.round((bMs - aMs) / 86_400_000);
}

export function istMonthYm(ymd: string): string {
  return ymd.slice(0, 7);
}
