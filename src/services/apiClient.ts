// DuoSync front-end API client.
// The short-lived access token lives only in memory. The long-lived refresh token is an HttpOnly cookie that
// scripts cannot read, so nothing that authenticates the user is ever written to localStorage.

import type {
  ApiNotification,
  AuthSessionInfo,
  ChatMessageDoc,
  ChatThreadSummary,
  ChatTopicType,
  SuggestionIntent,
  SuggestionResponse,
  ReminderPreferences,
  EmailReminderStatus,
  CareProduct,
  CareRoutineSchedule,
  CareRoutineSlot,
  CareUnit,
  CycleDailyLogData,
  CycleFlow,
  CyclePeriodData,
  CycleSettingsData,
  Me,
  OutfitDoc,
  PartnerFitInput,
  SyncSnapshot,
  WardrobeItemDoc,
  HealthLogDoc,
  DateChecklistItem,
  DateCustomField,
  DateMemoryDoc,
  UpcomingDateDoc,
  UpcomingDateStatus,
  DateIdeaDoc,
  DateRequestAction,
  DatesBundle,
  SafePhotoDoc,
  WorkspaceDriveMigrationInfo,
  IntimacyLevel,
  QuestionCatalogItem,
  QuestionCollectionMeta,
  QuestionSessionDoc,
  QuestionStreakDoc,
  QuestionSubcategoryMeta,
  QuestionType,
  QuestionsOverviewDoc,
} from '../types';

let accessToken: string | null = null;
let refreshInFlight: Promise<RefreshResult> | null = null;
/** Set when the person signed out themselves, so stragglers are not reported as a lost session. */
let leftOnPurpose = false;
const listeners = new Set<() => void>();

/** Notified when the server says the session is over (revoked / expired), so the UI can sign out cleanly. */
export function onSessionEnded(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string) {
    super(message);
  }
}

const unreachable = () => new ApiError('Cannot reach DuoSync. Check your connection and try again.', 0, 'unreachable');

