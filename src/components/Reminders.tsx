// The daily check-in & outfit reminder settings: push notifications and/or email reminders.
import React, { useCallback, useEffect, useState } from 'react';
import { Bell, BellOff, Mail } from 'lucide-react';
import { api } from '../services/apiClient';
import { PROBLEM_HELP, deviceSubscribed, disablePush, enablePush, localTimezone } from '../services/push';
import { EmailReminderStatus, ReminderPreferences } from '../types';
import { Button } from './ui';
import { TimePicker } from './forms/TimePicker';

const timeLabel = (time: string) => {
  const [h, m] = time.split(':').map(Number);
  return new Date(2000, 0, 1, h, m).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
};

type ReminderAction =
  | 'enable'
  | 'disable'
  | 'toggleEmail'
  | 'toggleDateEmail'
  | 'setEmail'
  | 'setTime'
  | 'forget';

function useReminders(userId: string, active: boolean) {
  const [prefs, setPrefs] = useState<ReminderPreferences | null>(null);
  const [emailPrefs, setEmailPrefs] = useState<EmailReminderStatus>({
    enabled: false,
    dateEmailsEnabled: false,
    configured: false,
  });
  const [here, setHere] = useState(false);
  const [busyAction, setBusyAction] = useState<ReminderAction | null>(null);
  const [pushMessage, setPushMessage] = useState<string | null>(null);
  const [emailMessage, setEmailMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!active) return;
    let current = true;
    setPushMessage(null);
    setEmailMessage(null);
    void (async () => {
      try {
        const res = await api.push.preferences();
        const subscribed = await deviceSubscribed(userId);
        if (current) {
          setPrefs(res.preferences);
          setEmailPrefs(res.emailReminders ?? { enabled: false, configured: false });
          setHere(subscribed);
        }
      } catch {
        if (current) setPushMessage('Could not load your reminder setting.');
      }
    })();
    return () => {
      current = false;
    };
  }, [userId, active]);

  const run = useCallback(async (action: ReminderAction, target: 'push' | 'email', work: () => Promise<void>) => {
    setBusyAction(action);
    if (target === 'push') setPushMessage(null);
    else setEmailMessage(null);
    try {
      await work();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not save that.';
      if (target === 'push') setPushMessage(msg);
      else setEmailMessage(msg);
    } finally {
      setBusyAction(null);
    }
  }, []);

  const save = async (
    change: Partial<Pick<ReminderPreferences, 'vitalsEnabled' | 'vitalsTime'>> & {
      emailEnabled?: boolean;
      dateEmailsEnabled?: boolean;
    }
  ) => {
    const res = await api.push.savePreferences({ ...change, timezone: localTimezone() });
    setPrefs(res.preferences);
    if (res.emailReminders) setEmailPrefs(res.emailReminders);
  };

  return {
    prefs,
    emailPrefs,
    here,
    busy: busyAction !== null,
    busyAction,
    pushMessage,
    emailMessage,
    /** Permission first (it must follow the tap), then the preference. */
    enable: () =>
      run('enable', 'push', async () => {
        const result = await enablePush(userId);
        if (result.ok === false) {
          setPushMessage(PROBLEM_HELP[result.reason]);
          return;
        }
        setHere(true);
        await save({ vitalsEnabled: true });
      }),
    disable: () => run('disable', 'push', () => save({ vitalsEnabled: false })),
    toggleEmail: () =>
      run('toggleEmail', 'email', async () => {
        const next = !emailPrefs.enabled;
        await save({ emailEnabled: next });
        if (next && !emailPrefs.configured) {
          setEmailMessage('Saved. Note: email delivery is not configured on this server yet.');
        }
      }),
    toggleDateEmail: () =>
      run('toggleDateEmail', 'email', async () => {
        const next = !emailPrefs.dateEmailsEnabled;
        await save({ dateEmailsEnabled: next });
        if (next && !emailPrefs.configured) {
          setEmailMessage('Saved. Note: email delivery is not configured on this server yet.');
        }
      }),
    setEmail: (enabled: boolean) => run('setEmail', 'email', () => save({ emailEnabled: enabled })),
    setTime: (vitalsTime: string) => run('setTime', 'push', () => save({ vitalsTime })),
    forgetDevice: () =>
      run('forget', 'push', async () => {
        await disablePush({ tellServer: true });
        setHere(false);
        setPushMessage('This device will no longer receive notifications.');
      }),
  };
}

