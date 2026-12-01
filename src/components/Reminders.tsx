// The daily check-in reminder: the question during setup, and the setting in Account & Settings.
import React, { useCallback, useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import { api } from '../services/apiClient';
import { PROBLEM_HELP, deviceSubscribed, disablePush, enablePush, localTimezone } from '../services/push';
import { ReminderPreferences } from '../types';
import { Button } from './ui';

const timeLabel = (time: string) => {
  const [h, m] = time.split(':').map(Number);
  return new Date(2000, 0, 1, h, m).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
};

function useReminders(userId: string, active: boolean) {
  const [prefs, setPrefs] = useState<ReminderPreferences | null>(null);
  const [here, setHere] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!active) return;
    let current = true;
    setMessage(null);
    void (async () => {
      try {
        const { preferences } = await api.push.preferences();
        const subscribed = await deviceSubscribed(userId);
        if (current) {
          setPrefs(preferences);
          setHere(subscribed);
        }
      } catch {
        if (current) setMessage('Could not load your reminder setting.');
      }
    })();
    return () => {
      current = false;
    };
  }, [userId, active]);

  const run = useCallback(async (work: () => Promise<void>) => {
    setBusy(true);
    setMessage(null);
    try {
      await work();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not save that.');
    } finally {
      setBusy(false);
    }
  }, []);

  const save = async (change: Partial<Pick<ReminderPreferences, 'vitalsEnabled' | 'vitalsTime'>>) => {
    const { preferences } = await api.push.savePreferences({ ...change, timezone: localTimezone() });
    setPrefs(preferences);
  };

  return {
    prefs,
    here,
    busy,
    message,
    /** Permission first (it must follow the tap), then the preference. */
    enable: () =>
      run(async () => {
        const result = await enablePush(userId);
        if (result.ok === false) {
          setMessage(PROBLEM_HELP[result.reason]);
          return;
        }
        setHere(true);
        await save({ vitalsEnabled: true });
      }),
    disable: () => run(() => save({ vitalsEnabled: false })),
    setTime: (vitalsTime: string) => run(() => save({ vitalsTime })),
    test: () =>
      run(async () => {
        await api.push.test();
        setMessage('Test sent. It should appear in a few seconds.');
      }),
    forgetDevice: () =>
      run(async () => {
        await disablePush({ tellServer: true });
        setHere(false);
        setMessage('This device will no longer receive notifications.');
      }),
  };
}

const TimeField: React.FC<{ value: string; disabled: boolean; onSave: (time: string) => void }> = ({ value, disabled, onSave }) => {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <label className="flex min-h-[44px] items-center justify-between gap-3">
      <span className="text-[13px] text-zinc-300">Reminder time</span>
      <input
        type="time"
        value={draft}
        disabled={disabled}
        onChange={(e) => setDraft(e.target.value)}
        // Saved once the choice is made, not on every spin of the picker.
        onBlur={() => draft && draft !== value && onSave(draft)}
        onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), draft && draft !== value && onSave(draft))}
        className="min-h-[44px] rounded-xl border border-white/10 bg-black px-3 text-base text-white [color-scheme:dark] focus:border-accent-400 focus:outline-none"
      />
    </label>
  );
};

const Note: React.FC<{ text: string | null }> = ({ text }) =>
  text ? (
    <p role="status" className="text-xs leading-relaxed text-zinc-300 text-pretty">
      {text}
    </p>
  ) : null;

/** Asked during setup. It never stands in the way of continuing. */
export const OnboardingReminder: React.FC<{ userId: string }> = ({ userId }) => {
  const r = useReminders(userId, true);
  const on = Boolean(r.prefs?.vitalsEnabled);
  const declined = Boolean(r.prefs?.chosen) && !on;
  return (
    <section aria-label="Daily reminder" className="space-y-3 rounded-2xl border border-white/10 bg-black p-3.5">
      <span className="flex items-center gap-1.5 text-xs font-medium text-accent-400">
        <Bell className="h-4 w-4" />
        <span>Daily reminder</span>
      </span>
      <p className="text-sm font-semibold leading-snug text-white">Would you like daily reminders to log your vitals?</p>
      {on ? (
        <>
          <p className="text-xs leading-relaxed text-emerald-300">
            You’re set. A reminder arrives each day around {timeLabel(r.prefs!.vitalsTime)}.
          </p>
          <TimeField value={r.prefs!.vitalsTime} disabled={r.busy} onSave={r.setTime} />
          <button type="button" disabled={r.busy} onClick={r.disable} className="min-h-[44px] text-xs font-semibold text-zinc-400 hover:text-white">
            Turn reminders off
          </button>
        </>
      ) : (
        <>
          <p className="text-xs leading-relaxed text-zinc-400">
            Your phone will ask to allow notifications. DuoSync uses them for one check-in a day and for your partner’s outfit messages.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <Button size="sm" loading={r.busy} onClick={r.enable}>
              Yes, remind me
            </Button>
            <Button size="sm" variant="secondary" disabled={r.busy} aria-pressed={declined} onClick={r.disable}>
              Not now
            </Button>
          </div>
          {declined && !r.message && <Note text="No reminders. You can turn them on later in Account & Settings." />}
        </>
      )}
      <Note text={r.message} />
    </section>
  );
};

/** The "Daily Reminders" setting. `children` is the row's icon and wording; the switch is added here. */
export const ReminderSetting: React.FC<{ userId: string; active: boolean; rowClass: string; children: React.ReactNode }> = ({ userId, active, rowClass, children }) => {
  const r = useReminders(userId, active);
  const on = Boolean(r.prefs?.vitalsEnabled);
  return (
    <>
      <div className={rowClass}>
        {children}
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label="Daily Reminders"
          disabled={!r.prefs || r.busy}
          onClick={on ? r.disable : r.enable}
          className={`hit-44 h-[31px] w-[51px] shrink-0 rounded-full p-0.5 transition-colors duration-200 disabled:opacity-60 ${on ? 'bg-accent-500' : 'bg-white/15'}`}
        >
          <span className={`block h-[27px] w-[27px] rounded-full bg-white shadow transition-transform duration-200 ${on ? 'translate-x-5' : 'translate-x-0'}`} />
        </button>
      </div>
      {(on || r.here || r.message) && (
        <div className="space-y-2 border-t border-white/[0.06] px-4 py-3">
          {on && r.prefs && <TimeField value={r.prefs.vitalsTime} disabled={r.busy} onSave={r.setTime} />}
          {on && !r.here && (
            <div className="space-y-2">
              <p className="text-xs leading-relaxed text-amber-200">This device is not receiving them yet.</p>
              <Button size="sm" block variant="secondary" loading={r.busy} onClick={r.enable}>
                Enable on this device
              </Button>
            </div>
          )}
          {r.here && (
            <div className="grid gap-2">
              <Button size="sm" block variant="secondary" loading={r.busy} onClick={r.test}>
                Send test notification
              </Button>
              <button type="button" disabled={r.busy} onClick={r.forgetDevice} className="min-h-[44px] text-xs font-semibold text-zinc-400 hover:text-white">
                Stop notifications on this device
              </button>
            </div>
          )}
          <Note text={r.message} />
        </div>
      )}
    </>
  );
};
