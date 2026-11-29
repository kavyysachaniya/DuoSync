import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Activity, Bell, UserPlus } from 'lucide-react';
import { api, onSessionEnded } from './services/apiClient';
import {
  CareSegment,
  DEFAULT_BODYCARE_CATEGORIES,
  DEFAULT_HAIRCARE_CATEGORIES,
  DEFAULT_SKINCARE_CATEGORIES,
  DEFAULT_WARDROBE_CATEGORIES,
  Me,
  OutfitInput,
  ProfileSlot,
  TopNavSection,
  WardrobeItemInput,
  formatLocalDate,
} from './types';
import { useWorkspace } from './state/useWorkspace';
import { HealthDashboard } from './components/HealthDashboard';
import { SkinDashboard } from './components/SkinDashboard';
import { WardrobeDashboard } from './components/WardrobeDashboard';
import { AccountSheet } from './components/AccountSheet';
import { NotificationInbox } from './components/NotificationInbox';
import { SuggestOutfitSheet } from './components/SuggestOutfitSheet';
import { OnboardingFlow } from './components/OnboardingFlow';
import { UserAvatar } from './components/UserAvatar';
import { LandingPage } from './components/landing/LandingPage';
import { ResetPasswordScreen, VerifyEmailScreen } from './components/EmailLinkScreens';
import { ShampooBottleNavIcon, CollaredShirtNavIcon } from './components/SkinIcons';
import { Button, Skeleton, ToastProvider, useToast } from './components/ui';
import { fade, press, spring, tween } from './design/motion';
import { useReduced } from './design/hooks';

// ── Browser-side private state ───────────────────────────────────────────────
// Nothing here authenticates anyone (the session is an HttpOnly cookie + an in-memory token).
// These are only display preferences and device-local photos, and they never outlive the account that owns them.
const UI_PREF_KEYS = new Set([
  'duosync_active_section',
  'duosync_skin_segment',
  'duosync_wardrobe_active_tab',
  'duosync_wardrobe_selected_category',
]);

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

const LAST_USER_KEY = 'duosync_last_user';

function readView(userId: string): ProfileSlot {
  try {
    return localStorage.getItem(`duosync_view_${userId}`) === 'partner' ? 'partner' : 'self';
  } catch {
    return 'self';
  }
}

const SECTIONS: { id: TopNavSection; label: string; icon: (c: string) => React.ReactNode }[] = [
  { id: 'health', label: 'Health', icon: (c) => <Activity className={c} strokeWidth={1.5} /> },
  { id: 'skin', label: 'Skin', icon: (c) => <ShampooBottleNavIcon className={c} /> },
  { id: 'wardrobe', label: 'Fits', icon: (c) => <CollaredShirtNavIcon className={c} /> },
];

export default function App() {
  return (
    <ToastProvider>
      <Root />
    </ToastProvider>
  );
}

