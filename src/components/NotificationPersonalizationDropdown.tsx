// Expandable all-in-one notification personalization dropdown inside NotificationInbox.
// Surfaces device push controls plus Health, Cycle, Skin/Hair, Dates, Fits, and Chat toggles in one place.
import React, { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Bell,
  Calendar,
  Droplet,
  HeartPulse,
  Loader2,
  Mail,
  MessageCircle,
  MessageCircleQuestion,
  Shirt,
  Sparkles,
} from 'lucide-react';
import { api } from '../services/apiClient';
import { PROBLEM_HELP, deviceSubscribed, disablePush, enablePush, localTimezone } from '../services/push';
import type { CareRoutineSchedule, EmailReminderStatus, ReminderPreferences } from '../types';
import { BellToggle, SquishSwitch, useToast } from './ui';
import { TimePicker } from './forms/TimePicker';

interface Props {
  open: boolean;
  userId: string;
  userEmail?: string;
  isFemale?: boolean;
  cycleReminderEnabled?: boolean;
  cycleNotifyPartnerOnLog?: boolean;
  variant?: 'settings' | 'inbox';
  onChatPrefSync?: (chatNotificationsEnabled: boolean) => void;
  onChanged?: () => void;
}

export const NotificationPersonalizationDropdown: React.FC<Props> = ({
  open,
  userId,
  userEmail,
  isFemale = false,
  cycleReminderEnabled,
  cycleNotifyPartnerOnLog,
  variant = 'settings',
  onChatPrefSync,
  onChanged,
}) => {
  const toast = useToast();
  const [loading, setLoading] = useState(false);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [deviceActive, setDeviceActive] = useState(false);
  const [prefs, setPrefs] = useState<ReminderPreferences | null>(null);
  const [emailStatus, setEmailStatus] = useState<EmailReminderStatus>({
    enabled: false,
    dateEmailsEnabled: false,
    configured: false,
  });
  const [careSchedules, setCareSchedules] = useState<CareRoutineSchedule[]>([]);
  const [cycleSelfEnabled, setCycleSelfEnabled] = useState<boolean | null>(
    cycleReminderEnabled ?? null
  );
  const [cyclePartnerLogEnabled, setCyclePartnerLogEnabled] = useState<boolean | null>(
    cycleNotifyPartnerOnLog ?? null
  );
  const [deviceNote, setDeviceNote] = useState<string | null>(null);

  useEffect(() => {
    if (cycleReminderEnabled !== undefined) {
      setCycleSelfEnabled(Boolean(cycleReminderEnabled));
    }
  }, [cycleReminderEnabled]);

  useEffect(() => {
    if (cycleNotifyPartnerOnLog !== undefined) {
      setCyclePartnerLogEnabled(Boolean(cycleNotifyPartnerOnLog));
    }
  }, [cycleNotifyPartnerOnLog]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setDeviceNote(null);
    try {
      const [prefRes, subscribed, careRes] = await Promise.all([
        api.push.preferences(),
        deviceSubscribed(userId),
        api.data.getCareRoutines().catch(() => ({ schedules: [] })),
      ]);
      setPrefs(prefRes.preferences);
      setEmailStatus(prefRes.emailReminders ?? { enabled: false, dateEmailsEnabled: false, configured: false });
      setDeviceActive(subscribed);
      setCareSchedules(careRes.schedules ?? []);
    } catch {
      toast('Could not load notification preferences.', 'error');
    } finally {
      setLoading(false);
    }
  }, [userId, toast]);

  useEffect(() => {
    if (open) void loadAll();
  }, [open, loadAll]);

  const savePrefPatch = async (
    key: string,
    patch: Parameters<typeof api.push.savePreferences>[0]
  ) => {
    setSavingKey(key);
    try {
      const res = await api.push.savePreferences({ ...patch, timezone: localTimezone() });
      setPrefs(res.preferences);
      if (res.emailReminders) setEmailStatus(res.emailReminders);
      if (patch.chatNotificationsEnabled !== undefined) {
        onChatPrefSync?.(patch.chatNotificationsEnabled);
      }
      onChanged?.();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update setting.', 'error');
    } finally {
      setSavingKey(null);
    }
  };

  const toggleDevice = async (enable: boolean) => {
    setSavingKey('device');
    setDeviceNote(null);
    try {
      if (enable) {
        const res = await enablePush(userId);
        if (res.ok === false) {
          setDeviceNote(PROBLEM_HELP[res.reason]);
          return;
        }
        setDeviceActive(true);
        setDeviceNote('Push notifications enabled on this device.');
      } else {
        await disablePush({ tellServer: true });
        setDeviceActive(false);
        setDeviceNote('This device will no longer receive push alerts.');
      }
    } catch (err) {
      setDeviceNote(err instanceof Error ? err.message : 'Could not update device alerts.');
    } finally {
      setSavingKey(null);
    }
  };

  const sendTestPush = async () => {
    setSavingKey('testPush');
    setDeviceNote(null);
    try {
      await api.push.test();
      setDeviceNote('Test push sent to your active devices.');
    } catch (err) {
      setDeviceNote(err instanceof Error ? err.message : 'Could not send test notification.');
    } finally {
      setSavingKey(null);
    }
  };

  const updateCareSlot = async (
    slot: 'day' | 'night',
    patch: { remindEnabled?: boolean; timeHhmm?: string }
  ) => {
    setSavingKey(`care:${slot}`);
    try {
      const next = await api.data.saveCareRoutine({ slot, ...patch });
      setCareSchedules((prev) => {
        const others = prev.filter((s) => s.slot !== slot);
        return [...others, next];
      });
      onChanged?.();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update routine alert.', 'error');
    } finally {
      setSavingKey(null);
    }
  };

  const toggleSelfCycle = async (next: boolean) => {
    setSavingKey('selfCycle');
    try {
      const saved = await api.data.updateCycleSettings({ reminderEnabled: next });
      setCycleSelfEnabled(Boolean(saved.reminderEnabled));
      onChanged?.();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update cycle reminder.', 'error');
    } finally {
      setSavingKey(null);
    }
  };

  const togglePartnerLogAlerts = async (next: boolean) => {
    setSavingKey('partnerLogAlerts');
    try {
      const saved = await api.data.updateCycleSettings({ notifyPartnerOnLog: next });
      setCyclePartnerLogEnabled(Boolean(saved.notifyPartnerOnLog));
      onChanged?.();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update cycle log alerts.', 'error');
    } finally {
      setSavingKey(null);
    }
  };

  const daySchedule = careSchedules.find((s) => s.slot === 'day');
  const nightSchedule = careSchedules.find((s) => s.slot === 'night');
  const isSettings = variant === 'settings';

  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: 0 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          className={
            isSettings
              ? 'overflow-hidden border-t border-white/[0.06] bg-black/40'
              : 'shrink-0 overflow-hidden border-b border-white/[0.08] bg-[#08080D]'
          }
        >
          <div
            className={
              isSettings
                ? 'px-3.5 py-3.5 space-y-2.5'
                : 'mx-auto max-w-xl max-h-[62dvh] overflow-y-auto px-4 py-3.5 space-y-3'
            }
          >
            {loading && !prefs && (
              <div className="flex items-center justify-center py-4 text-xs text-zinc-400 gap-2">
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>Loading notification settings…</span>
              </div>
            )}
            {!isSettings && (
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold text-white">Notification Personalization</p>
                  <p className="text-[11px] text-zinc-400">
                    Manage alerts for every section from here
                  </p>
                </div>
                {loading && <Loader2 className="w-4 h-4 text-zinc-400 animate-spin shrink-0" />}
              </div>
            )}

            {prefs && (
              <div className="space-y-2.5">
                {/* 1. Device Push */}
                <div className="rounded-2xl bg-[#0E0E16] border border-white/[0.08] p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                      <Bell className="w-3.5 h-3.5 text-accent-400" />
                      <span>This Device</span>
                    </span>
                    {deviceActive && (
                      <button
                        type="button"
                        disabled={savingKey === 'testPush'}
                        onClick={() => void sendTestPush()}
                        className="h-7 px-2.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[11px] font-medium text-zinc-200 cursor-pointer disabled:opacity-50 transition-colors"
                      >
                        {savingKey === 'testPush' ? 'Sending…' : 'Send Test Push'}
                      </button>
                    )}
                  </div>
                  <BellToggle
                    block
                    size="sm"
                    radius={8}
                    pressed={deviceActive}
                    disabled={savingKey === 'device'}
                    offLabel="Enable device alerts"
                    onLabel="Alerts active on device"
                    color="#f4f4f5"
                    background="#12121A"
                    onColor="#09090b"
                    onBackground="var(--color-accent-500, #f4a0c1)"
                    badge={false}
                    onChange={(next) => void toggleDevice(next)}
                  />
                  {deviceNote && <p className="text-[11px] text-zinc-300 leading-relaxed">{deviceNote}</p>}
                </div>

                {/* 2. Dates & Invites */}
                <div className="rounded-2xl bg-[#0E0E16] border border-white/[0.08] divide-y divide-white/[0.06]">
                  <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Calendar className="w-4 h-4 text-accent-400 shrink-0" />
                      <span className="min-w-0">
                        <span className="block text-xs font-medium text-white">Dates &amp; Reminders Push</span>
                        <span className="block text-[11px] text-zinc-400 truncate">
                          Invites, fit requests &amp; 2d/1d/2h alerts
                        </span>
                      </span>
                    </span>
                    <SquishSwitch
                      ariaLabel="Dates push alerts"
                      checked={prefs.datePushAlerts !== false}
                      disabled={savingKey === 'datePushAlerts'}
                      width={46}
                      height={26}
                      radius={13}
                      onChange={(next) => void savePrefPatch('datePushAlerts', { datePushAlerts: next })}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Mail className="w-4 h-4 text-zinc-400 shrink-0" />
                      <span className="min-w-0">
                        <span className="block text-xs font-medium text-white">Date Email Alerts</span>
                        <span className="block text-[11px] text-zinc-400 truncate">
                          {userEmail ? `Delivered to ${userEmail}` : 'Email invites & reminders'}
                        </span>
                      </span>
                    </span>
                    <SquishSwitch
                      ariaLabel="Date email alerts"
                      checked={Boolean(emailStatus.dateEmailsEnabled)}
                      disabled={savingKey === 'dateEmailsEnabled'}
                      width={46}
                      height={26}
                      radius={13}
                      onChange={(next) => void savePrefPatch('dateEmailsEnabled', { dateEmailsEnabled: next })}
                    />
                  </div>
                </div>

                {/* 3. Daily Health Check-in */}
                <div className="rounded-2xl bg-[#0E0E16] border border-white/[0.08] divide-y divide-white/[0.06]">
                  <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                    <span className="flex items-center gap-2.5 min-w-0">
                      <HeartPulse className="w-4 h-4 text-sky-400 shrink-0" />
                      <span className="min-w-0">
                        <span className="block text-xs font-medium text-white">Daily Vitals Reminder</span>
                        <span className="block text-[11px] text-zinc-400">Weight, steps, sleep &amp; hydration</span>
                      </span>
                    </span>
                    <SquishSwitch
                      ariaLabel="Daily vitals push reminder"
                      checked={prefs.vitalsEnabled}
                      disabled={savingKey === 'vitalsEnabled'}
                      width={46}
                      height={26}
                      radius={13}
                      onChange={(next) => void savePrefPatch('vitalsEnabled', { vitalsEnabled: next })}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Mail className="w-4 h-4 text-zinc-400 shrink-0" />
                      <span className="min-w-0">
                        <span className="block text-xs font-medium text-white">Daily Check-In Emails</span>
                        <span className="block text-[11px] text-zinc-400">Daily digest &amp; routine emails</span>
                      </span>
                    </span>
                    <SquishSwitch
                      ariaLabel="Daily check-in emails"
                      checked={emailStatus.enabled}
                      disabled={savingKey === 'emailEnabled'}
                      width={46}
                      height={26}
                      radius={13}
                      onChange={(next) => void savePrefPatch('emailEnabled', { emailEnabled: next })}
                    />
                  </div>
                  {(prefs.vitalsEnabled || emailStatus.enabled) && (
                    <div className="p-3">
                      <TimePicker
                        label="Check-in time"
                        value={prefs.vitalsTime}
                        disabled={savingKey === 'vitalsTime'}
                        onSave={(vitalsTime) => void savePrefPatch('vitalsTime', { vitalsTime })}
                      />
                    </div>
                  )}
                </div>

                {/* 4. Cycle Updates */}
                <div className="rounded-2xl bg-[#0E0E16] border border-white/[0.08] divide-y divide-white/[0.06]">
                  {isFemale && cycleSelfEnabled !== null && (
                    <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Droplet className="w-4 h-4 text-rose-400 shrink-0" />
                        <span className="min-w-0">
                          <span className="block text-xs font-medium text-white">My 2-Day Period Reminder</span>
                          <span className="block text-[11px] text-zinc-400">Before predicted cycle start</span>
                        </span>
                      </span>
                      <SquishSwitch
                        ariaLabel="My period reminder"
                        checked={cycleSelfEnabled}
                        disabled={savingKey === 'selfCycle'}
                        width={46}
                        height={26}
                        radius={13}
                        onChange={(next) => void toggleSelfCycle(next)}
                      />
                    </div>
                  )}
                  {isFemale && cyclePartnerLogEnabled !== null && (
                    <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Droplet className="w-4 h-4 text-rose-300 shrink-0" />
                        <span className="min-w-0">
                          <span className="block text-xs font-medium text-white">Notify Partner on My Cycle Logs</span>
                          <span className="block text-[11px] text-zinc-400">Alerts on flow, symptoms &amp; notes (any phase)</span>
                        </span>
                      </span>
                      <SquishSwitch
                        ariaLabel="Notify partner on cycle logs"
                        checked={cyclePartnerLogEnabled}
                        disabled={savingKey === 'partnerLogAlerts'}
                        width={46}
                        height={26}
                        radius={13}
                        onChange={(next) => void togglePartnerLogAlerts(next)}
                      />
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Droplet className="w-4 h-4 text-rose-300 shrink-0" />
                      <span className="min-w-0">
                        <span className="block text-xs font-medium text-white">Partner Cycle Push Alerts</span>
                        <span className="block text-[11px] text-zinc-400">Cycle updates &amp; 2-day heads up</span>
                      </span>
                    </span>
                    <SquishSwitch
                      ariaLabel="Partner cycle push alerts"
                      checked={Boolean(prefs.partnerCycleAlerts)}
                      disabled={savingKey === 'partnerCycleAlerts'}
                      width={46}
                      height={26}
                      radius={13}
                      onChange={(next) => void savePrefPatch('partnerCycleAlerts', { partnerCycleAlerts: next })}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Mail className="w-4 h-4 text-zinc-400 shrink-0" />
                      <span className="min-w-0">
                        <span className="block text-xs font-medium text-white">Partner Cycle Emails</span>
                        <span className="block text-[11px] text-zinc-400">Email heads-up before period</span>
                      </span>
                    </span>
                    <SquishSwitch
                      ariaLabel="Partner cycle emails"
                      checked={Boolean(prefs.partnerCycleEmailAlerts)}
                      disabled={savingKey === 'partnerCycleEmailAlerts'}
                      width={46}
                      height={26}
                      radius={13}
                      onChange={(next) =>
                        void savePrefPatch('partnerCycleEmailAlerts', { partnerCycleEmailAlerts: next })
                      }
                    />
                  </div>
                </div>

                {/* 5. Skincare & Haircare Routines */}
                <div className="rounded-2xl bg-[#0E0E16] border border-white/[0.08] divide-y divide-white/[0.06]">
                  <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Sparkles className="w-4 h-4 text-amber-300 shrink-0" />
                      <span className="min-w-0">
                        <span className="block text-xs font-medium text-white">Skin Routine Push Alerts</span>
                        <span className="block text-[11px] text-zinc-400">Day/Night checklists &amp; reminders</span>
                      </span>
                    </span>
                    <SquishSwitch
                      ariaLabel="Skin routine push alerts"
                      checked={prefs.skinPushAlerts !== false}
                      disabled={savingKey === 'skinPushAlerts'}
                      width={46}
                      height={26}
                      radius={13}
                      onChange={(next) => void savePrefPatch('skinPushAlerts', { skinPushAlerts: next })}
                    />
                  </div>
                  {daySchedule && (
                    <div className="px-3.5 py-2.5 space-y-2">
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-xs font-medium text-zinc-200">Day Routine Alert</span>
                        <SquishSwitch
                          ariaLabel="Day routine reminder"
                          checked={daySchedule.remindEnabled}
                          disabled={savingKey === 'care:day'}
                          width={46}
                          height={26}
                          radius={13}
                          onChange={(next) => void updateCareSlot('day', { remindEnabled: next })}
                        />
                      </div>
                      {daySchedule.remindEnabled && (
                        <TimePicker
                          label="Day routine time"
                          value={daySchedule.timeHhmm}
                          disabled={savingKey === 'care:day'}
                          onSave={(timeHhmm) => void updateCareSlot('day', { timeHhmm })}
                        />
                      )}
                    </div>
                  )}
                  {nightSchedule && (
                    <div className="px-3.5 py-2.5 space-y-2">
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-xs font-medium text-zinc-200">Night Routine Alert</span>
                        <SquishSwitch
                          ariaLabel="Night routine reminder"
                          checked={nightSchedule.remindEnabled}
                          disabled={savingKey === 'care:night'}
                          width={46}
                          height={26}
                          radius={13}
                          onChange={(next) => void updateCareSlot('night', { remindEnabled: next })}
                        />
                      </div>
                      {nightSchedule.remindEnabled && (
                        <TimePicker
                          label="Night routine time"
                          value={nightSchedule.timeHhmm}
                          disabled={savingKey === 'care:night'}
                          onSave={(timeHhmm) => void updateCareSlot('night', { timeHhmm })}
                        />
                      )}
                    </div>
                  )}
                </div>

                {/* 6. Questions, Fits & Chat */}
                <div className="rounded-2xl bg-[#0E0E16] border border-white/[0.08] divide-y divide-white/[0.06]">
                  <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                    <span className="flex items-center gap-2.5 min-w-0">
                      <MessageCircleQuestion className="w-4 h-4 text-accent-400 shrink-0" />
                      <span className="min-w-0">
                        <span className="block text-xs font-medium text-white">Questions &amp; Daily 3 Alerts</span>
                        <span className="block text-[11px] text-zinc-400">Partner replies &amp; expiry reminders</span>
                      </span>
                    </span>
                    <SquishSwitch
                      ariaLabel="Questions push alerts"
                      checked={prefs.questionPushAlerts !== false}
                      disabled={savingKey === 'questionPushAlerts'}
                      width={46}
                      height={26}
                      radius={13}
                      onChange={(next) => void savePrefPatch('questionPushAlerts', { questionPushAlerts: next })}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Shirt className="w-4 h-4 text-zinc-200 shrink-0" />
                      <span className="min-w-0">
                        <span className="block text-xs font-medium text-white">Fits &amp; Wardrobe Alerts</span>
                        <span className="block text-[11px] text-zinc-400">Outfit suggestions &amp; responses</span>
                      </span>
                    </span>
                    <SquishSwitch
                      ariaLabel="Fits push alerts"
                      checked={prefs.fitPushAlerts !== false}
                      disabled={savingKey === 'fitPushAlerts'}
                      width={46}
                      height={26}
                      radius={13}
                      onChange={(next) => void savePrefPatch('fitPushAlerts', { fitPushAlerts: next })}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                    <span className="flex items-center gap-2.5 min-w-0">
                      <MessageCircle className="w-4 h-4 text-zinc-200 shrink-0" />
                      <span className="min-w-0">
                        <span className="block text-xs font-medium text-white">Chat Push Alerts</span>
                        <span className="block text-[11px] text-zinc-400">Incoming partner messages</span>
                      </span>
                    </span>
                    <SquishSwitch
                      ariaLabel="Chat push alerts"
                      checked={prefs.chatNotificationsEnabled !== false}
                      disabled={savingKey === 'chatNotificationsEnabled'}
                      width={46}
                      height={26}
                      radius={13}
                      onChange={(next) =>
                        void savePrefPatch('chatNotificationsEnabled', { chatNotificationsEnabled: next })
                      }
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
