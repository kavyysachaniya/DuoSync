import React, { Suspense, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { motion, MotionConfig } from 'motion/react';
import { AlertCircle, Bell, RotateCcw } from 'lucide-react';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { lazyWithRetry } from './utils/lazyWithRetry';
import {
  CareSegment,
  DEFAULT_BODYCARE_CATEGORIES,
  DEFAULT_HAIRCARE_CATEGORIES,
  DEFAULT_SKINCARE_CATEGORIES,
  DEFAULT_WARDROBE_CATEGORIES,
  Me,
  OutfitInput,
  PartnerFitInput,
  ProfileSlot,
  SuggestionIntent,
  TopNavSection,
  WardrobeColorOption,
  WardrobeItemInput,
  dashboardLabel,
} from './types';
import { api, onSessionEnded } from './services/apiClient';
import { categoryError, normalizeCategory } from '../shared/careProduct';
import { useWorkspace } from './state/useWorkspace';
import { useDates } from './state/useDates';
import { DatesUploadProvider } from './state/datesUploadQueue';
import { FloatingUploadIndicator } from './components/dates/FloatingUploadIndicator';
import { spring } from './design/motion';
import { setJoinIntent } from './utils/joinIntent';
import { UserAvatar } from './components/UserAvatar';
import { POLICIES, POLICIES_UPDATED } from './content/policies';
import { InstallPrompt } from './components/InstallPrompt';
import { useAccent } from './design/accent';
import { useReduced, useToday } from './design/hooks';
import { disablePush, syncPush } from './services/push';
import {
  DatesNavIcon,
  FitsNavIcon,
  HealthNavIcon,
  SkinNavIcon,
  UsNavIcon,
} from './components/SkinIcons';
import { ToastProvider, useToast } from './components/ui';

const HealthDashboard = lazyWithRetry(() => import('./components/HealthDashboard').then((m) => ({ default: React.memo(m.HealthDashboard) })));
const SkinDashboard = lazyWithRetry(() => import('./components/SkinDashboard').then((m) => ({ default: React.memo(m.SkinDashboard) })));
const WardrobeDashboard = lazyWithRetry(() => import('./components/WardrobeDashboard').then((m) => ({ default: React.memo(m.WardrobeDashboard) })));
const DatesDashboard = lazyWithRetry(() => import('./components/dates/DatesDashboard').then((m) => ({ default: React.memo(m.DatesDashboard) })));
const QuestionsDashboard = lazyWithRetry(() => import('./components/questions/QuestionsDashboard').then((m) => ({ default: React.memo(m.QuestionsDashboard) })));
const DatesSafeModal = lazyWithRetry(() => import('./components/dates/DatesSafeModal').then((m) => ({ default: m.DatesSafeModal })));
const AccountModal = lazyWithRetry(() => import('./components/AccountModal').then((m) => ({ default: m.AccountModal })));
const OnboardingFlow = lazyWithRetry(() => import('./components/OnboardingFlow').then((m) => ({ default: m.OnboardingFlow })));
const LandingPage = lazyWithRetry(() => import('./components/landing/LandingPage').then((m) => ({ default: m.LandingPage })));
const VerifyEmailScreen = lazyWithRetry(() => import('./components/EmailLinkScreens').then((m) => ({ default: m.VerifyEmailScreen })));
const ResetPasswordScreen = lazyWithRetry(() => import('./components/EmailLinkScreens').then((m) => ({ default: m.ResetPasswordScreen })));
const NotificationInbox = lazyWithRetry(() => import('./components/NotificationInbox').then((m) => ({ default: m.NotificationInbox })));
const SuggestOutfitSheet = lazyWithRetry(() => import('./components/SuggestOutfitSheet').then((m) => ({ default: m.SuggestOutfitSheet })));

const DashboardFallback: React.FC<{ section?: TopNavSection }> = ({ section = 'health' }) => (
  <div className="min-h-[65dvh] space-y-4 animate-pulse" aria-busy="true" aria-label="Loading view">
    <div className="flex items-center justify-between gap-3">
      <div className="h-9 w-40 rounded-2xl bg-white/[0.05]" />
      <div className="h-9 w-28 rounded-full bg-white/[0.04]" />
    </div>
    {section === 'health' ? (
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {[0, 1, 2, 3].map((k) => (
          <div key={k} className="h-44 rounded-3xl bg-[#0A0A0F] border border-white/[0.06]" />
        ))}
      </div>
    ) : (
      <>
        <div className="h-14 rounded-2xl bg-[#0A0A0F] border border-white/[0.06]" />
        <div className="flex gap-2 overflow-hidden">
          {[0, 1, 2, 3].map((k) => (
            <div key={k} className="h-8 w-20 rounded-full bg-white/[0.04] shrink-0" />
          ))}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {[0, 1, 2, 3].map((k) => (
            <div key={k} className="rounded-[22px] bg-[#0A0A0F] border border-white/[0.06] p-2 space-y-2.5">
              <div className="aspect-[3/4] rounded-[13px] bg-white/[0.04]" />
              <div className="px-1 space-y-1.5 pb-1">
                <div className="h-3 w-16 rounded bg-white/[0.05]" />
                <div className="h-4 w-28 rounded bg-white/[0.06]" />
              </div>
            </div>
          ))}
        </div>
      </>
    )}
  </div>
);

// Display preferences only. Nothing here authenticates anyone: the session is an HttpOnly cookie plus an
// in-memory token, and private data is never cached in localStorage.
const UI_PREF_KEYS = new Set([
  'duosync_active_section',
  'duosync_skin_active_segment',
  'duosync_skin_selected_subcategory',
  'duosync_skin_sort',
  'duosync_wardrobe_active_tab',
  'duosync_wardrobe_selected_category',
  'duosync_wardrobe_closet_sort',
  'duosync_wardrobe_fits_sort',
  'duosync_dates_active_tab',
  'duosync_font_preference',
]);
const LAST_USER_KEY = 'duosync_last_user';

function clearPrivateBrowserState(keepUserId?: string) {
  try {
    const remove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith('duosync_') || UI_PREF_KEYS.has(key)) continue;
      if (keepUserId && key.endsWith(`_${keepUserId}`)) continue;
      remove.push(key);
    }
    remove.forEach((k) => localStorage.removeItem(k));
    sessionStorage.clear();
  } catch {
    /* storage unavailable */
  }
}

const BootScreen = () => (
  <div className="min-h-screen bg-black flex items-center justify-center p-6 select-none">
    <div className="text-center space-y-3">
      <div className="w-10 h-10 rounded-2xl bg-[#0A0A0F] border border-white/10 flex items-center justify-center mx-auto">
        <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
      </div>
      <p className="text-[11px] font-mono tracking-wider text-zinc-500 uppercase">DuoSync</p>
    </div>
  </div>
);

/** Something needed from the server could not be loaded: say so and offer to try again. */
const ConnectionCard: React.FC<{ title: string; message: string; onRetry: () => void; alternative?: { label: string; onClick: () => void } }> = ({ title, message, onRetry, alternative }) => (
  <div className="min-h-screen bg-black text-zinc-100 flex items-center justify-center p-4 sm:p-6 select-none">
    <div role="alert" className="w-full max-w-sm rounded-[28px] bg-[#0A0A0F] border border-white/[0.08] p-4 sm:p-5 text-center space-y-3.5 shadow-2xl">
      <div className="w-10 h-10 rounded-[14px] bg-white/5 border border-white/10 flex items-center justify-center mx-auto">
        <AlertCircle className="w-5 h-5 text-amber-400" />
      </div>
      <div className="space-y-1">
        <h3 className="text-sm font-semibold text-white">{title}</h3>
        <p className="text-xs text-zinc-400 leading-relaxed">{message}</p>
      </div>
      <button
        type="button"
        onClick={onRetry}
        className="w-full min-h-[44px] rounded-[11px] bg-black hover:bg-white/5 border border-white/10 text-xs font-medium text-zinc-300 hover:text-white flex items-center justify-center gap-1.5 transition-colors"
      >
        <RotateCcw className="w-3.5 h-3.5" />
        <span>Retry Connection</span>
      </button>
      {alternative && (
        <button type="button" onClick={alternative.onClick} className="min-h-[44px] w-full text-xs font-medium text-zinc-500 hover:text-white">
          {alternative.label}
        </button>
      )}
    </div>
  </div>
);

export default function App() {
  return (
    <AppErrorBoundary>
      <MotionConfig reducedMotion="user">
        <ToastProvider>
          <Root />
        </ToastProvider>
      </MotionConfig>
    </AppErrorBoundary>
  );
}

