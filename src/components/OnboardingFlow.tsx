import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  Droplet,
  Droplets,
  Footprints,
  Layers,
  Link2,
  Moon,
  Plus,
  Scale,
  Share2,
  Sparkles,
  Tag,
  User,
  Users,
  Wind,
} from 'lucide-react';
import { api } from '../services/apiClient';
import {
  DEFAULT_BODYCARE_CATEGORIES,
  DEFAULT_HAIRCARE_CATEGORIES,
  DEFAULT_SKINCARE_CATEGORIES,
  DEFAULT_WARDROBE_CATEGORIES,
  Gender,
  Me,
  formatLocalDate,
  formatSleepDuration,
} from '../types';
import { fadeUp } from '../design/motion';
import { useReduced } from '../design/hooks';
import { CollaredShirtNavIcon } from './SkinIcons';

const CURRENCIES = ['₹', '$', '€', '£', '¥', 'A$'];
const STEP_PRESETS = [6000, 8000, 10000, 12000];
const SLEEP_PRESETS = [420, 450, 480, 540]; // minutes
const WATER_PRESETS = [2000, 2500, 3000, 3500];

const WARDROBE_GROUPS: { title: string; icon: React.ReactNode; tone: string; items: string[] }[] = [
  { title: '1. Tops, Shirts & Sweaters', icon: <CollaredShirtNavIcon className="w-3.5 h-3.5" />, tone: 'rose', items: ['Shirts', 'T-Shirts', 'Polos', 'Hoodies & Sweats', 'Knitwear & Sweaters'] },
  { title: '2. Bottoms, Jeans & Trousers', icon: <Tag className="w-3.5 h-3.5" />, tone: 'amber', items: ['Jeans', 'Trousers & Pants', 'Chinos', 'Shorts', 'Cargo Pants', 'Skirts'] },
  { title: '3. Winter Wear & Outerwear', icon: <Layers className="w-3.5 h-3.5" />, tone: 'sky', items: ['Jackets', 'Coats & Trench', 'Puffers & Parkas', 'Blazers & Suits'] },
  { title: '4. Footwear & Accessories', icon: <Sparkles className="w-3.5 h-3.5" />, tone: 'violet', items: ['Sneakers', 'Boots', 'Loafers & Formals', 'Accessories', 'Bags & Backpacks', 'Watches'] },
];

const TONE: Record<string, { label: string; on: string }> = {
  rose: { label: 'text-rose-400', on: 'bg-rose-500 text-white' },
  amber: { label: 'text-amber-400', on: 'bg-amber-500 text-zinc-950' },
  sky: { label: 'text-sky-400', on: 'bg-sky-400 text-zinc-950' },
  violet: { label: 'text-violet-400', on: 'bg-violet-500 text-white' },
  emerald: { label: 'text-emerald-400', on: 'bg-emerald-500 text-zinc-950' },
  indigo: { label: 'text-indigo-400', on: 'bg-indigo-400 text-zinc-950' },
};

interface Props {
  me: Me;
  onMeChange: (me: Me) => void;
  onSignOut?: () => void;
  /** Re-opened from Account → Edit setup: no partner-connection choice, closes when saved. */
  editMode?: boolean;
  onClose?: () => void;
}

type Step = 1 | 2 | 3 | 4 | 5 | 6;

