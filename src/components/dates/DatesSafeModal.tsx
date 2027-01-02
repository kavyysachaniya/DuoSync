// Stealth Couple Secret Safe Album (accessed exclusively via long-press on the Dates tab).
// Features a custom 4-digit number-only passcode screen (Snapchat My Eyes Only style),
// exact Date Memories Bento UI + MemoryDetailSheet (edit, sort, reorder, photo editor, outfits, upload),
// and instant re-lock on close or app backgrounding.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Delete, Fingerprint, KeyRound, Loader2, Lock, Plus, RotateCcw, Search, SlidersHorizontal, X } from 'lucide-react';
import { api } from '../../services/apiClient';
import {
  clearBiometricEnrollment,
  enrollSafeBiometric,
  hasBiometricEnrollment,
  isBiometricSupported,
  verifySafeBiometric,
} from '../../utils/safeBiometrics';
import type {
  DateMemoryDoc,
  DatesBundle,
  OutfitDoc,
  WardrobeItemDoc,
  WorkspaceDriveInfo,
} from '../../types';
import { useBackLayer } from '../../design/backStack';
import { useScrollLock } from '../../design/hooks';
import { Button, Sheet, useToast } from '../ui';
import { InlineSortButton, type SortOption } from '../shared/SortableControls';
import { MemoriesGrid } from './MemoriesGrid';
import { MemoryDetailSheet } from './MemoryDetailSheet';
import type { DateFitBuilderConfig } from './DateFitPickerSheet';

type SafeMemorySortKey = 'newest' | 'oldest' | 'title';

const SAFE_MEMORY_SORT_OPTIONS: ReadonlyArray<SortOption<SafeMemorySortKey>> = [
  { id: 'newest', label: 'Newest First' },
  { id: 'oldest', label: 'Oldest First' },
  { id: 'title', label: 'Title A–Z' },
];

interface DatesSafeModalProps {
  open: boolean;
  currentUserId: string;
  partnerId: string | null;
  partnerName: string | null;
  todayDate: string;
  drive: WorkspaceDriveInfo;
  outfits: OutfitDoc[];
  wardrobeItems: WardrobeItemDoc[];
  fitBuilder?: DateFitBuilderConfig;
  onClose: () => void;
  onBundleChange: (bundle: DatesBundle) => void;
  onOpenSettings: () => void;
  onOpenChatThread?: (threadId: string) => void;
}

const KEYPAD_ROWS: ReadonlyArray<ReadonlyArray<string>> = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
];

