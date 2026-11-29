import React, { useRef, useState } from 'react';
import { Camera, Check, Copy, LogOut, Share2, ShieldCheck, Trash2, Unlink, UserPlus } from 'lucide-react';
import { api } from '../services/apiClient';
import { Gender, Me, dashboardLabel } from '../types';
import { cropImageToSquare } from '../utils/imageCropper';
import { UserAvatar } from './UserAvatar';
import { Badge, Button, Field, InlineError, Sheet, TextInput, useToast } from './ui';

const CURRENCIES = ['₹', '$', '€', '£', '¥', 'A$'];

interface Props {
  open: boolean;
  onClose: () => void;
  me: Me;
  onMeChange: (me: Me) => void;
  onSignedOut: () => void;
}

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
    <h3 className="text-sm font-semibold text-white">{title}</h3>
    {children}
  </section>
);

export const AccountSheet: React.FC<Props> = ({ open, onClose, me, onMeChange, onSignedOut }) => {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const avatarKey = `duosync_avatar_${me.user.id}`;
  const [avatar, setAvatar] = useState<string | null>(() => {
    try {
      return localStorage.getItem(avatarKey);
    } catch {
      return null;
    }
  });
  const [invite, setInvite] = useState<{ code: string; expiresAt: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<null | 'leave' | 'delete' | 'logout_all'>(null);
  const [password, setPassword] = useState('');
  const [pwCurrent, setPwCurrent] = useState('');
  const [pwNew, setPwNew] = useState('');
  const [pwOpen, setPwOpen] = useState(false);

  const profile = me.profile;
  const partner = me.partner;
  const ws = me.workspace;

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(null);
    }
  };

  const pickAvatar = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const cropped = await cropImageToSquare(file, 320);
      localStorage.setItem(avatarKey, cropped.dataUrl);
      setAvatar(cropped.dataUrl);
      window.dispatchEvent(new Event('duosync-avatar-updated'));
    } catch {
      toast('Could not use that photo.', 'error');
    }
  };

  const setGender = (gender: Gender) =>
    run('gender', async () => {
      if (!profile || profile.gender === gender) return;
      onMeChange(
        await api.workspace.saveProfile({
          displayName: profile.displayName,
          gender,
          weightUnit: profile.weightUnit,
          startWeight: profile.startWeight,
          targetWeight: profile.targetWeight,
          stepsGoal: profile.stepsGoal,
          sleepGoalMinutes: profile.sleepGoalMinutes,
          waterGoalMl: profile.waterGoalMl,
        })
      );
      toast('Dashboard label updated');
    });

  const createInvite = () => run('invite', async () => setInvite(await api.workspace.createInvitation()));

  const shareInvite = async () => {
    if (!invite) return;
    const text = `Join me on DuoSync. Use this invitation code: ${invite.code}`;
    try {
      if (navigator.share) await navigator.share({ text });
      else {
        await navigator.clipboard.writeText(invite.code);
        toast('Code copied');
      }
    } catch {
      /* dismissed */
    }
  };

  const changePassword = () =>
    run('pw', async () => {
      await api.auth.changePassword(pwCurrent, pwNew);
      setPwCurrent('');
      setPwNew('');
      setPwOpen(false);
      toast('Password changed. Other devices were signed out.');
    });

  const signOut = () =>
    run('signout', async () => {
      await api.auth.logout();
      onSignedOut();
    });

  const signOutAll = () =>
    run('logoutall', async () => {
      await api.auth.logoutAll();
      onSignedOut();
    });

  const leave = () =>
    run('leave', async () => {
      onMeChange(await api.workspace.leave());
      setConfirm(null);
      onClose();
      toast('You left the space. Both accounts and all personal data are untouched.');
    });

  const deleteAccount = () =>
    run('delete', async () => {
      await api.auth.reauth(password);
      await api.auth.deleteAccount();
      try {
        localStorage.removeItem(avatarKey);
      } catch {
        /* ignore */
      }
      onSignedOut();
    });

  return (
    <Sheet open={open} onClose={onClose} size="lg" eyebrow="Account" title={profile?.displayName || 'Your account'} description={me.user.email}>
      <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={pickAvatar} />
      <InlineError message={error} />

      <Section title="Profile">
        <div className="flex items-center gap-4">
          <button type="button" onClick={() => fileRef.current?.click()} aria-label="Change profile photo" className="relative shrink-0 rounded-full">
            <UserAvatar name={profile?.displayName || me.user.email} photoUrl={avatar} size="xl" />
            <span className="absolute -bottom-0.5 -right-0.5 flex h-7 w-7 items-center justify-center rounded-full bg-white text-zinc-950"><Camera className="h-3.5 w-3.5" /></span>
          </button>
          <div className="min-w-0 flex-1 space-y-2">
            <p className="text-sm text-zinc-400 leading-relaxed">Your dashboard is shown as <span className="font-semibold text-white">{dashboardLabel(profile?.gender)}</span>.</p>
            <div className="flex gap-2" role="radiogroup" aria-label="Dashboard label">
              {(['male', 'female'] as const).map((g) => (
                <button key={g} type="button" role="radio" aria-checked={profile?.gender === g} disabled={busy === 'gender'} onClick={() => setGender(g)} className={`min-h-[44px] flex-1 rounded-xl border text-[13px] font-medium transition-colors ${profile?.gender === g ? 'border-white bg-white text-zinc-950' : 'border-white/10 text-zinc-300 hover:border-white/25'}`}>
                  {g === 'male' ? 'His' : 'Her'}
                </button>
              ))}
            </div>
          </div>
        </div>
      </Section>

      <Section title="Partner">
        {partner ? (
          <div className="flex items-center gap-3">
            <UserAvatar name={partner.displayName} size="lg" />
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-white break-anywhere">{partner.displayName || 'Your partner'}</p>
              <p className="text-sm text-zinc-500">{dashboardLabel(partner.gender)}</p>
            </div>
            <Badge tone="success"><Check className="h-3 w-3" strokeWidth={3} /> Connected</Badge>
          </div>
        ) : ws ? (
          <>
            <p className="text-sm leading-relaxed text-zinc-400">Invite your partner to see each other’s dashboards and send outfit ideas. They keep their own account and data.</p>
            {invite ? (
              <div className="rounded-2xl border border-white/10 bg-black p-4 text-center">
                <p className="font-mono text-2xl font-semibold tracking-[0.18em] text-white">{invite.code}</p>
                <p className="mt-1 text-xs text-zinc-500">Works once · expires {new Date(invite.expiresAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</p>
                <div className="mt-3 flex gap-2">
                  <Button variant="secondary" block leading={navigator.share ? <Share2 className="h-4 w-4" /> : <Copy className="h-4 w-4" />} onClick={shareInvite}>{navigator.share ? 'Share' : 'Copy'}</Button>
                  <Button variant="ghost" loading={busy === 'invite'} onClick={createInvite}>New code</Button>
                </div>
              </div>
            ) : (
              <Button block leading={<UserPlus className="h-4 w-4" />} loading={busy === 'invite'} onClick={createInvite}>Create invitation code</Button>
            )}
          </>
        ) : null}
        {ws && (
          confirm === 'leave' ? (
            <div className="space-y-2 rounded-2xl border border-white/10 bg-black p-3">
              <p className="text-sm text-zinc-300 leading-relaxed">Leaving unlinks your accounts. Nobody’s account or personal data is deleted; items you shared go back to their owners.</p>
              <div className="flex gap-2">
                <Button variant="secondary" block onClick={() => setConfirm(null)}>Stay</Button>
                <Button variant="danger" block loading={busy === 'leave'} onClick={leave}>Leave space</Button>
              </div>
            </div>
          ) : (
            <Button variant="ghost" block leading={<Unlink className="h-4 w-4" />} onClick={() => setConfirm('leave')}>{partner ? 'Unlink from partner' : 'Leave this space'}</Button>
          )
        )}
      </Section>

      {ws && (
        <Section title="Currency">
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Currency">
            {CURRENCIES.map((c) => (
              <button key={c} type="button" role="radio" aria-checked={ws.currency === c} onClick={() => run('cur', async () => onMeChange(await api.workspace.updateSettings({ currency: c })))} className={`min-h-[44px] min-w-[52px] rounded-xl border px-3 text-sm font-semibold transition-colors ${ws.currency === c ? 'border-white bg-white text-zinc-950' : 'border-white/10 text-zinc-300 hover:border-white/25'}`}>{c}</button>
            ))}
          </div>
        </Section>
      )}

      <Section title="Security">
        <div className="flex items-center gap-2 text-xs text-zinc-500"><ShieldCheck className="h-4 w-4 text-emerald-400" aria-hidden /> Email verified · {me.user.email}</div>
        {pwOpen ? (
          <div className="space-y-3">
            <Field label="Current password">{(p) => <TextInput {...p} type="password" autoComplete="current-password" value={pwCurrent} onChange={(e) => setPwCurrent(e.target.value)} />}</Field>
            <Field label="New password" hint="At least 12 characters. Other devices will be signed out.">{(p) => <TextInput {...p} type="password" autoComplete="new-password" value={pwNew} onChange={(e) => setPwNew(e.target.value)} />}</Field>
            <div className="flex gap-2">
              <Button variant="secondary" block onClick={() => setPwOpen(false)}>Cancel</Button>
              <Button block loading={busy === 'pw'} disabled={!pwCurrent || pwNew.length < 12} onClick={changePassword}>Change password</Button>
            </div>
          </div>
        ) : (
          <Button variant="secondary" block onClick={() => setPwOpen(true)}>Change password</Button>
        )}
        {confirm === 'logout_all' ? (
          <div className="flex gap-2">
            <Button variant="secondary" block onClick={() => setConfirm(null)}>Cancel</Button>
            <Button variant="danger" block loading={busy === 'logoutall'} onClick={signOutAll}>Sign out everywhere</Button>
          </div>
        ) : (
          <Button variant="ghost" block onClick={() => setConfirm('logout_all')}>Sign out of all devices</Button>
        )}
      </Section>

      <Button variant="secondary" block leading={<LogOut className="h-4 w-4" />} loading={busy === 'signout'} onClick={signOut}>Sign out</Button>

      <Section title="Delete account">
        {confirm === 'delete' ? (
          <div className="space-y-3">
            <p className="text-sm leading-relaxed text-zinc-300">This permanently deletes your account and your personal data. Your partner’s account and personal data are not touched. Items you shared will be deleted with your account.</p>
            <Field label="Confirm with your password">{(p) => <TextInput {...p} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
            <div className="flex gap-2">
              <Button variant="secondary" block onClick={() => { setConfirm(null); setPassword(''); }}>Keep my account</Button>
              <Button variant="danger" block loading={busy === 'delete'} disabled={!password} onClick={deleteAccount}>Delete forever</Button>
            </div>
          </div>
        ) : (
          <Button variant="ghost" block className="text-rose-300 hover:text-rose-200" leading={<Trash2 className="h-4 w-4" />} onClick={() => setConfirm('delete')}>Delete my account…</Button>
        )}
      </Section>
    </Sheet>
  );
};
