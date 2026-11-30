import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Camera,
  Check,
  ChevronRight,
  Copy,
  Database,
  FileText,
  Info,
  Loader2,
  LogOut,
  Pencil,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Unlink,
} from 'lucide-react';
import { Gender, Me, dashboardLabel } from '../types';
import { api } from '../services/apiClient';
import { UserAvatar } from './UserAvatar';
import { Sheet } from './ui/Sheet';
import { Button } from './ui/Button';
import { TextInput } from './ui/Field';
import { Badge, InlineError } from './ui/Feedback';
import { cropImageToSquare } from '../utils/imageCropper';

interface AccountModalProps {
  isOpen: boolean;
  onClose: () => void;
  me: Me;
  onMeChange: (me: Me) => void;
  onOpenEditOnboarding: () => void;
  /** Called after the server session has been ended. */
  onSignOut: () => void;
}

const CURRENCY_LIST = ['₹', '$', '€', '£', '¥', 'A$'];

// ── Layout primitives: one surface style for every settings group ───────────
const surface = 'rounded-2xl border border-white/[0.08] bg-white/[0.035]';
const rowClass = 'flex w-full min-h-[56px] items-center gap-3 px-4 py-2.5 text-left';
const tappableRow = `${rowClass} transition-colors hover:bg-white/[0.04] active:bg-white/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/60`;

const Section: React.FC<{ title: string; aside?: React.ReactNode; children: React.ReactNode }> = ({ title, aside, children }) => (
  <section aria-label={title} className="space-y-2">
    <div className="flex min-h-[24px] items-center justify-between gap-3 px-1">
      <h3 className="text-[13px] font-semibold text-zinc-400">{title}</h3>
      {aside}
    </div>
    {children}
  </section>
);

const RowIcon: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/[0.06] text-zinc-300" aria-hidden>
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

