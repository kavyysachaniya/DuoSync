// DuoSync front-end API client.
// The short-lived access token lives only in memory. The long-lived refresh token is an HttpOnly cookie that
// scripts cannot read, so nothing that authenticates the user is ever written to localStorage.

import type {
  ApiNotification,
  SuggestionIntent,
  SuggestionResponse,
  CareProduct,
  CareUnit,
  Me,
  OutfitDoc,
  SyncSnapshot,
  WardrobeItemDoc,
  HealthLogDoc,
} from '../types';

let accessToken: string | null = null;
let refreshInFlight: Promise<boolean> | null = null;
const listeners = new Set<() => void>();

/** Notified when the session can no longer be refreshed (revoked / expired), so the UI can sign out cleanly. */
export function onSessionEnded(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export class ApiError extends Error {
  constructor(message: string, public status: number, public code?: string) {
    super(message);
  }
}

async function raw(method: string, url: string, body?: unknown, token?: string | null): Promise<Response> {
  const headers: Record<string, string> = { 'X-DuoSync-Client': 'web' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(url, { method, headers, credentials: 'same-origin', body: body === undefined ? undefined : JSON.stringify(body) });
}

async function parse<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON */
  }
  if (!res.ok) {
    throw new ApiError(data?.error || `Request failed (${res.status})`, res.status, data?.code);
  }
  return data as T;
}

/** Exchanges the refresh cookie for a new access token. Concurrent callers share one request. */
async function refreshSession(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = (async () => {
      try {
        const res = await raw('POST', '/api/auth/refresh', {});
        if (!res.ok) return false;
        const data = (await res.json()) as { accessToken: string };
        accessToken = data.accessToken;
        return true;
      } catch {
        return false;
      } finally {
        setTimeout(() => (refreshInFlight = null), 0);
      }
    })();
  }
  return refreshInFlight;
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  if (!accessToken) await refreshSession();
  let res = await raw(method, url, body, accessToken);
  if (res.status === 401) {
    const code = (await res.clone().json().catch(() => null))?.code;
    // A wrong password typed into a confirmation field says nothing about the session: show it, stay signed in.
    if (code === 'invalid_credentials') return parse<T>(res);
    if (code !== 'email_not_verified' && (await refreshSession())) {
      res = await raw(method, url, body, accessToken);
    }
    if (res.status === 401) {
      accessToken = null;
      listeners.forEach((fn) => fn());
    }
  }
  return parse<T>(res);
}

async function publicRequest<T>(url: string, body: unknown): Promise<T> {
  return parse<T>(await raw('POST', url, body));
}

export interface SessionResponse {
  accessToken: string;
  expiresIn: number;
  me: Me;
}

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
      return res;
    },
    /** Silent session restore from the HttpOnly cookie. Returns null when signed out. */
    restore: async (): Promise<Me | null> => {
      const res = await raw('POST', '/api/auth/refresh', {});
      if (!res.ok) return null;
      const data = (await res.json()) as SessionResponse;
      accessToken = data.accessToken;
      return data.me;
    },
    me: () => request<{ me: Me }>('GET', '/api/auth/me').then((r) => r.me),
    /** Resolves false if the server did not end the session; rejects if it could not be reached. */
    logout: async () => {
      try {
        return (await raw('POST', '/api/auth/logout', {}, accessToken)).ok;
      } finally {
        accessToken = null;
      }
    },
    logoutAll: async () => {
      await request('POST', '/api/auth/logout-all', {});
      accessToken = null;
    },
    forgotPassword: (email: string) => publicRequest<{ ok: true; message: string }>('/api/auth/forgot-password', { email }),
    resetPassword: (token: string, password: string) => publicRequest<{ ok: true }>('/api/auth/reset-password', { token, password }),
    changePassword: async (currentPassword: string, newPassword: string) => {
      const res = await request<SessionResponse>('POST', '/api/auth/change-password', { currentPassword, newPassword });
      accessToken = res.accessToken;
      return res;
    },
    reauth: (password: string) => request<{ ok: true }>('POST', '/api/auth/reauth', { password }),
    deleteAccount: async () => {
      await request('DELETE', '/api/auth/account', { confirm: 'DELETE MY ACCOUNT' });
      accessToken = null;
    },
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
    toggleRoutine: (d: { productId: string; date: string; completed: boolean }) => request('PUT', '/api/data/routine-completion', d),
    saveWardrobeItem: (d: Record<string, unknown>, id?: string) =>
      (id ? request<{ item: WardrobeItemDoc }>('PUT', `/api/data/wardrobe-items/${id}`, d) : request<{ item: WardrobeItemDoc }>('POST', '/api/data/wardrobe-items', d)).then((r) => r.item),
    deleteWardrobeItem: (id: string) => request('DELETE', `/api/data/wardrobe-items/${id}`),
    saveOutfit: (d: Record<string, unknown>, id?: string) =>
      (id ? request<{ outfit: OutfitDoc }>('PUT', `/api/data/outfits/${id}`, d) : request<{ outfit: OutfitDoc }>('POST', '/api/data/outfits', d)).then((r) => r.outfit),
    deleteOutfit: (id: string) => request('DELETE', `/api/data/outfits/${id}`),
  },

  notifications: {
    list: () => request<{ unreadCount: number; notifications: ApiNotification[] }>('GET', '/api/notifications'),
    markRead: (id: string) => request('POST', `/api/notifications/${id}/read`, {}),
    markAllRead: () => request('POST', '/api/notifications/read-all', {}),
    remove: (id: string) => request('DELETE', `/api/notifications/${id}`),
    previewMessage: (occasion: string) =>
      request<{ templateId: string; message: string }>('POST', '/api/notifications/outfit-suggestions/preview-message', { occasion }),
    suggestOutfit: (d: { intent: SuggestionIntent; outfitId: string; occasion?: string; message?: string; templateId?: string }) =>
      request<{ id: string; duplicate: boolean; message: string }>('POST', '/api/notifications/outfit-suggestions', d),
    respond: (suggestionId: string, response: SuggestionResponse, remindAt?: Date) =>
      request<{ ok: true; duplicate: boolean }>('POST', `/api/notifications/outfit-suggestions/${suggestionId}/respond`, {
        response,
        ...(remindAt ? { remindAt: remindAt.toISOString() } : {}),
      }),
    saveSuggestion: (suggestionId: string) =>
      request<{ savedOutfitId: string; already: boolean }>('POST', `/api/notifications/outfit-suggestions/${suggestionId}/save`, {}),
  },

  media: {
    upload: (kind: 'profile' | 'wardrobe' | 'outfit' | 'skincare', data: string) =>
      request<{ media: { id: string; url: string } }>('POST', '/api/media', { kind, data }).then((r) => r.media),
    setAvatar: (mediaId: string | null) => request<{ avatarUrl: string | null }>('PUT', '/api/media/avatar', { mediaId }),
    remove: (id: string) => request('DELETE', `/api/media/${id}`),
  },
};

export type { CareUnit };
