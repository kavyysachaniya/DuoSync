// The daily check-in & outfit reminder settings: push notifications and/or email reminders.
import React, { useCallback, useEffect, useState } from 'react';
import { Bell, Mail } from 'lucide-react';
import { api } from '../services/apiClient';
import { PROBLEM_HELP, deviceSubscribed, disablePush, enablePush, localTimezone } from '../services/push';
import { EmailReminderStatus, ReminderPreferences } from '../types';
import { BellToggle, Button, SquishSwitch } from './ui';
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
        <SquishSwitch
          ariaLabel="Send reminders by email"
          checked={emailOn}
          disabled={!r.prefs || r.busyAction === 'toggleEmail' || r.busyAction === 'setEmail'}
          width={48}
          height={28}
          radius={14}
          onChange={() => r.toggleEmail()}
        />
      </div>
      {(emailOn || (!on && r.prefs)) && emailOn && !on && r.prefs && <TimeField value={r.prefs.vitalsTime} disabled={r.busy} onSave={r.setTime} />}
      <Note text={r.pushMessage} />
      <Note text={r.emailMessage} />
    </section>
  );
};