export const OnboardingFlow: React.FC<Props> = ({ me, onMeChange, onSignOut, editMode = false, onClose }) => {
  const reduced = useReduced();
  const p = me.profile;
  const ws = me.workspace;
  const resumingInvite = !editMode && Boolean(ws) && me.onboardingStep !== 'done';

  const [step, setStep] = useState<Step>(resumingInvite ? 6 : 1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Step 1 — profile & partner
  const [myName, setMyName] = useState(p?.displayName ?? '');
  const [gender, setGender] = useState<Gender | null>(p?.gender ?? null);
  const [currency, setCurrency] = useState(ws?.currency ?? '₹');
  const [mode, setMode] = useState<'own' | 'join'>('own');
  const [code, setCode] = useState('');
  const [inviter, setInviter] = useState<{ displayName: string; email: string } | null>(null);

  // Step 2 — weight
  const [weightUnit, setWeightUnit] = useState<'kg' | 'lbs'>(p?.weightUnit ?? 'kg');
  const [currentWeight, setCurrentWeight] = useState(p?.startWeight ? String(p.startWeight) : '65.0');
  const [targetWeight, setTargetWeight] = useState(p?.targetWeight ? String(p.targetWeight) : '62.0');

  // Step 3 — vitals
  const [stepsGoal, setStepsGoal] = useState(String(p?.stepsGoal || 8500));
  const [sleepHours, setSleepHours] = useState(String(Math.floor((p?.sleepGoalMinutes ?? 480) / 60)));
  const [sleepMins, setSleepMins] = useState(String((p?.sleepGoalMinutes ?? 480) % 60));
  const [waterGoalMl, setWaterGoalMl] = useState(String(p?.waterGoalMl || 2500));

  // Steps 4–5 — categories (shared with your partner through the workspace)
  const [skincareCats, setSkincareCats] = useState<string[]>(ws?.skincareCategories?.length ? ws.skincareCategories : DEFAULT_SKINCARE_CATEGORIES.slice(0, 6));
  const [haircareCats, setHaircareCats] = useState<string[]>(ws?.haircareCategories?.length ? ws.haircareCategories : DEFAULT_HAIRCARE_CATEGORIES.slice(0, 5));
  const [bodycareCats, setBodycareCats] = useState<string[]>(ws?.bodycareCategories?.length ? ws.bodycareCategories : DEFAULT_BODYCARE_CATEGORIES.slice(0, 4));
  const [wardrobeCats, setWardrobeCats] = useState<string[]>(ws?.wardrobeCategories?.length ? ws.wardrobeCategories : DEFAULT_WARDROBE_CATEGORIES);
  const [custom, setCustom] = useState({ skin: '', hair: '', body: '', wardrobe: '' });

  // Step 6 — invite
  const [invite, setInvite] = useState<{ code: string; expiresAt: string } | null>(null);
  const [copied, setCopied] = useState(false);

  // Joining someone else's space: categories and currency are theirs, so steps 4–5 are skipped.
  const joining = !editMode && mode === 'join';
  const totalSteps = editMode ? 5 : joining ? 3 : 6;

  const toggle = (list: string[], set: (v: string[]) => void, item: string) => {
    if (list.includes(item)) {
      if (list.length > 1) set(list.filter((c) => c !== item));
    } else if (list.length < 30) set([...list, item]);
  };
  const addCustom = (key: keyof typeof custom, list: string[], set: (v: string[]) => void) => {
    const v = custom[key].trim().slice(0, 40);
    if (v && !list.includes(v) && list.length < 30) set([...list, v]);
    setCustom((c) => ({ ...c, [key]: '' }));
  };

  const run = async (fn: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const goalsPayload = () => {
    const sh = Math.max(0, Math.min(24, parseInt(sleepHours, 10) || 8));
    const sm = Math.max(0, Math.min(59, parseInt(sleepMins, 10) || 0));
    return {
      displayName: myName.trim(),
      gender: gender as Gender,
      weightUnit,
      startWeight: Math.round((parseFloat(currentWeight) || 0) * 10) / 10,
      targetWeight: Math.round((parseFloat(targetWeight) || 0) * 10) / 10,
      stepsGoal: Math.max(100, Math.min(100000, parseInt(stepsGoal, 10) || 8500)),
      sleepGoalMinutes: Math.min(1440, sh * 60 + sm),
      waterGoalMl: Math.max(250, Math.min(15000, parseInt(waterGoalMl, 10) || 2500)),
    };
  };

  const next = () =>
    run(async () => {
      if (step === 1) {
        if (!myName.trim()) throw new Error('Please enter your name so we can personalise your profile.');
        if (!gender) throw new Error('Please choose Male or Female. It sets whether your dashboard is called His or Her Dashboard.');
        if (joining) {
          if (code.replace(/[^A-Z0-9]/gi, '').length < 10) throw new Error('Enter the 10-character invitation code from your partner.');
          if (!inviter) {
            setInviter((await api.workspace.previewInvitation(code.trim())).inviter);
            return; // show who invited you first; Continue again to accept later
          }
        }
        setStep(2);
      } else if (step === 2) {
        const cw = parseFloat(currentWeight);
        const tw = parseFloat(targetWeight);
        if (!(cw > 0 && cw <= 500)) throw new Error('Please enter a valid current weight.');
        if (!(tw > 0 && tw <= 500)) throw new Error('Please enter a valid target weight.');
        setStep(3);
      } else if (step === 3) {
        const st = parseInt(stepsGoal, 10);
        const wt = parseInt(waterGoalMl, 10);
        if (!(st >= 100 && st <= 100000)) throw new Error('Please enter a daily steps goal between 100 and 100,000.');
        if (!(wt >= 250 && wt <= 15000)) throw new Error('Please enter a water goal between 250 ml and 15,000 ml.');
        if (joining) return finishJoin();
        setStep(4);
      } else if (step === 4) {
        setStep(5);
      }
    });

  const saveBaseline = async () => {
    const w = Math.round((parseFloat(currentWeight) || 0) * 10) / 10;
    if (w > 0) await api.data.saveHealthLog({ date: formatLocalDate(new Date()), weight: w }).catch(() => undefined);
  };

  const finishJoin = async () => {
    onMeChange(await api.workspace.saveProfile(goalsPayload()));
    await saveBaseline();
    onMeChange(await api.workspace.join(code.trim())); // server marks onboarding complete
  };

  const finishOwn = () =>
    run(async () => {
      let next = await api.workspace.saveProfile(goalsPayload());
      if (!next.workspace) next = await api.workspace.create();
      next = await api.workspace.updateSettings({
        currency,
        skincareCategories: skincareCats,
        haircareCategories: haircareCats,
        bodycareCategories: bodycareCats,
        wardrobeCategories: wardrobeCats,
      });
      if (!editMode) await saveBaseline();
      onMeChange(next);
      if (editMode) {
        onClose?.();
        return;
      }
      if (next.partner) {
        onMeChange(await api.workspace.completeOnboarding());
        return;
      }
      setInvite(await api.workspace.createInvitation());
      setStep(6);
    });

  const newInvite = () => run(async () => setInvite(await api.workspace.createInvitation()));
  const openDashboard = () => run(async () => onMeChange(await api.workspace.completeOnboarding()));

  const shareInvite = async () => {
    if (!invite) return;
    try {
      if (navigator.share) await navigator.share({ text: `Join me on DuoSync. Invitation code: ${invite.code}` });
      else {
        await navigator.clipboard.writeText(invite.code);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1800);
      }
    } catch {
      /* share sheet dismissed */
    }
  };

  const chip = (active: boolean, tone: string) =>
    `min-h-[44px] px-3.5 py-1.5 rounded-xl text-xs font-medium transition-colors flex items-center gap-1.5 ${
      active ? `${TONE[tone].on} font-semibold` : 'bg-zinc-900 text-zinc-400 hover:text-white border border-white/[0.06]'
    }`;
  const presetBtn = (active: boolean, tone: string) =>
    `min-h-[44px] rounded-xl text-xs font-mono tabular-nums transition-colors flex items-center justify-center ${
      active ? `${TONE[tone].on} font-semibold` : 'bg-zinc-900 text-zinc-400 hover:text-white'
    }`;
  const input = 'w-full min-h-[48px] bg-black border border-white/10 rounded-2xl px-4 text-base text-white placeholder:text-zinc-600 focus:outline-none focus:border-white/30';

  const careBlock = (
    title: string,
    icon: React.ReactNode,
    tone: string,
    defaults: string[],
    list: string[],
    set: (v: string[]) => void,
    key: keyof typeof custom
  ) => (
    <div className="rounded-2xl bg-black border border-white/10 p-3.5 space-y-2.5">
      <span className={`text-xs font-semibold ${TONE[tone].label} flex items-center gap-1.5`}>
        {icon}
        <span>{title}</span>
      </span>
      <div className="flex flex-wrap gap-1.5">
        {Array.from(new Set([...defaults, ...list])).map((cat) => {
          const on = list.includes(cat);
          return (
            <button key={cat} type="button" aria-pressed={on} onClick={() => toggle(list, set, cat)} className={chip(on, tone)}>
              {on && <Check className="w-3 h-3" />}
              <span>{cat}</span>
            </button>
          );
        })}
      </div>
      <div className="flex items-center gap-2 pt-1">
        <input
          type="text"
          maxLength={40}
          value={custom[key]}
          onChange={(e) => setCustom((c) => ({ ...c, [key]: e.target.value }))}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              addCustom(key, list, set);
            }
          }}
          placeholder="Add a custom category…"
          className="flex-1 min-h-[44px] bg-black border border-white/10 rounded-xl px-3 text-base sm:text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-white/30"
        />
        <button type="button" onClick={() => addCustom(key, list, set)} className="min-h-[44px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white flex items-center gap-1 shrink-0">
          <Plus className="w-3.5 h-3.5" />
          <span>Add</span>
        </button>
      </div>
    </div>
  );

  const header = (tone: string, icon: React.ReactNode, label: string, title: string, body: string) => (
    <div className="space-y-1">
      <div className={`text-xs font-medium ${TONE[tone].label} flex items-center gap-1.5`}>
        {icon}
        <span>{label}</span>
      </div>
      <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">{title}</h1>
      <p className="text-xs text-zinc-400 leading-relaxed">{body}</p>
    </div>
  );

  const shownStep = step === 6 ? totalSteps : step;

  return (
    <div className="min-h-[100dvh] bg-black text-zinc-100 flex flex-col p-3 sm:p-8 pt-[max(0.75rem,env(safe-area-inset-top,0px))] pb-[max(1rem,env(safe-area-inset-bottom,0px))]">
      <div className="max-w-xl w-full mx-auto my-auto space-y-4 sm:space-y-6 pb-6">
        <div className="flex items-center justify-between gap-4 pt-1">
          <div className="flex items-center gap-2">
            <span className="text-base sm:text-lg font-bold tracking-tight text-white font-display">{editMode ? 'Edit setup' : 'DuoSync Setup'}</span>
            <span className="text-xs text-zinc-500">·</span>
            <span className="text-xs text-zinc-400 font-mono tabular-nums">Step {shownStep} of {totalSteps}</span>
          </div>
          {editMode ? (
            <button type="button" onClick={onClose} className="min-h-[44px] px-3 rounded-xl bg-white/5 text-xs text-zinc-300 hover:text-white transition-colors">Back to app</button>
          ) : onSignOut ? (
            <button type="button" onClick={onSignOut} className="min-h-[44px] px-3 rounded-xl text-xs text-zinc-500 hover:text-white transition-colors">Sign out</button>
          ) : null}
        </div>

        <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${totalSteps}, minmax(0, 1fr))` }} aria-hidden>
          {Array.from({ length: totalSteps }, (_, i) => (
            <div key={i} className={`h-1.5 rounded-full transition-colors duration-300 ${i < shownStep ? 'bg-white' : 'bg-zinc-800'}`} />
          ))}
        </div>

        <div className="rounded-3xl bg-[#0A0A0F] border border-white/10 p-5 sm:p-7 shadow-2xl">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={step} custom={reduced} variants={fadeUp} initial="hidden" animate="show" exit="exit" className="space-y-5">
              {step === 1 && (
                <>
                  {header('rose', <User className="w-4 h-4" />, `Step 1 · Profile${editMode ? '' : ' & Partner Setup'}`, 'Personalise your profile & shared space', 'This is your own account. Everything is saved to your account and synced to your partner’s view.')}
                  <div className="space-y-4">
                    <div>
                      <label className="block text-xs font-medium text-zinc-300 mb-1.5" htmlFor="ob-name">Your display name *</label>
                      <input id="ob-name" type="text" maxLength={50} value={myName} onChange={(e) => setMyName(e.target.value)} placeholder="Enter your name" autoComplete="given-name" className={input} />
                    </div>

                    <div>
                      <span className="block text-xs font-medium text-zinc-300 mb-1.5">I am *</span>
                      <div className="grid grid-cols-2 gap-2 p-1.5 bg-black border border-white/10 rounded-2xl" role="radiogroup" aria-label="Gender">
                        {(['male', 'female'] as const).map((g) => (
                          <button key={g} type="button" role="radio" aria-checked={gender === g} onClick={() => setGender(g)} className={`min-h-[52px] rounded-xl text-sm font-semibold transition-colors flex flex-col items-center justify-center ${gender === g ? 'bg-white text-zinc-950' : 'text-zinc-400 hover:text-white'}`}>
                            <span>{g === 'male' ? 'Male' : 'Female'}</span>
                            <span className={`text-[10px] font-normal ${gender === g ? 'text-zinc-600' : 'text-zinc-500'}`}>{g === 'male' ? 'His Dashboard' : 'Her Dashboard'}</span>
                          </button>
                        ))}
                      </div>
                      <p className="mt-1.5 text-[11px] text-zinc-500 leading-relaxed">Used only for dashboard labels and message wording. It never changes who can see or edit what.</p>
                    </div>

                    {!joining && (
                      <div>
                        <span className="block text-xs font-medium text-zinc-300 mb-1.5">Preferred price currency</span>
                        <div className="grid grid-cols-6 gap-1.5 p-1.5 bg-black border border-white/10 rounded-2xl" role="radiogroup" aria-label="Currency">
                          {CURRENCIES.map((sym) => (
                            <button key={sym} type="button" role="radio" aria-checked={currency === sym} onClick={() => setCurrency(sym)} className={`min-h-[44px] rounded-xl text-xs font-mono font-semibold transition-colors flex items-center justify-center ${currency === sym ? 'bg-white text-zinc-950' : 'text-zinc-400 hover:text-white'}`}>
                              {sym}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {!editMode && !ws && (
                      <div className="pt-1 space-y-2.5">
                        <span className="block text-xs font-medium text-zinc-300">Partner connection</span>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <button type="button" onClick={() => { setMode('own'); setInviter(null); setError(null); }} className={`p-3.5 rounded-2xl border text-left transition-colors space-y-1 ${mode === 'own' ? 'bg-zinc-900 border-white text-white' : 'bg-black border-white/[0.08] text-zinc-400 hover:border-white/20'}`}>
                            <div className="flex items-center justify-between"><span className="text-xs font-semibold text-white">Start my workspace</span><Users className="w-4 h-4 text-rose-400" /></div>
                            <p className="text-[11px] text-zinc-400 leading-relaxed">Create your space and get a private invitation code for your partner.</p>
                          </button>
                          <button type="button" onClick={() => { setMode('join'); setError(null); }} className={`p-3.5 rounded-2xl border text-left transition-colors space-y-1 ${mode === 'join' ? 'bg-zinc-900 border-rose-500 text-white' : 'bg-black border-white/[0.08] text-zinc-400 hover:border-white/20'}`}>
                            <div className="flex items-center justify-between"><span className="text-xs font-semibold text-white">Join partner’s code</span><Link2 className="w-4 h-4 text-emerald-400" /></div>
                            <p className="text-[11px] text-zinc-400 leading-relaxed">Enter the invitation code your partner shared to link your accounts.</p>
                          </button>
                        </div>
                        {mode === 'join' && (
                          <div className="rounded-2xl bg-black border border-rose-500/30 p-3.5 space-y-2">
                            <label className="block text-xs text-zinc-300" htmlFor="ob-code">Partner’s invitation code *</label>
                            <input id="ob-code" type="text" maxLength={12} value={code} autoCapitalize="characters" autoComplete="off" spellCheck={false}
                              onChange={(e) => { setCode(e.target.value.toUpperCase()); setInviter(null); }}
                              placeholder="XXXXX-XXXXX"
                              className="w-full min-h-[48px] bg-black border border-white/10 rounded-xl px-4 text-base sm:text-lg font-mono tracking-[0.2em] text-white placeholder:text-zinc-600 focus:outline-none focus:border-rose-500" />
                            {inviter && (
                              <p className="text-xs text-zinc-300 leading-relaxed">
                                Invitation from <span className="font-semibold text-white break-anywhere">{inviter.displayName}</span> <span className="text-zinc-500 break-anywhere">({inviter.email})</span>. Continue to accept and link your accounts. Each of you keeps your own data.
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}

              {step === 2 && (
                <>
                  {header('rose', <Scale className="w-4 h-4" />, 'Step 2 · Body Weight Baseline', 'What is your current & target weight?', 'Calibrates your Weight progress ring and 7-day trend.')}
                  <div className="space-y-4">
                    <div>
                      <span className="block text-xs font-medium text-zinc-300 mb-1.5">Preferred weight unit</span>
                      <div className="grid grid-cols-2 gap-2 p-1.5 bg-black border border-white/10 rounded-2xl" role="radiogroup" aria-label="Weight unit">
                        {(['kg', 'lbs'] as const).map((u) => (
                          <button key={u} type="button" role="radio" aria-checked={weightUnit === u} onClick={() => setWeightUnit(u)} className={`min-h-[44px] rounded-xl text-xs sm:text-sm font-mono font-semibold transition-colors flex items-center justify-center ${weightUnit === u ? 'bg-rose-500 text-white' : 'text-zinc-400 hover:text-white'}`}>
                            {u === 'kg' ? 'Kilograms (kg)' : 'Pounds (lbs)'}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      {[
                        { label: `Current weight (${weightUnit}) *`, value: currentWeight, set: setCurrentWeight, note: editMode ? 'Your starting point' : 'Saved as today’s baseline log' },
                        { label: `Target goal weight (${weightUnit}) *`, value: targetWeight, set: setTargetWeight, note: 'Your personal target milestone' },
                      ].map((f) => (
                        <div key={f.label} className="rounded-2xl bg-black border border-white/10 p-4 space-y-2">
                          <label className="block text-xs text-zinc-400">{f.label}</label>
                          <input type="number" inputMode="decimal" step="0.1" min="1" max="500" value={f.value} onChange={(e) => f.set(e.target.value)} className="w-full min-h-[48px] bg-black border border-white/10 rounded-xl px-4 text-xl font-mono tabular-nums font-bold text-white focus:outline-none focus:border-rose-500" />
                          <span className="block text-[11px] text-zinc-500">{f.note}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}

              {step === 3 && (
                <>
                  {header('emerald', <Activity className="w-4 h-4" />, 'Step 3 · Daily Vitals Rings', 'Set your daily steps, sleep & water goals', 'Each goal gets its own progress ring on your Health dashboard.')}
                  <div className="space-y-4">
                    <div className="rounded-2xl bg-black border border-white/10 p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-emerald-400 flex items-center gap-1.5"><Footprints className="w-4 h-4" /><span>Daily steps goal</span></span>
                        <span className="text-xs font-mono tabular-nums text-zinc-400">{(parseInt(stepsGoal || '0', 10) || 0).toLocaleString()} steps</span>
                      </div>
                      <input type="number" inputMode="numeric" min="100" max="100000" value={stepsGoal} onChange={(e) => setStepsGoal(e.target.value)} className="w-full min-h-[44px] bg-black border border-white/10 rounded-xl px-3.5 text-base font-mono tabular-nums text-white" aria-label="Daily steps goal" />
                      <div className="grid grid-cols-4 gap-1.5">
                        {STEP_PRESETS.map((v) => (
                          <button key={v} type="button" onClick={() => setStepsGoal(String(v))} className={presetBtn(stepsGoal === String(v), 'emerald')}>{v.toLocaleString()}</button>
                        ))}
                      </div>
                    </div>

                    <div className="rounded-2xl bg-black border border-white/10 p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-indigo-400 flex items-center gap-1.5"><Moon className="w-4 h-4" /><span>Daily total sleep goal</span></span>
                        <span className="text-xs font-mono tabular-nums text-zinc-400">{formatSleepDuration((parseInt(sleepHours || '0', 10) || 0) * 60 + (parseInt(sleepMins || '0', 10) || 0))}</span>
                      </div>
                      <div className="grid grid-cols-2 gap-2.5">
                        <div className="relative">
                          <input type="number" min="1" max="24" value={sleepHours} onChange={(e) => setSleepHours(e.target.value)} aria-label="Sleep hours" className="w-full min-h-[44px] bg-black border border-white/10 rounded-xl pl-3.5 pr-11 text-base font-mono tabular-nums text-white" />
                          <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs text-zinc-500 font-mono">hrs</span>
                        </div>
                        <div className="relative">
                          <input type="number" min="0" max="59" value={sleepMins} onChange={(e) => setSleepMins(e.target.value)} aria-label="Sleep minutes" className="w-full min-h-[44px] bg-black border border-white/10 rounded-xl pl-3.5 pr-12 text-base font-mono tabular-nums text-white" />
                          <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs text-zinc-500 font-mono">mins</span>
                        </div>
                      </div>
                      <div className="grid grid-cols-4 gap-1.5">
                        {SLEEP_PRESETS.map((m) => {
                          const on = (parseInt(sleepHours, 10) || 0) * 60 + (parseInt(sleepMins, 10) || 0) === m;
                          return (
                            <button key={m} type="button" onClick={() => { setSleepHours(String(Math.floor(m / 60))); setSleepMins(String(m % 60)); }} className={presetBtn(on, 'indigo')}>
                              {formatSleepDuration(m)}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="rounded-2xl bg-black border border-white/10 p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-sky-400 flex items-center gap-1.5"><Droplets className="w-4 h-4" /><span>Daily water intake goal (ml)</span></span>
                        <span className="text-xs font-mono tabular-nums text-zinc-400">{((parseInt(waterGoalMl || '0', 10) || 0) / 1000).toFixed(2)} L</span>
                      </div>
                      <input type="number" inputMode="numeric" min="250" max="15000" step="50" value={waterGoalMl} onChange={(e) => setWaterGoalMl(e.target.value)} aria-label="Daily water goal in ml" className="w-full min-h-[44px] bg-black border border-white/10 rounded-xl px-3.5 text-base font-mono tabular-nums text-white" />
                      <div className="grid grid-cols-4 gap-1.5">
                        {WATER_PRESETS.map((v) => (
                          <button key={v} type="button" onClick={() => setWaterGoalMl(String(v))} className={presetBtn(waterGoalMl === String(v), 'sky')}>{v}ml</button>
                        ))}
                      </div>
                    </div>
                  </div>
                </>
              )}

              {step === 4 && (
                <>
                  {header('amber', <Sparkles className="w-4 h-4" />, 'Step 4 · Personal Care Routine Shelf', 'Which essentials do you use in your routine?', 'Pick your Skincare, Haircare and Bodycare categories. You can add more any time.')}
                  <div className="space-y-4">
                    {careBlock('1. Skincare categories', <Sparkles className="w-3.5 h-3.5" />, 'rose', DEFAULT_SKINCARE_CATEGORIES, skincareCats, setSkincareCats, 'skin')}
                    {careBlock('2. Haircare categories', <Wind className="w-3.5 h-3.5" />, 'amber', DEFAULT_HAIRCARE_CATEGORIES, haircareCats, setHaircareCats, 'hair')}
                    {careBlock('3. Bodycare categories', <Droplet className="w-3.5 h-3.5" />, 'sky', DEFAULT_BODYCARE_CATEGORIES, bodycareCats, setBodycareCats, 'body')}
                  </div>
                </>
              )}

              {step === 5 && (
                <>
                  {header('rose', <CollaredShirtNavIcon className="w-4 h-4" />, 'Step 5 · Wardrobe & Style Studio', 'Curate your wardrobe categories', 'Choose the clothing categories you wear to organise your closet and daily fits.')}
                  <div className="space-y-4">
                    {WARDROBE_GROUPS.map((g) => (
                      <div key={g.title} className="rounded-2xl bg-black border border-white/10 p-3.5 space-y-2.5">
                        <span className={`text-xs font-semibold ${TONE[g.tone].label} flex items-center gap-1.5`}>{g.icon}<span>{g.title}</span></span>
                        <div className="flex flex-wrap gap-1.5">
                          {g.items.map((cat) => {
                            const on = wardrobeCats.includes(cat);
                            return (
                              <button key={cat} type="button" aria-pressed={on} onClick={() => toggle(wardrobeCats, setWardrobeCats, cat)} className={chip(on, g.tone)}>
                                {on && <Check className="w-3 h-3" />}
                                <span>{cat}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                    <div className="rounded-2xl bg-black border border-white/10 p-3.5 space-y-2.5">
                      <span className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5"><Plus className="w-3.5 h-3.5" /><span>Custom wardrobe categories</span></span>
                      {wardrobeCats.filter((c) => !DEFAULT_WARDROBE_CATEGORIES.includes(c)).length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pb-1">
                          {wardrobeCats.filter((c) => !DEFAULT_WARDROBE_CATEGORIES.includes(c)).map((cat) => (
                            <button key={cat} type="button" onClick={() => toggle(wardrobeCats, setWardrobeCats, cat)} className={chip(true, 'rose')}>
                              <Check className="w-3 h-3" /><span>{cat}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      <div className="flex items-center gap-2 pt-1">
                        <input type="text" maxLength={40} value={custom.wardrobe} onChange={(e) => setCustom((c) => ({ ...c, wardrobe: e.target.value }))}
                          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCustom('wardrobe', wardrobeCats, setWardrobeCats); } }}
                          placeholder="e.g. Kurtas, Sweatpants…"
                          className="flex-1 min-h-[44px] bg-black border border-white/10 rounded-xl px-3 text-base sm:text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-white/30" />
                        <button type="button" onClick={() => addCustom('wardrobe', wardrobeCats, setWardrobeCats)} className="min-h-[44px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white flex items-center gap-1 shrink-0">
                          <Plus className="w-3.5 h-3.5" /><span>Add</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </>
              )}

              {step === 6 && (
                <>
                  {header('emerald', <Users className="w-4 h-4" />, `Step ${totalSteps} · Invite your partner`, 'Share your invitation code', 'Your partner creates their own account, chooses “Join partner’s code” and enters this. It works once and expires in 48 hours.')}
                  {invite ? (
                    <div className="rounded-3xl border border-white/10 bg-black p-6 text-center">
                      <p className="font-mono text-3xl font-semibold tracking-[0.18em] text-white break-anywhere">{invite.code}</p>
                      <p className="mt-2 text-xs text-zinc-500">Expires {new Date(invite.expiresAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</p>
                      <div className="mt-5 grid grid-cols-2 gap-2.5">
                        <button type="button" onClick={shareInvite} className="min-h-[46px] rounded-2xl bg-white/10 hover:bg-white/15 text-sm font-semibold text-white flex items-center justify-center gap-2">
                          {copied ? <Check className="w-4 h-4" /> : navigator.share ? <Share2 className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                          <span>{copied ? 'Copied' : navigator.share ? 'Share' : 'Copy'}</span>
                        </button>
                        <button type="button" disabled={busy} onClick={newInvite} className="min-h-[46px] rounded-2xl bg-white/5 hover:bg-white/10 text-sm text-zinc-300">New code</button>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-3xl border border-white/10 bg-black p-6 text-center space-y-3">
                      <p className="text-sm text-zinc-400 leading-relaxed">Codes are shown only once for security. Create one when you’re ready to share it.</p>
                      <button type="button" disabled={busy} onClick={newInvite} className="min-h-[46px] px-5 rounded-2xl bg-white/10 hover:bg-white/15 text-sm font-semibold text-white">Create invitation code</button>
                    </div>
                  )}
                  <p className="text-center text-xs text-zinc-500">You can also invite your partner later from the top of the app or from Account.</p>
                </>
              )}

              {error && <p role="alert" className="text-xs text-rose-400 leading-relaxed">{error}</p>}

              <div className="flex items-center justify-between gap-3 pt-3 border-t border-white/10">
                {step > 1 && step < 6 ? (
                  <button type="button" onClick={() => { setError(null); setStep((s) => (s - 1) as Step); }} className="min-h-[46px] px-4 rounded-2xl bg-white/5 hover:bg-white/10 text-xs font-medium text-zinc-300 flex items-center gap-2 transition-colors">
                    <ArrowLeft className="w-4 h-4" /><span>Back</span>
                  </button>
                ) : (
                  <div />
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={step === 5 ? finishOwn : step === 6 ? openDashboard : next}
                  className="flex-1 sm:flex-initial min-h-[48px] px-6 rounded-2xl bg-white text-zinc-950 hover:bg-zinc-200 text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                >
                  {step === 5 ? (
                    <><Check className="w-4 h-4" /><span>{busy ? 'Saving…' : editMode ? 'Save changes' : 'Save & continue'}</span></>
                  ) : step === 6 ? (
                    <><span>{busy ? 'Opening…' : 'Finish & open dashboard'}</span><ArrowRight className="w-4 h-4" /></>
                  ) : step === 3 && joining ? (
                    <><Check className="w-4 h-4" /><span>{busy ? 'Linking accounts…' : 'Accept invitation & finish'}</span></>
                  ) : step === 1 && joining && !inviter ? (
                    <><span>{busy ? 'Checking…' : 'Review invitation'}</span><ArrowRight className="w-4 h-4" /></>
                  ) : (
                    <><span>{busy ? 'Please wait…' : 'Continue'}</span><ArrowRight className="w-4 h-4" /></>
                  )}
                </button>
              </div>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
};