function Root() {
  const toast = useToast();
  const [boot, setBoot] = useState<'checking' | 'ready' | 'unreachable'>('checking');
  const [me, setMe] = useState<Me | null>(null);
  const [link, setLink] = useState<{ kind: 'verify' | 'reset'; token: string } | null>(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get('verify')) return { kind: 'verify', token: q.get('verify')! };
    if (q.get('reset')) return { kind: 'reset', token: q.get('reset')! };
    return null;
  });
  const [updateVersion, setUpdateVersion] = useState<string | null>(null);

  useEffect(() => {
    const onUpdateAvailable = (ev: Event) => {
      const detail = (ev as CustomEvent<{ version?: string } | undefined>).detail;
      const ver = detail?.version || 'new';
      try {
        if (sessionStorage.getItem('duosync_dismissed_ver') === ver) return;
      } catch {
        /* ignore */
      }
      setUpdateVersion(ver);
    };
    window.addEventListener('duosync:update-available', onUpdateAvailable);
    return () => window.removeEventListener('duosync:update-available', onUpdateAvailable);
  }, []);

  const adopt = useCallback((next: Me) => {
    try {
      const last = localStorage.getItem(LAST_USER_KEY);
      if (last && last !== next.user.id) clearPrivateBrowserState(next.user.id);
      localStorage.setItem(LAST_USER_KEY, next.user.id);
    } catch {
      /* ignore */
    }
    setMe(next);
  }, []);

  /**
   * New details for the account already on screen. A request that finishes after signing out (or after another account
   * has signed in) changes nothing.
   */
  const update = useCallback((next: Me) => {
    setMe((current) => (current && current.user.id === next.user.id ? next : current));
  }, []);

  const signedOut = useCallback(() => {
    clearPrivateBrowserState();
    try {
      localStorage.removeItem(LAST_USER_KEY);
    } catch {
      /* ignore */
    }
    setMe(null);
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  /** True while this browser has a signed-in account on screen or remembered. */
  const hadSession = useCallback(() => {
    try {
      return Boolean(localStorage.getItem(LAST_USER_KEY));
    } catch {
      return false;
    }
  }, []);

  // The session ended on the server: explain why the sign-in screen is back (once, however many requests noticed).
  const sessionLost = useCallback(() => {
    if (hadSession()) toast('Your session ended. Please sign in again.', 'error');
    signedOut();
  }, [hadSession, signedOut, toast]);

  const restore = useCallback(async () => {
    const result = await api.auth.restore();
    if (result.status === 'signed_in') adopt(result.me);
    else if (result.status === 'signed_out') {
      if (hadSession()) sessionLost();
    } else if (hadSession()) {
      // Signed in as far as we know, but the server cannot be asked: keep the session and wait.
      setBoot('unreachable');
      return;
    }
    setBoot('ready');
  }, [adopt, hadSession, sessionLost]);

  // While unreachable, try again on reconnecting, on coming back to the app, and every few seconds.
  useEffect(() => {
    if (boot !== 'unreachable') return;
    const again = () => void restore();
    const onVisible = () => document.visibilityState === 'visible' && again();
    const timer = window.setInterval(again, 8000);
    window.addEventListener('online', again);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', again);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [boot, restore]);

  useEffect(() => {
    // Old builds kept a bearer token and cached account data in localStorage; remove them.
    try {
      ['duosync_auth_token', 'duosync_cached_auth_user', 'duosync_cached_user_doc', 'duosync_cached_workspace', 'duosync_active_slot'].forEach((k) =>
        localStorage.removeItem(k)
      );
    } catch {
      /* ignore */
    }
    if (link) {
      setBoot('ready');
      return;
    }
    void restore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => onSessionEnded(sessionLost), [sessionLost]);

  const toastError = useCallback((m: string) => toast(m, 'error'), [toast]);
  const toastInfo = useCallback((m: string) => toast(m, 'success'), [toast]);

  const clearLink = () => {
    window.history.replaceState({}, '', window.location.pathname);
    setLink(null);
  };

  if (typeof window !== 'undefined' && (window.location.pathname === '/privacy' || window.location.pathname === '/terms')) {
    const kind = window.location.pathname === '/terms' ? 'terms' : 'privacy';
    const policy = POLICIES[kind];
    return (
      <div className="min-h-screen bg-black text-zinc-100 px-5 py-10 sm:py-16">
        <div className="mx-auto max-w-2xl space-y-6">
          <div className="flex items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
            <div>
              <p className="text-[11px] font-mono uppercase tracking-wider text-zinc-500">DuoSync · Updated {POLICIES_UPDATED}</p>
              <h1 className="text-2xl font-bold font-display text-white mt-1">{policy.title}</h1>
            </div>
            <a
              href="/"
              className="px-4 h-9 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-semibold flex items-center justify-center shrink-0"
            >
              Back to DuoSync
            </a>
          </div>
          <div className="space-y-4">
            {policy.sections.map((s) => (
              <section key={s.heading} className="rounded-2xl bg-[#0A0A0F] border border-white/[0.08] p-4 space-y-1.5">
                <h2 className="text-sm font-semibold text-white">{s.heading}</h2>
                <p className="text-sm text-zinc-300 leading-relaxed">{s.body}</p>
              </section>
            ))}
          </div>
        </div>
      </div>
    );
  }
  if (link?.kind === 'verify') {
    return (
      <Suspense fallback={<BootScreen />}>
        <VerifyEmailScreen token={link.token} onDone={clearLink} />
      </Suspense>
    );
  }
  if (link?.kind === 'reset') {
    return (
      <Suspense fallback={<BootScreen />}>
        <ResetPasswordScreen token={link.token} onDone={clearLink} />
      </Suspense>
    );
  }
  if (boot === 'checking') return <BootScreen />;

  const screenView =
    boot === 'unreachable' ? (
      <ConnectionCard
        title="Can’t reach DuoSync"
        message="You are still signed in. This continues by itself as soon as the connection is back."
        onRetry={() => void restore()}
        alternative={{ label: 'Sign in again instead', onClick: () => setBoot('ready') }}
      />
    ) : !me ? (
      <Suspense fallback={<BootScreen />}>
        <LandingPage onAuthSuccess={adopt} />
      </Suspense>
    ) : me.onboardingStep !== 'done' || !me.workspace || !me.profile?.gender ? (
      <Suspense fallback={<BootScreen />}>
        <OnboardingFlow
          key={me.user.id}
          me={me}
          onMeChange={update}
          onSignOut={async () => {
            await api.auth.logout();
            void disablePush({ tellServer: false });
            signedOut();
          }}
        />
      </Suspense>
    ) : (
      <Shell key={me.user.id} me={me} setMe={update} onSignedOut={signedOut} toastError={toastError} toastInfo={toastInfo} />
    );

  return (
    <>
      {updateVersion && (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[95] flex items-center gap-2 rounded-full bg-[#12121A]/95 backdrop-blur-xl border border-white/15 px-3.5 py-1.5 shadow-2xl">
          <span className="text-[11px] font-medium text-zinc-200">Update available</span>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="h-6 px-2.5 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            aria-label="Dismiss update notice"
            onClick={() => {
              try {
                sessionStorage.setItem('duosync_dismissed_ver', updateVersion);
              } catch {
                /* ignore */
              }
              setUpdateVersion(null);
            }}
            className="text-zinc-400 hover:text-white text-xs px-1 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}
      {screenView}
      <InstallPrompt />
    </>
  );
}

interface ShellProps {
  me: Me;
  setMe: (me: Me) => void;
  onSignedOut: () => void;
  toastError: (msg: string) => void;
  toastInfo: (msg: string) => void;
}

function Shell({ me, setMe, onSignedOut, toastError, toastInfo }: ShellProps) {
  const todayDate = useToday();
  const ws = useWorkspace(me, setMe, toastError);
  const { snapshot, selfProfile, partnerProfile, actions } = ws;
  const workspace = me.workspace!;
  const meRef = useRef(me);
  meRef.current = me;
  // Must keep one identity: the inbox reloads whenever this changes, so a new function each render never settled.
  const handleUnreadChange = useCallback(
    (unreadNotifications: number) => {
      if (meRef.current.unreadNotifications !== unreadNotifications) setMe({ ...meRef.current, unreadNotifications });
    },
    [setMe]
  );
  // Keeps this browser's push registration and timezone current.
  useEffect(() => void syncPush(me.user.id), [me.user.id]);
  // Setup is finished, so any "I have a code" choice from the landing page has served its purpose.
  useEffect(() => setJoinIntent(false), []);

  // Navigation & active dashboard (starts from where you left it). Switching dashboards never changes who is signed in.
  const [activeSection, setActiveSection] = useState<TopNavSection>(() => {
    try {
      const saved = localStorage.getItem('duosync_active_section');
      if (saved === 'health' || saved === 'skin' || saved === 'wardrobe' || saved === 'dates' || saved === 'questions') return saved;
    } catch {
      /* ignore */
    }
    return 'health';
  });
  const viewKey = `duosync_view_${me.user.id}`;
  const [activeSlot, setActiveSlot] = useState<ProfileSlot>(() => {
    try {
      return me.partner && localStorage.getItem(viewKey) === 'partner' ? 'partner' : 'self';
    } catch {
      return 'self';
    }
  });
  const [isAccountModalOpen, setIsAccountModalOpen] = useState(false);
  const [accountMounted, setAccountMounted] = useState(false);
  const [datesSafeOpen, setDatesSafeOpen] = useState(false);
  const [datesSafeMounted, setDatesSafeMounted] = useState(false);
  const datesPressTimerRef = useRef<number | null>(null);
  const datesPressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const datesLongPressedRef = useRef(false);
  const [manualWizardOpen, setManualWizardOpen] = useState(false);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [inboxMounted, setInboxMounted] = useState(false);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [suggestMounted, setSuggestMounted] = useState(false);
  const [suggestOutfitId, setSuggestOutfitId] = useState<string | null>(null);
  const [suggestIntent, setSuggestIntent] = useState<SuggestionIntent>('suggest');
  /** Bumped to reopen the current screen: for "Open Fits", and to close its sheets when a notification is tapped. */
  const [fitsVisit, setFitsVisit] = useState(0);
  const [skinFocusProductId, setSkinFocusProductId] = useState<string | null>(null);
  const [openChecklistSignal, setOpenChecklistSignal] = useState(0);
  const [defaultChecklistSlot, setDefaultChecklistSlot] = useState<'day' | 'night' | undefined>(undefined);
  const [openCycleToken, setOpenCycleToken] = useState(0);
  const [inboxDeepLinkThreadId, setInboxDeepLinkThreadId] = useState<string | null>(null);
  const [inboxDeepLinkNotifId, setInboxDeepLinkNotifId] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string>(todayDate);
  const [datesSubTabNav, setDatesSubTabNav] = useState<{
    tab: 'memories' | 'upcoming' | 'ideas';
    upcomingId?: string | null;
    checkItemId?: string | null;
    token: number;
  } | null>(null);
  const [questionsNavRequest, setQuestionsNavRequest] = useState<{
    sessionId?: string | null;
    tab?: 'overview' | 'explore' | 'history';
    token: number;
  } | null>(null);
  const [pendingDateStyle, setPendingDateStyle] = useState<{
    upcomingId: string;
    title: string;
    forPartner: boolean;
    token: number;
  } | null>(null);
  // Someone looking at "today" keeps looking at today when the date changes; a chosen past day stays.
  const lastToday = useRef(todayDate);
  useEffect(() => {
    const previous = lastToday.current;
    if (previous === todayDate) return;
    lastToday.current = todayDate;
    setSelectedDate((chosen) => (chosen === previous ? todayDate : chosen));
  }, [todayDate]);

  useEffect(() => {
    try {
      localStorage.setItem('duosync_active_section', activeSection);
    } catch {
      /* ignore */
    }
  }, [activeSection]);

  useEffect(() => {
    try {
      localStorage.setItem(viewKey, activeSlot);
    } catch {
      /* ignore */
    }
  }, [activeSlot, viewKey]);

  useEffect(() => {
    if (!me.partner && activeSlot === 'partner') setActiveSlot('self');
  }, [me.partner, activeSlot]);

  // Track per-section scroll positions synchronously and keep visited sections warm in DOM
  const scrollBySectionRef = useRef<Record<TopNavSection, number>>({
    health: (() => {
      try {
        return Number(sessionStorage.getItem('duosync_scroll_health')) || 0;
      } catch {
        return 0;
      }
    })(),
    skin: (() => {
      try {
        return Number(sessionStorage.getItem('duosync_scroll_skin')) || 0;
      } catch {
        return 0;
      }
    })(),
    wardrobe: (() => {
      try {
        return Number(sessionStorage.getItem('duosync_scroll_wardrobe')) || 0;
      } catch {
        return 0;
      }
    })(),
    dates: (() => {
      try {
        return Number(sessionStorage.getItem('duosync_scroll_dates')) || 0;
      } catch {
        return 0;
      }
    })(),
    questions: (() => {
      try {
        return Number(sessionStorage.getItem('duosync_scroll_questions')) || 0;
      } catch {
        return 0;
      }
    })(),
  });
  const [visitedSections, setVisitedSections] = useState<Record<TopNavSection, boolean>>(() => ({
    health: activeSection === 'health',
    skin: activeSection === 'skin',
    wardrobe: activeSection === 'wardrobe',
    dates: activeSection === 'dates',
    questions: activeSection === 'questions',
  }));
  const datesState = useDates(me, snapshot?.version, visitedSections.dates || activeSection === 'dates', toastError);

  const clearDatesPressTimer = useCallback(() => {
    if (datesPressTimerRef.current != null) {
      window.clearTimeout(datesPressTimerRef.current);
      datesPressTimerRef.current = null;
    }
    datesPressOriginRef.current = null;
  }, []);

  useEffect(() => clearDatesPressTimer, [clearDatesPressTimer]);

  const handleDatesPointerDown = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      if (e.button === 2) return;
      clearDatesPressTimer();
      datesLongPressedRef.current = false;
      datesPressOriginRef.current = { x: e.clientX, y: e.clientY };
      const moveTolerance = e.pointerType === 'touch' ? 20 : 12;
      datesPressTimerRef.current = window.setTimeout(() => {
        datesPressTimerRef.current = null;
        datesPressOriginRef.current = null;
        datesLongPressedRef.current = true;
        // Safety reset so an intercepted pointerup never swallows a future normal tap on Dates.
        window.setTimeout(() => {
          datesLongPressedRef.current = false;
        }, 900);
        try {
          navigator.vibrate?.(12);
        } catch {
          /* ignore */
        }
        setDatesSafeMounted(true);
        setDatesSafeOpen(true);
      }, 460);
      // Store tolerance on origin element dataset for move handler
      e.currentTarget.dataset.lpTol = String(moveTolerance);
    },
    [clearDatesPressTimer]
  );

  const handleDatesPointerMove = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      const origin = datesPressOriginRef.current;
      if (!origin) return;
      const tol = Number(e.currentTarget.dataset.lpTol) || 16;
      if (Math.hypot(e.clientX - origin.x, e.clientY - origin.y) > tol) {
        clearDatesPressTimer();
      }
    },
    [clearDatesPressTimer]
  );

  const [slotBySection, setSlotBySection] = useState<Record<'health' | 'skin' | 'wardrobe', ProfileSlot>>({
    health: activeSlot,
    skin: activeSlot,
    wardrobe: activeSlot,
  });

  const selectSection = useCallback(
    (next: TopNavSection, slotOverride?: ProfileSlot) => {
      setDatesSafeOpen(false);
      const targetSlot =
        slotOverride === 'partner' && !partnerProfileRef.current ? 'self' : slotOverride;
      if (next !== activeSection) {
        const currentY = window.scrollY;
        scrollBySectionRef.current[activeSection] = currentY;
        try {
          sessionStorage.setItem(`duosync_scroll_${activeSection}`, String(currentY));
        } catch {
          /* ignore */
        }
      }
      if (next === 'health' || next === 'skin' || next === 'wardrobe') {
        const resolvedSlot = targetSlot ?? activeSlot;
        setSlotBySection((prev) =>
          prev[next] === resolvedSlot ? prev : { ...prev, [next]: resolvedSlot }
        );
        if (targetSlot && targetSlot !== activeSlot) {
          setActiveSlot(targetSlot);
        }
      }
      setVisitedSections((prev) => (prev[next] ? prev : { ...prev, [next]: true }));
      if (next !== activeSection) setActiveSection(next);
    },
    [activeSection, activeSlot]
  );

  // Warm lazy chunks shortly after mount so switching Health -> Skin -> Fits never waits on JS fetch
  useEffect(() => {
    const preload = () => {
      void import('./components/HealthDashboard');
      void import('./components/SkinDashboard');
      void import('./components/WardrobeDashboard');
      void import('./components/dates/DatesDashboard');
      void import('./components/questions/QuestionsDashboard');
    };
    const w = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof w.requestIdleCallback === 'function') {
      const id = w.requestIdleCallback(preload, { timeout: 1200 });
      return () => w.cancelIdleCallback?.(id);
    }
    const timer = window.setTimeout(preload, 700);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const handleScroll = () => {
      const y = window.scrollY;
      scrollBySectionRef.current[activeSection] = y;
      clearTimeout(timer);
      timer = setTimeout(() => {
        try {
          sessionStorage.setItem(`duosync_scroll_${activeSection}`, String(y));
        } catch {
          /* ignore */
        }
      }, 100);
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      clearTimeout(timer);
      window.removeEventListener('scroll', handleScroll);
    };
  }, [activeSection]);

  useLayoutEffect(() => {
    const targetY = scrollBySectionRef.current[activeSection] ?? 0;
    window.scrollTo({ top: targetY, left: 0, behavior: 'instant' as ScrollBehavior });
  }, [activeSection]);

  const reducedMotion = useReduced();
  const [switchStage, setSwitchStage] = useState<'idle' | 'out' | 'prep' | 'in'>('idle');
  const switchTimerRef = useRef<number | null>(null);
  const switchRafRef = useRef<number | null>(null);
  const switchRaf2Ref = useRef<number | null>(null);

  const cancelSwitchTimers = useCallback(() => {
    if (switchTimerRef.current !== null) {
      window.clearTimeout(switchTimerRef.current);
      switchTimerRef.current = null;
    }
    if (switchRafRef.current !== null) {
      window.cancelAnimationFrame(switchRafRef.current);
      switchRafRef.current = null;
    }
    if (switchRaf2Ref.current !== null) {
      window.cancelAnimationFrame(switchRaf2Ref.current);
      switchRaf2Ref.current = null;
    }
  }, []);

  useEffect(() => cancelSwitchTimers, [cancelSwitchTimers]);

  // A tapped notification says where to go: through the address when it opens the app, or by message when it is open.
  useEffect(() => {
    const goTo = (path: string) => {
      const parsedUrl = new URL(path, window.location.origin);
      const target = parsedUrl.searchParams.get('open');
      const driveStatus = parsedUrl.searchParams.get('drive');
      if (driveStatus === 'connected') {
        toastInfo('Shared Google Drive connected.');
      } else if (driveStatus === 'migration_ready') {
        toastInfo('New Google Drive account authorized. Open Settings to start & verify migration.');
      } else if (driveStatus === 'cancelled') {
        toastError('Google Drive connection cancelled.');
      } else if (driveStatus === 'error') {
        toastError('Could not connect Google Drive. Please try again.');
      }
      const effectiveTarget =
        target === 'notifications' ||
        target === 'health' ||
        target === 'skin' ||
        target === 'dates' ||
        target === 'questions' ||
        target === 'us'
          ? target
          : driveStatus
          ? 'dates'
          : null;
      if (!effectiveTarget) return;
      // Whatever was open is closed first, so the destination is the only thing on screen.
      setIsAccountModalOpen(driveStatus === 'migration_ready');
      setSuggestOpen(false);
      if (effectiveTarget === 'notifications') {
        const threadParam = parsedUrl.searchParams.get('thread');
        const notifParam = parsedUrl.searchParams.get('notif');
        setInboxDeepLinkThreadId(threadParam || null);
        setInboxDeepLinkNotifId(notifParam || null);
        setInboxMounted(true);
        setInboxOpen(true);
      } else {
        setInboxOpen(false);
      }
      if (effectiveTarget === 'health') {
        const whoParam = parsedUrl.searchParams.get('who');
        const cycleParam = parsedUrl.searchParams.get('cycle');
        const targetSlot: ProfileSlot =
          whoParam === 'partner' && partnerProfileRef.current ? 'partner' : 'self';
        setVisitedSections((prev) => (prev.health ? prev : { ...prev, health: true }));
        setSlotBySection((prev) => ({ ...prev, health: targetSlot }));
        setActiveSection('health');
        setActiveSlot(targetSlot);
        if (cycleParam === '1') {
          setOpenCycleToken((n) => n + 1);
        }
      } else if (effectiveTarget === 'skin') {
        const routineParam = parsedUrl.searchParams.get('routine');
        setDefaultChecklistSlot(routineParam === 'day' || routineParam === 'night' ? routineParam : undefined);
        setVisitedSections((prev) => (prev.skin ? prev : { ...prev, skin: true }));
        setSlotBySection((prev) => ({ ...prev, skin: 'self' }));
        setActiveSection('skin');
        setActiveSlot('self');
        setOpenChecklistSignal((n) => n + 1);
      } else if (effectiveTarget === 'dates') {
        const sub = parsedUrl.searchParams.get('sub');
        const upcomingId = parsedUrl.searchParams.get('upcomingId');
        const checkItemId = parsedUrl.searchParams.get('check');
        if (sub === 'memories' || sub === 'upcoming' || sub === 'ideas' || upcomingId) {
          setDatesSubTabNav({
            tab: sub === 'memories' || sub === 'upcoming' || sub === 'ideas' ? sub : 'upcoming',
            upcomingId: upcomingId || null,
            checkItemId: checkItemId || null,
            token: Date.now(),
          });
        }
        setVisitedSections((prev) => (prev.dates ? prev : { ...prev, dates: true }));
        setActiveSection('dates');
      } else if (effectiveTarget === 'questions' || effectiveTarget === 'us') {
        const sessionParam = parsedUrl.searchParams.get('session');
        const tabParam = parsedUrl.searchParams.get('tab');
        if (
          sessionParam ||
          tabParam === 'overview' ||
          tabParam === 'explore' ||
          tabParam === 'history'
        ) {
          setQuestionsNavRequest({
            sessionId: sessionParam || null,
            tab:
              tabParam === 'overview' || tabParam === 'explore' || tabParam === 'history'
                ? tabParam
                : 'overview',
            token: Date.now(),
          });
        }
        setVisitedSections((prev) => (prev.questions ? prev : { ...prev, questions: true }));
        setActiveSection('questions');
      }
    };
    const qs = new URLSearchParams(window.location.search);
    if (qs.has('open') || qs.has('drive')) {
      goTo(window.location.href);
      window.history.replaceState(window.history.state, '', window.location.pathname);
    }
    const worker = 'serviceWorker' in navigator ? navigator.serviceWorker : null;
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === 'duosync:open' && typeof e.data.url === 'string') {
        goTo(e.data.url);
      } else if (e.data?.type === 'duosync:push-rotated' && e.data.subscription?.endpoint) {
        const sub = e.data.subscription as { endpoint: string; keys?: { p256dh?: string; auth?: string } };
        if (sub.keys?.p256dh && sub.keys?.auth) {
          void api.push
            .subscribe({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, device: 'Rotated Browser' })
            .catch(() => undefined);
        }
      }
    };
    worker?.addEventListener('message', onMessage);
    return () => worker?.removeEventListener('message', onMessage);
  }, []);

  const activeProfile = activeSlot === 'partner' && partnerProfile ? partnerProfile : selfProfile;
  const partnerProfileRef = useRef(partnerProfile);
  partnerProfileRef.current = partnerProfile;
  const profileForSlot = useCallback(
    (slot: ProfileSlot) => (slot === 'partner' && partnerProfile ? partnerProfile : selfProfile),
    [partnerProfile, selfProfile]
  );
  const healthProfile = profileForSlot(slotBySection.health);
  const skinProfile = profileForSlot(slotBySection.skin);
  const wardrobeProfile = profileForSlot(slotBySection.wardrobe);
  const partnerOf = useCallback(
    (slot: ProfileSlot) => (slot === 'partner' && partnerProfile ? selfProfile : partnerProfile),
    [partnerProfile, selfProfile]
  );
  const visibleDisplaySlot =
    activeSection === 'health' || activeSection === 'skin' || activeSection === 'wardrobe'
      ? slotBySection[activeSection]
      : activeSlot;
  const displayProfile = profileForSlot(visibleDisplaySlot);
  const headerAvatarPhoto = me.profile?.avatarUrl ?? null;
  // The setup screens set their own accent while they are open; dashboard accent follows displayProfile so colour swaps while faded out.
  useAccent(manualWizardOpen ? undefined : displayProfile?.gender ?? me.profile?.gender);

  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const handleUpdateGoals = useCallback((g: Parameters<typeof actions.updateGoals>[0]) => actionsRef.current.updateGoals(g), []);
  const handleReorderProducts = useCallback((ids: string[]) => actionsRef.current.reorderItems('care_products', ids), []);
  const handleClearSkinFocus = useCallback(() => setSkinFocusProductId(null), []);
  const handleReorderWardrobeItems = useCallback((ids: string[]) => actionsRef.current.reorderItems('wardrobe_items', ids), []);
  const handleReorderOutfits = useCallback((ids: string[]) => actionsRef.current.reorderItems('outfits', ids), []);
  const handleClearDateStyle = useCallback(() => setPendingDateStyle(null), []);
  const handleSuggestWardrobeOutfit = useCallback(
    (id: string) => {
      setSuggestOutfitId(id);
      setSuggestIntent(slotBySection.wardrobe === 'partner' && partnerProfile ? 'suggest' : 'wearing');
      setSuggestMounted(true);
      setSuggestOpen(true);
    },
    [slotBySection.wardrobe, partnerProfile]
  );

  // Compatibility with the dashboards' original completion lookups: `${slot}_${productId}_${date}`.
  const routineCompletionsMap = useMemo(() => {
    const map: Record<string, { completed: boolean }> = {};
    ws.completionSet.forEach((k) => (map[k] = { completed: true }));
    return map;
  }, [ws.completionSet]);

  const handleSaveAnniversaryDate = useCallback(
    async (anniversaryDate: string | null) => {
      try {
        setMe(await api.workspace.updateSettings({ anniversaryDate }));
      } catch (err) {
        toastError(err instanceof Error ? err.message : 'Could not update anniversary date.');
        throw err;
      }
    },
    [setMe, toastError]
  );

  const categoryKey = (segment: CareSegment) =>
    segment === 'skincare' ? 'skincareCategories' : segment === 'haircare' ? 'haircareCategories' : 'bodycareCategories';

  const handleAddSubCategory = async (segment: CareSegment, categoryName: string): Promise<boolean> => {
    const key = categoryKey(segment);
    if (categoryError(workspace[key], categoryName)) return false;
    try {
      setMe(await api.workspace.updateSettings({ [key]: [...workspace[key], normalizeCategory(categoryName)] }));
      return true;
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Could not add that category.');
      return false;
    }
  };

  const handleRemoveSubCategory = async (segment: CareSegment, categoryName: string) => {
    const key = categoryKey(segment);
    if (workspace[key].length <= 1) return;
    try {
      setMe(await api.workspace.updateSettings({ [key]: workspace[key].filter((c) => c !== categoryName) }));
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Could not remove that category.');
    }
  };

  const handleSaveWardrobeItem = (input: WardrobeItemInput, id?: string) => actions.saveWardrobeItem({ ...input }, id);
  const handleSaveOutfit = async (input: OutfitInput, id?: string) => {
    const saved = await actions.saveOutfit({ ...input }, id);
    if (saved && pendingDateStyle && !id) {
      try {
        const upcomingId = pendingDateStyle.upcomingId;
        const nextBundle = await api.dates.linkDateOutfit(upcomingId, saved.id, me.user.id);
        datesState.applyBundle(nextBundle);
        setPendingDateStyle(null);
        setDatesSubTabNav({ tab: 'upcoming', upcomingId, token: Date.now() });
        setVisitedSections((prev) => (prev.dates ? prev : { ...prev, dates: true }));
        setActiveSection('dates');
      } catch {
        /* ignore non-critical link failure */
      }
    }
    return saved;
  };
  const handleCreatePartnerFit = async (input: PartnerFitInput): Promise<boolean> => {
    try {
      await api.notifications.createPartnerFit(input);
      void ws.refresh();
      if (input.dateUpcomingId) {
        const upcomingId = input.dateUpcomingId;
        await datesState.refresh(true).catch(() => undefined);
        setPendingDateStyle(null);
        setDatesSubTabNav({ tab: 'upcoming', upcomingId, token: Date.now() });
        setVisitedSections((prev) => (prev.dates ? prev : { ...prev, dates: true }));
        setActiveSection('dates');
      }
      return true;
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Could not send that fit.');
      return false;
    }
  };
  const handleAddWardrobeCategory = async (categoryName: string): Promise<boolean> => {
    if (categoryError(workspace.wardrobeCategories, categoryName)) return false;
    try {
      setMe(await api.workspace.updateSettings({ wardrobeCategories: [...workspace.wardrobeCategories, normalizeCategory(categoryName)] }));
      return true;
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Could not add that category.');
      return false;
    }
  };
  const handleAddWardrobeColor = async (color: WardrobeColorOption, replaceName?: string): Promise<boolean> => {
    const existing = workspace.wardrobeColors ?? [];
    const cleanName = color.name.trim();
    if (!cleanName) return false;
    const oldKey = replaceName?.trim().toLowerCase();
    const next = [
      ...existing.filter((c) => {
        const key = c.name.toLowerCase();
        return key !== cleanName.toLowerCase() && (!oldKey || key !== oldKey);
      }),
      { name: cleanName, hex: color.hex.toUpperCase() },
    ];
    try {
      setMe(await api.workspace.updateSettings({ wardrobeColors: next }));
      return true;
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Could not save that colour.');
      return false;
    }
  };
  const handleDeleteWardrobeColor = async (colorName: string): Promise<boolean> => {
    const target = colorName.trim().toLowerCase();
    if (!target) return false;
    const existing = workspace.wardrobeColors ?? [];
    const next = existing.filter((c) => c.name.trim().toLowerCase() !== target);
    if (next.length === existing.length) return false;
    try {
      setMe(await api.workspace.updateSettings({ wardrobeColors: next }));
      return true;
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Could not delete that colour.');
      return false;
    }
  };

  // Partner switcher: you first, your partner second. Colour follows each person's dashboard (His = sky, Her = rose).
  const pillTone = (gender: string | null | undefined) => (gender === 'female' ? 'bg-[#f4a0c1]' : 'bg-[#8ab4f8]');
  const switchTo = (slot: ProfileSlot) => {
    if (slot === 'partner' && !partnerProfile) {
      setAccountMounted(true);
      setIsAccountModalOpen(true); // not linked yet: open pairing
      return;
    }
    if (slot === activeSlot) return;
    cancelSwitchTimers();
    setActiveSlot(slot);

    if (activeSection === 'dates' || reducedMotion) {
      setSlotBySection({ health: slot, skin: slot, wardrobe: slot });
      setSwitchStage('idle');
      return;
    }

    const section = activeSection;
    // Phase 1: calm GPU-only dissolve out while hidden sections stay untouched
    setSwitchStage('out');
    switchTimerRef.current = window.setTimeout(() => {
      switchTimerRef.current = null;
      // Phase 2: swap ONLY the visible tab's data inside startTransition while invisible at opacity:0
      startTransition(() => {
        setSlotBySection((prev) => ({ ...prev, [section]: slot }));
      });
      setSwitchStage('prep');
      // Wait 2 animation frames so DOM/accent commits before starting slow & steady dissolve-in
      switchRafRef.current = window.requestAnimationFrame(() => {
        switchRaf2Ref.current = window.requestAnimationFrame(() => {
          setSwitchStage('in');
          switchTimerRef.current = window.setTimeout(() => {
            switchTimerRef.current = null;
            setSwitchStage('idle');
          }, 380);
        });
      });
    }, 190);
  };

  useEffect(() => {
    if (!me.partner) return;
    setSlotBySection((prev) => {
      if (activeSection !== 'dates') return prev;
      if (prev.health === activeSlot && prev.skin === activeSlot && prev.wardrobe === activeSlot) return prev;
      return { health: activeSlot, skin: activeSlot, wardrobe: activeSlot };
    });
  }, [activeSection, activeSlot, me.partner]);

  const activeSectionTransitionStyle = useMemo((): React.CSSProperties => {
    if (reducedMotion || switchStage === 'idle') {
      return {
        opacity: 1,
        transition: 'opacity 380ms cubic-bezier(0.22, 1, 0.36, 1)',
      };
    }
    if (switchStage === 'out') {
      return {
        opacity: 0,
        transition: 'opacity 190ms cubic-bezier(0.4, 0, 0.2, 1)',
        willChange: 'opacity',
      };
    }
    if (switchStage === 'prep') {
      return {
        opacity: 0,
        transition: 'none',
        willChange: 'opacity',
      };
    }
    return {
      opacity: 1,
      transition: 'opacity 380ms cubic-bezier(0.22, 1, 0.36, 1)',
      willChange: 'opacity',
    };
  }, [reducedMotion, switchStage]);

  if (manualWizardOpen) {
    return (
      <AppErrorBoundary key="boundary-wizard" onRetry={() => setManualWizardOpen(false)}>
        <Suspense fallback={<BootScreen />}>
          <OnboardingFlow me={me} onMeChange={setMe} editMode onClose={() => setManualWizardOpen(false)} />
        </Suspense>
      </AppErrorBoundary>
    );
  }

  // First sync after sign-in: the start-up animation simply carries on until the data is here.
  if (!snapshot || !activeProfile || !selfProfile) {
    const syncError = ws.loadError;
    if (!syncError) return <BootScreen />;
    // Only a failure needs a card, because it needs a way to retry.
    return <ConnectionCard title="Unable to Load Workspace" message={syncError} onRetry={() => void ws.refresh()} />;
  }

  // Active Main Dashboard
  return (
    <DatesUploadProvider
      onBundleChange={datesState.applyBundle}
      onNotify={(msg, kind) => {
        if (kind === 'error') toastError(msg);
      }}
    >
    <div className="min-h-screen bg-black text-zinc-100 flex flex-col font-sans selection:bg-accent-500 selection:text-zinc-950 pb-20 sm:pb-8">
      {/* Top Header */}
      <header className="sticky top-0 z-40 bg-black/80 backdrop-blur-2xl border-b border-white/[0.06] px-2.5 sm:px-8 py-2.5 sm:py-3 pt-[max(0.65rem,env(safe-area-inset-top,0px))] flex items-center justify-between gap-1.5 sm:gap-3">
        {/* Brand */}
        <a
          href="#dashboard"
          onClick={(e) => {
            e.preventDefault();
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className="flex items-center gap-2 select-none shrink-0 group"
          title="DuoSync"
          aria-label="DuoSync Home"
        >
          <div className="w-4 h-4 rounded-full border border-white/25 flex items-center justify-center group-hover:border-white/50 transition-colors">
            <span className="w-1.5 h-1.5 rounded-full bg-white" />
          </div>
          <span className="text-[17px] font-semibold tracking-[-0.025em] text-white whitespace-nowrap">
            DuoSync
          </span>
        </a>

        {/* Top Navbar Pill: Hidden on mobile, visible on tablet/desktop */}
        <nav
          aria-label="Primary View Switcher"
          className="hidden sm:grid grid-cols-5 relative items-center p-1 rounded-full bg-[#0A0A0F] border border-white/10 overflow-hidden"
        >
          <motion.div
            initial={false}
            className="absolute top-1 bottom-1 rounded-full bg-[#8BB8FF]/[0.14] border border-[#8BB8FF]/25 shadow-sm pointer-events-none"
            style={{
              width: 'calc((100% - 8px) / 5)',
              left: '4px',
            }}
            animate={{
              x:
                activeSection === 'health'
                  ? '0%'
                  : activeSection === 'skin'
                    ? '100%'
                    : activeSection === 'wardrobe'
                      ? '200%'
                      : activeSection === 'dates'
                        ? '300%'
                        : '400%',
            }}
            transition={spring.pill}
          />

          <button
            type="button"
            onClick={() => selectSection('health')}
            className={`relative min-h-[34px] sm:min-h-[36px] px-3 sm:px-4 py-1 rounded-full text-xs font-semibold transition-colors whitespace-nowrap flex items-center justify-center gap-1.5 z-10 cursor-pointer ${
              activeSection === 'health' ? 'text-[#8BB8FF] font-semibold' : 'text-zinc-400 hover:text-white'
            }`}
          >
            <HealthNavIcon className="w-3.5 h-3.5" />
            <span>Health</span>
          </button>

          <button
            type="button"
            onClick={() => selectSection('skin')}
            className={`relative min-h-[34px] sm:min-h-[36px] px-3 sm:px-4 py-1 rounded-full text-xs font-semibold transition-colors whitespace-nowrap flex items-center justify-center gap-1.5 z-10 cursor-pointer ${
              activeSection === 'skin' ? 'text-[#8BB8FF] font-semibold' : 'text-zinc-400 hover:text-white'
            }`}
          >
            <SkinNavIcon className="w-3.5 h-3.5" />
            <span>Skin</span>
          </button>

          <button
            type="button"
            onClick={() => selectSection('wardrobe')}
            className={`relative min-h-[34px] sm:min-h-[36px] px-3 sm:px-4 py-1 rounded-full text-xs font-semibold transition-colors whitespace-nowrap flex items-center justify-center gap-1.5 z-10 cursor-pointer ${
              activeSection === 'wardrobe' ? 'text-[#8BB8FF] font-semibold' : 'text-zinc-400 hover:text-white'
            }`}
          >
            <FitsNavIcon className="w-3.5 h-3.5" />
            <span>Fits</span>
          </button>

          <button
            type="button"
            onPointerDown={handleDatesPointerDown}
            onPointerMove={handleDatesPointerMove}
            onPointerUp={clearDatesPressTimer}
            onPointerCancel={clearDatesPressTimer}
            onPointerLeave={clearDatesPressTimer}
            onContextMenu={(e) => e.preventDefault()}
            onClick={(e) => {
              if (datesLongPressedRef.current) {
                datesLongPressedRef.current = false;
                e.preventDefault();
                return;
              }
              selectSection('dates');
            }}
            style={{ WebkitTouchCallout: 'none' }}
            className={`relative min-h-[34px] sm:min-h-[36px] px-3 sm:px-4 py-1 rounded-full text-xs font-semibold transition-colors whitespace-nowrap flex items-center justify-center gap-1.5 z-10 select-none touch-none cursor-pointer ${
              activeSection === 'dates' ? 'text-[#8BB8FF] font-semibold' : 'text-zinc-400 hover:text-white'
            }`}
          >
            <DatesNavIcon className="w-3.5 h-3.5" />
            <span>Dates</span>
          </button>

          <button
            type="button"
            onClick={() => selectSection('questions')}
            className={`relative min-h-[34px] sm:min-h-[36px] px-3 sm:px-4 py-1 rounded-full text-xs font-semibold transition-colors whitespace-nowrap flex items-center justify-center gap-1.5 z-10 cursor-pointer ${
              activeSection === 'questions' ? 'text-[#8BB8FF] font-semibold' : 'text-zinc-400 hover:text-white'
            }`}
          >
            <UsNavIcon className="w-3.5 h-3.5" />
            <span>Us</span>
          </button>
        </nav>

        {/* Partner Switcher (hidden cleanly on Shared Couple tabs: Dates & Questions) & Actions */}
        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          {activeSection !== 'dates' && activeSection !== 'questions' && (
            <div className="relative grid grid-cols-2 items-center p-0.5 rounded-full bg-[#0A0A0F] border border-white/10 overflow-hidden">
              <motion.div
                initial={false}
                className={`absolute top-0.5 bottom-0.5 rounded-full shadow-sm pointer-events-none transition-colors duration-500 ${
                  activeSlot === 'partner' && partnerProfile
                    ? pillTone(partnerProfile.gender)
                    : pillTone(selfProfile.gender)
                }`}
                style={{
                  width: 'calc((100% - 4px) / 2)',
                  left: '2px',
                }}
                animate={{
                  x: activeSlot === 'partner' && partnerProfile ? '100%' : '0%',
                }}
                transition={{ type: 'spring', stiffness: 280, damping: 28, mass: 0.9 }}
              />
              <button
                type="button"
                onClick={() => switchTo('self')}
                className={`relative z-10 min-h-[34px] px-2 sm:px-3.5 rounded-full text-[11px] sm:text-xs font-medium flex items-center justify-center transition-colors max-w-[60px] sm:max-w-[116px] cursor-pointer ${
                  activeSlot === 'self' ? 'text-zinc-950 font-semibold' : 'text-zinc-400 hover:text-white'
                }`}
                title={`View ${dashboardLabel(selfProfile.gender)} (${selfProfile.name})`}
                aria-label={`View ${dashboardLabel(selfProfile.gender)}`}
              >
                <span className="truncate">{selfProfile.name}</span>
              </button>
              <button
                type="button"
                onClick={() => switchTo('partner')}
                className={`relative z-10 min-h-[34px] px-2 sm:px-3.5 rounded-full text-[11px] sm:text-xs font-medium flex items-center justify-center transition-colors max-w-[60px] sm:max-w-[116px] cursor-pointer ${
                  activeSlot === 'partner' && partnerProfile ? 'text-zinc-950 font-semibold' : 'text-zinc-400 hover:text-white'
                }`}
                title={partnerProfile ? `View ${dashboardLabel(partnerProfile.gender)} (${partnerProfile.name})` : 'Invite your partner'}
                aria-label={partnerProfile ? `View ${dashboardLabel(partnerProfile.gender)}` : 'Invite your partner'}
              >
                <span className="truncate">{partnerProfile ? partnerProfile.name : 'Partner'}</span>
              </button>
            </div>
          )}

          {/* Activity / notifications */}
          <button
            type="button"
            onClick={() => {
              setInboxMounted(true);
              setInboxOpen(true);
            }}
            className="relative w-11 h-11 min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center shrink-0 text-zinc-300 hover:text-white hover:bg-white/5 active:scale-95 transition-colors cursor-pointer"
            aria-label={me.unreadNotifications > 0 ? `Notifications, ${me.unreadNotifications} unread` : 'Notifications'}
            title="Notifications"
          >
            <Bell className="w-5 h-5" strokeWidth={1.6} />
            {me.unreadNotifications > 0 && (
              <span className="absolute top-1.5 right-1.5 min-w-[17px] h-[17px] px-1 rounded-full bg-accent-500 text-zinc-950 text-[10px] font-bold leading-none flex items-center justify-center ring-2 ring-black">
                {me.unreadNotifications > 9 ? '9+' : me.unreadNotifications}
              </span>
            )}
          </button>

          {/* Account Profile Button: Pure circular avatar with NO outer oval or extra padding */}
          <button
            type="button"
            onClick={() => {
              setAccountMounted(true);
              setIsAccountModalOpen(true);
            }}
            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center shrink-0 active:scale-95 cursor-pointer transition-transform focus:outline-none"
            title="Account & Partner Settings"
            aria-label="Account & Partner Settings"
          >
            <UserAvatar
              name={selfProfile.name}
              photoUrl={headerAvatarPhoto}
              size="md"
            />
          </button>
        </div>
      </header>

      {/* Main Content Area: keep visited sections mounted so images & exact scroll offsets stay preserved */}
      <main className="max-w-6xl w-full mx-auto flex-1 px-3 sm:px-6 pt-3 sm:pt-5 pb-[calc(5.5rem+env(safe-area-inset-bottom,0px))] sm:pb-12 min-w-0 min-h-[calc(100dvh-9.5rem)]">
        {visitedSections.health && (
          <div
            hidden={activeSection !== 'health'}
            style={activeSection === 'health' ? activeSectionTransitionStyle : undefined}
          >
            <AppErrorBoundary compact key="boundary-health">
              <Suspense fallback={<DashboardFallback section="health" />}>
                <HealthDashboard
                  profile={healthProfile}
                  readOnly={healthProfile.slot === 'partner'}
                  selectedDate={selectedDate}
                  todayDate={todayDate}
                  onSelectDate={setSelectedDate}
                  logsByDate={ws.healthLogsBySlot[healthProfile.slot]}
                  onSaveHealthLog={actions.saveHealthLog}
                  onUpdateProfileGoals={handleUpdateGoals}
                  cycle={healthProfile.gender === 'female' ? (healthProfile.slot === 'partner' ? ws.cycleData.partner : ws.cycleData.self) : null}
                  onStartPeriod={actions.startPeriod}
                  onEndPeriod={actions.endPeriod}
                  onUpdatePeriod={actions.updatePeriod}
                  onDeletePeriod={actions.deletePeriod}
                  onSaveCycleDaily={actions.saveCycleDaily}
                  onUpdateCycleSettings={actions.updateCycleSettings}
                  onSendCareCheckin={actions.sendCycleCareCheckin}
                  openCycleToken={openCycleToken}
                />
              </Suspense>
            </AppErrorBoundary>
          </div>
        )}

        {visitedSections.skin && (
          <div
            hidden={activeSection !== 'skin'}
            style={activeSection === 'skin' ? activeSectionTransitionStyle : undefined}
          >
            <AppErrorBoundary compact key="boundary-skin">
              <Suspense fallback={<DashboardFallback section="skin" />}>
                <SkinDashboard
                  profile={skinProfile}
                  partnerProfile={partnerOf(skinProfile.slot)}
                  readOnly={skinProfile.slot === 'partner'}
                  canShare={Boolean(me.partner)}
                  products={ws.products}
                  skincareCategories={workspace.skincareCategories || DEFAULT_SKINCARE_CATEGORIES}
                  haircareCategories={workspace.haircareCategories || DEFAULT_HAIRCARE_CATEGORIES}
                  bodycareCategories={workspace.bodycareCategories || DEFAULT_BODYCARE_CATEGORIES}
                  todayDate={todayDate}
                  routineCompletionsMap={routineCompletionsMap}
                  careRoutineSchedules={skinProfile.slot === 'partner' ? ws.careRoutineSchedules.partner : ws.careRoutineSchedules.self}
                  onSaveCareRoutine={actions.saveCareRoutine}
                  onToggleRoutineCompletion={actions.toggleRoutine}
                  inventory={actions}
                  onAddSubCategory={handleAddSubCategory}
                  onRemoveSubCategory={handleRemoveSubCategory}
                  onReorderProducts={handleReorderProducts}
                  focusProductId={skinFocusProductId}
                  onClearFocusProduct={handleClearSkinFocus}
                  openChecklistSignal={openChecklistSignal}
                  defaultChecklistSlot={defaultChecklistSlot}
                  isActive={activeSection === 'skin'}
                />
              </Suspense>
            </AppErrorBoundary>
          </div>
        )}

        {visitedSections.wardrobe && (
          <div
            hidden={activeSection !== 'wardrobe'}
            style={activeSection === 'wardrobe' ? activeSectionTransitionStyle : undefined}
          >
            <AppErrorBoundary compact key={`boundary-wardrobe-${fitsVisit}`}>
              <Suspense fallback={<DashboardFallback section="wardrobe" />}>
                <WardrobeDashboard
                  key={fitsVisit}
                  selfName={selfProfile.name}
                  profile={wardrobeProfile}
                  partnerProfile={partnerOf(wardrobeProfile.slot)}
                  readOnly={wardrobeProfile.slot === 'partner'}
                  canShare={Boolean(me.partner)}
                  onAddCategory={handleAddWardrobeCategory}
                  onSaveColor={handleAddWardrobeColor}
                  onDeleteColor={handleDeleteWardrobeColor}
                  items={ws.wardrobeItems}
                  outfits={ws.outfits}
                  wardrobeCategories={workspace.wardrobeCategories || DEFAULT_WARDROBE_CATEGORIES}
                  wardrobeColors={workspace.wardrobeColors ?? []}
                  onSaveItem={handleSaveWardrobeItem}
                  onDeleteItem={actions.deleteWardrobeItem}
                  onSaveOutfit={handleSaveOutfit}
                  onDeleteOutfit={actions.deleteOutfit}
                  onReorderItems={handleReorderWardrobeItems}
                  onReorderOutfits={handleReorderOutfits}
                  onCreatePartnerFit={me.partner ? handleCreatePartnerFit : undefined}
                  pendingDateStyle={pendingDateStyle}
                  onClearDateStyle={handleClearDateStyle}
                  onSuggestOutfit={handleSuggestWardrobeOutfit}
                  isActive={activeSection === 'wardrobe'}
                />
              </Suspense>
            </AppErrorBoundary>
          </div>
        )}

        {visitedSections.dates && (
          <div hidden={activeSection !== 'dates'}>
            <AppErrorBoundary compact key="boundary-dates">
              <Suspense fallback={<DashboardFallback section="wardrobe" />}>
                <DatesDashboard
                  currentUserId={me.user.id}
                  selfName={selfProfile.name}
                  partnerId={me.partner?.userId ?? null}
                  partnerName={partnerProfile?.name ?? me.partner?.displayName ?? null}
                  anniversaryDate={workspace.anniversaryDate ?? null}
                  todayDate={todayDate}
                  bundle={datesState.bundle}
                  loading={datesState.loading}
                  outfits={ws.outfits}
                  wardrobeItems={ws.wardrobeItems}
                  fitBuilder={{
                    selfName: selfProfile.name,
                    canShare: Boolean(me.partner),
                    wardrobeCategories: workspace.wardrobeCategories || DEFAULT_WARDROBE_CATEGORIES,
                    wardrobeColors: workspace.wardrobeColors ?? [],
                    onSaveOutfit: handleSaveOutfit,
                    onSaveWardrobeItem: handleSaveWardrobeItem,
                    onAddWardrobeCategory: handleAddWardrobeCategory,
                    onSaveWardrobeColor: handleAddWardrobeColor,
                    onDeleteWardrobeColor: handleDeleteWardrobeColor,
                    onRefreshWorkspace: () => ws.refresh(),
                  }}
                  requestedSubTab={datesSubTabNav}
                  onSaveAnniversaryDate={handleSaveAnniversaryDate}
                  onBundleChange={datesState.applyBundle}
                  onOpenSettings={() => {
                    setAccountMounted(true);
                    setIsAccountModalOpen(true);
                  }}
                  isActive={activeSection === 'dates'}
                  onOpenChatThread={(threadId) => {
                    setInboxDeepLinkThreadId(threadId);
                    setInboxMounted(true);
                    setInboxOpen(true);
                  }}
                  onOpenFitsForDate={(date, forPartner) => {
                    const nextSlot: ProfileSlot = forPartner ? 'partner' : 'self';
                    setPendingDateStyle({
                      upcomingId: date.id,
                      title: date.title,
                      forPartner,
                      token: Date.now(),
                    });
                    setVisitedSections((prev) => (prev.wardrobe ? prev : { ...prev, wardrobe: true }));
                    setSlotBySection((prev) => ({ ...prev, wardrobe: nextSlot }));
                    setActiveSlot(nextSlot);
                    setActiveSection('wardrobe');
                  }}
                />
              </Suspense>
            </AppErrorBoundary>
          </div>
        )}

        {visitedSections.questions && (
          <div className={activeSection === 'questions' ? 'block' : 'hidden'}>
            <AppErrorBoundary key="boundary-questions" onRetry={() => selectSection('questions')}>
              <Suspense fallback={<DashboardFallback section="questions" />}>
                <QuestionsDashboard
                  currentUserId={me.user.id}
                  selfName={selfProfile.name}
                  selfPhotoUrl={me.profile?.avatarUrl ?? null}
                  partnerId={me.partner?.userId ?? null}
                  partnerName={partnerProfile?.name ?? me.partner?.displayName ?? null}
                  partnerPhotoUrl={me.partner?.avatarUrl ?? null}
                  driveConnected={datesState.bundle?.drive?.status === 'connected'}
                  isActive={activeSection === 'questions'}
                  syncVersion={snapshot?.version}
                  requestedNav={questionsNavRequest}
                  onOpenChatThread={(threadId) => {
                    setInboxDeepLinkThreadId(threadId);
                    setInboxMounted(true);
                    setInboxOpen(true);
                  }}
                  onOpenSettings={() => {
                    setAccountMounted(true);
                    setIsAccountModalOpen(true);
                  }}
                />
              </Suspense>
            </AppErrorBoundary>
          </div>
        )}
      </main>

      {/* Top & bottom gradient scrims without stacked backdrop-filter + mask-image (prevents Android PWA resume blackouts) */}
      <div className="fixed top-0 inset-x-0 h-20 bg-gradient-to-b from-black via-black/80 to-transparent pointer-events-none z-30" aria-hidden="true" />
      <div className="fixed bottom-0 inset-x-0 h-28 bg-gradient-to-t from-black via-black/90 to-transparent pointer-events-none z-30" aria-hidden="true" />

      {/* Mobile-Only Floating Bottom Navbar Pill [ Health | Skin | Fits | Dates | Us ] */}
      <div className="sm:hidden fixed bottom-[max(0.75rem,env(safe-area-inset-bottom,0px))] inset-x-0 mx-auto w-[min(95%,420px)] z-40">
        <div className="relative bg-[#0A0A0F]/95 backdrop-blur-2xl border border-white/10 shadow-2xl shadow-black rounded-[28px] p-1.5 grid grid-cols-5 items-center overflow-hidden">
          {/* Smooth hardware-accelerated horizontal sliding pastel-blue indicator */}
          <motion.div
            initial={false}
            className="absolute top-1.5 bottom-1.5 rounded-[22px] bg-[#8BB8FF]/[0.12] border border-[#8BB8FF]/20 pointer-events-none"
            style={{
              width: 'calc((100% - 12px) / 5)',
              left: '6px',
            }}
            animate={{
              x:
                activeSection === 'health'
                  ? '0%'
                  : activeSection === 'skin'
                    ? '100%'
                    : activeSection === 'wardrobe'
                      ? '200%'
                      : activeSection === 'dates'
                        ? '300%'
                        : '400%',
            }}
            transition={spring.pill}
          />

          <button
            type="button"
            onClick={() => selectSection('health')}
            className={`relative min-h-[52px] rounded-[22px] text-xs font-semibold flex flex-col items-center justify-center gap-1.5 transition-colors z-10 ${
              activeSection === 'health' ? 'text-[#8BB8FF]' : 'text-zinc-400 hover:text-white'
            }`}
          >
            <HealthNavIcon className="w-[18px] h-[18px] shrink-0" />
            <span className="text-[11px] leading-none">Health</span>
          </button>

          <button
            type="button"
            onClick={() => selectSection('skin')}
            className={`relative min-h-[52px] rounded-[22px] text-xs font-semibold flex flex-col items-center justify-center gap-1.5 transition-colors z-10 ${
              activeSection === 'skin' ? 'text-[#8BB8FF]' : 'text-zinc-400 hover:text-white'
            }`}
          >
            <SkinNavIcon className="w-[18px] h-[18px] shrink-0" />
            <span className="text-[11px] leading-none">Skin</span>
          </button>

          <button
            type="button"
            onClick={() => selectSection('wardrobe')}
            className={`relative min-h-[52px] rounded-[22px] text-xs font-semibold flex flex-col items-center justify-center gap-1.5 transition-colors z-10 ${
              activeSection === 'wardrobe' ? 'text-[#8BB8FF]' : 'text-zinc-400 hover:text-white'
            }`}
          >
            <FitsNavIcon className="w-[18px] h-[18px] shrink-0" />
            <span className="text-[11px] leading-none">Fits</span>
          </button>

          <button
            type="button"
            onPointerDown={handleDatesPointerDown}
            onPointerMove={handleDatesPointerMove}
            onPointerUp={clearDatesPressTimer}
            onPointerCancel={clearDatesPressTimer}
            onPointerLeave={clearDatesPressTimer}
            onContextMenu={(e) => e.preventDefault()}
            onClick={(e) => {
              if (datesLongPressedRef.current) {
                datesLongPressedRef.current = false;
                e.preventDefault();
                return;
              }
              selectSection('dates');
            }}
            style={{ WebkitTouchCallout: 'none' }}
            className={`relative min-h-[52px] rounded-[22px] text-xs font-semibold flex flex-col items-center justify-center gap-1.5 transition-colors z-10 select-none touch-none ${
              activeSection === 'dates' ? 'text-[#8BB8FF]' : 'text-zinc-400 hover:text-white'
            }`}
          >
            <DatesNavIcon className="w-[18px] h-[18px] shrink-0" />
            <span className="text-[11px] leading-none">Dates</span>
          </button>

          <button
            type="button"
            onClick={() => selectSection('questions')}
            className={`relative min-h-[52px] rounded-[22px] text-xs font-semibold flex flex-col items-center justify-center gap-1.5 transition-colors z-10 ${
              activeSection === 'questions' ? 'text-[#8BB8FF]' : 'text-zinc-400 hover:text-white'
            }`}
          >
            <UsNavIcon className="w-[18px] h-[18px] shrink-0" />
            <span className="text-[11px] leading-none">Us</span>
          </button>
        </div>
      </div>

      {/* Account Profile, Partner Pairing & Preferences Modal */}
      {(accountMounted || isAccountModalOpen) && (
        <AppErrorBoundary compact key="boundary-account" onRetry={() => setIsAccountModalOpen(false)}>
          <Suspense fallback={null}>
            <AccountModal
              isOpen={isAccountModalOpen}
              onClose={() => setIsAccountModalOpen(false)}
              me={me}
              onMeChange={setMe}
              onOpenEditOnboarding={() => setManualWizardOpen(true)}
              cycleReminderEnabled={ws.cycleData.self?.settings.reminderEnabled}
              cycleNotifyPartnerOnLog={ws.cycleData.self?.settings.notifyPartnerOnLog}
              onNotificationsChanged={() => void ws.refresh()}
              onSignOut={onSignedOut}
            />
          </Suspense>
        </AppErrorBoundary>
      )}

      {(inboxMounted || inboxOpen) && (
        <AppErrorBoundary compact key="boundary-inbox" onRetry={() => setInboxOpen(false)}>
          <Suspense
            fallback={
              inboxOpen ? (
                <div
                  aria-busy="true"
                  aria-label="Loading notifications"
                  className="fixed inset-0 z-50 bg-black text-zinc-100 flex flex-col"
                  style={{ paddingTop: 'var(--sat)', paddingBottom: 'var(--sab)' }}
                >
                  <div className="h-14 px-4 border-b border-white/[0.08] flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-white/[0.05] animate-pulse" />
                    <div className="h-4 w-28 rounded-full bg-white/[0.07] animate-pulse" />
                  </div>
                  <div className="p-4 space-y-3 max-w-xl w-full mx-auto">
                    {[0, 1, 2, 3].map((i) => (
                      <div key={i} className="flex items-start gap-3 py-2">
                        <div className="h-12 w-12 rounded-full bg-white/[0.07] animate-pulse shrink-0" />
                        <div className="flex-1 space-y-2">
                          <div className="h-4 w-44 rounded-full bg-white/[0.07] animate-pulse" />
                          <div className="h-3.5 w-56 rounded-full bg-white/[0.05] animate-pulse" />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null
            }
          >
            <NotificationInbox
              open={inboxOpen}
              currentUserId={me.user.id}
              partnerName={partnerProfile?.name ?? me.partner?.displayName}
              partnerPhotoUrl={me.partner?.avatarUrl ?? null}
              onClose={() => setInboxOpen(false)}
              syncVersion={snapshot.version}
              onUnreadChange={handleUnreadChange}
              onSaved={() => void ws.refresh()}
              onOpenFits={(whose) => {
                try {
                  localStorage.setItem('duosync_wardrobe_active_tab', 'fits');
                } catch {
                  /* ignore */
                }
                const targetSlot: ProfileSlot = whose === 'partner' && partnerProfile ? 'partner' : 'self';
                cancelSwitchTimers();
                setSwitchStage('idle');
                setFitsVisit((n) => n + 1);
                selectSection('wardrobe', targetSlot);
              }}
              onOpenHealth={(whose) => {
                cancelSwitchTimers();
                setSwitchStage('idle');
                const targetSlot: ProfileSlot | undefined = whose
                  ? whose === 'partner' && partnerProfile
                    ? 'partner'
                    : 'self'
                  : undefined;
                selectSection('health', targetSlot);
              }}
              onOpenPartnerCycle={() => {
                const targetSlot: ProfileSlot = partnerProfile ? 'partner' : 'self';
                cancelSwitchTimers();
                setSwitchStage('idle');
                selectSection('health', targetSlot);
                setOpenCycleToken((n) => n + 1);
              }}
              onOpenSkinProduct={(productId) => {
                cancelSwitchTimers();
                setSwitchStage('idle');
                selectSection('skin', 'self');
                if (productId) setSkinFocusProductId(productId);
              }}
              onOpenDates={(sub, upcomingId) => {
                if (sub || upcomingId) {
                  setDatesSubTabNav((prev) => ({
                    tab: sub ?? 'upcoming',
                    upcomingId: upcomingId ?? null,
                    token: (prev?.token ?? 0) + 1,
                  }));
                }
                selectSection('dates');
              }}
              onOpenQuestions={(sessionId) => {
                setQuestionsNavRequest((prev) => ({
                  sessionId: sessionId ?? null,
                  tab: 'overview',
                  token: (prev?.token ?? 0) + 1,
                }));
                selectSection('questions');
              }}
              initialThreadId={inboxDeepLinkThreadId}
              initialNotifId={inboxDeepLinkNotifId}
              onClearDeepLink={() => {
                setInboxDeepLinkThreadId(null);
                setInboxDeepLinkNotifId(null);
              }}
            />
          </Suspense>
        </AppErrorBoundary>
      )}

      {(suggestMounted || suggestOpen) && (
        <AppErrorBoundary compact key="boundary-suggest" onRetry={() => setSuggestOpen(false)}>
          <Suspense fallback={null}>
            <SuggestOutfitSheet
              open={suggestOpen}
              onClose={() => setSuggestOpen(false)}
              partnerName={partnerProfile?.name ?? 'your partner'}
              intent={suggestIntent}
              outfits={ws.outfits.filter((o) => o.profileSlot === 'shared' || o.profileSlot === (suggestIntent === 'wearing' ? 'self' : 'partner'))}
              items={ws.wardrobeItems}
              initialOutfitId={suggestOutfitId}
            />
          </Suspense>
        </AppErrorBoundary>
      )}
      {(datesSafeMounted || datesSafeOpen) && (
        <AppErrorBoundary compact key="boundary-safe" onRetry={() => setDatesSafeOpen(false)}>
          <Suspense fallback={null}>
            <DatesSafeModal
              open={datesSafeOpen}
              currentUserId={me.user.id}
              partnerId={me.partner?.userId ?? null}
              partnerName={partnerProfile?.name ?? me.partner?.displayName ?? null}
              todayDate={todayDate}
              drive={
                datesState.bundle?.drive ?? {
                  oauthConfigured: false,
                  status: 'disconnected',
                  googleEmail: '',
                  rootFolderId: null,
                  rootFolderUrl: null,
                  lastError: '',
                }
              }
              outfits={ws.outfits}
              wardrobeItems={ws.wardrobeItems}
              fitBuilder={{
                selfName: selfProfile.name,
                canShare: Boolean(me.partner),
                wardrobeCategories: workspace.wardrobeCategories || DEFAULT_WARDROBE_CATEGORIES,
                wardrobeColors: workspace.wardrobeColors ?? [],
                onSaveOutfit: handleSaveOutfit,
                onSaveWardrobeItem: handleSaveWardrobeItem,
                onAddWardrobeCategory: handleAddWardrobeCategory,
                onSaveWardrobeColor: handleAddWardrobeColor,
                onDeleteWardrobeColor: handleDeleteWardrobeColor,
                onRefreshWorkspace: () => ws.refresh(),
              }}
              onClose={() => setDatesSafeOpen(false)}
              onBundleChange={datesState.applyBundle}
              onOpenSettings={() => {
                setAccountMounted(true);
                setIsAccountModalOpen(true);
              }}
              onOpenChatThread={(threadId) => {
                setInboxDeepLinkThreadId(threadId);
                setInboxMounted(true);
                setInboxOpen(true);
              }}
            />
          </Suspense>
        </AppErrorBoundary>
      )}
      {/* Floating background photo upload progress indicator (Dates -> Google Drive) */}
      <FloatingUploadIndicator />
    </div>
    </DatesUploadProvider>
  );

}