async function raw(
  method: string,
  url: string,
  body?: unknown,
  token?: string | null,
  signal?: AbortSignal,
  extraHeaders?: Record<string, string>,
  cacheMode?: RequestCache
): Promise<Response> {
  const headers: Record<string, string> = { 'X-DuoSync-Client': 'web', ...extraHeaders };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(url, {
    method,
    headers,
    credentials: 'same-origin',
    signal,
    cache: cacheMode,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

// ── Renewing the session ───────────────────────────────────────────────────
// ok: renewed. ended: the server says it is over. unavailable: no answer either way, so nobody is signed out.
export type RefreshOutcome = 'ok' | 'ended' | 'unavailable';
interface RefreshResult {
  outcome: RefreshOutcome;
  me?: Me;
}

/** Waits between attempts, in ms. */
export const refreshTiming = {
  /** Another request is renewing. The last wait outlasts the server's retry grace period. */
  busy: [500, 2000, 11000],
  /** Network or server trouble. */
  offline: [600, 1500],
};
const REFRESH_TIMEOUT_MS = 20_000;

async function attemptRefresh(): Promise<RefreshResult | 'busy' | 'failed'> {
  try {
    const timeout = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(REFRESH_TIMEOUT_MS) : undefined;
    const res = await raw('POST', '/api/auth/refresh', {}, null, timeout);
    if (res.ok) {
      const data = (await res.json()) as SessionResponse;
      accessToken = data.accessToken;
      leftOnPurpose = false;
      return { outcome: 'ok', me: data.me };
    }
    if (res.status === 409) return 'busy';
    // Only DuoSync's own verdict ends a session; any other error page is treated as trouble reaching it.
    const code = (await res.json().catch(() => null))?.code;
    if (code === 'refresh_invalid' || code === 'no_session' || code === 'email_not_verified') {
      accessToken = null;
      return { outcome: 'ended' };
    }
    return 'failed';
  } catch {
    return 'failed';
  }
}

async function renew(): Promise<RefreshResult> {
  const tries = { busy: 0, offline: 0 };
  for (;;) {
    const result = await attemptRefresh();
    if (typeof result !== 'string') return result;
    const kind = result === 'busy' ? 'busy' : 'offline';
    const delay = refreshTiming[kind][tries[kind]++];
    if (delay === undefined) return { outcome: 'unavailable' };
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
}

/** Runs one session-changing request at a time across every open tab, so they never race for the same cookie. */
function oneTabAtATime<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  return locks ? (locks.request('duosync-session', fn) as Promise<T>) : fn();
}

/** Exchanges the refresh cookie for a new access token. Concurrent callers share one request. */
function refreshSession(): Promise<RefreshResult> {
  if (!refreshInFlight) {
    refreshInFlight = oneTabAtATime(renew).finally(() => (refreshInFlight = null));
  }
  return refreshInFlight;
}

/** Forgets everything held in memory. Used by tests. */
export function resetAuthState(): void {
  accessToken = null;
  refreshInFlight = null;
  leftOnPurpose = false;
}

async function parse<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: any = null;
  let parseFailed = false;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    parseFailed = Boolean(text);
  }
  if (!res.ok) {
    throw new ApiError(data?.error || `Request failed (${res.status})`, res.status, data?.code);
  }
  if (parseFailed) {
    throw new ApiError('Unexpected response from server. Please try again.', res.status, 'invalid_json');
  }
  return data as T;
}

async function authorizedRaw(
  method: string,
  url: string,
  body?: unknown,
  extraHeaders?: Record<string, string>,
  cacheMode?: RequestCache
): Promise<Response> {
  if (!accessToken) {
    const { outcome } = await refreshSession();
    if (outcome === 'unavailable') throw unreachable();
    if (outcome === 'ended' || !accessToken) {
      if (!leftOnPurpose) listeners.forEach((fn) => fn());
      throw new ApiError('Your session has ended. Please sign in again.', 401, 'session_ended');
    }
  }
  const sent = accessToken;
  let res = await raw(method, url, body, sent, undefined, extraHeaders, cacheMode);
  if (res.status === 401) {
    const code = (await res.clone().json().catch(() => null))?.code;
    // A wrong password typed into a confirmation field says nothing about the session: show it, stay signed in.
    if (code === 'invalid_credentials') return res;
    if (code !== 'email_not_verified') {
      // If the token was already renewed while this request was on its way, it only needs sending again.
      const { outcome } = accessToken && accessToken !== sent ? { outcome: 'ok' as const } : await refreshSession();
      if (outcome === 'unavailable') throw unreachable();
      if (outcome === 'ok') res = await raw(method, url, body, accessToken, undefined, extraHeaders, cacheMode);
    }
    if (res.status === 401) {
      accessToken = null;
      if (!leftOnPurpose) listeners.forEach((fn) => fn());
    }
  }
  return res;
}

async function request<T>(
  method: string,
  url: string,
  body?: unknown,
  extraHeaders?: Record<string, string>
): Promise<T> {
  return parse<T>(await authorizedRaw(method, url, body, extraHeaders));
}

async function publicRequest<T>(url: string, body: unknown): Promise<T> {
  return parse<T>(await raw('POST', url, body));
}

export interface SessionResponse {
  accessToken: string;
  expiresIn: number;
  me: Me;
}

export type Restored = { status: 'signed_in'; me: Me } | { status: 'signed_out' | 'unavailable' };

export interface ProductInput {
  segment: 'skincare' | 'haircare' | 'bodycare';
  subCategory?: string;
  name: string;
  brand?: string;
  productType?: string;
  size?: string;
  /** Stored object id; null removes the photo. */
  imageMediaId?: string | null;
  notes?: string;
  routineTime?: 'am' | 'pm' | 'both' | 'weekly';
  scheduleType?: 'daily' | 'weekly';
  scheduledDays?: string[];
  shared?: boolean;
  units?: UnitInput[];
  /** Same id on a retry: the server will not create the product twice. */
  requestId?: string;
}

export interface UnitInput {
  status?: 'sealed' | 'in_use';
  quantity?: number;
  orderedOn?: string | null;
  deliveredOn?: string | null;
  openedOn?: string | null;
  expiryOn?: string | null;
  price?: number | null;
  originalPrice?: number | null;
  store?: string;
  orderRef?: string;
  batchNo?: string;
  notes?: string;
  estimatedFields?: string[];
  /** Same id on a retry: the server will not add the bottles twice. */
  requestId?: string;
}

export type UnitEdit = Partial<{
  orderedOn: string | null;
  deliveredOn: string | null;
  openedOn: string | null;
  expiryOn: string | null;
  finishedOn: string | null;
  price: number | null;
  originalPrice: number | null;
  store: string;
  orderRef: string;
  batchNo: string;
  notes: string;
  remainingPct: number | null;
  estimatedFields: string[];
}>;

export const api = {
  auth: {
    register: (d: { email: string; password: string; displayName?: string }) =>
      publicRequest<{ ok: true; emailSent: boolean; needsVerification: boolean }>('/api/auth/register', d),
    verifyEmail: (token: string) => publicRequest<{ ok: true }>('/api/auth/verify-email', { token }),
    resendVerification: (email: string) =>
      publicRequest<{ ok: true; emailSent: boolean; cooldownSeconds: number }>('/api/auth/resend-verification', { email }),
    login: async (d: { email: string; password: string }) => {
      const res = await publicRequest<SessionResponse>('/api/auth/login', d);
      accessToken = res.accessToken;
      leftOnPurpose = false;
      return res;
    },
    /** Silent session restore from the HttpOnly cookie. "unavailable" means the answer is not known yet. */
    restore: async (): Promise<Restored> => {
      const { outcome, me } = await refreshSession();
      if (outcome === 'ok') return { status: 'signed_in', me: me! };
      return { status: outcome === 'ended' ? 'signed_out' : 'unavailable' };
    },
    me: () => request<{ me: Me }>('GET', '/api/auth/me').then((r) => r.me),
    /** Resolves false if the server did not end the session; rejects if it could not be reached. */
    logout: () =>
      // Waits its turn, so a renewal in progress cannot hand out a new cookie after the sign-out.
      oneTabAtATime(async () => {
        const ok = (await raw('POST', '/api/auth/logout', {}, accessToken)).ok;
        if (ok) {
          accessToken = null;
          leftOnPurpose = true;
        }
        return ok;
      }),
    logoutAll: () =>
      oneTabAtATime(async () => {
        leftOnPurpose = true;
        try {
          await request('POST', '/api/auth/logout-all', {});
          accessToken = null;
        } catch (err) {
          if (accessToken) leftOnPurpose = false;
          throw err;
        }
      }),
    sessions: () => request<{ sessions: AuthSessionInfo[] }>('GET', '/api/auth/sessions').then((r) => r.sessions),
    revokeSession: (sessionId: string) => request<{ ok: true }>('DELETE', `/api/auth/sessions/${sessionId}`),
    forgotPassword: (email: string) => publicRequest<{ ok: true; message: string }>('/api/auth/forgot-password', { email }),
    resetPassword: (token: string, password: string) => publicRequest<{ ok: true }>('/api/auth/reset-password', { token, password }),
    changePassword: async (currentPassword: string, newPassword: string) => {
      const res = await request<SessionResponse>('POST', '/api/auth/change-password', { currentPassword, newPassword });
      accessToken = res.accessToken;
      return res;
    },
    reauth: (password: string) => request<{ ok: true }>('POST', '/api/auth/reauth', { password }),
    deleteAccount: (confirmName: string) =>
      oneTabAtATime(async () => {
        leftOnPurpose = true;
        try {
          await request('DELETE', '/api/auth/account', { confirm: 'DELETE MY ACCOUNT', confirmName });
          accessToken = null;
        } catch (err) {
          if (accessToken) leftOnPurpose = false;
          throw err;
        }
      }),
  },

  system: {
    /** True only when the server could actually query the database just now. */
    databaseHealthy: async (): Promise<boolean> => {
      try {
        const res = await raw('GET', '/api/admin/health');
        return res.ok && (await res.json())?.status === 'healthy';
      } catch {
        return false;
      }
    },
  },

  workspace: {
    saveProfile: (d: {
      displayName: string;
      gender: 'male' | 'female';
      weightUnit?: 'kg' | 'lbs';
      startWeight?: number;
      targetWeight?: number;
      stepsGoal?: number;
      sleepGoalMinutes?: number;
      waterGoalMl?: number;
    }) => request<{ me: Me }>('PUT', '/api/workspace/profile', d).then((r) => r.me),
    updateGoals: (d: Record<string, unknown>) => request<{ me: Me }>('PATCH', '/api/workspace/profile/goals', d).then((r) => r.me),
    create: () => request<{ me: Me }>('POST', '/api/workspace/create', {}).then((r) => r.me),
    updateSettings: (d: Record<string, unknown>) => request<{ me: Me }>('PATCH', '/api/workspace/settings', d).then((r) => r.me),
    completeOnboarding: () => request<{ me: Me }>('POST', '/api/workspace/onboarding/complete', {}).then((r) => r.me),
    createInvitation: () => request<{ code: string; expiresAt: string }>('POST', '/api/workspace/invitations', {}),
    previewInvitation: (code: string) =>
      request<{ inviter: { displayName: string; email: string } }>('POST', '/api/workspace/invitations/preview', { code }),
    join: (code: string) => request<{ me: Me }>('POST', '/api/workspace/join', { code }).then((r) => r.me),
    leave: () => request<{ me: Me }>('POST', '/api/workspace/leave', { confirm: true }).then((r) => r.me),
  },

  sync: {
    poll: () => request<{ version: number }>('GET', '/api/sync/poll'),
    all: () => request<SyncSnapshot>('GET', '/api/sync/all'),
  },

  data: {
    saveHealthLog: (d: { date: string; weight?: number; steps?: number; sleepMinutes?: number; waterMl?: number; note?: string }) =>
      request<{ log: HealthLogDoc }>('PUT', '/api/data/health-log', d),
    createProduct: (d: ProductInput) => request<{ product: CareProduct }>('POST', '/api/data/care-products', d).then((r) => r.product),
    updateProduct: (id: string, d: Partial<ProductInput>) =>
      request<{ product: CareProduct }>('PUT', `/api/data/care-products/${id}`, d).then((r) => r.product),
    deleteProduct: (id: string) => request('DELETE', `/api/data/care-products/${id}`),
    archiveProduct: (id: string) => request<{ product: CareProduct }>('POST', `/api/data/care-products/${id}/archive`, {}).then((r) => r.product),
    restoreProduct: (id: string) => request<{ product: CareProduct }>('POST', `/api/data/care-products/${id}/restore`, {}).then((r) => r.product),
    addUnits: (productId: string, d: UnitInput) =>
      request<{ product: CareProduct }>('POST', `/api/data/care-products/${productId}/units`, d).then((r) => r.product),
    unitAction: (unitId: string, action: 'open' | 'finish' | 'discard', d: { date?: string; replaceCurrent?: boolean } = {}) =>
      request<{ product: CareProduct; backupsAvailable: number; needsBackup: boolean }>('POST', `/api/data/care-units/${unitId}/${action}`, d),
    /** Undo "finished". `swap` puts the bottle opened since back to sealed. */
    reopenUnit: (unitId: string, swap = false) =>
      request<{ product: CareProduct }>('POST', `/api/data/care-units/${unitId}/reopen`, { swap }).then((r) => r.product),
    editUnit: (unitId: string, d: UnitEdit) => request<{ product: CareProduct }>('PATCH', `/api/data/care-units/${unitId}`, d).then((r) => r.product),
    deleteUnit: (unitId: string) => request<{ product: CareProduct }>('DELETE', `/api/data/care-units/${unitId}`).then((r) => r.product),
    toggleRoutine: (d: { productId: string; date: string; completed: boolean; slot?: CareRoutineSlot }) =>
      request('PUT', '/api/data/routine-completion', d),
    getCareSnoozes: () =>
      request<{
        snoozes: Array<{ id: string; productId: string; slot: CareRoutineSlot; fromDate: string; targetDate: string }>;
      }>('GET', '/api/data/care-snoozes'),
    setCareSnooze: (d: { productId: string; slot: CareRoutineSlot; fromDate: string; targetDate: string }) =>
      request<{
        snooze: { id: string; productId: string; slot: CareRoutineSlot; fromDate: string; targetDate: string };
      }>('PUT', '/api/data/care-snooze', d),
    deleteCareSnooze: (d: { productId: string; slot: CareRoutineSlot; fromDate: string }) =>
      request<{ ok: true }>(
        'DELETE',
        `/api/data/care-snooze?productId=${encodeURIComponent(d.productId)}&slot=${encodeURIComponent(d.slot)}&fromDate=${encodeURIComponent(d.fromDate)}`,
        d
      ),
    getCareRoutines: () => request<{ schedules: CareRoutineSchedule[] }>('GET', '/api/data/care-routines'),
    saveCareRoutine: (d: {
      slot: CareRoutineSlot;
      enabled?: boolean;
      remindEnabled?: boolean;
      timeHhmm?: string;
      daysOfWeek?: number[];
      selectedProductIds?: string[];
      highlightedProductId?: string | null;
      dayPlans?: Record<string, { selectedProductIds: string[]; highlightedProductId: string | null }>;
    }) => request<{ schedule: CareRoutineSchedule }>('PUT', '/api/data/care-routines', d).then((r) => r.schedule),
    testCareRoutinePush: (d: { slot: CareRoutineSlot; dayOfWeek?: number }) =>
      request<{ ok: true; sent: number; previewTitle: string; previewBody: string }>(
        'POST',
        '/api/data/care-routines/test-push',
        d
      ),
    saveWardrobeItem: (d: Record<string, unknown>, id?: string) =>
      (id ? request<{ item: WardrobeItemDoc }>('PUT', `/api/data/wardrobe-items/${id}`, d) : request<{ item: WardrobeItemDoc }>('POST', '/api/data/wardrobe-items', d)).then((r) => r.item),
    deleteWardrobeItem: (id: string) => request('DELETE', `/api/data/wardrobe-items/${id}`),
    saveOutfit: (d: Record<string, unknown>, id?: string) =>
      (id ? request<{ outfit: OutfitDoc }>('PUT', `/api/data/outfits/${id}`, d) : request<{ outfit: OutfitDoc }>('POST', '/api/data/outfits', d)).then((r) => r.outfit),
    deleteOutfit: (id: string) => request('DELETE', `/api/data/outfits/${id}`),
    reorder: (kind: 'care_products' | 'wardrobe_items' | 'outfits', orderedIds: string[]) =>
      request<{ ok: true }>('PUT', '/api/data/reorder', { kind, orderedIds }),
    startPeriod: (d: { startDate: string; endDate?: string | null }) =>
      request<{ period: CyclePeriodData }>('POST', '/api/data/cycle/periods', d).then((r) => r.period),
    updatePeriod: (id: string, d: { startDate?: string; endDate?: string | null }) =>
      request<{ period: CyclePeriodData }>('PATCH', `/api/data/cycle/periods/${id}`, d).then((r) => r.period),
    deletePeriod: (id: string) => request<{ ok: true }>('DELETE', `/api/data/cycle/periods/${id}`),
    saveCycleDaily: (d: { date: string; flow?: CycleFlow; symptoms?: string[]; note?: string }) =>
      request<{ log: CycleDailyLogData }>('PUT', '/api/data/cycle/daily', d).then((r) => r.log),
    updateCycleSettings: (d: Partial<CycleSettingsData>) =>
      request<{ settings: CycleSettingsData }>('PUT', '/api/data/cycle/settings', d).then((r) => r.settings),
    setPartnerCycleAlerts: (opts: boolean | { enabled?: boolean; emailEnabled?: boolean }) =>
      request<{ ok: true; enabled: boolean; emailEnabled: boolean }>(
        'PUT',
        '/api/data/cycle/partner-alerts',
        typeof opts === 'boolean' ? { enabled: opts } : opts
      ),
    sendCycleCareCheckin: (message?: string) =>
      request<{ ok: true; message: string }>('POST', '/api/data/cycle/care-checkin', {
        ...(message ? { message } : {}),
      }),
  },

  notifications: {
    list: () => request<{ unreadCount: number; archivedCount?: number; notifications: ApiNotification[] }>('GET', '/api/notifications'),
    listArchived: () =>
      request<{ unreadCount: number; archivedCount?: number; notifications: ApiNotification[] }>('GET', '/api/notifications?archived=1'),
    markRead: (id: string) => request('POST', `/api/notifications/${id}/read`, {}),
    markAllRead: () => request('POST', '/api/notifications/read-all', {}),
    archive: (id: string) => request('POST', `/api/notifications/${id}/archive`, {}),
    unarchive: (id: string) => request('POST', `/api/notifications/${id}/unarchive`, {}),
    remove: (id: string) => request('DELETE', `/api/notifications/${id}`),
    previewMessage: (occasion: string) =>
      request<{ templateId: string; message: string }>('POST', '/api/notifications/outfit-suggestions/preview-message', { occasion }),
    suggestOutfit: (d: { intent: SuggestionIntent; outfitId: string; occasion?: string; message?: string; templateId?: string }) =>
      request<{ id: string; duplicate: boolean; message: string }>('POST', '/api/notifications/outfit-suggestions', d),
    createPartnerFit: (d: PartnerFitInput) =>
      request<{ id: string; outfitId: string; duplicate: boolean; message: string }>('POST', '/api/notifications/partner-fit-suggestions', d),
    respond: (suggestionId: string, response: SuggestionResponse, remindAt?: Date) =>
      request<{ ok: true; duplicate: boolean }>('POST', `/api/notifications/outfit-suggestions/${suggestionId}/respond`, {
        response,
        ...(remindAt ? { remindAt: remindAt.toISOString() } : {}),
      }),
    saveSuggestion: (suggestionId: string) =>
      request<{ savedOutfitId: string; already: boolean }>('POST', `/api/notifications/outfit-suggestions/${suggestionId}/save`, {}),
    replyToCareNote: (d: { sourceNotificationId: string; message: string }) =>
      request<{ ok: true }>('POST', '/api/notifications/care-reply', d),
    listThreads: () => request<{ threads: ChatThreadSummary[] }>('GET', '/api/notifications/threads'),
    createThread: (d: {
      topicType?: 'care_checkin' | 'general' | 'date_request';
      title?: string;
      contextRef?: string;
      seedMessage?: string;
      seedSenderId?: string;
      seedMessages?: { senderId?: string; body: string }[];
      initialMessage: string;
      sourceNotificationId?: string;
    }) => request<{ threadId: string; message: ChatMessageDoc }>('POST', '/api/notifications/threads', d),
    getThread: (threadId: string, opts?: { poll?: boolean }) =>
      request<{
        thread: { id: string; topicType: ChatTopicType; title: string; contextRef: string; lastMessageAt: string };
        messages: ChatMessageDoc[];
      }>('GET', `/api/notifications/threads/${threadId}${opts?.poll ? '?poll=1' : ''}`),
    sendThreadMessage: (threadId: string, body: string, replyToId?: string | null) =>
      request<{ ok: true; message: ChatMessageDoc }>('POST', `/api/notifications/threads/${threadId}/messages`, {
        body,
        ...(replyToId ? { replyToId } : {}),
      }),
    deleteThreadMessage: (threadId: string, messageId: string) =>
      request<{ ok: true }>('DELETE', `/api/notifications/threads/${threadId}/messages/${messageId}`),
    deleteThread: (threadId: string) => request<{ ok: true }>('DELETE', `/api/notifications/threads/${threadId}`),
    getChatPreferences: () =>
      request<{ chatTheme: 'default' | 'him_blue' | 'her_pink'; chatNotificationsEnabled: boolean }>(
        'GET',
        '/api/notifications/chat-preferences'
      ),
    saveChatPreferences: (d: { chatTheme?: 'default' | 'him_blue' | 'her_pink'; chatNotificationsEnabled?: boolean }) =>
      request<{ chatTheme: 'default' | 'him_blue' | 'her_pink'; chatNotificationsEnabled: boolean }>(
        'PUT',
        '/api/notifications/chat-preferences',
        d
      ),
    setChatPresence: (threadId: string | null) =>
      request<{ ok: true }>('PUT', '/api/notifications/chat-presence', { threadId }),
  },

  push: {
    config: () => request<{ configured: boolean; publicKey: string | null }>('GET', '/api/push/config'),
    subscribe: (d: { endpoint: string; keys: { p256dh: string; auth: string }; device: string }) => request<{ id: string }>('POST', '/api/push/subscriptions', d),
    unsubscribe: (endpoint: string) =>
      request('DELETE', `/api/push/subscriptions?endpoint=${encodeURIComponent(endpoint)}`, { endpoint }),
    test: () => request<{ sent: number }>('POST', '/api/push/test', {}),
    testEmail: () => request<{ ok: boolean }>('POST', '/api/push/test-email', {}),
    preferences: () =>
      request<{
        preferences: ReminderPreferences;
        emailReminders?: EmailReminderStatus;
        categoryPreferences?: Partial<ReminderPreferences>;
      }>('GET', '/api/push/preferences').then((res) => ({
        ...res,
        preferences: { ...res.preferences, ...(res.categoryPreferences ?? {}) },
      })),
    savePreferences: (
      d: Partial<
        Pick<
          ReminderPreferences,
          | 'vitalsEnabled'
          | 'vitalsTime'
          | 'timezone'
          | 'datePushAlerts'
          | 'fitPushAlerts'
          | 'skinPushAlerts'
          | 'questionPushAlerts'
          | 'partnerCycleAlerts'
          | 'partnerCycleEmailAlerts'
          | 'chatNotificationsEnabled'
        >
      > & {
        emailEnabled?: boolean;
        dateEmailsEnabled?: boolean;
      }
    ) =>
      request<{
        preferences: ReminderPreferences;
        emailReminders?: EmailReminderStatus;
        categoryPreferences?: Partial<ReminderPreferences>;
      }>('PUT', '/api/push/preferences', d).then((res) => ({
        ...res,
        preferences: { ...res.preferences, ...(res.categoryPreferences ?? {}) },
      })),
  },

  media: {
    upload: (kind: 'profile' | 'wardrobe' | 'outfit' | 'skincare', data: string) =>
      request<{ media: { id: string; url: string } }>('POST', '/api/media', { kind, data }).then((r) => r.media),
    fetchBlob: async (id: string) => {
      const res = await authorizedRaw('GET', `/api/media/${id}/file`);
      if (!res.ok) throw new ApiError('Could not load photo for colour sampling.', res.status);
      return res.blob();
    },
    setAvatar: (mediaId: string | null) => request<{ avatarUrl: string | null }>('PUT', '/api/media/avatar', { mediaId }),
    remove: (id: string) => request('DELETE', `/api/media/${id}`),
  },

  dates: {
    bundle: () => request<DatesBundle>('GET', '/api/dates/bundle'),
    getDriveConnectUrl: (intent?: 'connect' | 'migrate') =>
      request<{ authUrl: string }>(
        'GET',
        intent === 'migrate' ? '/api/dates/drive/connect?intent=migrate' : '/api/dates/drive/connect'
      ),
    disconnectDrive: () => request<{ ok: true }>('POST', '/api/dates/drive/disconnect', {}),
    organizeDriveSync: () =>
      request<{ total: number; synced: number; deduplicated: number; bundle: DatesBundle }>(
        'POST',
        '/api/dates/drive/organize-sync',
        {}
      ),
    cleanupDrive: (d?: { permanent?: boolean }) =>
      request<{
        scannedFiles: number;
        mergedFolders: number;
        removedDuplicates: number;
        removedOrphans: number;
        permanent: boolean;
        bundle: DatesBundle;
      }>('POST', '/api/dates/drive/cleanup', { permanent: d?.permanent ?? true }),
    runDriveMigration: (batchSize = 12) =>
      request<{ migration: WorkspaceDriveMigrationInfo; completed: boolean; bundle: DatesBundle }>(
        'POST',
        '/api/dates/drive/migrate/run',
        { batchSize }
      ),
    cancelDriveMigration: () =>
      request<{ ok: true; bundle: DatesBundle }>('POST', '/api/dates/drive/migrate/cancel', {}),
    createMemory: (
      d: Partial<Pick<DateMemoryDoc, 'title' | 'memoryDate' | 'memoryTime' | 'venue' | 'whereWent' | 'description' | 'moments' | 'customFields'>> & {
        isSafe?: boolean;
      },
      safeToken?: string,
      onSafeMemories?: (memories: DateMemoryDoc[]) => void
    ) =>
      request<{ id: string; bundle: DatesBundle; safeMemories?: DateMemoryDoc[] }>(
        'POST',
        '/api/dates/memories',
        d,
        safeToken ? { 'X-Safe-Token': safeToken } : undefined
      ).then((r) => {
        if (r.safeMemories) onSafeMemories?.(r.safeMemories);
        return { id: r.id, bundle: r.bundle };
      }),
    updateMemory: (
      id: string,
      d: Partial<Pick<DateMemoryDoc, 'title' | 'memoryDate' | 'memoryTime' | 'venue' | 'whereWent' | 'description' | 'moments' | 'customFields'>>,
      safeToken?: string,
      onSafeMemories?: (memories: DateMemoryDoc[]) => void
    ) =>
      request<{ bundle: DatesBundle; safeMemories?: DateMemoryDoc[] }>(
        'PATCH',
        `/api/dates/memories/${id}`,
        d,
        safeToken ? { 'X-Safe-Token': safeToken } : undefined
      ).then((r) => {
        if (r.safeMemories) onSafeMemories?.(r.safeMemories);
        return r.bundle;
      }),
    deleteMemory: (
      id: string,
      permanent = false,
      safeToken?: string,
      onSafeMemories?: (memories: DateMemoryDoc[]) => void
    ) => {
      const qs = new URLSearchParams();
      if (permanent) qs.set('permanent', 'true');
      if (safeToken) qs.set('inSafe', 'true');
      const query = qs.toString();
      return request<{ bundle: DatesBundle; safeMemories?: DateMemoryDoc[] }>(
        'DELETE',
        `/api/dates/memories/${id}${query ? `?${query}` : ''}`,
        undefined,
        safeToken ? { 'X-Safe-Token': safeToken } : undefined
      ).then((r) => {
        if (r.safeMemories) onSafeMemories?.(r.safeMemories);
        return r.bundle;
      });
    },
    initPhotoUpload: (
      d: { targetType: 'memory' | 'idea'; targetId: string; fileName: string; mimeType: string; inSafe?: boolean },
      safeToken?: string
    ) =>
      request<{ uploadUrl: string; folderId: string }>(
        'POST',
        '/api/dates/photos/upload-init',
        d,
        safeToken ? { 'X-Safe-Token': safeToken } : undefined
      ),
    completePhotoUpload: (
      d: {
        targetType: 'memory' | 'idea';
        targetId: string;
        driveFileId: string;
        fileName: string;
        mimeType: string;
        byteSize: number;
        width?: number | null;
        height?: number | null;
        thumbnailData?: string | null;
        inSafe?: boolean;
      },
      safeToken?: string
    ) =>
      request<{ uploadedPhotoId: string | null; bundle: DatesBundle; safeMemories?: DateMemoryDoc[] }>(
        'POST',
        '/api/dates/photos/upload-complete',
        d,
        safeToken ? { 'X-Safe-Token': safeToken } : undefined
      ),
    initPhotoReplace: (
      d: { targetType: 'memory' | 'idea'; targetId: string; mimeType: string },
      safeToken?: string
    ) =>
      request<{ uploadUrl: string; driveFileId: string }>(
        'POST',
        '/api/dates/photos/replace-init',
        d,
        safeToken ? { 'X-Safe-Token': safeToken } : undefined
      ),
    completePhotoReplace: (
      d: {
        targetType: 'memory' | 'idea';
        targetId: string;
        driveFileId: string;
        mimeType: string;
        byteSize: number;
        width?: number | null;
        height?: number | null;
        thumbnailData?: string | null;
      },
      safeToken?: string,
      onSafeMemories?: (memories: DateMemoryDoc[]) => void
    ) =>
      request<{ bundle: DatesBundle; safeMemories?: DateMemoryDoc[] }>(
        'POST',
        '/api/dates/photos/replace-complete',
        d,
        safeToken ? { 'X-Safe-Token': safeToken } : undefined
      ).then((r) => {
        if (r.safeMemories) onSafeMemories?.(r.safeMemories);
        return r.bundle;
      }),
    setMemoryCover: (
      memoryId: string,
      photoId: string,
      safeToken?: string,
      onSafeMemories?: (memories: DateMemoryDoc[]) => void
    ) =>
      request<{ bundle: DatesBundle; safeMemories?: DateMemoryDoc[] }>(
        'PATCH',
        `/api/dates/memories/${memoryId}/cover`,
        { photoId },
        safeToken ? { 'X-Safe-Token': safeToken } : undefined
      ).then((r) => {
        if (r.safeMemories) onSafeMemories?.(r.safeMemories);
        return r.bundle;
      }),
    updatePhotoCaption: (
      photoId: string,
      caption: string,
      safeToken?: string,
      onSafeMemories?: (memories: DateMemoryDoc[]) => void
    ) =>
      request<{ bundle: DatesBundle; safeMemories?: DateMemoryDoc[] }>(
        'PATCH',
        `/api/dates/photos/${photoId}`,
        { caption },
        safeToken ? { 'X-Safe-Token': safeToken } : undefined
      ).then((r) => {
        if (r.safeMemories) onSafeMemories?.(r.safeMemories);
        return r.bundle;
      }),
    reorderPhotos: (
      memoryId: string,
      orderedIds: string[],
      safeToken?: string,
      onSafeMemories?: (memories: DateMemoryDoc[]) => void
    ) =>
      request<{ bundle: DatesBundle; safeMemories?: DateMemoryDoc[] }>(
        'PATCH',
        `/api/dates/memories/${memoryId}/photos/reorder`,
        { orderedIds },
        safeToken ? { 'X-Safe-Token': safeToken } : undefined
      ).then((r) => {
        if (r.safeMemories) onSafeMemories?.(r.safeMemories);
        return r.bundle;
      }),
    deletePhoto: (
      photoId: string,
      permanent = false,
      safeToken?: string,
      onSafeMemories?: (memories: DateMemoryDoc[]) => void
    ) =>
      request<{ bundle: DatesBundle; safeMemories?: DateMemoryDoc[] }>(
        'DELETE',
        `/api/dates/photos/${photoId}${permanent ? '?permanent=true' : ''}`,
        undefined,
        safeToken ? { 'X-Safe-Token': safeToken } : undefined
      ).then((r) => {
        if (r.safeMemories) onSafeMemories?.(r.safeMemories);
        return r.bundle;
      }),
    fetchOriginalBlob: async (photoId: string, version?: number, safeToken?: string) => {
      const qs = version != null ? `?v=${encodeURIComponent(String(version))}` : '';
      const res = await authorizedRaw(
        'GET',
        `/api/dates/photos/${photoId}/original${qs}`,
        undefined,
        safeToken ? { 'X-Safe-Token': safeToken } : undefined,
        'no-store'
      );
      if (!res.ok) throw new ApiError('Could not load original photo.', res.status);
      return res.blob();
    },
    safeStatus: () => request<{ configured: boolean }>('GET', '/api/dates/safe/status'),
    safeSetup: (password: string) =>
      request<{ ok: boolean; safeToken: string }>('POST', '/api/dates/safe/setup', { password }),
    safeUnlock: (password: string) =>
      request<{ safeToken: string; photos: SafePhotoDoc[]; memories: DateMemoryDoc[] }>('POST', '/api/dates/safe/unlock', {
        password,
      }),
    safePhotos: (safeToken: string) =>
      request<{ photos: SafePhotoDoc[]; memories: DateMemoryDoc[] }>('GET', '/api/dates/safe/photos', undefined, {
        'X-Safe-Token': safeToken,
      }),
    safeChangePassword: (loginPassword: string, newSafePassword: string) =>
      request<{ ok: boolean }>('POST', '/api/dates/safe/change-password', {
        loginPassword,
        newSafePassword,
      }),
    movePhotoSafe: (photoId: string, inSafe: boolean, safeToken?: string) =>
      request<{ bundle: DatesBundle; safePhotos?: SafePhotoDoc[]; safeMemories?: DateMemoryDoc[] }>(
        'POST',
        `/api/dates/photos/${photoId}/safe`,
        { inSafe },
        safeToken ? { 'X-Safe-Token': safeToken } : undefined
      ),
    uploadPhotoToDriveDetailed: async (
      file: File,
      target: { targetType: 'memory' | 'idea'; targetId: string; inSafe?: boolean },
      onProgress?: (pct: number) => void,
      signal?: AbortSignal,
      safeToken?: string
    ): Promise<{ uploadedPhotoId: string | null; bundle: DatesBundle; safeMemories?: DateMemoryDoc[] }> => {
      if (signal?.aborted) throw new Error('Upload cancelled.');
      onProgress?.(5);
      const safeRaster = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'image/gif']);
      if (file.type && file.type.startsWith('image/') && !safeRaster.has(file.type.toLowerCase())) {
        throw new Error(`Unsupported image format (${file.type}). Use JPEG, PNG, WebP, or HEIC.`);
      }
      const mimeType = file.type && file.type.startsWith('image/') ? file.type : 'image/jpeg';
      const { thumbnailData, width, height } = await buildClientThumbnail(file);
      if (signal?.aborted) throw new Error('Upload cancelled.');
      const { uploadUrl } = await api.dates.initPhotoUpload(
        {
          targetType: target.targetType,
          targetId: target.targetId,
          fileName: file.name || `photo-${Date.now()}.jpg`,
          mimeType,
          inSafe: target.inSafe,
        },
        safeToken
      );
      if (signal?.aborted) throw new Error('Upload cancelled.');
      onProgress?.(15);
      const uploaded = await new Promise<{ id: string; size?: string; mimeType?: string }>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.timeout = 120_000;
        const onAbortSignal = () => xhr.abort();
        signal?.addEventListener('abort', onAbortSignal, { once: true });
        const cleanup = () => signal?.removeEventListener('abort', onAbortSignal);
        if (signal?.aborted) {
          cleanup();
          reject(new Error('Upload cancelled.'));
          return;
        }
        xhr.open('PUT', uploadUrl);
        xhr.setRequestHeader('Content-Type', mimeType);
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && ev.total > 0) {
            onProgress?.(Math.min(92, Math.round(15 + (ev.loaded / ev.total) * 77)));
          }
        };
        xhr.onload = () => {
          cleanup();
          if (xhr.status >= 200 && xhr.status < 300) {
            try {
              const json = JSON.parse(xhr.responseText || '{}');
              if (!json.id) {
                reject(new Error('Google Drive did not return a file ID.'));
                return;
              }
              resolve(json);
            } catch {
              reject(new Error('Invalid response from Google Drive upload.'));
            }
          } else {
            reject(new Error(`Google Drive upload failed (${xhr.status}).`));
          }
        };
        xhr.onerror = () => {
          cleanup();
          reject(new Error('Network error while uploading to Google Drive.'));
        };
        xhr.ontimeout = () => {
          cleanup();
          reject(new Error('Google Drive upload timed out. Please retry.'));
        };
        xhr.onabort = () => {
          cleanup();
          reject(new Error('Upload cancelled.'));
        };
        xhr.send(file);
      });
      if (signal?.aborted) throw new Error('Upload cancelled.');
      onProgress?.(95);
      const result = await api.dates.completePhotoUpload(
        {
          targetType: target.targetType,
          targetId: target.targetId,
          driveFileId: uploaded.id,
          fileName: file.name || `photo-${Date.now()}.jpg`,
          mimeType: mimeType || uploaded.mimeType || 'image/jpeg',
          byteSize: file.size || Number(uploaded.size || 0),
          width,
          height,
          thumbnailData,
          inSafe: target.inSafe,
        },
        safeToken
      );
      onProgress?.(100);
      return result;
    },
    replacePhotoInDrive: async (
      blob: Blob,
      target: { targetType: 'memory' | 'idea'; targetId: string },
      meta: { mimeType: string; width: number; height: number; thumbnailData: string | null },
      onProgress?: (pct: number) => void,
      signal?: AbortSignal,
      safeToken?: string,
      onSafeMemories?: (memories: DateMemoryDoc[]) => void
    ): Promise<DatesBundle> => {
      if (signal?.aborted) throw new Error('Photo update cancelled.');
      onProgress?.(10);
      const { uploadUrl, driveFileId } = await api.dates.initPhotoReplace(
        {
          targetType: target.targetType,
          targetId: target.targetId,
          mimeType: meta.mimeType,
        },
        safeToken
      );
      if (signal?.aborted) throw new Error('Photo update cancelled.');
      onProgress?.(20);
      const updated = await new Promise<{ id?: string; size?: string; mimeType?: string }>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.timeout = 120_000;
        const onAbortSignal = () => xhr.abort();
        signal?.addEventListener('abort', onAbortSignal, { once: true });
        const cleanup = () => signal?.removeEventListener('abort', onAbortSignal);
        if (signal?.aborted) {
          cleanup();
          reject(new Error('Photo update cancelled.'));
          return;
        }
        xhr.open('PUT', uploadUrl);
        xhr.setRequestHeader('Content-Type', meta.mimeType);
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && ev.total > 0) {
            onProgress?.(Math.min(92, Math.round(20 + (ev.loaded / ev.total) * 72)));
          }
        };
        xhr.onload = () => {
          cleanup();
          if (xhr.status >= 200 && xhr.status < 300) {
            try {
              resolve(JSON.parse(xhr.responseText || '{}'));
            } catch {
              resolve({});
            }
          } else {
            reject(new Error(`Google Drive update failed (${xhr.status}).`));
          }
        };
        xhr.onerror = () => {
          cleanup();
          reject(new Error('Network error while updating photo in Google Drive.'));
        };
        xhr.ontimeout = () => {
          cleanup();
          reject(new Error('Google Drive update timed out. Please retry.'));
        };
        xhr.onabort = () => {
          cleanup();
          reject(new Error('Photo update cancelled.'));
        };
        xhr.send(blob);
      });
      if (signal?.aborted) throw new Error('Photo update cancelled.');
      onProgress?.(95);
      const bundle = await api.dates.completePhotoReplace(
        {
          targetType: target.targetType,
          targetId: target.targetId,
          driveFileId: updated.id || driveFileId,
          mimeType: meta.mimeType || updated.mimeType || 'image/jpeg',
          byteSize: blob.size || Number(updated.size || 0),
          width: meta.width,
          height: meta.height,
          thumbnailData: meta.thumbnailData,
        },
        safeToken,
        onSafeMemories
      );
      onProgress?.(100);
      return bundle;
    },
    createUpcoming: (d: {
      title: string;
      plannedDate: string;
      plannedTime?: string | null;
      venue?: string;
      description?: string;
      status?: UpcomingDateStatus;
      remindDayBefore?: boolean;
      remindSameDay?: boolean;
      isSurprise?: boolean;
      checklist?: DateChecklistItem[];
      customFields?: DateCustomField[];
    }) => request<{ bundle: DatesBundle }>('POST', '/api/dates/upcoming', d).then((r) => r.bundle),
    updateUpcoming: (
      id: string,
      d: Partial<
        Pick<
          UpcomingDateDoc,
          | 'title'
          | 'plannedDate'
          | 'plannedTime'
          | 'venue'
          | 'description'
          | 'status'
          | 'remindDayBefore'
          | 'remindSameDay'
          | 'isSurprise'
          | 'checklist'
          | 'customFields'
        >
      >
    ) => request<{ bundle: DatesBundle }>('PATCH', `/api/dates/upcoming/${id}`, d).then((r) => r.bundle),
    requestDateFit: (upcomingId: string, note?: string) =>
      request<{ bundle: DatesBundle }>('POST', `/api/dates/upcoming/${upcomingId}/request-fit`, { note }).then(
        (r) => r.bundle
      ),
    linkDateOutfit: (upcomingId: string, outfitId: string | null, forUserId?: string) =>
      request<{ bundle: DatesBundle }>('PUT', `/api/dates/upcoming/${upcomingId}/outfit`, {
        outfitId,
        forUserId,
      }).then((r) => r.bundle),
    linkMemoryOutfit: (
      memoryId: string,
      d: { outfitId: string | null; forUserId?: string; mode?: 'replace' | 'add' | 'remove'; replaceOutfitId?: string },
      safeToken?: string,
      onSafeMemories?: (memories: DateMemoryDoc[]) => void
    ) =>
      request<{ bundle: DatesBundle; safeMemories?: DateMemoryDoc[] }>(
        'PATCH',
        `/api/dates/memories/${memoryId}/outfit`,
        d,
        safeToken ? { 'X-Safe-Token': safeToken } : undefined
      ).then((r) => {
        if (r.safeMemories) onSafeMemories?.(r.safeMemories);
        return r.bundle;
      }),
    openEntryChat: (entryType: 'upcoming' | 'memory' | 'idea', id: string) =>
      request<{ threadId: string }>('POST', `/api/dates/chat/${entryType}/${id}`, {}),
    deleteUpcoming: (id: string) =>
      request<{ bundle: DatesBundle }>('DELETE', `/api/dates/upcoming/${id}`).then((r) => r.bundle),
    setChecklistItemReminder: (
      upcomingId: string,
      itemId: string,
      d: { remindAt: string; timezone?: string; notifyScope?: 'self' | 'both' }
    ) =>
      request<{ bundle: DatesBundle }>(
        'PUT',
        `/api/dates/upcoming/${upcomingId}/checklist/${encodeURIComponent(itemId)}/reminder`,
        d
      ).then((r) => r.bundle),
    deleteChecklistItemReminder: (upcomingId: string, itemId: string) =>
      request<{ bundle: DatesBundle }>(
        'DELETE',
        `/api/dates/upcoming/${upcomingId}/checklist/${encodeURIComponent(itemId)}/reminder`
      ).then((r) => r.bundle),
    upcomingToMemory: (id: string) =>
      request<{ memoryId: string; bundle: DatesBundle }>('POST', `/api/dates/upcoming/${id}/to-memory`, {}),
    createIdea: (d: Partial<Pick<DateIdeaDoc, 'title' | 'description' | 'estimatedBudget' | 'notes' | 'vibeTags' | 'customFields'>> & { title: string }) =>
      request<{ id: string; bundle: DatesBundle }>('POST', '/api/dates/ideas', d),
    updateIdea: (
      id: string,
      d: Partial<Pick<DateIdeaDoc, 'title' | 'description' | 'estimatedBudget' | 'notes' | 'vibeTags' | 'customFields'>>
    ) => request<{ bundle: DatesBundle }>('PATCH', `/api/dates/ideas/${id}`, d).then((r) => r.bundle),
    deleteIdea: (id: string, permanent = false) =>
      request<{ bundle: DatesBundle }>(
        'DELETE',
        `/api/dates/ideas/${id}${permanent ? '?permanent=true' : ''}`
      ).then((r) => r.bundle),
    sendIdeaRequest: (
      ideaId: string,
      d: { proposedDate: string; proposedTime?: string | null; message?: string }
    ) => request<{ bundle: DatesBundle }>('POST', `/api/dates/ideas/${ideaId}/request`, d).then((r) => r.bundle),
    respondToRequest: (
      requestId: string,
      d: { action: DateRequestAction; proposedDate?: string; proposedTime?: string | null; note?: string }
    ) => request<{ bundle: DatesBundle }>('POST', `/api/dates/requests/${requestId}/respond`, d).then((r) => r.bundle),
    openRequestChat: (requestId: string) =>
      request<{ threadId: string }>('POST', `/api/dates/requests/${requestId}/chat`, {}),
  },

  questions: {
    collections: () =>
      request<{
        bankVersion: number;
        intimacyLevels: Array<{ level: IntimacyLevel; label: string; tagline: string; sortOrder: number }>;
        collections: Array<
          QuestionCollectionMeta & {
            totalQuestions: number;
            subcategories: Array<QuestionSubcategoryMeta & { questionCount: number }>;
          }
        >;
      }>('GET', '/api/questions/collections'),
    explore: (params?: {
      collection?: string;
      subcategory?: string;
      intimacyLevel?: IntimacyLevel;
      questionType?: QuestionType;
      search?: string;
    }) => {
      const qs = new URLSearchParams();
      if (params?.collection) qs.set('collection', params.collection);
      if (params?.subcategory) qs.set('subcategory', params.subcategory);
      if (params?.intimacyLevel) qs.set('intimacyLevel', params.intimacyLevel);
      if (params?.questionType) qs.set('questionType', params.questionType);
      if (params?.search) qs.set('search', params.search);
      const q = qs.toString();
      return request<{ questions: QuestionCatalogItem[] }>('GET', `/api/questions/explore${q ? `?${q}` : ''}`);
    },
    startExplore: (questionId: string) =>
      request<{ session: QuestionSessionDoc }>('POST', '/api/questions/explore/start', { questionId }),
    startChallenge: (questionId: string) =>
      request<{ session: QuestionSessionDoc }>('POST', '/api/questions/challenge/start', { questionId }),
    overview: () => request<{ overview: QuestionsOverviewDoc }>('GET', '/api/questions/overview'),
    getSession: (sessionId: string) =>
      request<{ session: QuestionSessionDoc }>('GET', `/api/questions/sessions/${sessionId}`),
    submitAnswer: (
      sessionId: string,
      d: {
        answerText?: string;
        selectedPartnerId?: string | null;
        driveFileId?: string | null;
        fileName?: string;
        mimeType?: string;
        byteSize?: number;
        width?: number | null;
        height?: number | null;
        thumbnailData?: string | null;
      }
    ) => request<{ session: QuestionSessionDoc }>('POST', `/api/questions/sessions/${sessionId}/answer`, d),
    editAnswer: (
      sessionId: string,
      d: {
        answerText?: string;
        selectedPartnerId?: string | null;
        driveFileId?: string | null;
        fileName?: string;
        mimeType?: string;
        byteSize?: number;
        width?: number | null;
        height?: number | null;
        thumbnailData?: string | null;
      }
    ) => request<{ session: QuestionSessionDoc }>('PATCH', `/api/questions/sessions/${sessionId}/answer`, d),
    uploadPhoto: async (
      file: File,
      sessionId: string,
      onProgress?: (pct: number) => void,
      signal?: AbortSignal
    ): Promise<{
      driveFileId: string;
      fileName: string;
      mimeType: string;
      byteSize: number;
      width: number | null;
      height: number | null;
      thumbnailData: string | null;
    }> => {
      if (signal?.aborted) throw new Error('Upload cancelled.');
      onProgress?.(5);
      const safeRaster = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'image/gif']);
      if (file.type && file.type.startsWith('image/') && !safeRaster.has(file.type.toLowerCase())) {
        throw new Error(`Unsupported image format (${file.type}). Use JPEG, PNG, WebP, or HEIC.`);
      }
      const mimeType = file.type && file.type.startsWith('image/') ? file.type : 'image/jpeg';
      const { thumbnailData, width, height } = await buildClientThumbnail(file);
      if (signal?.aborted) throw new Error('Upload cancelled.');
      const { uploadUrl } = await request<{ uploadUrl: string; folderId: string }>(
        'POST',
        '/api/questions/photos/upload-init',
        { sessionId, fileName: file.name || `question-${Date.now()}.jpg`, mimeType }
      );
      if (signal?.aborted) throw new Error('Upload cancelled.');
      onProgress?.(18);
      const uploaded = await new Promise<{ id: string; size?: string; mimeType?: string }>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.timeout = 120_000;
        const onAbortSignal = () => xhr.abort();
        signal?.addEventListener('abort', onAbortSignal, { once: true });
        const cleanup = () => signal?.removeEventListener('abort', onAbortSignal);
        if (signal?.aborted) {
          cleanup();
          reject(new Error('Upload cancelled.'));
          return;
        }
        xhr.open('PUT', uploadUrl);
        xhr.setRequestHeader('Content-Type', mimeType);
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && ev.total > 0) {
            onProgress?.(Math.min(92, Math.round(18 + (ev.loaded / ev.total) * 74)));
          }
        };
        xhr.onload = () => {
          cleanup();
          if (xhr.status >= 200 && xhr.status < 300) {
            try {
              const json = JSON.parse(xhr.responseText || '{}');
              if (!json.id) {
                reject(new Error('Google Drive did not return a file ID.'));
                return;
              }
              resolve(json);
            } catch {
              reject(new Error('Invalid response from Google Drive upload.'));
            }
          } else {
            reject(new Error(`Google Drive upload failed (${xhr.status}).`));
          }
        };
        xhr.onerror = () => {
          cleanup();
          reject(new Error('Network error while uploading to Google Drive.'));
        };
        xhr.ontimeout = () => {
          cleanup();
          reject(new Error('Google Drive upload timed out. Please retry.'));
        };
        xhr.onabort = () => {
          cleanup();
          reject(new Error('Upload cancelled.'));
        };
        xhr.send(file);
      });
      if (signal?.aborted) throw new Error('Upload cancelled.');
      onProgress?.(96);
      const verified = await request<{
        photo: {
          driveFileId: string;
          fileName: string;
          mimeType: string;
          byteSize: number;
          width: number | null;
          height: number | null;
          thumbnailData: string | null;
        };
      }>('POST', '/api/questions/photos/upload-complete', {
        sessionId,
        driveFileId: uploaded.id,
        fileName: file.name || `question-${Date.now()}.jpg`,
        mimeType: mimeType || uploaded.mimeType || 'image/jpeg',
        byteSize: file.size || Number(uploaded.size || 0),
        width,
        height,
        thumbnailData,
      });
      onProgress?.(100);
      return verified.photo;
    },
    fetchOriginalBlob: async (answerId: string) => {
      const res = await authorizedRaw('GET', `/api/questions/photos/${answerId}/original`, undefined, undefined, 'no-store');
      if (!res.ok) throw new ApiError('Could not load question photo.', res.status);
      return res.blob();
    },
    history: (params?: {
      collection?: string;
      questionType?: QuestionType;
      search?: string;
      fromDate?: string;
      toDate?: string;
      limit?: number;
      offset?: number;
    }) => {
      const qs = new URLSearchParams();
      if (params?.collection) qs.set('collection', params.collection);
      if (params?.questionType) qs.set('questionType', params.questionType);
      if (params?.search) qs.set('search', params.search);
      if (params?.fromDate) qs.set('fromDate', params.fromDate);
      if (params?.toDate) qs.set('toDate', params.toDate);
      if (params?.limit != null) qs.set('limit', String(params.limit));
      if (params?.offset != null) qs.set('offset', String(params.offset));
      const q = qs.toString();
      return request<{ sessions: QuestionSessionDoc[]; total: number; hasMore: boolean }>(
        'GET',
        `/api/questions/history${q ? `?${q}` : ''}`
      );
    },
    streak: () => request<{ streak: QuestionStreakDoc }>('GET', '/api/questions/streak'),
  },
};

async function buildClientThumbnail(
  file: File
): Promise<{ thumbnailData: string | null; width: number | null; height: number | null }> {
  try {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = objectUrl;
      });
      const width = img.naturalWidth || null;
      const height = img.naturalHeight || null;
      if (!width || !height) return { thumbnailData: null, width: null, height: null };
      const maxDim = 400;
      const scale = Math.min(1, maxDim / Math.max(width, height));
      const w = Math.max(1, Math.round(width * scale));
      const h = Math.max(1, Math.round(height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return { thumbnailData: null, width, height };
      ctx.drawImage(img, 0, 0, w, h);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.74);
      return { thumbnailData: dataUrl, width, height };
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return { thumbnailData: null, width: null, height: null };
  }
}

export type { CareUnit };
