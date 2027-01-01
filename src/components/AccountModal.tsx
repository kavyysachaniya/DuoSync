import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRightLeft,
  Bell,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Cloud,
  Copy,
  Database,
  Download,
  FileText,
  FolderSync,
  Info,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Pencil,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Trash2,
  Type,
  Unlink,
} from 'lucide-react';
import { AuthSessionInfo, Gender, Me, WorkspaceDriveInfo, dashboardLabel } from '../types';
import { FONT_OPTIONS, FontChoice, getFontPreference, setFontPreference } from '../design/font';
import { api } from '../services/apiClient';
import { UserAvatar } from './UserAvatar';
import { Sheet } from './ui/Sheet';
import { Button } from './ui/Button';
import { HoldToConfirmButton } from './ui/HoldToConfirmButton';
import { KeyReveal } from './ui/KeyReveal';
import { GlideSelect } from './ui/GlideSelect';
import { CodeSlots } from './ui/CodeSlots';
import { TextInput } from './ui/Field';
import { PasswordInput } from './ui/PasswordInput';
import { Badge, InlineError } from './ui/Feedback';
import { PhotoAdjustSheet } from './forms/PhotoAdjustSheet';
import { NotificationPersonalizationDropdown } from './NotificationPersonalizationDropdown';
import { disablePush } from '../services/push';
import { POLICIES, POLICIES_UPDATED } from '../content/policies';
import { RELEASE_HIGHLIGHTS } from '../content/releases';
import {
  clearBgTaskNotification,
  finishBgTaskNotification,
  nudgeNotificationPermissionOnce,
  updateBgTaskNotification,
  withBackgroundWorkLock,
} from '../utils/bgTaskNotification';

interface AccountModalProps {
  isOpen: boolean;
  onClose: () => void;
  me: Me;
  onMeChange: (me: Me) => void;
  onOpenEditOnboarding: () => void;
  cycleReminderEnabled?: boolean;
  cycleNotifyPartnerOnLog?: boolean;
  onNotificationsChanged?: () => void;
  /** Called after the server session has been ended. */
  onSignOut: () => void;
}

// ── Layout primitives: cohesive grouped-card settings aesthetic ─────────────
const surface = 'rounded-[20px] border border-white/[0.08] bg-white/[0.03]';
const rowClass = 'flex w-full min-h-[54px] items-center gap-3 px-4 py-2.5 text-left';
const tappableRow = `${rowClass} transition-colors hover:bg-white/[0.04] active:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/60 cursor-pointer`;

const Section: React.FC<{ title: string; aside?: React.ReactNode; children: React.ReactNode }> = ({ title, aside, children }) => (
  <section aria-label={title} className="space-y-2">
    <div className="flex min-h-[22px] items-center justify-between gap-3 px-1">
      <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-zinc-500">{title}</h3>
      {aside}
    </div>
    {children}
  </section>
);

const RowIcon: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--r-sm,8px)] bg-white/[0.06] text-zinc-300" aria-hidden>
    {children}
  </span>
);