export const AccountModal: React.FC<AccountModalProps> = ({
  isOpen,
  onClose,
  me,
  onMeChange,
  onOpenEditOnboarding,
  onSignOut,
}) => {
  const isPairedWithSecondAccount = Boolean(me.partner);
  const savedName = me.profile?.displayName || '';
  const savedGender = me.profile?.gender ?? null;
  const savedCurrency = me.workspace?.currency || '₹';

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
  const [removingPhoto, setRemovingPhoto] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Profile & workspace settings
  const [editingName, setEditingName] = useState(false);
  const [currency, setCurrency] = useState(savedCurrency);
  const [updatingCurrency, setUpdatingCurrency] = useState(false);
  const [currencyError, setCurrencyError] = useState<string | null>(null);
  const [myName, setMyName] = useState(savedName);
  const [myGender, setMyGender] = useState<Gender | null>(savedGender);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsSuccess, setSettingsSuccess] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);

  // Preferences & Modals
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  const [database, setDatabase] = useState<'checking' | 'connected' | 'unreachable'>('checking');
  const [policyModal, setPolicyModal] = useState<'privacy' | 'terms' | null>(null);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deletingData, setDeletingData] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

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
    setSettingsError(null);
    setCurrencyError(null);
    setPolicyModal(null);
    setShowLogoutConfirm(false);
    setLogoutError(null);
    setConfirmDelete(false);
    setDeletePassword('');
    setDeleteError(null);
  }, [isOpen]);

  // Drafts follow the *saved* values only, so a background sync never wipes what is being typed.
  useEffect(() => setMyName(savedName), [isOpen, savedName]);
  useEffect(() => setMyGender(savedGender), [isOpen, savedGender]);
  useEffect(() => setCurrency(savedCurrency), [isOpen, savedCurrency]);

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

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingPhoto(true);
    setPhotoError(null);
    try {
      const cropped = await cropImageToSquare(file, 400);
      const media = await api.media.upload('profile', cropped.dataUrl);
      await api.media.setAvatar(media.id);
      onMeChange(await api.auth.me());
    } catch (err) {
      setPhotoError(message(err, 'Could not upload that photo.'));
    } finally {
      setUploadingPhoto(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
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
      // You can only belong to one space: a solo space is left first (your data stays with you).
      if (me.workspace && !me.partner) await api.workspace.leave();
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
      let next = await api.workspace.saveProfile({
        displayName: myName.trim() || p.displayName || 'Me',
        gender: myGender,
        weightUnit: p.weightUnit,
        startWeight: p.startWeight,
        targetWeight: p.targetWeight,
        stepsGoal: p.stepsGoal,
        sleepGoalMinutes: p.sleepGoalMinutes,
        waterGoalMl: p.waterGoalMl,
      });
      if (me.workspace && currency !== me.workspace.currency) next = await api.workspace.updateSettings({ currency });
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

  const handleCurrencyChange = async (newCurr: string) => {
    setCurrency(newCurr);
    setUpdatingCurrency(true);
    setCurrencyError(null);
    try {
      onMeChange(await api.workspace.updateSettings({ currency: newCurr }));
    } catch (err) {
      setCurrency(savedCurrency);
      setCurrencyError(message(err, 'Could not change the currency.'));
    } finally {
      setUpdatingCurrency(false);
    }
  };

  const handleDeleteAccount = async () => {
    setDeletingData(true);
    setDeleteError(null);
    try {
      await api.auth.reauth(deletePassword);
      await api.auth.deleteAccount();
      api.auth.logout().finally(onSignOut);
    } catch (err) {
      setDeleteError(message(err, 'Failed to delete user data.'));
      setDeletingData(false);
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
    setShowLogoutConfirm(false);
    onClose();
    onSignOut();
  };

  return (
    <>
      <Sheet open={isOpen} onClose={onClose} title="Account & Settings" size="lg">
        <div className="space-y-6 pb-[env(safe-area-inset-bottom,0px)]">
          {/* Profile */}
          <section aria-label="Profile" className={`${surface} p-4`}>
            <input ref={fileInputRef} type="file" accept="image/*" onChange={handlePhotoUpload} className="hidden" />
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
                  <RowText title={me.partner.displayName || 'Partner'} note="Health, skincare and fits stay in sync between your two accounts." />
                </div>
                <button type="button" onClick={handleUnlink} disabled={unlinking} className={`${tappableRow} disabled:opacity-50`}>
                  <RowIcon>
                    {unlinking ? <Loader2 className="h-4 w-4 animate-spin" /> : <Unlink className="h-4 w-4 text-rose-400" />}
                  </RowIcon>
                  <span className="min-w-0 flex-1 text-sm font-medium text-rose-400" aria-live="polite">
                    {unlinking ? 'Unlinking…' : confirmUnlink ? 'Tap again to unlink (both accounts and data are kept)' : 'Unlink Partner'}
                  </span>
                </button>
                {confirmUnlink && !unlinking && (
                  <button type="button" onClick={() => setConfirmUnlink(false)} className={`${tappableRow} justify-center text-sm font-medium text-zinc-300`}>
                    Keep connected
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <div className={`${surface} p-4 text-center`}>
                  <p className="text-[13px] leading-relaxed text-zinc-400">You’re not connected yet. Share your code, or enter your partner’s below.</p>
                  <p className="mt-4 text-xs font-medium text-zinc-500">Your invite code</p>
                  <p
                    className={`mt-1 select-all whitespace-nowrap font-mono text-2xl font-semibold tabular-nums tracking-[0.12em] ${inviteCode ? 'text-white' : 'text-zinc-700'}`}
                    aria-live="polite"
                  >
                    {inviteCode || '•••••-•••••'}
                  </p>
                  <Button
                    variant="secondary"
                    block
                    className="mt-3"
                    onClick={handleCopyCode}
                    loading={creatingCode}
                    leading={copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
                    aria-label="Copy pairing code"
                  >
                    {copied ? 'Copied' : inviteCode ? 'Copy code' : 'Create & copy code'}
                  </Button>
                  <p className="mt-2 text-xs text-zinc-500">Works once and expires in 48 hours.</p>
                  {copyError && <p role="alert" className="mt-2 text-xs text-amber-300">{copyError}</p>}
                </div>

                <form onSubmit={handleJoinSubmit} className={`${surface} space-y-2.5 p-4`}>
                  <label htmlFor="partner-code" className="block text-[13px] font-medium text-zinc-200">
                    Your partner’s code
                  </label>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <TextInput
                      id="partner-code"
                      autoCapitalize="characters"
                      autoComplete="off"
                      spellCheck={false}
                      maxLength={12}
                      value={inputCode}
                      onChange={(e) => {
                        setInputCode(e.target.value.toUpperCase());
                        if (pairingStatus === 'failed') setPairingStatus('idle');
                      }}
                      placeholder="XXXXX-XXXXX"
                      className="min-w-0 flex-1 text-center font-mono tracking-widest sm:text-left"
                    />
                    <Button
                      type="submit"
                      className="shrink-0 !bg-rose-500 !text-white hover:!bg-rose-600"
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

          {/* Profile & workspace */}
          {me.profile && (
            <Section title="Profile & Workspace">
              <form onSubmit={handleSaveIdentities} className="space-y-3">
                <div className={`${surface} grid gap-4 p-4 sm:grid-cols-2`}>
                  <div className="min-w-0 space-y-1.5">
                    <label htmlFor="display-name" className="block text-[13px] font-medium text-zinc-200">
                      Your display name
                    </label>
                    <TextInput id="display-name" maxLength={50} value={myName} onChange={(e) => setMyName(e.target.value)} />
                  </div>
                  <div className="min-w-0 space-y-1.5">
                    <p className="text-[13px] font-medium text-zinc-200">Your dashboard</p>
                    <Segmented<Gender>
                      label="Your dashboard"
                      columns="grid-cols-2"
                      value={myGender}
                      onChange={setMyGender}
                      options={[
                        { value: 'male', label: 'His Dashboard' },
                        { value: 'female', label: 'Her Dashboard' },
                      ]}
                    />
                  </div>
                </div>

                {me.partner ? (
                  <div className={`${surface} divide-y divide-white/[0.06]`}>
                    <dl className="divide-y divide-white/[0.06]">
                      {[
                        ['Partner’s name', me.partner.displayName || 'Partner'],
                        ['Partner’s dashboard', dashboardLabel(me.partner.gender)],
                      ].map(([term, value]) => (
                        <div key={term} className="flex min-h-[48px] items-center justify-between gap-4 px-4 py-2">
                          <dt className="shrink-0 text-[13px] text-zinc-400">{term}</dt>
                          <dd className="min-w-0 truncate text-sm text-zinc-200">{value}</dd>
                        </div>
                      ))}
                    </dl>
                    <p className="px-4 py-2.5 text-xs text-zinc-500">Your partner edits these from their own account.</p>
                  </div>
                ) : null}

                <div className={`${surface} space-y-2 p-4`}>
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="text-[13px] font-medium text-zinc-200">Workspace currency</p>
                    <p className="text-xs text-zinc-500" aria-live="polite">
                      {updatingCurrency ? 'Saving…' : 'Saves when tapped'}
                    </p>
                  </div>
                  <Segmented<string>
                    label="Workspace currency"
                    columns="grid-cols-3 min-[390px]:grid-cols-6"
                    value={currency}
                    disabled={updatingCurrency}
                    onChange={handleCurrencyChange}
                    options={CURRENCY_LIST.map((c) => ({ value: c, label: c }))}
                  />
                  <InlineError message={currencyError} />
                </div>

                <InlineError message={settingsError} />
                <Button type="submit" block loading={savingSettings} disabled={!myGender} leading={settingsSuccess ? <Check className="h-4 w-4" /> : undefined}>
                  {savingSettings ? 'Saving settings…' : settingsSuccess ? 'Saved' : 'Save Workspace Settings'}
                </Button>
              </form>
            </Section>
          )}

          {/* Onboarding */}
          <Section title="Onboarding Profile & Goals">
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
              <RowText title="Launch Setup Wizard" note="Edit your baseline, goals, measurements and routine categories." />
              <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500" aria-hidden />
            </button>
          </Section>

          {/* Preferences */}
          <Section title="App Preferences">
            <div className={`${surface} ${rowClass}`}>
              <RowIcon>
                <Bell className="h-4 w-4" />
              </RowIcon>
              <RowText title="Daily Reminders" note="AM & PM routine check-in prompts" />
              <button
                type="button"
                role="switch"
                aria-checked={notificationsEnabled}
                aria-label="Daily Reminders"
                onClick={() => setNotificationsEnabled((prev) => !prev)}
                className={`hit-44 h-[31px] w-[51px] shrink-0 rounded-full p-0.5 transition-colors duration-200 ${notificationsEnabled ? 'bg-rose-500' : 'bg-white/15'}`}
              >
                <span
                  className={`block h-[27px] w-[27px] rounded-full bg-white shadow transition-transform duration-200 ${notificationsEnabled ? 'translate-x-5' : 'translate-x-0'}`}
                />
              </button>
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
                <span className="text-[13px] text-zinc-400">v3.0.0 (DuoSync)</span>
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

          {/* Danger zone */}
          <Section title="Danger Zone">
            <div className="space-y-3 rounded-2xl border border-rose-500/25 bg-rose-500/[0.06] p-4">
              <p className="text-[13px] leading-relaxed text-zinc-300">
                Permanently delete your account and your personal data, including your photos. This can’t be undone. Your partner’s account and data are not touched.
              </p>
              {confirmDelete ? (
                <>
                  <label htmlFor="delete-password" className="block text-[13px] font-medium text-zinc-200">
                    Enter your password to confirm
                  </label>
                  <TextInput
                    id="delete-password"
                    type="password"
                    autoComplete="current-password"
                    value={deletePassword}
                    onChange={(e) => setDeletePassword(e.target.value)}
                    placeholder="Password"
                  />
                  <InlineError message={deleteError} />
                  <div className="flex flex-col-reverse gap-2 sm:grid sm:grid-cols-2">
                    <Button
                      variant="secondary"
                      disabled={deletingData}
                      onClick={() => {
                        setConfirmDelete(false);
                        setDeletePassword('');
                        setDeleteError(null);
                      }}
                    >
                      Cancel
                    </Button>
                    <Button
                      className="!bg-rose-600 !text-white hover:!bg-rose-700"
                      loading={deletingData}
                      disabled={!deletePassword}
                      onClick={handleDeleteAccount}
                      leading={<Trash2 className="h-4 w-4" />}
                    >
                      {deletingData ? 'Deleting…' : 'Confirm: Delete Account'}
                    </Button>
                  </div>
                </>
              ) : (
                <Button variant="danger" block onClick={() => setConfirmDelete(true)} leading={<Trash2 className="h-4 w-4" />}>
                  Delete My Account
                </Button>
              )}
            </div>
          </Section>

          <Button variant="secondary" block className="!min-h-[52px]" onClick={() => setShowLogoutConfirm(true)} leading={<LogOut className="h-4 w-4" />}>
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
            <Button className="!bg-rose-600 !text-white hover:!bg-rose-700" loading={loggingOut} onClick={handleLogout}>
              Yes, Log Out
            </Button>
          </div>
        }
      >
        <p className="text-sm leading-relaxed text-zinc-400">You will need your login credentials to re-access this shared workspace on this device.</p>
        <InlineError message={logoutError} />
      </Sheet>

      <Sheet
        open={isOpen && policyModal !== null}
        onClose={() => setPolicyModal(null)}
        title={policyModal === 'terms' ? 'Terms of Service' : 'Privacy Policy'}
        footer={
          <Button variant="secondary" block onClick={() => setPolicyModal(null)}>
            Close
          </Button>
        }
      >
        <div className="space-y-3 text-sm leading-relaxed text-zinc-400">
          <p>
            DuoSync stores your shared health vitals, skincare routines, and wardrobe fits in a private encrypted PostgreSQL database hosted on Neon Cloud.
          </p>
          <p>
            Your data is only accessible to you and your paired partner using your workspace pairing code and encrypted authentication tokens. We do not sell or
            monetize personal health or care data.
          </p>
          <p>By using DuoSync, you agree to keep your account credentials secure and respect your partner’s shared logs.</p>
        </div>
      </Sheet>
    </>
  );
};
