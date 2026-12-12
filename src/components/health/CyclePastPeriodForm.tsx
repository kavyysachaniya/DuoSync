import React, { useEffect, useState } from 'react';
import { CalendarPlus } from 'lucide-react';
import {
  addDaysUtc,
  validatePeriodRange,
  type CyclePeriodData,
} from '../../../shared/cycle';
import { Button, InlineError } from '../ui';
import { DuoDatePicker } from '../ui/DuoDatePicker';

interface CyclePastPeriodFormProps {
  periods: CyclePeriodData[];
  defaultStartDate: string;
  defaultPeriodLength: number;
  todayDate: string;
  onStartPeriod: (startDate: string, endDate?: string | null) => Promise<unknown>;
  onSaved?: (startDate: string) => void;
  onCancel?: () => void;
  compact?: boolean;
}

export const CyclePastPeriodForm: React.FC<CyclePastPeriodFormProps> = ({
  periods,
  defaultStartDate,
  defaultPeriodLength,
  todayDate,
  onStartPeriod,
  onSaved,
  onCancel,
  compact = false,
}) => {
  const suggestEnd = (start: string) => {
    const guessed = addDaysUtc(start, Math.max(1, defaultPeriodLength - 1));
    return guessed > todayDate && start <= todayDate ? '' : guessed;
  };

  const [startDate, setStartDate] = useState(defaultStartDate);
  const [endDate, setEndDate] = useState(() => suggestEnd(defaultStartDate));
  const [endTouched, setEndTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setStartDate(defaultStartDate);
    setEndDate(suggestEnd(defaultStartDate));
    setEndTouched(false);
    setError(null);
  }, [defaultStartDate]);

  const handleStartChange = (nextStart: string) => {
    setStartDate(nextStart);
    setError(null);
    if (!endTouched && nextStart) {
      setEndDate(suggestEnd(nextStart));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanStart = startDate.trim();
    const cleanEnd = endDate.trim() ? endDate.trim() : null;
    if (!cleanStart) {
      setError('Choose a start date.');
      return;
    }
    if (cleanStart > todayDate) {
      setError('Start date cannot be in the future.');
      return;
    }
    const problem = validatePeriodRange(cleanStart, cleanEnd, periods);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const created = await onStartPeriod(cleanStart, cleanEnd);
      if (created) {
        onSaved?.(cleanStart);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className={`rounded-2xl border border-white/[0.08] bg-[#141416] ${
        compact ? 'p-3.5 space-y-3' : 'p-4 space-y-3.5'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CalendarPlus className="w-4 h-4 text-[#fb7185] shrink-0" />
          <div>
            <p className="text-xs font-semibold text-white">Add period dates</p>
            <p className="text-[11px] text-zinc-400">
              Log a past or current period to sharpen predictions.
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <DuoDatePicker
          label="Start date"
          value={startDate}
          onChange={handleStartChange}
          required
        />
        <DuoDatePicker
          label="End date"
          placeholder="Ongoing (optional)"
          clearable
          value={endDate}
          onChange={(val) => {
            setEndTouched(true);
            setEndDate(val);
            setError(null);
          }}
        />
      </div>

      <InlineError message={error} />

      <div className="flex items-center justify-end gap-2">
        {onCancel && (
          <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button type="submit" size="sm" loading={saving}>
          Save Period Dates
        </Button>
      </div>
    </form>
  );
};