const RowText: React.FC<{ title: string; note?: string }> = ({ title, note }) => (
  <span className="min-w-0 flex-1">
    <span className="block text-sm font-medium text-zinc-100">{title}</span>
    {note && <span className="mt-0.5 block text-xs leading-relaxed text-zinc-500">{note}</span>}
  </span>
);

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
  columns,
}: {
  label: string;
  value: T | null;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  disabled?: boolean;
  columns: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={`grid ${columns} gap-1 rounded-2xl bg-black/60 p-1`}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          disabled={disabled}
          onClick={() => onChange(o.value)}
          className={`min-h-[44px] rounded-xl px-1 text-[13px] font-semibold transition-colors active:scale-[0.97] disabled:opacity-50 ${
            value === o.value ? 'bg-white/[0.14] text-white' : 'text-zinc-400 hover:text-white'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

const message = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);

function parseDeviceLabel(ua: string): string {
  const s = ua.toLowerCase();
  const os = s.includes('iphone') || s.includes('ipad') ? 'iOS' : s.includes('android') ? 'Android' : s.includes('mac') ? 'macOS' : s.includes('windows') ? 'Windows' : s.includes('linux') ? 'Linux' : 'Browser';
  const browser = s.includes('edg/') ? 'Edge' : s.includes('chrome/') || s.includes('crios/') ? 'Chrome' : s.includes('firefox/') ? 'Firefox' : s.includes('safari/') ? 'Safari' : 'Web';
  return `${browser} on ${os}`;
}

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const AccountModal: React.FC<AccountModalProps> = ({
  isOpen,
  onClose,
  me,
  onMeChange,
  onOpenEditOnboarding,
  cycleReminderEnabled,
  cycleNotifyPartnerOnLog,
  onNotificationsChanged,
  onSignOut,
}) => {
  const [notifsOpen, setNotifsOpen] = useState(false);
  const isPairedWithSecondAccount = Boolean(me.partner);
  const savedName = me.profile?.displayName || '';
  const savedGender = me.profile?.gender ?? null;

  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const [creatingCode, setCreatingCode] = useState(false);
  const [inputCode, setInputCode] = useState('');
  const [pairingStatus, setPairingStatus] = useState<'idle' | 'searching' | 'connecting' | 'failed'>('idle');
  const [joinError, setJoinError] = useState<string | null>(null);
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const [unlinking, setUnlinking] = useState(false);
  const [unlinkError, setUnlinkError] = useState<string | null>(null);

  // Avatar photo, stored privately in object storage and shown through a short-lived signed URL.
  const avatarPhoto = me.profile?.avatarUrl ?? null;
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [removingPhoto, setRemovingPhoto] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Profile & workspace settings
  const [editingName, setEditingName] = useState(false);
  const [myName, setMyName] = useState(savedName);
  const [myGender, setMyGender] = useState<Gender | null>(savedGender);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsSuccess, setSettingsSuccess] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);

  // Preferences & Modals
  const [database, setDatabase] = useState<'checking' | 'connected' | 'unreachable'>('checking');
  const [policyModal, setPolicyModal] = useState<'privacy' | 'terms' | null>(null);
  const [versionModalOpen, setVersionModalOpen] = useState(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteConfirmName, setDeleteConfirmName] = useState('');
  const [deletePassword, setDeletePassword] = useState('');
  const [deletingData, setDeletingData] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [fontChoice, setFontChoice] = useState<FontChoice>(() => getFontPreference());

  // Change password, Active sessions & Data export states
  const [pwOpen, setPwOpen] = useState(false);
  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmNewPw, setConfirmNewPw] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwDone, setPwDone] = useState(false);

  const [safePwOpen, setSafePwOpen] = useState(false);
  const [safeConfigured, setSafeConfigured] = useState<boolean | null>(null);
  const [safeLoginPw, setSafeLoginPw] = useState('');
  const [safeNewPw, setSafeNewPw] = useState('');
  const [safeConfirmPw, setSafeConfirmPw] = useState('');
  const [safePwBusy, setSafePwBusy] = useState(false);
  const [safePwError, setSafePwError] = useState<string | null>(null);
  const [safePwDone, setSafePwDone] = useState(false);

  const [driveInfo, setDriveInfo] = useState<WorkspaceDriveInfo | null>(null);
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [driveNotice, setDriveNotice] = useState<string | null>(null);
  const [driveSyncBusy, setDriveSyncBusy] = useState(false);
  const [driveCleanupBusy, setDriveCleanupBusy] = useState(false);
  const [driveCleanupConfirm, setDriveCleanupConfirm] = useState(false);
  const [driveRefreshBusy, setDriveRefreshBusy] = useState(false);
  const [driveMenuOpen, setDriveMenuOpen] = useState(false);
  const [migrationBusy, setMigrationBusy] = useState(false);
  const [driveConfirmDisconnect, setDriveConfirmDisconnect] = useState(false);

  useEffect(() => {
    if (!isOpen || !me.workspace) return;
    setDriveError(null);
    setDriveNotice(null);
    setDriveBusy(false);
    setDriveCleanupConfirm(false);
    setDriveConfirmDisconnect(false);
    api.dates
      .bundle()
      .then((b) => {
        setDriveInfo(b.drive);
        if (b.drive.pendingMigration && b.drive.pendingMigration.status !== 'completed') {
          setDriveMenuOpen(true);
        }
      })
      .catch(() => {
        setDriveInfo({
          oauthConfigured: false,
          status: 'disconnected',
          googleEmail: '',
          rootFolderId: null,
          rootFolderUrl: null,
          lastError: '',
          pendingMigration: null,
        });
        setDriveError('Could not check Google Drive status right now.');
      });

    const onReturn = () => {
      if (document.visibilityState === 'visible') setDriveBusy(false);
    };
    window.addEventListener('pageshow', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      window.removeEventListener('pageshow', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [isOpen, me.workspace?.id]);

  const handleRefreshDriveStatus = async () => {
    setDriveRefreshBusy(true);
    setDriveError(null);
    setDriveNotice(null);
    try {
      const b = await api.dates.bundle();
      setDriveInfo(b.drive);
      setDriveNotice(
        b.drive.status === 'connected'
          ? `Google Drive status refreshed${b.drive.googleEmail ? ` (${b.drive.googleEmail})` : ''}.`
          : 'Google Drive status refreshed.'
      );
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Could not refresh Google Drive status.');
    } finally {
      setDriveRefreshBusy(false);
    }
  };

  const driveConnectTimerRef = useRef<number | null>(null);

  const handleConnectDrive = async (intent: 'connect' | 'migrate' = 'connect') => {
    setDriveBusy(true);
    setDriveError(null);
    setDriveNotice(null);
    if (driveConnectTimerRef.current != null) {
      window.clearTimeout(driveConnectTimerRef.current);
      driveConnectTimerRef.current = null;
    }
    try {
      const { authUrl } = await api.dates.getDriveConnectUrl(intent);
      window.location.assign(authUrl);
      // Fallback: if browser blocks or user stays on page, release spinner after 8s
      driveConnectTimerRef.current = window.setTimeout(() => {
        driveConnectTimerRef.current = null;
        setDriveBusy(false);
      }, 8000);
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Could not start Google Drive sign-in.');
      setDriveBusy(false);
    }
  };

  const handleDisconnectDrive = async () => {
    setDriveBusy(true);
    setDriveError(null);
    setDriveNotice(null);
    try {
      await api.dates.disconnectDrive();
      setDriveInfo((prev) =>
        prev ? { ...prev, status: 'disconnected', googleEmail: '', rootFolderId: null, rootFolderUrl: null, pendingMigration: null } : prev
      );
      setDriveConfirmDisconnect(false);
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Could not disconnect Google Drive.');
    } finally {
      setDriveBusy(false);
    }
  };

  const handleOrganizeSync = async () => {
    setDriveSyncBusy(true);
    setDriveError(null);
    setDriveNotice(null);
    nudgeNotificationPermissionOnce();
    const tag = 'duosync-bg-drive-sync';
    const onVis = () => {
      if (document.visibilityState === 'hidden') {
        void updateBgTaskNotification({
          tag,
          title: 'Syncing Google Drive folders',
          body: 'Organizing Skincare & Fits media in background...',
          url: '/?open=dates',
          force: true,
        });
      } else {
        void clearBgTaskNotification(tag);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    onVis();
    try {
      const res = await withBackgroundWorkLock(tag, () => api.dates.organizeDriveSync());
      setDriveInfo(res.bundle.drive);
      const summaryText =
        res.total === 0
          ? 'No Skincare or Fits photos needed syncing.'
          : `Folders organized: ${res.synced} uploaded, ${res.deduplicated} already synced (${res.total} total).`;
      setDriveNotice(summaryText);
      void finishBgTaskNotification({
        tag,
        title: 'Google Drive sync complete',
        body: summaryText,
        url: '/?open=dates',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not sync Skincare & Fits folders.';
      setDriveError(msg);
      void finishBgTaskNotification({
        tag,
        title: 'Google Drive sync paused',
        body: msg,
        url: '/?open=dates',
      });
    } finally {
      document.removeEventListener('visibilitychange', onVis);
      setDriveSyncBusy(false);
    }
  };

  const handleCleanupDrive = async (permanent = true) => {
    setDriveCleanupBusy(true);
    setDriveError(null);
    setDriveNotice(null);
    nudgeNotificationPermissionOnce();
    const tag = 'duosync-bg-drive-cleanup';
    const onVis = () => {
      if (document.visibilityState === 'hidden') {
        void updateBgTaskNotification({
          tag,
          title: 'Cleaning Google Drive duplicates',
          body: 'Scanning Memories, Skincare & Fits folders in background...',
          url: '/?open=dates',
          force: true,
        });
      } else {
        void clearBgTaskNotification(tag);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    onVis();
    try {
      const res = await withBackgroundWorkLock(tag, () => api.dates.cleanupDrive({ permanent }));
      setDriveInfo(res.bundle.drive);
      setDriveCleanupConfirm(false);
      const changed = res.mergedFolders + res.removedDuplicates + res.removedOrphans;
      const summaryText =
        changed === 0
          ? `Drive scanned (${res.scannedFiles} files) — no duplicate folders, extra copies, or orphaned images found.`
          : `Cleaned up ${res.removedDuplicates} duplicate(s), ${res.removedOrphans} orphan(s), and merged ${res.mergedFolders} duplicate folder(s) across ${res.scannedFiles} files (${res.permanent ? 'deleted permanently' : 'moved to Trash'}).`;
      setDriveNotice(summaryText);
      void finishBgTaskNotification({
        tag,
        title: 'Drive cleanup complete',
        body: summaryText,
        url: '/?open=dates',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not clean up Google Drive duplicates.';
      setDriveError(msg);
      void finishBgTaskNotification({
        tag,
        title: 'Drive cleanup paused',
        body: msg,
        url: '/?open=dates',
      });
    } finally {
      document.removeEventListener('visibilitychange', onVis);
      setDriveCleanupBusy(false);
    }
  };

  const handleRunMigration = async () => {
    setMigrationBusy(true);
    setDriveError(null);
    setDriveNotice(null);
    nudgeNotificationPermissionOnce();
    const tag = 'duosync-bg-drive-migrate';
    let lastProgressBody = 'Preparing Drive account migration...';
    const onVis = () => {
      if (document.visibilityState === 'hidden') {
        void updateBgTaskNotification({
          tag,
          title: 'Migrating Google Drive',
          body: lastProgressBody,
          url: '/?open=dates',
          force: true,
        });
      } else {
        void clearBgTaskNotification(tag);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    onVis();
    try {
      await withBackgroundWorkLock(tag, async () => {
        let guard = 0;
        let done = false;
        let transientRetries = 0;
        while (!done && guard < 100) {
          guard += 1;
          try {
            const res = await api.dates.runDriveMigration(12);
            transientRetries = 0;
            setDriveInfo(res.bundle.drive);
            const mig = res.migration;
            if (mig && mig.totalCount > 0) {
              const pct = Math.min(100, Math.round((mig.migratedCount / mig.totalCount) * 100));
              lastProgressBody = `${mig.migratedCount}/${mig.totalCount} files verified (${pct}%)`;
              void updateBgTaskNotification({
                tag,
                title: 'Migrating Google Drive',
                body: lastProgressBody,
                url: '/?open=dates',
              });
            }
            done = res.completed;
            if (done) {
              const msg = `Migrated & verified all files to ${res.bundle.drive.googleEmail}.`;
              setDriveNotice(msg);
              void finishBgTaskNotification({
                tag,
                title: 'Google Drive migration complete',
                body: msg,
                url: '/?open=dates',
              });
              break;
            }
          } catch (batchErr) {
            // Transient mobile background/network blip: retry twice before surfacing pause
            const errMsg = batchErr instanceof Error ? batchErr.message : '';
            const isTransient = /network|timeout|fetch|offline|429|502|503|504/i.test(errMsg);
            if (!isTransient || transientRetries >= 2) throw batchErr;
            transientRetries += 1;
            await new Promise((r) => window.setTimeout(r, 1500 * transientRetries));
          }
        }
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Migration paused due to an error. Tap Resume to continue.';
      setDriveError(msg);
      void finishBgTaskNotification({
        tag,
        title: 'Drive migration paused',
        body: msg,
        url: '/?open=dates',
      });
      api.dates.bundle().then((b) => setDriveInfo(b.drive)).catch(() => undefined);
    } finally {
      document.removeEventListener('visibilitychange', onVis);
      setMigrationBusy(false);
    }
  };

  const handleCancelMigration = async () => {
    setMigrationBusy(true);
    setDriveError(null);
    setDriveNotice(null);
    try {
      const res = await api.dates.cancelDriveMigration();
      setDriveInfo(res.bundle.drive);
      setDriveNotice('Staged Drive migration cancelled. Existing Google account unchanged.');
    } catch (err) {
      setDriveError(err instanceof Error ? err.message : 'Could not cancel migration.');
    } finally {
      setMigrationBusy(false);
    }
  };

  const [sessionsOpen, setSessionsOpen] = useState(false);
  const [sessions, setSessions] = useState<AuthSessionInfo[] | null>(null);
  const [sessionsBusy, setSessionsBusy] = useState(false);
  const [sessionsError, setSessionsError] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [loggingOutAll, setLoggingOutAll] = useState(false);
  const [confirmLogoutAll, setConfirmLogoutAll] = useState(false);

  const [exportOpen, setExportOpen] = useState(false);
  const [exportBusy, setExportBusy] = useState<'csv' | 'json' | null>(null);
  const [exportNote, setExportNote] = useState<string | null>(null);

  const expectedDeleteName = (me.profile?.displayName || '').trim() || me.user.email;
  const deleteNameMatches = deleteConfirmName.trim() === expectedDeleteName;

  useEffect(() => {
    return () => {
      if (driveConnectTimerRef.current != null) {
        window.clearTimeout(driveConnectTimerRef.current);
        driveConnectTimerRef.current = null;
      }
    };
  }, []);

  // Every opening starts clean: no half-finished confirmation or typed password is carried over.
  useEffect(() => {
    if (!isOpen) return;
    setEditingName(false);
    setPairingStatus('idle');
    setJoinError(null);
    setCopyError(null);
    setConfirmUnlink(false);
    setUnlinkError(null);
    setPhotoError(null);
    setPhotoFile(null);
    setSettingsError(null);
    setPolicyModal(null);
    setVersionModalOpen(false);
    setShowLogoutConfirm(false);
    setLogoutError(null);
    setConfirmDelete(false);
    setDeleteConfirmName('');
    setDeletePassword('');
    setDeleteError(null);
    setFontChoice(getFontPreference());
    setPwOpen(false);
    setCurPw('');
    setNewPw('');
    setConfirmNewPw('');
    setPwError(null);
    setPwDone(false);
    setSafePwOpen(false);
    setSafeConfigured(null);
    setSafeLoginPw('');
    setSafeNewPw('');
    setSafeConfirmPw('');
    setSafePwError(null);
    setSafePwDone(false);
    setSessionsOpen(false);
    setSessionsError(null);
    setConfirmLogoutAll(false);
    setExportOpen(false);
    setExportNote(null);
  }, [isOpen]);

  // Drafts follow the *saved* values only, so a background sync never wipes what is being typed.
  useEffect(() => setMyName(savedName), [isOpen, savedName]);
  useEffect(() => setMyGender(savedGender), [isOpen, savedGender]);

  // Linking or unlinking invalidates the old code and any pending confirmation.
  const pairKey = `${me.workspace?.id ?? ''}:${isPairedWithSecondAccount}`;
  useEffect(() => {
    setInviteCode(null);
    setConfirmUnlink(false);
  }, [pairKey]);

  useEffect(() => {
    if (!isOpen) return;
    let current = true;
    setDatabase('checking');
    void api.system.databaseHealthy().then((ok) => current && setDatabase(ok ? 'connected' : 'unreachable'));
    return () => {
      current = false;
    };
  }, [isOpen]);

  const displayName = savedName || 'DuoSync User';
  const email = me.user.email;
  const linking = pairingStatus === 'searching' || pairingStatus === 'connecting';
  const photoBusy = uploadingPhoto || removingPhoto;
  const policy = POLICIES[policyModal ?? 'privacy'];

  const handlePhotoPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPhotoError(null);
    setPhotoFile(file);
  };

  const handlePhotoUpload = async (dataUrl: string) => {
    setPhotoFile(null);
    setUploadingPhoto(true);
    setPhotoError(null);
    try {
      const media = await api.media.upload('profile', dataUrl);
      await api.media.setAvatar(media.id);
      onMeChange(await api.auth.me());
    } catch (err) {
      setPhotoError(message(err, 'Could not upload that photo.'));
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleRemovePhoto = async () => {
    setRemovingPhoto(true);
    setPhotoError(null);
    try {
      await api.media.setAvatar(null);
      onMeChange(await api.auth.me());
    } catch (err) {
      setPhotoError(message(err, 'Could not remove the photo.'));
    } finally {
      setRemovingPhoto(false);
    }
  };

  const handleCopyCode = async () => {
    setCopyError(null);
    let code = inviteCode;
    try {
      if (!code) {
        setCreatingCode(true);
        code = (await api.workspace.createInvitation()).code;
        setInviteCode(code);
      }
    } catch (err) {
      setJoinError(message(err, 'Could not create an invite code.'));
      setPairingStatus('failed');
      return;
    } finally {
      setCreatingCode(false);
    }
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      setCopyError('Couldn’t copy automatically. Press and hold the code to copy it.');
    }
  };

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setJoinError(null);
    const cleaned = inputCode.trim().toUpperCase();
    if (cleaned.replace(/[^A-Z0-9]/g, '').length !== 10) {
      setJoinError('Please enter the 10-character invite code your partner shared (XXXXX-XXXXX).');
      setPairingStatus('failed');
      return;
    }
    if (inviteCode && cleaned.replace(/[^A-Z0-9]/g, '') === inviteCode.replace(/[^A-Z0-9]/g, '')) {
      setJoinError('This is your own invite code. Share it with your partner instead.');
      setPairingStatus('failed');
      return;
    }

    setPairingStatus('searching');
    try {
      await api.workspace.previewInvitation(cleaned);
      setPairingStatus('connecting');
      // The server swaps a solo space for the partner's in one step (your data stays with you).
      onMeChange(await api.workspace.join(cleaned));
      setPairingStatus('idle');
      setInputCode('');
    } catch (err) {
      setPairingStatus('failed');
      setJoinError(message(err, 'Unable to connect with that code.'));
      onMeChange(await api.auth.me().catch(() => me));
    }
  };

  const handleUnlink = async () => {
    if (!confirmUnlink) {
      setConfirmUnlink(true);
      return;
    }
    setUnlinking(true);
    setUnlinkError(null);
    try {
      onMeChange(await api.workspace.leave());
      setPairingStatus('idle');
      setConfirmUnlink(false);
    } catch (err) {
      setUnlinkError(message(err, 'Could not unlink. Please try again.'));
    } finally {
      setUnlinking(false);
    }
  };

  const handleSaveIdentities = async (e?: React.FormEvent) => {
    if (e && 'preventDefault' in e) e.preventDefault();
    if (!me.profile || !myGender || savingSettings) return;
    setSavingSettings(true);
    setSettingsSuccess(false);
    setSettingsError(null);
    try {
      const p = me.profile;
      const next = await api.workspace.saveProfile({
        displayName: myName.trim() || p.displayName || 'Me',
        gender: myGender,
        weightUnit: p.weightUnit,
        startWeight: p.startWeight,
        targetWeight: p.targetWeight,
        stepsGoal: p.stepsGoal,
        sleepGoalMinutes: p.sleepGoalMinutes,
        waterGoalMl: p.waterGoalMl,
      });
      onMeChange(next);
      setMyName(next.profile?.displayName || '');
      setEditingName(false);
      setSettingsSuccess(true);
      setTimeout(() => setSettingsSuccess(false), 2000);
    } catch (err) {
      setSettingsError(message(err, 'Could not save your changes.'));
    } finally {
      setSavingSettings(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (!deleteNameMatches) {
      setDeleteError(`Please type "${expectedDeleteName}" exactly to confirm.`);
      return;
    }
    setDeletingData(true);
    setDeleteError(null);
    try {
      await api.auth.reauth(deletePassword);
      await api.auth.deleteAccount(deleteConfirmName.trim());
      void disablePush({ tellServer: false });
      onSignOut();
    } catch (err) {
      setDeleteError(message(err, 'Failed to delete user data.'));
      setDeletingData(false);
    }
  };

  const loadSessions = async () => {
    setSessionsBusy(true);
    setSessionsError(null);
    try {
      setSessions(await api.auth.sessions());
    } catch (err) {
      setSessionsError(message(err, 'Could not load active devices.'));
    } finally {
      setSessionsBusy(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError(null);
    setPwDone(false);
    if (newPw.length < 12) {
      setPwError('New password must be at least 12 characters.');
      return;
    }
    if (newPw !== confirmNewPw) {
      setPwError('New passwords do not match.');
      return;
    }
    setPwBusy(true);
    try {
      const res = await api.auth.changePassword(curPw, newPw);
      onMeChange(res.me);
      setCurPw('');
      setNewPw('');
      setConfirmNewPw('');
      setPwDone(true);
    } catch (err) {
      setPwError(message(err, 'Could not change password.'));
    } finally {
      setPwBusy(false);
    }
  };

  const handleChangeSafePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSafePwError(null);
    setSafePwDone(false);
    if (!/^\d{4}$/.test(safeNewPw)) {
      setSafePwError('Safe passcode must be a 4-digit number.');
      return;
    }
    if (safeNewPw !== safeConfirmPw) {
      setSafePwError('Safe passcodes do not match.');
      return;
    }
    setSafePwBusy(true);
    try {
      await api.dates.safeChangePassword(safeLoginPw, safeNewPw);
      setSafeConfigured(true);
      setSafeLoginPw('');
      setSafeNewPw('');
      setSafeConfirmPw('');
      setSafePwDone(true);
    } catch (err) {
      setSafePwError(message(err, 'Could not update Safe passcode.'));
    } finally {
      setSafePwBusy(false);
    }
  };

  const handleRevokeSession = async (sessionId: string) => {
    setRevokingId(sessionId);
    setSessionsError(null);
    try {
      await api.auth.revokeSession(sessionId);
      setSessions((prev) => prev?.filter((s) => s.id !== sessionId) ?? prev);
    } catch (err) {
      setSessionsError(message(err, 'Could not sign out that device.'));
    } finally {
      setRevokingId(null);
    }
  };

  const handleLogoutAllDevices = async () => {
    setLoggingOutAll(true);
    setSessionsError(null);
    try {
      await api.auth.logoutAll();
      void disablePush({ tellServer: false });
      setShowLogoutConfirm(false);
      onClose();
      onSignOut();
    } catch (err) {
      setSessionsError(message(err, 'Could not log out all devices.'));
      setLoggingOutAll(false);
    }
  };

  const handleExport = async (kind: 'csv' | 'json') => {
    setExportBusy(kind);
    setExportNote(null);
    try {
      const snap = await api.sync.all();
      const stamp = new Date().toISOString().slice(0, 10);
      const myHealth = snap.healthLogs
        .filter((l) => l.profileSlot === 'self')
        .sort((a, b) => a.date.localeCompare(b.date));
      const myCycle = snap.cycleData?.self ?? null;

      if (kind === 'csv') {
        const lines: string[] = [
          ['record_type', 'date', 'end_date', 'weight', 'steps', 'sleep_minutes', 'water_ml', 'cycle_flow', 'cycle_symptoms', 'note'].join(','),
        ];
        for (const h of myHealth) {
          lines.push(
            ['health_log', h.date, '', h.weight ?? '', h.steps ?? '', h.sleepMinutes ?? '', h.waterMl ?? '', '', '', h.note ?? '']
              .map(csvCell)
              .join(',')
          );
        }
        if (myCycle) {
          for (const p of myCycle.periods) {
            lines.push(['cycle_period', p.startDate, p.endDate ?? '', '', '', '', '', '', '', ''].map(csvCell).join(','));
          }
          for (const l of myCycle.logs) {
            lines.push(
              ['cycle_day', l.date, '', '', '', '', '', l.flow, l.symptoms.join('; '), l.note ?? '']
                .map(csvCell)
                .join(',')
            );
          }
        }
        triggerDownload(`duosync-health-cycle-${stamp}.csv`, lines.join('\n'), 'text/csv;charset=utf-8');
        setExportNote(`Exported ${myHealth.length} health logs${myCycle ? ` & ${myCycle.periods.length} cycle records` : ''}.`);
      } else {
        const payload = {
          exportedAt: new Date().toISOString(),
          account: { email: me.user.email, profile: me.profile },
          healthLogs: myHealth,
          cycle: myCycle,
          careProducts: snap.careProducts.filter((p) => p.profileSlot === 'self' || p.profileSlot === 'shared'),
          wardrobeItems: snap.wardrobeItems.filter((i) => i.profileSlot === 'self' || i.profileSlot === 'shared'),
          outfits: snap.outfits.filter((o) => o.profileSlot === 'self' || o.profileSlot === 'shared'),
        };
        triggerDownload(`duosync-backup-${stamp}.json`, JSON.stringify(payload, null, 2), 'application/json;charset=utf-8');
        setExportNote('Full personal JSON backup downloaded.');
      }
    } catch (err) {
      setExportNote(message(err, 'Could not export your data right now.'));
    } finally {
      setExportBusy(null);
    }
  };

  const handleLogout = async () => {
    setLoggingOut(true);
    setLogoutError(null);
    // Only leave the signed-in screens once the server has really ended the session.
    const ended = await api.auth.logout().catch(() => false);
    setLoggingOut(false);
    if (!ended) {
      setLogoutError('Couldn’t log out. Check your connection and try again.');
      return;
    }
    void disablePush({ tellServer: false });
    setShowLogoutConfirm(false);
    onClose();
    onSignOut();
  };

  return (
    <>
      <Sheet open={isOpen} onClose={onClose} title="Account & Settings" size="lg">
        <div className="space-y-5 pb-[env(safe-area-inset-bottom,0px)]">
          {/* Profile */}
          <section aria-label="Profile" className={`${surface} p-4`}>
            <input ref={fileInputRef} type="file" accept="image/*" onChange={handlePhotoPick} className="hidden" />
            <PhotoAdjustSheet file={isOpen ? photoFile : null} shape="square" onCancel={() => setPhotoFile(null)} onConfirm={(dataUrl) => void handlePhotoUpload(dataUrl)} />
            <div className="flex flex-col items-center text-center">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={photoBusy}
                aria-label={avatarPhoto ? 'Replace profile photo' : 'Upload profile photo'}
                className="relative rounded-full transition-transform active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
              >
                <UserAvatar name={displayName} photoUrl={avatarPhoto} size="xl" className="!h-20 !w-20 !text-2xl" />
                {photoBusy && (
                  <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/60">
                    <Loader2 className="h-5 w-5 animate-spin text-white" />
                  </span>
                )}
                <span className="absolute -bottom-0.5 -right-0.5 flex h-7 w-7 items-center justify-center rounded-full bg-white text-zinc-950 ring-4 ring-[#12121a]" aria-hidden>
                  <Camera className="h-3.5 w-3.5" />
                </span>
              </button>

              {editingName ? (
                <form onSubmit={handleSaveIdentities} className="mt-3 w-full space-y-2">
                  <TextInput
                    autoFocus
                    maxLength={50}
                    value={myName}
                    onChange={(e) => setMyName(e.target.value)}
                    placeholder="Enter your name"
                    aria-label="Account name"
                    className="text-center"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setMyName(savedName);
                        setEditingName(false);
                      }}
                    >
                      Cancel
                    </Button>
                    <Button type="submit" size="sm" loading={savingSettings} disabled={!myGender || !myName.trim()}>
                      Save name
                    </Button>
                  </div>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setEditingName(true)}
                  aria-label={`Edit name, currently ${displayName}`}
                  className="group mt-2 flex min-h-[44px] max-w-full items-center gap-2 rounded-xl px-3 active:bg-white/[0.06]"
                >
                  <span className="min-w-0 truncate text-lg font-semibold text-white">{displayName}</span>
                  <Pencil className="h-3.5 w-3.5 shrink-0 text-zinc-500 group-hover:text-white" aria-hidden />
                </button>
              )}

              <p className="max-w-full truncate text-[13px] text-zinc-400">{email}</p>
              <div className="mt-2.5 flex items-center gap-2">
                <Badge>{dashboardLabel(savedGender)}</Badge>
                {settingsSuccess && (
                  <Badge tone="success">
                    <Check className="h-3 w-3" /> Saved
                  </Badge>
                )}
              </div>

              <div className="mt-3 flex flex-wrap justify-center gap-2">
                <Button variant="ghost" size="sm" disabled={photoBusy} onClick={() => fileInputRef.current?.click()} leading={<Camera className="h-4 w-4" />}>
                  {uploadingPhoto ? 'Uploading…' : avatarPhoto ? 'Replace photo' : 'Upload photo'}
                </Button>
                {avatarPhoto && (
                  <Button variant="ghost" size="sm" disabled={photoBusy} onClick={handleRemovePhoto} className="!text-rose-400" leading={<Trash2 className="h-4 w-4" />}>
                    {removingPhoto ? 'Removing…' : 'Remove'}
                  </Button>
                )}
              </div>
            </div>
            <div className="mt-2 empty:hidden">
              <InlineError message={photoError} />
            </div>
          </section>

          {/* Partner */}
          <Section
            title="Partner Sync & Code"
            aside={<Badge tone={isPairedWithSecondAccount ? 'success' : 'neutral'}>{isPairedWithSecondAccount ? 'Connected' : 'Not connected'}</Badge>}
          >
            {me.partner ? (
              <div className={`${surface} divide-y divide-white/[0.06] overflow-hidden`}>
                <div className={rowClass}>
                  <UserAvatar name={me.partner.displayName || 'Partner'} photoUrl={me.partner.avatarUrl} size="lg" />
                  <RowText title={me.partner.displayName || 'Partner'} note="Shared workspace active" />
                  <button
                    type="button"
                    onClick={() => setConfirmUnlink((v) => !v)}
                    disabled={unlinking}
                    aria-label="Unlink partner"
                    title="Unlink partner"
                    className={`hit-44 flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--r-sm,8px)] transition-colors cursor-pointer disabled:opacity-50 ${
                      confirmUnlink
                        ? 'bg-rose-500/20 text-rose-300'
                        : 'bg-white/[0.06] text-rose-400 hover:bg-rose-500/15 hover:text-rose-300'
                    }`}
                  >
                    {unlinking ? <Loader2 className="h-4 w-4 animate-spin" /> : <Unlink className="h-4 w-4" />}
                  </button>
                </div>
                {confirmUnlink && (
                  <div className="space-y-2.5 px-4 py-3 bg-rose-500/[0.05]">
                    <p className="text-xs text-zinc-300 leading-snug">
                      Unlink partner? Both accounts stay untouched.
                    </p>
                    <div className="flex flex-col-reverse gap-2 sm:grid sm:grid-cols-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        className="!rounded-[var(--r-sm,8px)]"
                        disabled={unlinking}
                        onClick={() => setConfirmUnlink(false)}
                      >
                        Cancel
                      </Button>
                      <HoldToConfirmButton
                        size="sm"
                        radius={8}
                        label="Unlink"
                        holdMessage="Hold to Unlink"
                        holdingLabel="Unlinking…"
                        loading={unlinking}
                        leading={<Unlink className="h-3.5 w-3.5" />}
                        onConfirm={handleUnlink}
                      />
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <div className={`${surface} p-4 text-center`}>
                  <p className="text-[13px] leading-relaxed text-zinc-400">Share your invite code or enter your partner’s below.</p>
                  <p className="mt-4 text-xs font-medium text-zinc-500">Your invite code</p>
                  {inviteCode ? (
                    <div className="mt-2 flex justify-center">
                      <KeyReveal
                        value={inviteCode}
                        label="Invite code"
                        mode="toggle"
                        prefix={2}
                        suffix={2}
                        hideAfter={6000}
                        radius={14}
                        background="#000000"
                        color="#fafafa"
                        accent="var(--color-accent-400, #f7b3ce)"
                        onCopy={() => {
                          setCopied(true);
                          setCopyError(null);
                          setTimeout(() => setCopied(false), 2000);
                        }}
                        onCopyError={() => setCopyError('Couldn’t copy automatically. Press and hold the code to copy it.')}
                      />
                    </div>
                  ) : (
                    <p
                      className="mt-1 select-all whitespace-nowrap font-mono text-2xl font-semibold tabular-nums tracking-[0.12em] text-zinc-700"
                      aria-live="polite"
                    >
                      •••••-•••••
                    </p>
                  )}
                  <Button
                    variant="secondary"
                    block
                    className="mt-3"
                    onClick={handleCopyCode}
                    loading={creatingCode}
                    confirmed={copied}
                    leading={<Copy className="h-4 w-4" />}
                    aria-label="Copy pairing code"
                  >
                    {copied ? 'Copied' : inviteCode ? 'Copy code' : 'Create & copy code'}
                  </Button>
                  <p className="mt-2 text-xs text-zinc-500">Single-use · expires in 48h</p>
                  {copyError && <p role="alert" className="mt-2 text-xs text-amber-300">{copyError}</p>}
                </div>

                <form onSubmit={handleJoinSubmit} className={`${surface} space-y-3 p-4`}>
                  <label htmlFor="partner-code" className="block text-[13px] font-medium text-zinc-200">
                    Your partner’s code
                  </label>
                  <div className="space-y-2.5">
                    <CodeSlots
                      id="partner-code"
                      length={10}
                      alphanumeric
                      groupSeparatorAfter={5}
                      ariaLabel="Your partner’s code"
                      status={pairingStatus === 'failed' ? 'error' : 'idle'}
                      disabled={linking}
                      value={inputCode}
                      slotHeight={40}
                      fontSize={14}
                      gap={3}
                      radius={5}
                      slotColor="#000000"
                      inkColor="#f4f4f5"
                      digitColor="#fafafa"
                      accentColor="var(--color-accent-400, #f7b3ce)"
                      dangerColor="#fb7185"
                      onChange={(raw) => {
                        const clean = raw.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 10);
                        const formatted = clean.length > 5 ? `${clean.slice(0, 5)}-${clean.slice(5)}` : clean;
                        setInputCode(formatted);
                        if (clean.length > 0 && pairingStatus === 'failed') {
                          setPairingStatus('idle');
                          setJoinError(null);
                        }
                      }}
                    />
                    <Button
                      type="submit"
                      block
                      className="!bg-accent-500 !text-zinc-950 hover:!bg-accent-600"
                      loading={linking}
                      disabled={inputCode.replace(/[^A-Za-z0-9]/g, '').length !== 10}
                    >
                      {linking ? 'Linking…' : 'Link Partner'}
                    </Button>
                  </div>
                  {linking && (
                    <p role="status" className="text-xs text-zinc-400">
                      {pairingStatus === 'searching' ? 'Searching for that code…' : 'Linking partner account…'}
                    </p>
                  )}
                  {pairingStatus === 'failed' && <InlineError message={joinError || 'Unable to connect with that code.'} />}
                </form>
              </div>
            )}
            <InlineError message={unlinkError} />
          </Section>

          {/* Profile & Workspace */}
          {me.profile && (
            <Section title="Workspace & Goals">
              <form onSubmit={handleSaveIdentities} className="space-y-2.5">
                <div className={`${surface} divide-y divide-white/[0.06] overflow-hidden`}>
                  <div className="grid gap-3.5 p-4 sm:grid-cols-2">
                    <div className="min-w-0 space-y-1.5">
                      <label htmlFor="display-name" className="block text-xs font-medium text-zinc-300">
                        Your display name
                      </label>
                      <TextInput id="display-name" maxLength={50} value={myName} onChange={(e) => setMyName(e.target.value)} />
                    </div>
                    <div className="min-w-0 space-y-1.5">
                      <p className="text-xs font-medium text-zinc-300">Your dashboard</p>
                      <Segmented<Gender>
                        label="Your dashboard"
                        columns="grid-cols-2"
                        value={myGender}
                        onChange={setMyGender}
                        options={[
                          { value: 'male', label: 'His' },
                          { value: 'female', label: 'Her' },
                        ]}
                      />
                    </div>
                  </div>
                  {me.partner && (
                    <div className="flex items-center justify-between gap-4 px-4 py-2.5 text-xs">
                      <span className="text-zinc-400">Partner dashboard</span>
                      <span className="text-zinc-200 font-medium truncate">
                        {me.partner.displayName || 'Partner'} · {dashboardLabel(me.partner.gender)}
                      </span>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenEditOnboarding();
                    }}
                    className={tappableRow}
                  >
                    <RowIcon>
                      <SlidersHorizontal className="h-4 w-4" />
                    </RowIcon>
                    <RowText title="Setup Wizard & Goals" />
                    <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500" aria-hidden />
                  </button>
                </div>

                <InlineError message={settingsError} />
                <Button type="submit" block loading={savingSettings} disabled={!myGender} leading={settingsSuccess ? <Check className="h-4 w-4" /> : undefined}>
                  {savingSettings ? 'Saving…' : settingsSuccess ? 'Saved' : 'Save Workspace Settings'}
                </Button>
              </form>
            </Section>
          )}

          {!me.profile && (
            <Section title="Goals & Setup">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenEditOnboarding();
                }}
                className={`${tappableRow} ${surface}`}
              >
                <RowIcon>
                  <SlidersHorizontal className="h-4 w-4" />
                </RowIcon>
                <RowText title="Launch Setup Wizard" note="Baseline, goals & routines" />
                <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500" aria-hidden />
              </button>
            </Section>
          )}

          {/* Preferences */}
          <Section title="App Preferences">
            <div className="space-y-3">
              <div className={`${surface} ${rowClass} relative`}>
                <RowIcon>
                  <Type className="h-4 w-4" />
                </RowIcon>
                <span className="min-w-0 flex-1 text-sm font-medium text-zinc-100">App Font</span>
                <GlideSelect
                  ariaLabel="App Font"
                  value={fontChoice}
                  onChange={(val) => {
                    const next = val as FontChoice;
                    setFontChoice(next);
                    setFontPreference(next);
                  }}
                  options={FONT_OPTIONS.map((opt) => ({
                    value: opt.id,
                    textValue: opt.label,
                    label: <span style={{ fontFamily: opt.previewFont }}>{opt.label}</span>,
                  }))}
                  align="right"
                  size="md"
                  radius={14}
                  triggerRadius={8}
                  menuWidth={176}
                  surfaceColor="#12121A"
                  highlightColor="rgba(255, 255, 255, 0.09)"
                  accentColor="var(--color-accent-400, #f7b3ce)"
                  textColor="#f4f4f5"
                />
              </div>

              <div className={`${surface} divide-y divide-white/[0.06] overflow-hidden`}>
                <div>
                  <button
                    type="button"
                    aria-expanded={notifsOpen}
                    onClick={() => setNotifsOpen((v) => !v)}
                    className={tappableRow}
                  >
                    <RowIcon>
                      <Bell className="h-4 w-4" />
                    </RowIcon>
                    <RowText title="Notifications" note="Push, email, cycle, dates, skin &amp; chat alerts" />
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 text-zinc-400 transition-transform duration-200 ${
                        notifsOpen ? 'rotate-180 text-white' : ''
                      }`}
                    />
                  </button>
                  <NotificationPersonalizationDropdown
                    open={isOpen && notifsOpen}
                    variant="settings"
                    userId={me.user.id}
                    userEmail={me.user.email}
                    isFemale={me.profile?.gender === 'female'}
                    cycleReminderEnabled={cycleReminderEnabled}
                    cycleNotifyPartnerOnLog={cycleNotifyPartnerOnLog}
                    onChanged={onNotificationsChanged}
                  />
                </div>

                {me.workspace && (
                  <>
                    <div className={rowClass}>
                      <RowIcon>
                        <Cloud className="h-4 w-4" />
                      </RowIcon>
                      <RowText
                        title="Shared Google Drive"
                        note={
                          driveInfo?.status === 'connected'
                            ? `Connected${driveInfo.googleEmail ? ` · ${driveInfo.googleEmail}` : ' · DuoSync Memories/'}`
                            : driveInfo?.status === 'needs_reauth'
                              ? 'Reconnect your shared Google Drive account'
                              : driveInfo && !driveInfo.oauthConfigured
                                ? 'Add GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET in server env to enable'
                                : 'Connect one shared Google Drive for Memories, Skincare & Fits'
                        }
                      />
                      {driveInfo?.status === 'connected' ? (
                        <Button
                          size="sm"
                          variant={driveConfirmDisconnect ? 'danger' : 'secondary'}
                          className="!rounded-[var(--r-sm,8px)]"
                          onClick={() => setDriveConfirmDisconnect((v) => !v)}
                        >
                          {driveConfirmDisconnect ? 'Cancel' : 'Disconnect'}
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="secondary"
                          className="!rounded-[var(--r-sm,8px)]"
                          disabled={driveBusy || driveInfo === null || !driveInfo.oauthConfigured}
                          loading={driveBusy || driveInfo === null}
                          onClick={() => void handleConnectDrive('connect')}
                        >
                          {driveInfo === null ? 'Checking' : driveInfo.status === 'needs_reauth' ? 'Reconnect' : 'Connect'}
                        </Button>
                      )}
                    </div>

                    {driveInfo?.status === 'connected' && driveConfirmDisconnect && (
                      <div className="px-4 py-3 space-y-2.5 bg-rose-500/[0.05] border-t border-rose-500/20">
                        <p className="text-xs text-zinc-300 leading-relaxed">
                          Removes DuoSync access to this Google Drive.
                        </p>
                        <div className="flex flex-col-reverse gap-2 sm:grid sm:grid-cols-2">
                          <Button
                            size="sm"
                            variant="secondary"
                            className="!rounded-[var(--r-sm,8px)]"
                            disabled={driveBusy}
                            onClick={() => setDriveConfirmDisconnect(false)}
                          >
                            Keep Connected
                          </Button>
                          <HoldToConfirmButton
                            size="sm"
                            radius={8}
                            label="Disconnect"
                            holdMessage="Hold to Disconnect"
                            holdingLabel="Disconnecting…"
                            loading={driveBusy}
                            onConfirm={handleDisconnectDrive}
                          />
                        </div>
                      </div>
                    )}

                    {driveInfo?.status === 'connected' && (
                      <div>
                        <button
                          type="button"
                          onClick={() => setDriveMenuOpen((v) => !v)}
                          aria-expanded={driveMenuOpen}
                          className={tappableRow}
                        >
                          <RowIcon>
                            <FolderSync className="h-4 w-4" />
                          </RowIcon>
                          <RowText
                            title="Sync, Refresh & Migration"
                            note={
                              driveInfo.pendingMigration && driveInfo.pendingMigration.status !== 'completed'
                                ? `Migration ready for ${driveInfo.pendingMigration.targetEmail}`
                                : 'Folders, refresh & account switch'
                            }
                          />
                          <ChevronDown
                            className={`h-4 w-4 shrink-0 text-zinc-500 transition-transform duration-200 ${
                              driveMenuOpen ? 'rotate-180' : ''
                            }`}
                            aria-hidden
                          />
                        </button>

                        {driveMenuOpen && (
                          <div className="px-4 py-3 space-y-2.5 border-t border-white/[0.06] bg-black/30">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <Button
                                size="sm"
                                variant="secondary"
                                block
                                className="!rounded-[var(--r-sm,8px)]"
                                leading={<FolderSync className="w-3.5 h-3.5" />}
                                disabled={driveSyncBusy || driveRefreshBusy || driveCleanupBusy || migrationBusy}
                                loading={driveSyncBusy}
                                onClick={() => void handleOrganizeSync()}
                              >
                                Sync Skincare &amp; Fits
                              </Button>
                              <Button
                                size="sm"
                                variant="secondary"
                                block
                                className="!rounded-[var(--r-sm,8px)]"
                                leading={<RefreshCw className="w-3.5 h-3.5" />}
                                disabled={driveRefreshBusy || driveSyncBusy || driveCleanupBusy || migrationBusy}
                                loading={driveRefreshBusy}
                                onClick={() => void handleRefreshDriveStatus()}
                              >
                                Refresh Drive Status
                              </Button>
                            </div>

                            {driveCleanupConfirm ? (
                              <div className="rounded-[18px] border border-white/[0.1] bg-black/45 p-2.5 space-y-2.5">
                                <p className="text-xs font-semibold text-white">Clean Up Drive Duplicates &amp; Orphans</p>
                                <div className="grid grid-cols-[auto_auto_minmax(0,1fr)] gap-2 items-center">
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    className="!rounded-[7px] !px-3 !text-xs whitespace-nowrap"
                                    disabled={driveCleanupBusy}
                                    onClick={() => setDriveCleanupConfirm(false)}
                                  >
                                    Cancel
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    className="!rounded-[7px] !px-3.5 !text-xs whitespace-nowrap"
                                    disabled={driveCleanupBusy}
                                    loading={driveCleanupBusy}
                                    onClick={() => void handleCleanupDrive(false)}
                                  >
                                    Trash
                                  </Button>
                                  <HoldToConfirmButton
                                    size="sm"
                                    radius={7}
                                    block
                                    tone="danger"
                                    className="!px-3 !text-xs"
                                    label="Delete Permanently"
                                    holdMessage="Hold to Delete Permanently"
                                    holdingLabel="Deleting…"
                                    loading={driveCleanupBusy}
                                    onConfirm={() => handleCleanupDrive(true)}
                                  />
                                </div>
                              </div>
                            ) : (
                              <Button
                                size="sm"
                                variant="secondary"
                                block
                                className="!rounded-[var(--r-sm,8px)]"
                                leading={<Trash2 className="w-3.5 h-3.5" />}
                                disabled={driveSyncBusy || driveRefreshBusy || driveCleanupBusy || migrationBusy}
                                loading={driveCleanupBusy}
                                onClick={() => setDriveCleanupConfirm(true)}
                              >
                                Clean Up Drive Duplicates
                              </Button>
                            )}

                            {(!driveInfo.pendingMigration || driveInfo.pendingMigration.status === 'completed') &&
                              driveInfo.oauthConfigured && (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  block
                                  className="!rounded-[var(--r-sm,8px)]"
                                  leading={<ArrowRightLeft className="w-3.5 h-3.5" />}
                                  disabled={driveBusy || driveSyncBusy || driveRefreshBusy || driveCleanupBusy || migrationBusy}
                                  loading={driveBusy}
                                  onClick={() => void handleConnectDrive('migrate')}
                                >
                                  Switch / Migrate Google Account
                                </Button>
                              )}

                            {driveInfo.pendingMigration && driveInfo.pendingMigration.status !== 'completed' && (
                              <div className="rounded-[18px] border border-accent-400/35 bg-accent-500/[0.06] p-2.5 space-y-2.5">
                                <div className="flex items-center justify-between gap-2">
                                  <div className="min-w-0">
                                    <p className="text-xs font-semibold text-white truncate">
                                      Migrate Drive to {driveInfo.pendingMigration.targetEmail}
                                    </p>
                                    <p className="text-[11px] text-zinc-400">
                                      {driveInfo.pendingMigration.totalCount > 0
                                        ? `Verified ${driveInfo.pendingMigration.verifiedCount} of ${driveInfo.pendingMigration.totalCount} items`
                                        : 'Ready to copy folders, memories, skincare & fits photos'}
                                    </p>
                                  </div>
                                  <Badge tone="neutral">{driveInfo.pendingMigration.status}</Badge>
                                </div>
                                {driveInfo.pendingMigration.totalCount > 0 && (
                                  <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                                    <div
                                      className="h-full bg-accent-400 transition-all"
                                      style={{
                                        width: `${Math.min(
                                          100,
                                          Math.round(
                                            (driveInfo.pendingMigration.verifiedCount /
                                              Math.max(1, driveInfo.pendingMigration.totalCount)) *
                                              100
                                          )
                                        )}%`,
                                      }}
                                    />
                                  </div>
                                )}
                                <p className="text-[11px] text-zinc-400">
                                  Current Drive stays intact until verified.
                                </p>
                                {driveInfo.pendingMigration.lastError && (
                                  <p className="text-[11px] text-rose-300">{driveInfo.pendingMigration.lastError}</p>
                                )}
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-0.5">
                                  <Button
                                    size="sm"
                                    block
                                    className="!rounded-[7px]"
                                    disabled={migrationBusy}
                                    loading={migrationBusy}
                                    onClick={() => void handleRunMigration()}
                                  >
                                    {driveInfo.pendingMigration.migratedCount > 0 ? 'Resume & Verify' : 'Start Migration'}
                                  </Button>
                                  <HoldToConfirmButton
                                    size="sm"
                                    radius={7}
                                    block
                                    tone="neutral"
                                    label="Cancel Migration"
                                    holdMessage="Hold to Cancel Migration"
                                    holdingLabel="Cancelling…"
                                    disabled={migrationBusy}
                                    onConfirm={handleCancelMigration}
                                  />
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
              {driveNotice && <p className="text-xs text-emerald-300 px-1">{driveNotice}</p>}
              <InlineError message={driveError} />
            </div>
          </Section>

          {/* About */}
          <Section title="App Information">
            <div className={`${surface} divide-y divide-white/[0.06] overflow-hidden`}>
              <div className={rowClass}>
                <RowIcon>
                  <Database className="h-4 w-4" />
                </RowIcon>
                <RowText title="Cloud storage" note="Neon Postgres" />
                <span role="status">
                  <Badge tone={database === 'connected' ? 'success' : database === 'unreachable' ? 'warning' : 'neutral'}>
                    {database === 'connected' ? 'Connected' : database === 'unreachable' ? 'Unreachable' : 'Checking…'}
                  </Badge>
                </span>
              </div>
              <div className={rowClass}>
                <RowIcon>
                  <Info className="h-4 w-4" />
                </RowIcon>
                <RowText title="App version" />
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-[13px] text-zinc-400">v{__APP_VERSION__} (DuoSync)</span>
                  <button
                    type="button"
                    onClick={() => setVersionModalOpen(true)}
                    aria-label="Preview version details and changelog"
                    title="Version details & updates"
                    className="hit-44 w-7 h-7 rounded-full bg-white/[0.06] hover:bg-white/[0.14] border border-white/10 text-zinc-300 hover:text-white flex items-center justify-center transition-colors active:scale-95 cursor-pointer"
                  >
                    <Info className="h-3.5 w-3.5" aria-hidden />
                  </button>
                </div>
              </div>
              {(
                [
                  ['privacy', 'Privacy Policy', ShieldCheck],
                  ['terms', 'Terms of Service', FileText],
                ] as const
              ).map(([id, title, Icon]) => (
                <button key={id} type="button" onClick={() => setPolicyModal(id)} className={tappableRow}>
                  <RowIcon>
                    <Icon className="h-4 w-4" />
                  </RowIcon>
                  <RowText title={title} />
                  <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500" aria-hidden />
                </button>
              ))}
            </div>
          </Section>

          {/* Account Management */}
          <Section title="Account Management">
            <div className={`${surface} divide-y divide-white/[0.06] overflow-hidden`}>
              {/* Change Password */}
              <div>
                <button
                  type="button"
                  onClick={() => {
                    setPwOpen((v) => !v);
                    setPwError(null);
                    setPwDone(false);
                  }}
                  className={tappableRow}
                >
                  <RowIcon>
                    <KeyRound className="h-4 w-4" />
                  </RowIcon>
                  <RowText title="Change Password" />
                  <ChevronDown className={`h-4 w-4 shrink-0 text-zinc-500 transition-transform ${pwOpen ? 'rotate-180' : ''}`} />
                </button>
                {pwOpen && (
                  <form onSubmit={handleChangePassword} className="space-y-2.5 border-t border-white/[0.06] px-4 py-3.5 bg-black/30">
                    <PasswordInput
                      autoComplete="current-password"
                      value={curPw}
                      onChange={(e) => setCurPw(e.target.value)}
                      placeholder="Current password"
                      aria-label="Current password"
                    />
                    <PasswordInput
                      autoComplete="new-password"
                      value={newPw}
                      onChange={(e) => setNewPw(e.target.value)}
                      placeholder="New password (min 12 chars)"
                      aria-label="New password"
                    />
                    <PasswordInput
                      autoComplete="new-password"
                      value={confirmNewPw}
                      onChange={(e) => setConfirmNewPw(e.target.value)}
                      placeholder="Confirm new password"
                      aria-label="Confirm new password"
                    />
                    <InlineError message={pwError} />
                    {pwDone && <p className="text-xs text-emerald-400">Password updated and other devices signed out.</p>}
                    <Button type="submit" size="sm" block loading={pwBusy} disabled={!curPw || !newPw || !confirmNewPw}>
                      Update Password
                    </Button>
                  </form>
                )}
              </div>

              {/* Shared Safe Album Password */}
              <div>
                <button
                  type="button"
                  onClick={() => {
                    const next = !safePwOpen;
                    setSafePwOpen(next);
                    setSafePwError(null);
                    setSafePwDone(false);
                    if (next && safeConfigured === null) {
                      void api.dates
                        .safeStatus()
                        .then((r) => setSafeConfigured(r.configured))
                        .catch(() => undefined);
                    }
                  }}
                  className={tappableRow}
                >
                  <RowIcon>
                    <Lock className="h-4 w-4" />
                  </RowIcon>
                  <RowText
                    title="Safe Album Passcode"
                    note={
                      safeConfigured === null
                        ? 'Reset or update shared 4-digit Safe passcode'
                        : safeConfigured
                          ? '4-digit PIN set · shared between you both'
                          : 'Not set yet'
                    }
                  />
                  <ChevronDown className={`h-4 w-4 shrink-0 text-zinc-500 transition-transform ${safePwOpen ? 'rotate-180' : ''}`} />
                </button>
                {safePwOpen && (
                  <form onSubmit={handleChangeSafePassword} className="space-y-2.5 border-t border-white/[0.06] px-4 py-3.5 bg-black/30">
                    <PasswordInput
                      autoComplete="current-password"
                      value={safeLoginPw}
                      onChange={(e) => setSafeLoginPw(e.target.value)}
                      placeholder="Your DuoSync login password"
                      aria-label="Your DuoSync login password"
                    />
                    <PasswordInput
                      autoComplete="off"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={4}
                      value={safeNewPw}
                      onChange={(e) => setSafeNewPw(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      placeholder="New 4-digit passcode"
                      aria-label="New 4-digit Safe passcode"
                    />
                    <PasswordInput
                      autoComplete="off"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={4}
                      value={safeConfirmPw}
                      onChange={(e) => setSafeConfirmPw(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      placeholder="Confirm 4-digit passcode"
                      aria-label="Confirm 4-digit Safe passcode"
                    />
                    <InlineError message={safePwError} />
                    {safePwDone && <p className="text-xs text-emerald-400">Shared 4-digit Safe passcode updated.</p>}
                    <Button type="submit" size="sm" block loading={safePwBusy} disabled={!safeLoginPw || safeNewPw.length !== 4 || safeConfirmPw.length !== 4}>
                      Save Safe Passcode
                    </Button>
                  </form>
                )}
              </div>

              {/* Active Devices & Sessions */}
              <div>
                <button
                  type="button"
                  onClick={() => {
                    const next = !sessionsOpen;
                    setSessionsOpen(next);
                    if (next) void loadSessions();
                  }}
                  className={tappableRow}
                >
                  <RowIcon>
                    <Smartphone className="h-4 w-4" />
                  </RowIcon>
                  <RowText title="Active Devices" />
                  <ChevronDown className={`h-4 w-4 shrink-0 text-zinc-500 transition-transform ${sessionsOpen ? 'rotate-180' : ''}`} />
                </button>
                {sessionsOpen && (
                  <div className="space-y-2.5 border-t border-white/[0.06] px-4 py-3 bg-black/30">
                    {sessionsBusy && <p className="text-xs text-zinc-400">Loading active devices…</p>}
                    <InlineError message={sessionsError} />
                    {sessions && sessions.length > 0 && (
                      <ul className="space-y-2">
                        {sessions.map((s) => (
                          <li key={s.id} className="flex items-center justify-between gap-2 rounded-[14px] border border-white/[0.07] bg-white/[0.02] px-3 py-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="text-xs font-medium text-zinc-100 truncate">
                                  {parseDeviceLabel(s.userAgent)}
                                </span>
                                {s.isCurrent && <Badge tone="success">This device</Badge>}
                              </div>
                              <p className="text-[11px] text-zinc-500">
                                Active {new Date(s.lastUsedAt || s.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                              </p>
                            </div>
                            {!s.isCurrent && (
                              <button
                                type="button"
                                disabled={revokingId === s.id}
                                onClick={() => void handleRevokeSession(s.id)}
                                className="px-2.5 py-1 rounded-full bg-white/[0.06] hover:bg-rose-500/20 text-[11px] font-medium text-zinc-300 hover:text-rose-200 cursor-pointer disabled:opacity-50 shrink-0"
                              >
                                {revokingId === s.id ? '…' : 'Revoke'}
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                    {confirmLogoutAll ? (
                      <div className="flex flex-col-reverse gap-2 sm:grid sm:grid-cols-2">
                        <Button
                          size="sm"
                          variant="secondary"
                          block
                          className="!rounded-[var(--r-sm,8px)]"
                          disabled={loggingOutAll}
                          onClick={() => setConfirmLogoutAll(false)}
                        >
                          Keep Signed In
                        </Button>
                        <HoldToConfirmButton
                          size="sm"
                          radius={8}
                          block
                          label="Log Out All"
                          holdMessage="Hold to Log Out All"
                          holdingLabel="Signing out…"
                          loading={loggingOutAll}
                          onConfirm={handleLogoutAllDevices}
                        />
                      </div>
                    ) : (
                      <Button
                        size="sm"
                        variant="secondary"
                        block
                        className="!rounded-[var(--r-sm,8px)]"
                        loading={loggingOutAll}
                        onClick={() => setConfirmLogoutAll(true)}
                      >
                        Log Out All Devices
                      </Button>
                    )}
                  </div>
                )}
              </div>

              {/* Export Data */}
              <div>
                <button
                  type="button"
                  onClick={() => setExportOpen((v) => !v)}
                  className={tappableRow}
                >
                  <RowIcon>
                    <Download className="h-4 w-4" />
                  </RowIcon>
                  <RowText title="Export My Data" />
                  <ChevronDown className={`h-4 w-4 shrink-0 text-zinc-500 transition-transform ${exportOpen ? 'rotate-180' : ''}`} />
                </button>
                {exportOpen && (
                  <div className="space-y-2 border-t border-white/[0.06] px-4 py-3 bg-black/30">
                    <p className="text-xs text-zinc-400">CSV &amp; JSON backup</p>
                    <div className="grid grid-cols-2 gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        className="!rounded-[var(--r-sm,8px)]"
                        loading={exportBusy === 'csv'}
                        disabled={exportBusy !== null}
                        onClick={() => void handleExport('csv')}
                      >
                        Health &amp; Cycle CSV
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        className="!rounded-[var(--r-sm,8px)]"
                        loading={exportBusy === 'json'}
                        disabled={exportBusy !== null}
                        onClick={() => void handleExport('json')}
                      >
                        Full JSON Backup
                      </Button>
                    </div>
                    {exportNote && <p className="text-xs text-zinc-300">{exportNote}</p>}
                  </div>
                )}
              </div>

              {/* Delete Account inside Account Management */}
              <div>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDelete((v) => !v);
                    setDeleteError(null);
                  }}
                  className={tappableRow}
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--r-sm,8px)] bg-rose-500/15 text-rose-400" aria-hidden>
                    <Trash2 className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-rose-300">Delete Account</span>
                    <span className="mt-0.5 block text-xs leading-relaxed text-zinc-500">Permanently erase your data and photos</span>
                  </span>
                  <ChevronDown className={`h-4 w-4 shrink-0 text-zinc-500 transition-transform ${confirmDelete ? 'rotate-180' : ''}`} />
                </button>
                {confirmDelete && (
                  <div className="space-y-3 border-t border-rose-500/20 bg-rose-500/[0.05] px-4 py-3.5">
                    <p className="text-xs leading-relaxed text-zinc-300">
                      Permanent action. Partner data stays safe.
                    </p>
                    <label htmlFor="delete-confirm-name" className="block text-xs font-medium text-zinc-200">
                      Type <span className="font-semibold text-white">{expectedDeleteName}</span> to confirm
                    </label>
                    <TextInput
                      id="delete-confirm-name"
                      type="text"
                      autoComplete="off"
                      value={deleteConfirmName}
                      onChange={(e) => setDeleteConfirmName(e.target.value)}
                      placeholder={expectedDeleteName}
                    />
                    <label htmlFor="delete-password" className="block text-xs font-medium text-zinc-200">
                      Enter your password to confirm
                    </label>
                    <PasswordInput
                      id="delete-password"
                      autoComplete="current-password"
                      value={deletePassword}
                      onChange={(e) => setDeletePassword(e.target.value)}
                      placeholder="Password"
                    />
                    <InlineError message={deleteError} />
                    <div className="flex flex-col-reverse gap-2 sm:grid sm:grid-cols-2">
                      <Button
                        variant="secondary"
                        className="!rounded-[var(--r-sm,8px)]"
                        disabled={deletingData}
                        onClick={() => {
                          setConfirmDelete(false);
                          setDeleteConfirmName('');
                          setDeletePassword('');
                          setDeleteError(null);
                        }}
                      >
                        Cancel
                      </Button>
                      <HoldToConfirmButton
                        block
                        radius={8}
                        loading={deletingData}
                        disabled={!deleteNameMatches || !deletePassword}
                        label="Delete Account"
                        holdMessage="Hold to Delete Account"
                        holdingLabel="Deleting…"
                        onConfirm={handleDeleteAccount}
                        leading={<Trash2 className="h-4 w-4" />}
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          </Section>

          <Button variant="secondary" block className="!min-h-[50px]" onClick={() => setShowLogoutConfirm(true)} leading={<LogOut className="h-4 w-4" />}>
            Log Out
          </Button>
        </div>
      </Sheet>

      <Sheet
        open={isOpen && showLogoutConfirm}
        onClose={() => setShowLogoutConfirm(false)}
        title="Confirm Log Out"
        description="Are you sure you want to log out of DuoSync?"
        dismissible={!loggingOut}
        footer={
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" disabled={loggingOut} onClick={() => setShowLogoutConfirm(false)}>
              Cancel
            </Button>
            <Button variant="primary" loading={loggingOut} onClick={handleLogout}>
              Yes, Log Out
            </Button>
          </div>
        }
      >
        <p className="text-sm leading-relaxed text-zinc-400">You’ll need to sign back in to access this device.</p>
        <InlineError message={logoutError} />
      </Sheet>

      <Sheet
        open={isOpen && policyModal !== null}
        onClose={() => setPolicyModal(null)}
        title={policy.title}
        footer={
          <Button variant="secondary" block onClick={() => setPolicyModal(null)}>
            Close
          </Button>
        }
      >
        <div className="space-y-4 text-sm leading-relaxed text-zinc-400">
          <p className="text-xs text-zinc-500">Last updated {POLICIES_UPDATED}</p>
          {policy.sections.map((s) => (
            <section key={s.heading} className="space-y-1">
              <h3 className="text-sm font-semibold text-zinc-100">{s.heading}</h3>
              <p>{s.body}</p>
            </section>
          ))}
        </div>
      </Sheet>

      <Sheet
        open={isOpen && versionModalOpen}
        onClose={() => setVersionModalOpen(false)}
        eyebrow="RELEASE NOTES"
        title="What’s New in DuoSync"
        description={`Installed build v${__APP_VERSION__}`}
        footer={
          <Button variant="secondary" block onClick={() => setVersionModalOpen(false)}>
            Close
          </Button>
        }
      >
        <div className="space-y-3 pb-1">
          {RELEASE_HIGHLIGHTS.map((rel, idx) => {
            const isCurrent = rel.version === __APP_VERSION__ || idx === 0;
            return (
              <div
                key={rel.version}
                className={`rounded-2xl border p-3.5 space-y-2 ${
                  isCurrent
                    ? 'border-accent-400/35 bg-accent-500/[0.06]'
                    : 'border-white/[0.08] bg-white/[0.025]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold font-mono text-white">v{rel.version}</span>
                  {isCurrent && <Badge tone="neutral">Latest</Badge>}
                </div>
                <p className="text-xs font-semibold text-zinc-100">{rel.title}</p>
                <ul className="space-y-1 text-xs text-zinc-400 list-disc pl-4">
                  {rel.changes.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </Sheet>
    </>
  );
};
