import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, Copy, Link2, Share2, UserPlus, Users } from 'lucide-react';
import { api, ApiError } from '../services/apiClient';
import { Gender, Me } from '../types';
import { fadeUp } from '../design/motion';
import { useReduced } from '../design/hooks';
import { Button, Field, InlineError, TextInput } from './ui';

type Step = 'identity' | 'goals' | 'workspace' | 'invite';
const ORDER: Step[] = ['identity', 'goals', 'workspace', 'invite'];

interface Props {
  me: Me;
  onMeChange: (me: Me) => void;
  onSignOut: () => void;
}

function initialStep(me: Me): Step {
  if (!me.profile?.gender) return 'identity';
  if (!me.workspace) return me.onboardingStep === 'profile' ? 'goals' : 'workspace';
  return 'invite';
}

const GENDERS: { id: Gender; label: string; hint: string }[] = [
  { id: 'male', label: 'Male', hint: 'Shown as “His Dashboard”' },
  { id: 'female', label: 'Female', hint: 'Shown as “Her Dashboard”' },
];

export const OnboardingFlow: React.FC<Props> = ({ me, onMeChange, onSignOut }) => {
  const reduced = useReduced();
  const [step, setStep] = useState<Step>(() => initialStep(me));
  const [name, setName] = useState(me.profile?.displayName ?? '');
  const [gender, setGender] = useState<Gender | null>(me.profile?.gender ?? null);
  const [unit, setUnit] = useState<'kg' | 'lbs'>(me.profile?.weightUnit ?? 'kg');
  const [current, setCurrent] = useState(me.profile?.startWeight ? String(me.profile.startWeight) : '');
  const [target, setTarget] = useState(me.profile?.targetWeight ? String(me.profile.targetWeight) : '');
  const [steps, setSteps] = useState(String(me.profile?.stepsGoal ?? 8500));
  const [sleepHours, setSleepHours] = useState(String((me.profile?.sleepGoalMinutes ?? 480) / 60));
  const [water, setWater] = useState(String(me.profile?.waterGoalMl ?? 2500));

  const [code, setCode] = useState('');
  const [inviter, setInviter] = useState<{ displayName: string; email: string } | null>(null);
  const [mode, setMode] = useState<'choose' | 'join'>('choose');
  const [invite, setInvite] = useState<{ code: string; expiresAt: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const saveProfile = (to: Step) =>
    run(async () => {
      if (!name.trim()) throw new Error('Please enter your name.');
      if (!gender) throw new Error('Please choose Male or Female. This sets how dashboards are labelled.');
      const next = await api.workspace.saveProfile({
        displayName: name.trim(),
        gender,
        weightUnit: unit,
        startWeight: Number(current) || 0,
        targetWeight: Number(target) || 0,
        stepsGoal: Number(steps) || 8500,
        sleepGoalMinutes: Math.round((Number(sleepHours) || 8) * 60),
        waterGoalMl: Number(water) || 2500,
      });
      onMeChange(next);
      setStep(to);
    });

  const createWorkspace = () =>
    run(async () => {
      onMeChange(await api.workspace.create());
      const inv = await api.workspace.createInvitation();
      setInvite(inv);
      setStep('invite');
    });

  const previewCode = () =>
    run(async () => {
      const res = await api.workspace.previewInvitation(code.trim());
      setInviter(res.inviter);
    });

  const acceptInvite = () =>
    run(async () => {
      onMeChange(await api.workspace.join(code.trim()));
    });

  const regenerateInvite = () =>
    run(async () => setInvite(await api.workspace.createInvitation()));

  const finish = () => run(async () => onMeChange(await api.workspace.completeOnboarding()));

  const shareInvite = async () => {
    if (!invite) return;
    const text = `Join me on DuoSync. Use this invitation code: ${invite.code}`;
    try {
      if (navigator.share) await navigator.share({ text });
      else {
        await navigator.clipboard.writeText(invite.code);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1800);
      }
    } catch {
      /* user dismissed the share sheet */
    }
  };

  const idx = ORDER.indexOf(step);
  const expiresText = useMemo(() => (invite ? new Date(invite.expiresAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : ''), [invite]);

  return (
    <div className="flex min-h-[100dvh] flex-col bg-black px-4 pb-[max(1.5rem,env(safe-area-inset-bottom,0px))] pt-[max(1rem,env(safe-area-inset-top,0px))] text-zinc-100">
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col">
        <header className="flex items-center justify-between gap-3 py-2">
          <div className="flex items-center gap-1.5" role="progressbar" aria-valuemin={1} aria-valuemax={ORDER.length} aria-valuenow={idx + 1} aria-label="Setup progress">
            {ORDER.map((s, i) => (
              <span key={s} className={`h-1.5 rounded-full transition-all duration-300 ${i === idx ? 'w-6 bg-white' : i < idx ? 'w-1.5 bg-white/70' : 'w-1.5 bg-white/20'}`} />
            ))}
          </div>
          <button type="button" onClick={onSignOut} className="min-h-[44px] px-2 text-sm text-zinc-500 hover:text-white">Sign out</button>
        </header>

        <AnimatePresence mode="wait" initial={false}>
          <motion.section key={step} custom={reduced} variants={fadeUp} initial="hidden" animate="show" exit="exit" className="flex flex-1 flex-col gap-6 py-6">
            {step === 'identity' && (
              <>
                <Heading eyebrow="Step 1 of 4" title="Let’s set up your profile" body="This is your own account. Your partner will have theirs." />
                <Field label="Your name">
                  {(p) => <TextInput {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={50} autoComplete="given-name" placeholder="e.g. Alex" />}
                </Field>
                <fieldset className="space-y-2">
                  <legend className="mb-1.5 text-[13px] font-medium text-zinc-200">I am</legend>
                  <div className="grid grid-cols-2 gap-3">
                    {GENDERS.map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        aria-pressed={gender === g.id}
                        onClick={() => setGender(g.id)}
                        className={`min-h-[84px] rounded-2xl border p-4 text-left transition-colors ${gender === g.id ? 'border-white bg-white text-zinc-950' : 'border-white/10 bg-white/[0.04] text-white hover:border-white/25'}`}
                      >
                        <span className="block text-base font-semibold">{g.label}</span>
                        <span className={`mt-0.5 block text-xs leading-snug ${gender === g.id ? 'text-zinc-600' : 'text-zinc-500'}`}>{g.hint}</span>
                      </button>
                    ))}
                  </div>
                  <p className="text-xs text-zinc-500 leading-relaxed">Used only to label dashboards and pick message wording. It never changes who can see or edit what.</p>
                </fieldset>
                <InlineError message={error} />
                <Button block loading={busy} onClick={() => saveProfile('goals')} className="mt-auto">Continue</Button>
              </>
            )}

            {step === 'goals' && (
              <>
                <Heading eyebrow="Step 2 of 4" title="Your daily goals" body="You can change any of these later from your dashboard." />
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Current weight">{(p) => <TextInput {...p} inputMode="decimal" value={current} onChange={(e) => setCurrent(e.target.value)} placeholder="65" />}</Field>
                  <Field label="Target weight">{(p) => <TextInput {...p} inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="62" />}</Field>
                </div>
                <div className="flex items-center gap-2" role="radiogroup" aria-label="Weight unit">
                  {(['kg', 'lbs'] as const).map((u) => (
                    <button key={u} type="button" role="radio" aria-checked={unit === u} onClick={() => setUnit(u)} className={`min-h-[44px] flex-1 rounded-xl border text-sm font-medium transition-colors ${unit === u ? 'border-white bg-white text-zinc-950' : 'border-white/10 text-zinc-400 hover:text-white'}`}>{u}</button>
                  ))}
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <Field label="Steps">{(p) => <TextInput {...p} inputMode="numeric" value={steps} onChange={(e) => setSteps(e.target.value)} />}</Field>
                  <Field label="Sleep (h)">{(p) => <TextInput {...p} inputMode="decimal" value={sleepHours} onChange={(e) => setSleepHours(e.target.value)} />}</Field>
                  <Field label="Water (ml)">{(p) => <TextInput {...p} inputMode="numeric" value={water} onChange={(e) => setWater(e.target.value)} />}</Field>
                </div>
                <InlineError message={error} />
                <div className="mt-auto flex gap-3">
                  <Button variant="secondary" onClick={() => setStep('identity')}>Back</Button>
                  <Button block loading={busy} onClick={() => saveProfile('workspace')}>Continue</Button>
                </div>
              </>
            )}

            {step === 'workspace' && mode === 'choose' && (
              <>
                <Heading eyebrow="Step 3 of 4" title="Connect with your partner" body="Each of you keeps your own account and your own dashboard. Pairing lets you view each other’s and share ideas." />
                <div className="space-y-3">
                  <ChoiceCard icon={<UserPlus className="h-5 w-5" />} title="Start a new space" body="Create it now and invite your partner with a private code." onClick={createWorkspace} disabled={busy} />
                  <ChoiceCard icon={<Link2 className="h-5 w-5" />} title="Join my partner" body="Your partner already started one and sent you a code." onClick={() => { setError(null); setMode('join'); }} disabled={busy} />
                </div>
                <InlineError message={error} />
                <Button variant="ghost" onClick={() => setStep('goals')} className="mt-auto">Back</Button>
              </>
            )}

            {step === 'workspace' && mode === 'join' && (
              <>
                <Heading eyebrow="Step 3 of 4" title="Enter your invitation code" body="Ask your partner for the code from their DuoSync invite screen." />
                <Field label="Invitation code">
                  {(p) => (
                    <TextInput
                      {...p}
                      value={code}
                      onChange={(e) => { setCode(e.target.value.toUpperCase()); setInviter(null); }}
                      autoCapitalize="characters"
                      autoComplete="off"
                      spellCheck={false}
                      maxLength={12}
                      placeholder="XXXXX-XXXXX"
                      className="font-mono tracking-[0.2em] text-center text-lg"
                    />
                  )}
                </Field>
                {inviter && (
                  <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4">
                    <p className="text-xs uppercase tracking-wider text-zinc-500">Invitation from</p>
                    <p className="mt-1 text-lg font-semibold text-white break-anywhere">{inviter.displayName}</p>
                    <p className="text-sm text-zinc-500 break-anywhere">{inviter.email}</p>
                    <p className="mt-3 text-sm text-zinc-400 leading-relaxed">Accepting links your account with theirs. You will see each other’s dashboards; each of you can only edit your own.</p>
                  </div>
                )}
                <InlineError message={error} />
                <div className="mt-auto flex gap-3">
                  <Button variant="secondary" onClick={() => { setMode('choose'); setError(null); setInviter(null); }}>Back</Button>
                  {inviter ? (
                    <Button block loading={busy} onClick={acceptInvite}>Accept and join</Button>
                  ) : (
                    <Button block loading={busy} disabled={code.replace(/[^A-Z0-9]/gi, '').length < 10} onClick={previewCode}>Review invitation</Button>
                  )}
                </div>
              </>
            )}

            {step === 'invite' && (
              <>
                <Heading eyebrow="Step 4 of 4" title="Invite your partner" body="Share this code. It works once and expires in 48 hours." />
                {invite ? (
                  <div className="rounded-3xl border border-white/10 bg-white/[0.04] p-6 text-center">
                    <p className="font-mono text-3xl font-semibold tracking-[0.18em] text-white">{invite.code}</p>
                    <p className="mt-2 text-xs text-zinc-500">Expires {expiresText}</p>
                    <div className="mt-5 grid grid-cols-2 gap-3">
                      <Button variant="secondary" onClick={shareInvite} leading={copied ? <Check className="h-4 w-4" /> : navigator.share ? <Share2 className="h-4 w-4" /> : <Copy className="h-4 w-4" />}>
                        {copied ? 'Copied' : navigator.share ? 'Share' : 'Copy'}
                      </Button>
                      <Button variant="ghost" loading={busy} onClick={regenerateInvite}>New code</Button>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-3xl border border-white/10 bg-white/[0.04] p-6 text-center">
                    <Users className="mx-auto h-8 w-8 text-zinc-500" aria-hidden />
                    <p className="mt-3 text-sm text-zinc-400 leading-relaxed">Codes are shown once for security. Create a fresh one whenever you are ready.</p>
                    <Button className="mt-4" variant="secondary" loading={busy} onClick={regenerateInvite}>Create invitation code</Button>
                  </div>
                )}
                <InlineError message={error} />
                <div className="mt-auto space-y-2">
                  <Button block loading={busy} onClick={finish}>Go to my dashboard</Button>
                  <p className="text-center text-xs text-zinc-500 leading-relaxed">You can invite your partner any time from Account settings.</p>
                </div>
              </>
            )}
          </motion.section>
        </AnimatePresence>
      </div>
    </div>
  );
};

const Heading: React.FC<{ eyebrow: string; title: string; body: string }> = ({ eyebrow, title, body }) => (
  <div className="space-y-2">
    <p className="text-[11px] font-semibold uppercase tracking-wider text-rose-400">{eyebrow}</p>
    <h1 className="text-[28px] font-semibold leading-tight text-white">{title}</h1>
    <p className="text-[15px] leading-relaxed text-zinc-400">{body}</p>
  </div>
);

const ChoiceCard: React.FC<{ icon: React.ReactNode; title: string; body: string; onClick: () => void; disabled?: boolean }> = ({ icon, title, body, onClick, disabled }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    className="flex w-full min-h-[84px] items-start gap-4 rounded-2xl border border-white/10 bg-white/[0.04] p-4 text-left transition-colors hover:border-white/25 active:bg-white/[0.07] disabled:opacity-50"
  >
    <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/10 text-white">{icon}</span>
    <span className="min-w-0">
      <span className="block text-base font-semibold text-white">{title}</span>
      <span className="mt-0.5 block text-sm leading-snug text-zinc-400">{body}</span>
    </span>
  </button>
);