export const DatesSafeModal: React.FC<DatesSafeModalProps> = ({
  open,
  currentUserId,
  partnerId,
  partnerName,
  todayDate,
  drive,
  outfits,
  wardrobeItems,
  fitBuilder,
  onClose,
  onBundleChange,
  onOpenSettings,
  onOpenChatThread,
}) => {
  const toast = useToast();
  useScrollLock(open);

  const [checking, setChecking] = useState(true);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [safeToken, setSafeToken] = useState<string | null>(null);
  const [memories, setMemories] = useState<DateMemoryDoc[]>([]);

  const [pin, setPin] = useState('');
  const [setupFirstPin, setSetupFirstPin] = useState<string | null>(null);
  const [shakeKey, setShakeKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [memorySort, setMemorySort] = useState<SafeMemorySortKey>('newest');
  const [yearFilter, setYearFilter] = useState<string>('all');
  const [filterOpen, setFilterOpen] = useState(false);

  const [memorySheetOpen, setMemorySheetOpen] = useState(false);
  const [selectedMemoryId, setSelectedMemoryId] = useState<string | null>(null);
  const [bioSupported, setBioSupported] = useState(false);
  const [bioEnrolled, setBioEnrolled] = useState(false);
  const [bioBusy, setBioBusy] = useState(false);

  const mountedRef = useRef(true);
  const submitTimerRef = useRef<number | null>(null);
  const suspendLockUntilRef = useRef<number>(0);
  const lastVerifiedPinRef = useRef<string | null>(null);
  const bioAutoTriedRef = useRef(false);

  const suspendAutoLockBriefly = useCallback((ms = 45_000) => {
    suspendLockUntilRef.current = Date.now() + ms;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (submitTimerRef.current != null) window.clearTimeout(submitTimerRef.current);
    };
  }, []);

  const clearSubmitTimer = useCallback(() => {
    if (submitTimerRef.current != null) {
      window.clearTimeout(submitTimerRef.current);
      submitTimerRef.current = null;
    }
  }, []);

  const lockAndReset = useCallback(() => {
    clearSubmitTimer();
    setSafeToken(null);
    setMemories([]);
    setPin('');
    setSetupFirstPin(null);
    setError(null);
    setBusy(false);
    setSearchOpen(false);
    setSearchQuery('');
    setYearFilter('all');
    setFilterOpen(false);
    setMemorySheetOpen(false);
    setSelectedMemoryId(null);
    setBioBusy(false);
    lastVerifiedPinRef.current = null;
    bioAutoTriedRef.current = false;
  }, [clearSubmitTimer]);

  const handleCloseAndLock = useCallback(() => {
    lockAndReset();
    onClose();
  }, [lockAndReset, onClose]);

  const selectedMemory = useMemo(
    () => (selectedMemoryId ? memories.find((m) => m.id === selectedMemoryId) ?? null : null),
    [memories, selectedMemoryId]
  );

  useEffect(() => {
    if (memorySheetOpen && selectedMemoryId && !memories.some((m) => m.id === selectedMemoryId)) {
      setMemorySheetOpen(false);
    }
  }, [memorySheetOpen, selectedMemoryId, memories]);

  useBackLayer(open && filterOpen, () => setFilterOpen(false));
  useBackLayer(open && searchOpen && !memorySheetOpen && !filterOpen, () => {
    setSearchOpen(false);
    setSearchQuery('');
  });
  useBackLayer(open && !memorySheetOpen && !filterOpen && !searchOpen, handleCloseAndLock, !busy);

  // Immediately lock and close when backgrounding / switching apps (unless system photo picker was just opened)
  useEffect(() => {
    if (!open) return;
    const onVis = () => {
      if (document.visibilityState === 'hidden') {
        if (Date.now() < suspendLockUntilRef.current) return;
        handleCloseAndLock();
      } else if (document.visibilityState === 'visible') {
        // Re-arm instant locking shortly after returning from file picker / external sheet
        window.setTimeout(() => {
          suspendLockUntilRef.current = 0;
        }, 600);
      }
    };
    const onFocus = () => {
      if (suspendLockUntilRef.current > 0) {
        window.setTimeout(() => {
          suspendLockUntilRef.current = 0;
        }, 600);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('focus', onFocus);
    };
  }, [open, handleCloseAndLock]);

  const loadSafeStatus = useCallback(() => {
    setChecking(true);
    setError(null);
    return api.dates
      .safeStatus()
      .then((res) => {
        if (!mountedRef.current) return;
        setConfigured(res.configured);
      })
      .catch((err) => {
        if (!mountedRef.current) return;
        setError(err instanceof Error ? err.message : 'Could not open Safe.');
      })
      .finally(() => {
        if (mountedRef.current) setChecking(false);
      });
  }, []);

  useEffect(() => {
    if (!open || !currentUserId) return;
    let active = true;
    void Promise.all([isBiometricSupported(), hasBiometricEnrollment(currentUserId)]).then(([sup, enr]) => {
      if (!active || !mountedRef.current) return;
      setBioSupported(sup);
      setBioEnrolled(enr);
    });
    return () => {
      active = false;
    };
  }, [open, currentUserId]);
  useEffect(() => {
    if (!open) {
      suspendLockUntilRef.current = 0;
      lockAndReset();
      setConfigured(null);
      return;
    }
    void loadSafeStatus();
  }, [open, lockAndReset, loadSafeStatus]);

  const triggerShake = useCallback((msg: string) => {
    setError(msg);
    setPin('');
    setShakeKey((k) => k + 1);
    try {
      navigator.vibrate?.([20, 40, 20]);
    } catch {
      /* ignore */
    }
  }, []);

  const triggerBiometricUnlock = useCallback(
    async (silentOnCancel = false) => {
      if (!currentUserId || busy || bioBusy || safeToken || configured !== true) return;
      setBioBusy(true);
      setError(null);
      suspendAutoLockBriefly(60_000);
      try {
        const pinFromBio = await verifySafeBiometric(currentUserId);
        if (!mountedRef.current) return;
        const res = await api.dates.safeUnlock(pinFromBio);
        if (!mountedRef.current) return;
        lastVerifiedPinRef.current = pinFromBio;
        setSafeToken(res.safeToken);
        setMemories(res.memories ?? []);
        setPin('');
      } catch (err) {
        if (!mountedRef.current) return;
        const msg = err instanceof Error ? err.message : 'Biometric unlock failed.';
        if (msg.toLowerCase().includes('incorrect safe password')) {
          await clearBiometricEnrollment(currentUserId);
          setBioEnrolled(false);
          triggerShake('Passcode changed — enter your new 4-digit PIN.');
        } else if (!silentOnCancel) {
          setError(msg);
        }
      } finally {
        suspendLockUntilRef.current = 0;
        if (mountedRef.current) setBioBusy(false);
      }
    },
    [currentUserId, busy, bioBusy, safeToken, configured, suspendAutoLockBriefly, triggerShake]
  );

  // Default to Face ID / Fingerprint first when opening Safe on an enrolled device
  useEffect(() => {
    if (!open) {
      bioAutoTriedRef.current = false;
      return;
    }
    if (
      !checking &&
      !safeToken &&
      configured === true &&
      bioSupported &&
      bioEnrolled &&
      !bioAutoTriedRef.current &&
      !busy &&
      !bioBusy
    ) {
      bioAutoTriedRef.current = true;
      void triggerBiometricUnlock(true);
    }
  }, [open, checking, safeToken, configured, bioSupported, bioEnrolled, busy, bioBusy, triggerBiometricUnlock]);

  const submitPin = useCallback(
    async (entered: string) => {
      if (!/^\d{4}$/.test(entered) || busy) return;
      if (configured === false) {
        if (setupFirstPin === null) {
          setSetupFirstPin(entered);
          setPin('');
          setError(null);
          return;
        }
        if (entered !== setupFirstPin) {
          triggerShake('Passcodes did not match. Try again.');
          return;
        }
        setBusy(true);
        setError(null);
        try {
          const res = await api.dates.safeSetup(entered);
          if (!mountedRef.current) return;
          lastVerifiedPinRef.current = entered;
          setSafeToken(res.safeToken);
          setConfigured(true);
          setSetupFirstPin(null);
          setPin('');
          setMemories([]);
          toast('4-digit Safe passcode saved');
        } catch (err) {
          if (mountedRef.current) {
            triggerShake(err instanceof Error ? err.message : 'Could not set Safe passcode.');
          }
        } finally {
          if (mountedRef.current) setBusy(false);
        }
        return;
      }

      if (configured === true) {
        setBusy(true);
        setError(null);
        try {
          const res = await api.dates.safeUnlock(entered);
          if (!mountedRef.current) return;
          lastVerifiedPinRef.current = entered;
          setSafeToken(res.safeToken);
          setMemories(res.memories ?? []);
          setPin('');
        } catch (err) {
          if (mountedRef.current) {
            triggerShake(err instanceof Error ? err.message : 'Incorrect passcode.');
          }
        } finally {
          if (mountedRef.current) setBusy(false);
        }
      }
    },
    [busy, configured, setupFirstPin, toast, triggerShake]
  );

  const pressDigit = useCallback(
    (digit: string) => {
      if (busy || checking || safeToken || configured === null) return;
      if (!/^\d$/.test(digit)) return;
      setError(null);
      setPin((prev) => {
        if (prev.length >= 4) return prev;
        const next = prev + digit;
        try {
          navigator.vibrate?.(6);
        } catch {
          /* ignore */
        }
        if (next.length === 4) {
          clearSubmitTimer();
          submitTimerRef.current = window.setTimeout(() => {
            submitTimerRef.current = null;
            void submitPin(next);
          }, 110);
        }
        return next;
      });
    },
    [busy, checking, safeToken, configured, clearSubmitTimer, submitPin]
  );

  const pressBackspace = useCallback(() => {
    if (busy || checking || safeToken) return;
    clearSubmitTimer();
    setError(null);
    setPin((prev) => prev.slice(0, -1));
  }, [busy, checking, safeToken, clearSubmitTimer]);

  useEffect(() => {
    if (!open || safeToken || checking || configured === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^\d$/.test(e.key)) {
        e.preventDefault();
        pressDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        pressBackspace();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, safeToken, checking, configured, pressDigit, pressBackspace]);

  const memoryYears = useMemo(() => {
    const yrs = new Set<string>();
    memories.forEach((m) => yrs.add(m.memoryDate.slice(0, 4)));
    return Array.from(yrs).sort((a, b) => b.localeCompare(a));
  }, [memories]);

  const totalSafePhotos = useMemo(
    () => memories.reduce((sum, m) => sum + m.photos.length, 0),
    [memories]
  );

  const sortedMemories = useMemo(() => {
    const arr = [...memories];
    if (memorySort === 'oldest') {
      arr.sort((a, b) => a.memoryDate.localeCompare(b.memoryDate) || a.createdAt.localeCompare(b.createdAt));
    } else if (memorySort === 'title') {
      arr.sort((a, b) => a.title.localeCompare(b.title) || b.memoryDate.localeCompare(a.memoryDate));
    } else {
      arr.sort((a, b) => b.memoryDate.localeCompare(a.memoryDate) || b.createdAt.localeCompare(a.createdAt));
    }
    return arr;
  }, [memories, memorySort]);

  if (typeof document === 'undefined') return null;

  const isConfirmStep = configured === false && setupFirstPin !== null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          key="dates-safe-modal"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-[48] bg-black flex flex-col"
          role="dialog"
          aria-modal="true"
          aria-label="Private Safe"
        >
          {/* Clean Safe Header: Safe icon + title + counts on left; Add (+) beside Close (X) on right */}
          <header className="shrink-0 min-h-[3.5rem] px-4 border-b border-white/[0.08] bg-black/90 backdrop-blur-xl flex items-center justify-between gap-2 pt-[env(safe-area-inset-top,0px)]">
            <div className="flex items-center gap-2.5 min-w-0 py-2">
              <span className="w-8 h-8 rounded-full bg-white/[0.07] border border-white/10 flex items-center justify-center text-accent-300 shrink-0">
                <Lock className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <h2 className="text-sm font-bold font-display text-white truncate">Memories Safe</h2>
                {safeToken && (
                  <p className="text-[11px] text-zinc-400">
                    {memories.length} {memories.length === 1 ? 'memory' : 'memories'} · {totalSafePhotos}{' '}
                    {totalSafePhotos === 1 ? 'photo' : 'photos'}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {safeToken && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedMemoryId(null);
                    setMemorySheetOpen(true);
                  }}
                  aria-label="Add Safe Memory"
                  title="Add Safe Memory"
                  className="w-10 h-10 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 flex items-center justify-center transition-transform active:scale-95 cursor-pointer"
                >
                  <Plus className="w-4 h-4" strokeWidth={2.5} />
                </button>
              )}

              <button
                type="button"
                onClick={handleCloseAndLock}
                aria-label="Close Safe"
                className="w-10 h-10 rounded-full bg-white/[0.07] hover:bg-white/[0.14] border border-white/10 text-zinc-200 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </header>

          {/* Safe Toolbar Strip: Biometric on far left; Search, Sort, Filter (SVG icons) + Lock on far right */}
          {safeToken && (
            <div className="shrink-0 px-3.5 sm:px-6 py-2.5 border-b border-white/[0.08] bg-black/80 backdrop-blur-xl">
              <div className="max-w-4xl mx-auto space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  {/* Leftmost: Biometric Quick-Unlock */}
                  <div className="flex items-center shrink-0">
                    {bioSupported && (bioEnrolled || Boolean(lastVerifiedPinRef.current)) && (
                      <button
                        type="button"
                        disabled={bioBusy}
                        onClick={async () => {
                          if (bioEnrolled) {
                            setBioBusy(true);
                            try {
                              await clearBiometricEnrollment(currentUserId);
                              setBioEnrolled(false);
                              toast('Biometric unlock removed on this device');
                            } finally {
                              setBioBusy(false);
                            }
                            return;
                          }
                          if (!lastVerifiedPinRef.current) return;
                          setBioBusy(true);
                          suspendAutoLockBriefly(60_000);
                          try {
                            await enrollSafeBiometric({
                              userId: currentUserId,
                              pin: lastVerifiedPinRef.current,
                            });
                            if (!mountedRef.current) return;
                            setBioEnrolled(true);
                            toast('Face ID / Fingerprint unlock enabled as default on this device');
                          } catch (err) {
                            if (mountedRef.current) {
                              toast(err instanceof Error ? err.message : 'Could not enable biometrics.', 'error');
                            }
                          } finally {
                            suspendLockUntilRef.current = 0;
                            if (mountedRef.current) setBioBusy(false);
                          }
                        }}
                        aria-label={bioEnrolled ? 'Disable biometric unlock' : 'Enable biometric unlock'}
                        title={bioEnrolled ? 'Face ID / Fingerprint enabled (tap to disable)' : 'Enable Face ID / Fingerprint unlock'}
                        className={`relative w-9 h-9 rounded-full border flex items-center justify-center cursor-pointer transition-colors disabled:opacity-50 ${
                          bioEnrolled
                            ? 'bg-accent-500/20 border-accent-400/45 text-accent-300 hover:bg-accent-500/30'
                            : 'bg-white/[0.07] border-white/10 text-zinc-200 hover:bg-white/[0.14]'
                        }`}
                      >
                        <Fingerprint className="w-4 h-4" />
                        {bioEnrolled && (
                          <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-accent-400" />
                        )}
                      </button>
                    )}
                  </div>

                  {/* Right side: SVG-only Search, Sort, Filter + Lock on rightmost */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    {memories.length > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            if (searchOpen) setSearchQuery('');
                            setSearchOpen((v) => !v);
                          }}
                          aria-label="Search hidden memories"
                          title="Search"
                          className={`w-9 h-9 rounded-full border flex items-center justify-center cursor-pointer transition-colors ${
                            searchOpen
                              ? 'bg-white text-zinc-950 border-white'
                              : 'bg-white/[0.07] hover:bg-white/[0.14] border-white/10 text-zinc-200'
                          }`}
                        >
                          <Search className="w-4 h-4" />
                        </button>

                        <InlineSortButton
                          options={SAFE_MEMORY_SORT_OPTIONS}
                          sortKey={memorySort}
                          onChangeSort={(k) => setMemorySort(k as SafeMemorySortKey)}
                          itemCount={sortedMemories.length}
                          triggerClassName="!w-9 !h-9 !rounded-full"
                        />

                        <button
                          type="button"
                          onClick={() => setFilterOpen(true)}
                          aria-label="Filter hidden memories by year"
                          title={yearFilter === 'all' ? 'Filter by year' : `Filtered: ${yearFilter}`}
                          className={`relative w-9 h-9 rounded-full border flex items-center justify-center cursor-pointer transition-colors ${
                            yearFilter !== 'all'
                              ? 'bg-white text-zinc-950 border-white'
                              : 'bg-white/[0.07] hover:bg-white/[0.14] border-white/10 text-zinc-200'
                          }`}
                        >
                          <SlidersHorizontal className="w-4 h-4" />
                          {yearFilter !== 'all' && (
                            <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-zinc-950" />
                          )}
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      onClick={handleCloseAndLock}
                      aria-label="Lock Safe"
                      title="Lock Safe"
                      className="h-9 px-3 rounded-full bg-white/[0.07] hover:bg-white/[0.14] border border-white/10 text-xs font-semibold text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <Lock className="w-3.5 h-3.5" />
                      <span>Lock</span>
                    </button>
                  </div>
                </div>

                {searchOpen && memories.length > 0 && (
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="search"
                      autoFocus
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search safe memories, venues, notes..."
                      className="w-full h-10 rounded-full bg-[#0A0A0F] border border-white/12 pl-9 pr-4 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-white/30"
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Body */}
          <div className="flex-1 min-h-0 overflow-y-auto px-3.5 sm:px-6 py-5 pb-[max(2rem,env(safe-area-inset-bottom,0px))]">
            {checking ? (
              <div className="h-full flex items-center justify-center">
                <Loader2 className="w-6 h-6 animate-spin text-zinc-400" />
              </div>
            ) : !safeToken && configured === null ? (
              <div className="min-h-full flex items-center justify-center p-4">
                <div className="w-full max-w-xs rounded-[24px] bg-[#0A0A0F] border border-white/10 p-4 text-center space-y-3.5">
                  <div className="w-11 h-11 rounded-[12px] bg-white/[0.06] border border-white/10 text-zinc-300 flex items-center justify-center mx-auto">
                    <Lock className="w-5 h-5" />
                  </div>
                  <div className="space-y-1">
                    <h3 className="text-sm font-semibold text-white">Couldn’t open Safe</h3>
                    <p className="text-xs text-zinc-400 leading-relaxed">
                      {error || 'Check your connection and try again.'}
                    </p>
                  </div>
                  <Button type="button" block onClick={() => void loadSafeStatus()}>
                    Retry
                  </Button>
                </div>
              </div>
            ) : !safeToken ? (
              /* Custom Snapchat My Eyes Only–inspired 4-digit Number-Only Passcode Screen */
              <div className="min-h-full flex flex-col items-center justify-center py-2">
                <div className="w-full max-w-[300px] mx-auto flex flex-col items-center">
                  <div className="w-12 h-12 rounded-2xl bg-white/[0.06] border border-white/10 text-accent-300 flex items-center justify-center mb-4">
                    {configured ? <Lock className="w-5 h-5" /> : <KeyRound className="w-5 h-5" />}
                  </div>

                  <h3 className="text-xl font-bold font-display text-white tracking-tight text-center">
                    {configured ? 'Enter Passcode' : isConfirmStep ? 'Confirm Passcode' : 'Create Passcode'}
                  </h3>
                  <p className="mt-1.5 text-xs text-zinc-400 text-center max-w-[250px] leading-relaxed">
                    {configured
                      ? 'Enter your 4-digit Safe passcode'
                      : isConfirmStep
                        ? 'Re-enter your 4-digit passcode to lock it in'
                        : 'Choose a 4-digit number passcode for your Safe'}
                  </p>

                  <motion.div
                    key={shakeKey}
                    animate={shakeKey > 0 ? { x: [0, -10, 10, -8, 8, -4, 4, 0] } : { x: 0 }}
                    transition={{ duration: 0.36 }}
                    className="flex items-center justify-center gap-5 my-7"
                    aria-label={`${pin.length} of 4 digits entered`}
                  >
                    {[0, 1, 2, 3].map((idx) => {
                      const filled = idx < pin.length;
                      return (
                        <motion.span
                          key={idx}
                          animate={{
                            scale: busy ? [1, 0.85, 1] : filled ? 1.12 : 1,
                            opacity: busy ? 0.55 : 1,
                          }}
                          transition={
                            busy
                              ? { repeat: Infinity, duration: 0.8, delay: idx * 0.1 }
                              : { type: 'spring', stiffness: 460, damping: 26 }
                          }
                          className={`w-3.5 h-3.5 rounded-full transition-colors duration-150 ${
                            filled
                              ? 'bg-white shadow-[0_0_12px_rgba(255,255,255,0.4)]'
                              : 'border-[1.5px] border-white/30 bg-transparent'
                          }`}
                        />
                      );
                    })}
                  </motion.div>

                  <div className="min-h-[22px] mb-4 flex items-center justify-center text-center">
                    {busy ? (
                      <span className="text-[11px] font-medium text-zinc-400">Verifying…</span>
                    ) : error ? (
                      <span className="text-xs font-medium text-rose-400">{error}</span>
                    ) : null}
                  </div>

                  <div
                    className="grid grid-cols-3 gap-x-5 gap-y-3.5 w-full max-w-[264px]"
                    role="group"
                    aria-label="Passcode keypad"
                  >
                    {KEYPAD_ROWS.flat().map((digit) => (
                      <button
                        key={digit}
                        type="button"
                        disabled={busy}
                        onClick={() => pressDigit(digit)}
                        className="w-[72px] h-[72px] mx-auto rounded-full bg-white/[0.06] hover:bg-white/[0.12] active:bg-white/[0.22] border border-white/[0.09] text-2xl font-medium text-white tabular-nums flex items-center justify-center transition-all active:scale-90 select-none touch-manipulation cursor-pointer disabled:opacity-40"
                      >
                        {digit}
                      </button>
                    ))}

                    {isConfirmStep ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          clearSubmitTimer();
                          setSetupFirstPin(null);
                          setPin('');
                          setError(null);
                        }}
                        aria-label="Start over"
                        className="w-[72px] h-[72px] mx-auto rounded-full text-xs font-medium text-zinc-400 hover:text-white active:scale-90 flex flex-col items-center justify-center gap-0.5 select-none touch-manipulation cursor-pointer"
                      >
                        <RotateCcw className="w-4 h-4" />
                        <span className="text-[10px]">Reset</span>
                      </button>
                    ) : configured === true && bioSupported && bioEnrolled ? (
                      <button
                        type="button"
                        disabled={busy || bioBusy}
                        onClick={() => void triggerBiometricUnlock(false)}
                        aria-label="Unlock with Face ID or Fingerprint"
                        title="Unlock with Face ID / Fingerprint"
                        className="w-[72px] h-[72px] mx-auto rounded-full bg-white/[0.06] hover:bg-white/[0.12] active:bg-white/[0.22] border border-white/[0.09] text-accent-300 flex items-center justify-center transition-all active:scale-90 select-none touch-manipulation cursor-pointer disabled:opacity-40"
                      >
                        <Fingerprint className="w-6 h-6" strokeWidth={1.7} />
                      </button>
                    ) : (
                      <div aria-hidden="true" className="w-[72px] h-[72px]" />
                    )}

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => pressDigit('0')}
                      className="w-[72px] h-[72px] mx-auto rounded-full bg-white/[0.06] hover:bg-white/[0.12] active:bg-white/[0.22] border border-white/[0.09] text-2xl font-medium text-white tabular-nums flex items-center justify-center transition-all active:scale-90 select-none touch-manipulation cursor-pointer disabled:opacity-40"
                    >
                      0
                    </button>

                    <button
                      type="button"
                      disabled={busy || bioBusy || pin.length === 0}
                      onClick={pressBackspace}
                      aria-label="Delete digit"
                      className="w-[72px] h-[72px] mx-auto rounded-full text-zinc-300 hover:text-white active:bg-white/[0.1] active:scale-90 flex items-center justify-center transition-all select-none touch-manipulation cursor-pointer disabled:opacity-25"
                    >
                      <Delete className="w-6 h-6" strokeWidth={1.7} />
                    </button>
                  </div>

                  {configured === true && bioSupported && bioEnrolled && (
                    <button
                      type="button"
                      disabled={busy || bioBusy}
                      onClick={() => void triggerBiometricUnlock(false)}
                      className="mt-5 h-10 px-4 rounded-full bg-white/[0.07] hover:bg-white/[0.14] border border-white/12 text-xs font-semibold text-zinc-100 inline-flex items-center gap-2 cursor-pointer transition-colors disabled:opacity-50"
                    >
                      <Fingerprint className="w-4 h-4 text-accent-300" />
                      <span>{bioBusy ? 'Verifying…' : 'Unlock with Face ID / Fingerprint'}</span>
                    </button>
                  )}
                </div>
              </div>
            ) : (
              /* Exact MemoriesGrid Bento Layout inside Safe */
              <div className="max-w-4xl mx-auto space-y-4">
                <MemoriesGrid
                  memories={sortedMemories}
                  searchQuery={searchQuery}
                  yearFilter={yearFilter}
                  sortOrder={memorySort}
                  safeToken={safeToken}
                  emptyTitle="Your Safe is empty"
                  emptyDescription="Write a private Safe note, long-press any photo in a Memory, or add photos directly here."
                  hideEmptyAction={false}
                  onAddMemory={() => {
                    setSelectedMemoryId(null);
                    setMemorySheetOpen(true);
                  }}
                  onOpenMemory={(mem) => {
                    setSelectedMemoryId(mem.id);
                    setMemorySheetOpen(true);
                  }}
                />
              </div>
            )}
          </div>

          {/* Full Memories Detail Sheet (Edit, Sort, Reorder, Crop/Rotate/Flip, Captions, Cover, Outfits, Move to Album) */}
          {safeToken && (
            <MemoryDetailSheet
              open={memorySheetOpen}
              memory={selectedMemory}
              drive={drive}
              todayDate={todayDate}
              currentUserId={currentUserId}
              partnerId={partnerId}
              partnerName={partnerName}
              hasPartner={Boolean(partnerId)}
              outfits={outfits}
              wardrobeItems={wardrobeItems}
              fitBuilder={fitBuilder}
              safeToken={safeToken}
              onSafeMemoriesChange={setMemories}
              onBeginExternalPicker={() => suspendAutoLockBriefly(45_000)}
              onClose={() => setMemorySheetOpen(false)}
              onBundleChange={onBundleChange}
              onOpenSettings={() => {
                handleCloseAndLock();
                onOpenSettings();
              }}
              onOpenChatThread={
                onOpenChatThread
                  ? (tid) => {
                      handleCloseAndLock();
                      onOpenChatThread(tid);
                    }
                  : undefined
              }
            />
          )}

          {/* Year Filter Sheet matching DatesDashboard */}
          <Sheet
            open={filterOpen}
            onClose={() => setFilterOpen(false)}
            eyebrow="SAFE FILTER"
            title="Filter by Year"
          >
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                {['all', ...memoryYears].map((yr) => (
                  <button
                    key={yr}
                    type="button"
                    onClick={() => {
                      setYearFilter(yr);
                      setFilterOpen(false);
                    }}
                    className={`h-9 px-4 rounded-full text-xs font-semibold border cursor-pointer ${
                      yearFilter === yr
                        ? 'bg-white text-zinc-950 border-white'
                        : 'bg-white/[0.04] text-zinc-300 border-white/10 hover:text-white'
                    }`}
                  >
                    {yr === 'all' ? 'All Years' : yr}
                  </button>
                ))}
              </div>

              {yearFilter !== 'all' && (
                <Button
                  type="button"
                  variant="secondary"
                  block
                  onClick={() => {
                    setYearFilter('all');
                    setFilterOpen(false);
                  }}
                >
                  Reset Filter
                </Button>
              )}
            </div>
          </Sheet>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};
