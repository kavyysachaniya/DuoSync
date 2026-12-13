import React, { useEffect, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import {
  MAX_CYCLE_LENGTH,
  MAX_PERIOD_LENGTH,
  MIN_CYCLE_LENGTH,
  MIN_PERIOD_LENGTH,
  validateCycleLength,
  validatePeriodLength,
  type CycleSettingsData,
  type CycleSummary,
} from '../../../shared/cycle';
import { Button, InlineError, Sheet } from '../ui';

interface CycleSettingsSheetProps {
  open: boolean;
  onClose: () => void;
  settings: CycleSettingsData;
  summary: CycleSummary;
  onSave: (updates: Partial<CycleSettingsData>) => Promise<unknown>;
}

export const CycleSettingsSheet: React.FC<CycleSettingsSheetProps> = ({
  open,
  onClose,
  settings,
  summary,
  onSave,
}) => {
  const [cycleLength, setCycleLength] = useState(settings.averageCycleLength);
  const [periodLength, setPeriodLength] = useState(settings.averagePeriodLength);
  const [shareWithPartner, setShareWithPartner] = useState(settings.shareWithPartner);
  const [shareSymptomsWithPartner, setShareSymptomsWithPartner] = useState(
    settings.shareSymptomsWithPartner ?? true
  );
  const [reminderEnabled, setReminderEnabled] = useState(settings.reminderEnabled);
  const [notifyPartnerOnLog, setNotifyPartnerOnLog] = useState(
    settings.notifyPartnerOnLog ?? false
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setCycleLength(settings.averageCycleLength);
    setPeriodLength(settings.averagePeriodLength);
    setShareWithPartner(settings.shareWithPartner);
    setShareSymptomsWithPartner(settings.shareSymptomsWithPartner ?? true);
    setReminderEnabled(settings.reminderEnabled);
    setNotifyPartnerOnLog(settings.notifyPartnerOnLog ?? false);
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
        shareSymptomsWithPartner,
        reminderEnabled,
        notifyPartnerOnLog,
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
      {/* Granular Sharing: 1) Cycle dates & phase */}
      <div className="rounded-2xl border border-white/[0.08] bg-black/70 p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-white">Share cycle dates &amp; phase</p>
            <p className="mt-0.5 text-xs text-zinc-400 leading-relaxed">
              Lets your partner view period dates, phase, and predictions on Her Health Dashboard.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={shareWithPartner}
            aria-label="Share cycle dates and phase with partner"
            onClick={() => setShareWithPartner((v) => !v)}
            className={`hit-44 h-[31px] w-[51px] shrink-0 rounded-full p-0.5 transition-colors duration-200 ${
              shareWithPartner ? 'bg-[#fb7185]' : 'bg-white/15'
            }`}
          >
            <span
              className={`block h-[27px] w-[27px] rounded-full bg-white shadow transition-transform duration-200 ${
                shareWithPartner ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        {/* 2) Daily symptoms, mood & notes */}
        <div
          className={`pt-3 border-t border-white/[0.06] flex items-center justify-between gap-3 transition-opacity ${
            shareWithPartner ? 'opacity-100' : 'opacity-45 pointer-events-none'
          }`}
        >
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-white">Share daily symptoms &amp; notes</p>
            <p className="mt-0.5 text-xs text-zinc-400 leading-relaxed">
              When off, your partner sees dates &amp; phase only, while daily flow, mood, and notes stay private.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            disabled={!shareWithPartner}
            aria-checked={shareWithPartner && shareSymptomsWithPartner}
            aria-label="Share daily symptoms and notes with partner"
            onClick={() => setShareSymptomsWithPartner((v) => !v)}
            className={`hit-44 h-[31px] w-[51px] shrink-0 rounded-full p-0.5 transition-colors duration-200 ${
              shareWithPartner && shareSymptomsWithPartner ? 'bg-[#fb7185]' : 'bg-white/15'
            }`}
          >
            <span
              className={`block h-[27px] w-[27px] rounded-full bg-white shadow transition-transform duration-200 ${
                shareWithPartner && shareSymptomsWithPartner ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>
      </div>

      {/* Partner Alerts when you log periods / heavy symptoms */}
      <div
        className={`rounded-2xl border border-white/[0.08] bg-black/70 p-3.5 flex items-center justify-between gap-3 transition-opacity ${
          shareWithPartner ? 'opacity-100' : 'opacity-45 pointer-events-none'
        }`}
      >
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-white">Notify partner on period days</p>
          <p className="mt-0.5 text-xs text-zinc-400 leading-relaxed">
            Sends your partner a gentle heads-up 2 days before predicted period and when you log a period or heavy symptoms.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          disabled={!shareWithPartner}
          aria-checked={shareWithPartner && notifyPartnerOnLog}
          aria-label="Notify partner on period days"
          onClick={() => setNotifyPartnerOnLog((v) => !v)}
          className={`hit-44 h-[31px] w-[51px] shrink-0 rounded-full p-0.5 transition-colors duration-200 ${
            shareWithPartner && notifyPartnerOnLog ? 'bg-[#fb7185]' : 'bg-white/15'
          }`}
        >
          <span
            className={`block h-[27px] w-[27px] rounded-full bg-white shadow transition-transform duration-200 ${
              shareWithPartner && notifyPartnerOnLog ? 'translate-x-5' : 'translate-x-0'
            }`}
          />
        </button>
      </div>

      {/* 2-day pre-period reminder toggle (self) */}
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
            reminderEnabled ? 'bg-[#fb7185]' : 'bg-white/15'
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
          <p className="text-[11px] text-[#fda4af]">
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

      <InlineError message={error} />
    </Sheet>
  );
};