const TimeField: React.FC<{ value: string; disabled: boolean; onSave: (time: string) => void }> = (props) => (
  <TimePicker label="Reminder time" hint="Your reminder arrives within about 15 minutes of this time." {...props} />
);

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
  const emailOn = r.emailPrefs.enabled;
  const anyOn = on || emailOn;
  const declined = Boolean(r.prefs?.chosen) && !anyOn;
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
            Turn push reminders off
          </button>
        </>
      ) : (
        <>
          <p className="text-xs leading-relaxed text-zinc-400">
            Get daily check-in nudges, Day/Night care routine alerts, and partner messages on your phone—or opt into email notifications below.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <Button size="sm" loading={r.busyAction === 'enable'} disabled={r.busy} onClick={r.enable}>
              Yes, remind me
            </Button>
            <Button size="sm" variant="secondary" disabled={r.busy} aria-pressed={declined} onClick={r.disable}>
              Not now
            </Button>
          </div>
          {declined && !r.pushMessage && <Note text="No reminders. You can turn them on later in Account & Settings." />}
        </>
      )}
      <div className="flex items-center justify-between gap-3 border-t border-white/[0.06] pt-2.5">
        <span className="flex items-center gap-2 text-xs text-zinc-300">
          <Mail className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
          <span>Also receive notifications by email (off by default)</span>
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={emailOn}
          aria-label="Send reminders by email"
          disabled={!r.prefs || r.busy}
          onClick={r.toggleEmail}
          className={`hit-44 h-[28px] w-[46px] shrink-0 rounded-full p-0.5 transition-colors duration-200 disabled:opacity-60 ${emailOn ? 'bg-accent-500' : 'bg-white/15'}`}
        >
          <span className={`block h-[24px] w-[24px] rounded-full bg-white shadow transition-transform duration-200 ${emailOn ? 'translate-x-[18px]' : 'translate-x-0'}`} />
        </button>
      </div>
      {emailOn && !on && r.prefs && <TimeField value={r.prefs.vitalsTime} disabled={r.busy} onSave={r.setTime} />}
      <Note text={r.pushMessage} />
      <Note text={r.emailMessage} />
    </section>
  );
};

/** The "Daily Reminders" & "Email Reminders" settings in Account & Settings. */
export const ReminderSetting: React.FC<{ userId: string; email?: string; active: boolean; rowClass: string; children: React.ReactNode }> = ({
  userId,
  email,
  active,
  rowClass,
  children,
}) => {
  const r = useReminders(userId, active);
  const on = Boolean(r.prefs?.vitalsEnabled);
  const emailOn = r.emailPrefs.enabled;
  const dateEmailsOn = Boolean(r.emailPrefs.dateEmailsEnabled);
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

      {(on || r.pushMessage) && (
        <div className="space-y-2.5 border-t border-white/[0.06] px-4 py-3">
          {on && !r.here && (
            <div className="space-y-2">
              <p className="text-xs leading-relaxed text-amber-200">This device is not receiving push notifications yet.</p>
              <Button size="sm" block variant="secondary" loading={r.busyAction === 'enable'} disabled={r.busy} onClick={r.enable}>
                Enable push on this device
              </Button>
            </div>
          )}
          {on && r.here && (
            <button
              type="button"
              disabled={r.busy}
              onClick={r.forgetDevice}
              className="flex min-h-[36px] w-full items-center justify-center gap-1.5 text-xs font-medium text-zinc-500 transition-colors hover:text-zinc-200 disabled:opacity-50 cursor-pointer"
            >
              <BellOff className="h-3.5 w-3.5" aria-hidden />
              Stop notifications on this device
            </button>
          )}
          <Note text={r.pushMessage} />
        </div>
      )}

      {/* Email Reminders switch row */}
      <div className={`${rowClass} border-t border-white/[0.06]`}>
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white/[0.06] text-zinc-300" aria-hidden>
          <Mail className="h-4 w-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-zinc-100">Email Reminders</span>
          <span className="mt-0.5 block text-xs leading-relaxed text-zinc-500">
            {email
              ? `Off by default — account recovery emails always deliver to ${email}.`
              : 'Off by default — only account recovery uses email unless turned on.'}
          </span>
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={emailOn}
          aria-label="Email Reminders"
          disabled={!r.prefs || r.busy}
          onClick={r.toggleEmail}
          className={`hit-44 h-[31px] w-[51px] shrink-0 rounded-full p-0.5 transition-colors duration-200 disabled:opacity-60 ${emailOn ? 'bg-accent-500' : 'bg-white/15'}`}
        >
          <span className={`block h-[27px] w-[27px] rounded-full bg-white shadow transition-transform duration-200 ${emailOn ? 'translate-x-5' : 'translate-x-0'}`} />
        </button>
      </div>

      {/* Date Alerts by Email switch row */}
      <div className={`${rowClass} border-t border-white/[0.06]`}>
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white/[0.06] text-zinc-300" aria-hidden>
          <Mail className="h-4 w-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-zinc-100">Date Email Alerts</span>
          <span className="mt-0.5 block text-xs leading-relaxed text-zinc-500">
            Off by default — receive emails for date invites, outfit requests, and reminders.
          </span>
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={dateEmailsOn}
          aria-label="Date Email Alerts"
          disabled={!r.prefs || r.busy}
          onClick={r.toggleDateEmail}
          className={`hit-44 h-[31px] w-[51px] shrink-0 rounded-full p-0.5 transition-colors duration-200 disabled:opacity-60 ${dateEmailsOn ? 'bg-accent-500' : 'bg-white/15'}`}
        >
          <span className={`block h-[27px] w-[27px] rounded-full bg-white shadow transition-transform duration-200 ${dateEmailsOn ? 'translate-x-5' : 'translate-x-0'}`} />
        </button>
      </div>

      {r.emailMessage && (
        <div className="border-t border-white/[0.06] px-4 py-3">
          <Note text={r.emailMessage} />
        </div>
      )}

      {(on || emailOn) && r.prefs && (
        <div className="border-t border-white/[0.06] p-3">
          <TimeField value={r.prefs.vitalsTime} disabled={r.busy} onSave={r.setTime} />
        </div>
      )}
    </>
  );
};
