import React, { useEffect, useState } from 'react';
import { Calendar, CheckCircle2, Minus, Plus, RefreshCw, Unlink } from 'lucide-react';
import {
  MAX_CYCLE_LENGTH,
  MAX_PERIOD_LENGTH,
  MIN_CYCLE_LENGTH,
  MIN_PERIOD_LENGTH,
  validateCycleLength,
  validatePeriodLength,
  type CycleSettingsData,
  type CycleSummary,
  type GoogleCalendarStatus,
} from '../../../shared/cycle';
import { Button, InlineError, Sheet } from '../ui';

interface CycleSettingsSheetProps {
  open: boolean;
  onClose: () => void;
  settings: CycleSettingsData;
  summary: CycleSummary;
  googleCalendar?: GoogleCalendarStatus;
  onSave: (updates: Partial<CycleSettingsData>) => Promise<unknown>;
  onConnectGoogleCalendar: () => Promise<unknown>;
  onSyncGoogleCalendar: () => Promise<unknown>;
  onDisconnectGoogleCalendar: () => Promise<unknown>;
}

export const CycleSettingsSheet: React.FC<CycleSettingsSheetProps> = ({
  open,
  onClose,
  settings,
  summary,
  googleCalendar,
  onSave,
  onConnectGoogleCalendar,
  onSyncGoogleCalendar,
  onDisconnectGoogleCalendar,
}) => {
  const [cycleLength, setCycleLength] = useState(settings.averageCycleLength);
  const [periodLength, setPeriodLength] = useState(settings.averagePeriodLength);
  const [shareWithPartner, setShareWithPartner] = useState(settings.shareWithPartner);
  const [reminderEnabled, setReminderEnabled] = useState(settings.reminderEnabled);
  const [saving, setSaving] = useState(false);
  const [gcalBusy, setGcalBusy] = useState<'connect' | 'sync' | 'disconnect' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setCycleLength(settings.averageCycleLength);
    setPeriodLength(settings.averagePeriodLength);
    setShareWithPartner(settings.shareWithPartner);
    setReminderEnabled(settings.reminderEnabled);
    setError(null);
  }, [open, settings]);

  const handleSave = async () => {
    const cycleErr = validateCycleLength(cycleLength);
    if (cycleErr) return setError(cycleErr);
    const periodErr = validatePeriodLength(periodLength);
    if (periodErr) return setError(periodErr);

    setSaving(true);
    setError(null);
    try {
      const updated = await onSave({
        averageCycleLength: cycleLength,
        averagePeriodLength: periodLength,
        shareWithPartner,
        reminderEnabled,
      });
      if (updated) onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      dismissible={!saving}
      eyebrow="Cycle Preferences"
      title="Cycle Settings"
      description="Fine-tune cycle length defaults, partner visibility, and pre-period alerts."
      footer={
        <div className="grid grid-cols-2 gap-2.5">
          <Button variant="secondary" block disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" block loading={saving} onClick={() => void handleSave()}>
            Save Settings
          </Button>
        </div>
      }
    >
      {/* Share with partner toggle */}
      <div className="rounded-2xl border border-white/[0.08] bg-black/70 p-3.5 flex items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-white">Share with partner</p>
          <p className="mt-0.5 text-xs text-zinc-400 leading-relaxed">
            When off, your partner won’t see cycle data or this card on Her Health Dashboard.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={shareWithPartner}
          aria-label="Share cycle data with partner"
          onClick={() => setShareWithPartner((v) => !v)}
          className={`hit-44 h-[31px] w-[51px] shrink-0 rounded-full p-0.5 transition-colors duration-200 ${
            shareWithPartner ? 'bg-[#f4a0c1]' : 'bg-white/15'
          }`}
        >
          <span
            className={`block h-[27px] w-[27px] rounded-full bg-white shadow transition-transform duration-200 ${
              shareWithPartner ? 'translate-x-5' : 'translate-x-0'
            }`}
          />
        </button>
      </div>

      {/* 2-day pre-period reminder toggle */}
      <div className="rounded-2xl border border-white/[0.08] bg-black/70 p-3.5 flex items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-white">2-day pre-period reminder</p>
          <p className="mt-0.5 text-xs text-zinc-400 leading-relaxed">
            Sends a push notification and/or email 2 days before your predicted next period start (using your enabled DuoSync notification channels).
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={reminderEnabled}
          aria-label="2-day pre-period reminder"
          onClick={() => setReminderEnabled((v) => !v)}
          className={`hit-44 h-[31px] w-[51px] shrink-0 rounded-full p-0.5 transition-colors duration-200 ${
            reminderEnabled ? 'bg-[#f4a0c1]' : 'bg-white/15'
          }`}
        >
          <span
            className={`block h-[27px] w-[27px] rounded-full bg-white shadow transition-transform duration-200 ${
              reminderEnabled ? 'translate-x-5' : 'translate-x-0'
            }`}
          />
        </button>
      </div>

      {/* Average cycle length */}
      <div className="rounded-2xl border border-white/[0.08] bg-black/70 p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-sm font-medium text-white">Typical cycle length</p>
            <p className="text-[11px] text-zinc-400">{MIN_CYCLE_LENGTH}–{MAX_CYCLE_LENGTH} days baseline</p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCycleLength((n) => Math.max(MIN_CYCLE_LENGTH, n - 1))}
              aria-label="Decrease cycle length"
              className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-zinc-900 border border-white/10 flex items-center justify-center text-white hover:bg-zinc-800"
            >
              <Minus className="w-4 h-4" />
            </button>
            <input
              type="number"
              min={MIN_CYCLE_LENGTH}
              max={MAX_CYCLE_LENGTH}
              value={cycleLength}
              onChange={(e) => setCycleLength(Number(e.target.value) || MIN_CYCLE_LENGTH)}
              className="w-14 h-11 rounded-xl bg-[#0A0A0F] border border-white/10 text-center text-sm font-mono font-bold text-white"
            />
            <button
              type="button"
              onClick={() => setCycleLength((n) => Math.min(MAX_CYCLE_LENGTH, n + 1))}
              aria-label="Increase cycle length"
              className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-zinc-900 border border-white/10 flex items-center justify-center text-white hover:bg-zinc-800"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>
        </div>
        {summary.averages.usedRollingCycleAverage && (
          <p className="text-[11px] text-[#f4a0c1]">
            Currently using rolling average of {summary.averages.effectiveCycleLength} days from your logged cycles; this serves as your baseline fallback.
          </p>
        )}
      </div>

      {/* Average period length */}
      <div className="rounded-2xl border border-white/[0.08] bg-black/70 p-3.5 flex items-center justify-between gap-2">
        <div>
          <p className="text-sm font-medium text-white">Typical period duration</p>
          <p className="text-[11px] text-zinc-400">{MIN_PERIOD_LENGTH}–{MAX_PERIOD_LENGTH} days baseline</p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setPeriodLength((n) => Math.max(MIN_PERIOD_LENGTH, n - 1))}
            aria-label="Decrease period length"
            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-zinc-900 border border-white/10 flex items-center justify-center text-white hover:bg-zinc-800"
          >
            <Minus className="w-4 h-4" />
          </button>
          <input
            type="number"
            min={MIN_PERIOD_LENGTH}
            max={MAX_PERIOD_LENGTH}
            value={periodLength}
            onChange={(e) => setPeriodLength(Number(e.target.value) || MIN_PERIOD_LENGTH)}
            className="w-14 h-11 rounded-xl bg-[#0A0A0F] border border-white/10 text-center text-sm font-mono font-bold text-white"
          />
          <button
            type="button"
            onClick={() => setPeriodLength((n) => Math.min(MAX_PERIOD_LENGTH, n + 1))}
            aria-label="Increase period length"
            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-zinc-900 border border-white/10 flex items-center justify-center text-white hover:bg-zinc-800"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Google Calendar Instant Sync */}
      <div className="rounded-2xl border border-white/[0.08] bg-black/70 p-3.5 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-accent-400 shrink-0" />
              <p className="text-sm font-medium text-white">Google Calendar Sync</p>
            </div>
            <p className="mt-0.5 text-xs text-zinc-400 leading-relaxed">
              Automatically mirrors logged periods, predicted next period, and estimated ovulation into a private “DuoSync Cycle” calendar.
            </p>
          </div>
          {googleCalendar?.connected && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 shrink-0">
              <CheckCircle2 className="w-3 h-3" />
              Connected
            </span>
          )}
        </div>

        {!googleCalendar?.configured ? (
          <p className="text-[11px] text-zinc-500">
            Google Calendar OAuth credentials are not configured on this server yet.
          </p>
        ) : googleCalendar.connected ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
              <span className="truncate">{googleCalendar.email || 'Connected Google account'}</span>
              {googleCalendar.lastSyncedAt && (
                <span className="font-mono text-zinc-500">
                  Synced {new Date(googleCalendar.lastSyncedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                </span>
              )}
            </div>
            {googleCalendar.lastError && (
              <p className="text-[11px] text-rose-400">{googleCalendar.lastError}</p>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Button
                size="sm"
                variant="secondary"
                loading={gcalBusy === 'sync'}
                disabled={gcalBusy !== null}
                leading={<RefreshCw className="w-3.5 h-3.5" />}
                onClick={async () => {
                  setGcalBusy('sync');
                  try {
                    await onSyncGoogleCalendar();
                  } finally {
                    setGcalBusy(null);
                  }
                }}
              >
                Sync Now
              </Button>
              <Button
                size="sm"
                variant="ghost"
                loading={gcalBusy === 'disconnect'}
                disabled={gcalBusy !== null}
                className="text-rose-300 hover:text-rose-200"
                leading={<Unlink className="w-3.5 h-3.5" />}
                onClick={async () => {
                  setGcalBusy('disconnect');
                  try {
                    await onDisconnectGoogleCalendar();
                  } finally {
                    setGcalBusy(null);
                  }
                }}
              >
                Disconnect
              </Button>
            </div>
          </div>
        ) : (
          <Button
            size="sm"
            variant="secondary"
            block
            loading={gcalBusy === 'connect'}
            disabled={gcalBusy !== null}
            leading={<Calendar className="w-3.5 h-3.5 text-accent-400" />}
            onClick={async () => {
              setGcalBusy('connect');
              try {
                await onConnectGoogleCalendar();
              } finally {
                setGcalBusy(null);
              }
            }}
          >
            Connect Google Calendar
          </Button>
        )}
      </div>

      <InlineError message={error} />
    </Sheet>
  );
};