function Root() {
  const toast = useToast();
  const [booting, setBooting] = useState(true);
  const [me, setMe] = useState<Me | null>(null);
  const [link, setLink] = useState<{ kind: 'verify' | 'reset'; token: string } | null>(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get('verify')) return { kind: 'verify', token: q.get('verify')! };
    if (q.get('reset')) return { kind: 'reset', token: q.get('reset')! };
    return null;
  });

  // Establish the session once: legacy bearer tokens are purged, then the HttpOnly cookie restores the account.
  useEffect(() => {
    try {
      localStorage.removeItem('duosync_auth_token');
      localStorage.removeItem('duosync_cached_auth_user');
      localStorage.removeItem('duosync_cached_user_doc');
      localStorage.removeItem('duosync_cached_workspace');
      localStorage.removeItem('duosync_active_slot');
    } catch {
      /* ignore */
    }
    if (link) {
      setBooting(false);
      return;
    }
    api.auth
      .restore()
      .then((restored) => {
        if (restored) adopt(restored);
      })
      .finally(() => setBooting(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** A different account than the one last on this browser must never see its leftovers. */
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

  // The server ended this session (logout elsewhere, password change, revoked): return to the sign-in screen.
  useEffect(() => onSessionEnded(signedOut), [signedOut]);

  const clearLink = () => {
    window.history.replaceState({}, '', window.location.pathname);
    setLink(null);
  };

  if (link?.kind === 'verify') return <VerifyEmailScreen token={link.token} onDone={clearLink} />;
  if (link?.kind === 'reset') return <ResetPasswordScreen token={link.token} onDone={clearLink} />;

  if (booting) return <BootScreen />;
  if (!me) return <LandingPage onAuthSuccess={adopt} />;

  if (me.onboardingStep !== 'done' || !me.workspace || !me.profile?.gender) {
    return (
      <OnboardingFlow
        key={me.user.id}
        me={me}
        onMeChange={adopt}
        onSignOut={async () => {
          await api.auth.logout();
          signedOut();
        }}
      />
    );
  }

  return <Shell key={me.user.id} me={me} setMe={adopt} onSignedOut={signedOut} toastError={(m) => toast(m, 'error')} />;
}

const BootScreen = () => (
  <div className="flex min-h-[100dvh] items-center justify-center bg-black select-none" role="status" aria-label="Loading DuoSync">
    <div className="flex flex-col items-center gap-3">
      <div className="flex h-10 w-10 items-center justify-center rounded-2xl border border-white/10 bg-[#0A0A0F]">
        <span className="h-2 w-2 rounded-full bg-white motion-safe:animate-pulse" />
      </div>
      <p className="font-mono text-[11px] uppercase tracking-wider text-zinc-500">DuoSync</p>
    </div>
  </div>
);

// ── Signed-in application shell ──────────────────────────────────────────────
interface ShellProps {
  me: Me;
  setMe: (me: Me) => void;
  onSignedOut: () => void;
  toastError: (msg: string) => void;
}

function Shell({ me, setMe, onSignedOut, toastError }: ShellProps) {
  const reduced = useReduced();
  const todayDate = useMemo(() => formatLocalDate(new Date()), []);
  const ws = useWorkspace(me, setMe, toastError);
  const { snapshot, selfProfile, partnerProfile, actions } = ws;

  const [section, setSection] = useState<TopNavSection>(() => {
    try {
      const saved = localStorage.getItem('duosync_active_section');
      if (saved === 'health' || saved === 'skin' || saved === 'wardrobe') return saved;
    } catch {
      /* ignore */
    }
    return 'health';
  });
  // Which dashboard is on screen. This is presentation only: it never changes who is signed in.
  const [view, setView] = useState<ProfileSlot>(() => (me.partner ? readView(me.user.id) : 'self'));
  const [selectedDate, setSelectedDate] = useState(todayDate);
  const [accountOpen, setAccountOpen] = useState(false);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [suggestOutfitId, setSuggestOutfitId] = useState<string | null>(null);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [avatar, setAvatar] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem('duosync_active_section', section);
    } catch {
      /* ignore */
    }
  }, [section]);

  useEffect(() => {
    try {
      localStorage.setItem(`duosync_view_${me.user.id}`, view);
    } catch {
      /* ignore */
    }
  }, [view, me.user.id]);

  // If the partner goes away while viewing their dashboard, fall back to your own.
  useEffect(() => {
    if (!me.partner && view === 'partner') setView('self');
  }, [me.partner, view]);

  useEffect(() => {
    const read = () => {
      try {
        setAvatar(localStorage.getItem(`duosync_avatar_${me.user.id}`));
      } catch {
        setAvatar(null);
      }
    };
    read();
    window.addEventListener('duosync-avatar-updated', read);
    return () => window.removeEventListener('duosync-avatar-updated', read);
  }, [me.user.id]);

  // Keep scroll position per section across reloads.
  useEffect(() => {
    const onScroll = () => {
      try {
        sessionStorage.setItem(`duosync_scroll_${section}`, String(window.scrollY));
      } catch {
        /* ignore */
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [section]);
  const firstPaint = useRef(true);
  useEffect(() => {
    let y = 0;
    try {
      y = Number(sessionStorage.getItem(`duosync_scroll_${section}`)) || 0;
    } catch {
      /* ignore */
    }
    if (firstPaint.current && y === 0) {
      firstPaint.current = false;
      return;
    }
    firstPaint.current = false;
    requestAnimationFrame(() => window.scrollTo({ top: y, left: 0, behavior: 'instant' as ScrollBehavior }));
  }, [section]);

  const activeProfile = view === 'partner' && partnerProfile ? partnerProfile : selfProfile;
  const otherProfile = activeProfile?.slot === 'partner' ? selfProfile : partnerProfile;
  const readOnly = activeProfile?.slot === 'partner';

  const workspace = me.workspace!;
  const unread = me.unreadNotifications;
  const setUnread = useCallback((n: number) => setMe({ ...me, unreadNotifications: n }), [me, setMe]);

  const addSubCategory = useCallback(
    async (segment: CareSegment, name: string) => {
      const key = segment === 'skincare' ? 'skincareCategories' : segment === 'haircare' ? 'haircareCategories' : 'bodycareCategories';
      const list = workspace[key];
      if (!name.trim() || list.includes(name.trim())) return;
      try {
        setMe(await api.workspace.updateSettings({ [key]: [...list, name.trim()] }));
      } catch (err) {
        toastError(err instanceof Error ? err.message : 'Could not add that category.');
      }
    },
    [workspace, setMe, toastError]
  );

  const saveItem = useCallback(
    (input: WardrobeItemInput, id?: string) => actions.saveWardrobeItem({ ...input, shared: input.profileSlot === 'shared' }, id).then(() => undefined),
    [actions]
  );
  const saveOutfit = useCallback(
    (input: OutfitInput, id?: string) => actions.saveOutfit({ ...input, shared: input.profileSlot === 'shared' }, id).then(() => undefined),
    [actions]
  );

  if (!activeProfile || !selfProfile) return <BootScreen />;

  const ready = Boolean(snapshot);
  const switchView = (next: ProfileSlot) => {
    if (next === 'partner' && !partnerProfile) return;
    setView(next);
  };

  return (
    <div className="flex min-h-screen flex-col bg-black pb-20 font-sans text-zinc-100 selection:bg-rose-500 selection:text-white sm:pb-8">
      <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-black/85 px-3 pb-2 pt-[max(0.6rem,env(safe-area-inset-top,0px))] backdrop-blur-xl sm:px-8">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 sm:gap-3">
          <a
            href="#dashboard"
            onClick={(e) => {
              e.preventDefault();
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="group flex shrink-0 items-center gap-2 select-none"
            aria-label="DuoSync home"
          >
            <span className="flex h-4 w-4 items-center justify-center rounded-full border border-white/25 transition-colors group-hover:border-white/50">
              <span className="h-1.5 w-1.5 rounded-full bg-white" />
            </span>
            <span className="whitespace-nowrap text-[17px] font-semibold tracking-[-0.025em] text-white">DuoSync</span>
          </a>

          <SectionNav className="hidden sm:flex" section={section} onChange={setSection} size="sm" />

          <div className="flex shrink-0 items-center gap-1">
            <motion.button
              type="button"
              {...press}
              onClick={() => setInboxOpen(true)}
              aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
              className="relative flex h-11 w-11 items-center justify-center rounded-full text-zinc-300 transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              <Bell className="h-[21px] w-[21px]" strokeWidth={1.6} />
              <AnimatePresence>
                {unread > 0 && (
                  <motion.span
                    key="badge"
                    initial={{ scale: reduced ? 1 : 0.4, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1, transition: spring.snappy }}
                    exit={{ scale: reduced ? 1 : 0.4, opacity: 0, transition: tween.fast }}
                    className="absolute right-1 top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold leading-none text-white ring-2 ring-black"
                  >
                    {unread > 9 ? '9+' : unread}
                  </motion.span>
                )}
              </AnimatePresence>
            </motion.button>
            <button
              type="button"
              onClick={() => setAccountOpen(true)}
              aria-label="Account and partner settings"
              className="flex h-11 w-11 items-center justify-center rounded-full transition-transform active:scale-95"
            >
              <UserAvatar name={selfProfile.name} photoUrl={avatar} size="md" />
            </button>
          </div>
        </div>

        {/* Dashboard switcher: your own dashboard first, your partner's second. Labels come from each person's saved gender. */}
        <div className="mx-auto mt-2 max-w-6xl sm:max-w-md">
          {partnerProfile ? (
            <div role="tablist" aria-label="Dashboard" className="relative grid grid-cols-2 rounded-full border border-white/10 bg-[#0A0A0F] p-1">
              {[selfProfile, partnerProfile].map((p) => {
                const on = activeProfile.slot === p.slot;
                return (
                  <button
                    key={p.slot}
                    type="button"
                    role="tab"
                    aria-selected={on}
                    onClick={() => switchView(p.slot)}
                    className={`relative flex min-h-[44px] min-w-0 flex-col items-center justify-center rounded-full px-2 transition-colors ${on ? 'text-zinc-950' : 'text-zinc-400 hover:text-white'}`}
                  >
                    {on && <motion.span layoutId="dashboardPill" transition={reduced ? { duration: 0 } : spring.sheet} className="absolute inset-0 rounded-full bg-white" />}
                    <span className="relative z-10 text-[13px] font-semibold leading-tight">{p.role}</span>
                    <span className={`relative z-10 max-w-full text-[10px] leading-tight line-clamp-1 ${on ? 'text-zinc-600' : 'text-zinc-500'}`}>{p.slot === 'self' ? `${p.name} (you)` : p.name}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setAccountOpen(true)}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full border border-dashed border-white/15 text-[13px] font-medium text-zinc-400 transition-colors hover:border-white/30 hover:text-white"
            >
              <UserPlus className="h-4 w-4" /> Invite your partner to see their dashboard
            </button>
          )}
        </div>
      </header>

      <main className="mx-auto min-h-[calc(100dvh-12rem)] w-full max-w-6xl min-w-0 flex-1 px-3 pb-[calc(5.5rem+env(safe-area-inset-bottom,0px))] pt-3 sm:px-6 sm:pb-12 sm:pt-5">
        {!ready ? (
          <LoadingSkeleton error={ws.loadError} onRetry={ws.refresh} />
        ) : (
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={`${section}-${activeProfile.slot}`} variants={fade} initial="hidden" animate="show" exit="exit">
              {section === 'health' ? (
                <HealthDashboard
                  profile={activeProfile}
                  partnerProfile={otherProfile}
                  readOnly={readOnly}
                  selectedDate={selectedDate}
                  todayDate={todayDate}
                  onSelectDate={setSelectedDate}
                  logsByDate={ws.healthLogsBySlot[activeProfile.slot]}
                  partnerTodayLog={otherProfile ? ws.healthLogsBySlot[otherProfile.slot][todayDate] : undefined}
                  onSaveHealthLog={actions.saveHealthLog}
                  onUpdateProfileGoals={(g) => actions.updateGoals(g)}
                  onSwitchToPartner={() => switchView(activeProfile.slot === 'self' ? 'partner' : 'self')}
                />
              ) : section === 'skin' ? (
                <SkinDashboard
                  profile={activeProfile}
                  readOnly={readOnly}
                  canShare={Boolean(me.partner)}
                  currency={workspace.currency || '₹'}
                  todayDate={todayDate}
                  products={ws.products}
                  completionSet={ws.completionSet}
                  skincareCategories={workspace.skincareCategories || DEFAULT_SKINCARE_CATEGORIES}
                  haircareCategories={workspace.haircareCategories || DEFAULT_HAIRCARE_CATEGORIES}
                  bodycareCategories={workspace.bodycareCategories || DEFAULT_BODYCARE_CATEGORIES}
                  actions={actions}
                  onAddSubCategory={addSubCategory}
                />
              ) : (
                <WardrobeDashboard
                  profile={activeProfile}
                  partnerProfile={otherProfile}
                  readOnly={readOnly}
                  items={ws.wardrobeItems}
                  outfits={ws.outfits}
                  wardrobeCategories={workspace.wardrobeCategories || DEFAULT_WARDROBE_CATEGORIES}
                  onSaveItem={saveItem}
                  onDeleteItem={actions.deleteWardrobeItem}
                  onSaveOutfit={saveOutfit}
                  onDeleteOutfit={actions.deleteOutfit}
                  onSuggestOutfit={(id) => {
                    setSuggestOutfitId(id);
                    setSuggestOpen(true);
                  }}
                />
              )}
            </motion.div>
          </AnimatePresence>
        )}
      </main>

      {/* Mobile floating navigation */}
      <div className="fixed inset-x-0 bottom-[max(0.75rem,env(safe-area-inset-bottom,0px))] z-40 mx-auto w-[min(92%,360px)] sm:hidden">
        <SectionNav section={section} onChange={setSection} size="lg" floating />
      </div>

      <AccountSheet open={accountOpen} onClose={() => setAccountOpen(false)} me={me} onMeChange={setMe} onSignedOut={onSignedOut} />
      <NotificationInbox
        open={inboxOpen}
        onClose={() => setInboxOpen(false)}
        syncVersion={snapshot?.version ?? 0}
        onUnreadChange={setUnread}
        onOpenFits={() => {
          setSection('wardrobe');
          if (partnerProfile) setView('partner');
        }}
      />
      <SuggestOutfitSheet
        open={suggestOpen}
        onClose={() => setSuggestOpen(false)}
        partnerName={partnerProfile?.name ?? 'your partner'}
        outfits={ws.outfits.filter((o) => o.profileSlot === 'self' || o.profileSlot === 'shared')}
        items={ws.wardrobeItems}
        initialOutfitId={suggestOutfitId}
      />
    </div>
  );
}

const SectionNav: React.FC<{
  section: TopNavSection;
  onChange: (s: TopNavSection) => void;
  size: 'sm' | 'lg';
  floating?: boolean;
  className?: string;
}> = ({ section, onChange, size, floating, className = '' }) => {
  const reduced = useReduced();
  const id = floating ? 'navPillMobile' : 'navPillDesktop';
  return (
    <nav
      aria-label="Primary"
      className={`relative items-center overflow-hidden rounded-full border ${floating ? 'flex border-white/10 bg-[#0A0A0F]/95 p-1.5 shadow-2xl shadow-black backdrop-blur-xl' : 'border-white/10 bg-[#0A0A0F] p-1'} ${className}`}
    >
      {SECTIONS.map((s) => {
        const on = section === s.id;
        return (
          <button
            key={s.id}
            type="button"
            aria-current={on ? 'page' : undefined}
            onClick={() => onChange(s.id)}
            className={`relative z-10 flex items-center justify-center gap-1.5 rounded-full text-xs font-semibold transition-colors ${size === 'lg' ? 'min-h-[46px] flex-1' : 'min-h-[44px] px-5'} ${on ? 'text-zinc-950' : 'text-white/60 hover:text-white'}`}
          >
            {on && <motion.span layoutId={id} transition={reduced ? { duration: 0 } : spring.sheet} className="absolute inset-0 -z-10 rounded-full bg-white" />}
            {s.icon(size === 'lg' ? 'h-4 w-4' : 'h-3.5 w-3.5')}
            <span>{s.label}</span>
          </button>
        );
      })}
    </nav>
  );
};

const LoadingSkeleton: React.FC<{ error: string | null; onRetry: () => void }> = ({ error, onRetry }) => (
  <div className="space-y-4" aria-busy={!error}>
    {error ? (
      <div role="alert" className="space-y-3 rounded-3xl border border-white/10 bg-[#0A0A0F] p-6 text-center">
        <p className="text-base font-semibold text-white">We couldn’t load your data</p>
        <p className="mx-auto max-w-sm text-sm leading-relaxed text-zinc-400">{error}</p>
        <Button variant="secondary" onClick={onRetry}>Try again</Button>
      </div>
    ) : (
      <>
        <Skeleton className="h-16" />
        <Skeleton className="h-12" />
        <div className="grid grid-cols-2 gap-3">
          <Skeleton className="h-56" />
          <Skeleton className="h-56" />
        </div>
      </>
    )}
  </div>
);
