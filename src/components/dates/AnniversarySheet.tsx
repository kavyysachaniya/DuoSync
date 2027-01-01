// Anniversary & Milestone Tracker sheet opened from the Dates TodayRow pill.
import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, Heart } from 'lucide-react';
import { computeRelationshipMilestones, formatShortDateLabel } from '../../../shared/dates';
import { Button, Sheet } from '../ui';
import { DuoDatePicker } from '../ui/DuoDatePicker';

interface AnniversarySheetProps {
  open: boolean;
  onClose: () => void;
  anniversaryDate: string | null;
  todayDate: string;
  onSave: (date: string | null) => Promise<void>;
}

export const AnniversarySheet: React.FC<AnniversarySheetProps> = ({
  open,
  onClose,
  anniversaryDate,
  todayDate,
  onSave,
}) => {
  const [draft, setDraft] = useState(anniversaryDate || '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) setDraft(anniversaryDate || '');
  }, [open, anniversaryDate]);

  const stats = useMemo(
    () => (draft ? computeRelationshipMilestones(draft, todayDate) : null),
    [draft, todayDate]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave(draft.trim() ? draft.trim() : null);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      eyebrow="MILESTONES"
      title="Together Counter"
      description="Shared relationship start / anniversary date"
    >
      <form onSubmit={handleSubmit} className="space-y-4 pb-2">
        {stats ? (
          <div className="rounded-[24px] bg-[#0A0A0F] border border-white/[0.08] p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="w-10 h-10 rounded-[9px] bg-accent-500/15 border border-accent-400/35 text-accent-300 flex items-center justify-center shrink-0">
                  <Heart className="w-4 h-4" />
                </span>
                <div>
                  <p className="text-[11px] text-zinc-400">Time together</p>
                  <p className="text-xl font-bold font-display text-white">{stats.label}</p>
                </div>
              </div>
              <div className="text-right">
                <p className="text-[11px] text-zinc-400">Total days</p>
                <p className="text-lg font-mono font-bold text-accent-300">
                  {stats.totalDays.toLocaleString()}
                </p>
              </div>
            </div>

            <div className="border-t border-white/[0.06] pt-2.5 flex items-center justify-between text-xs">
              <span className="text-zinc-400 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-zinc-500" />
                <span>Next: {stats.nextMilestoneLabel}</span>
              </span>
              <span className="font-mono text-zinc-200">
                {stats.daysUntilNext === 0
                  ? 'Today!'
                  : `In ${stats.daysUntilNext}d (${formatShortDateLabel(stats.nextMilestoneDate)})`}
              </span>
            </div>
          </div>
        ) : (
          <div className="rounded-2xl bg-black/55 border border-white/[0.08] p-4 text-xs text-zinc-400 leading-relaxed">
            Pick your anniversary or the day you met to see exact days together and upcoming milestones.
          </div>
        )}

        <DuoDatePicker
          label="Anniversary / Start Date"
          value={draft}
          onChange={setDraft}
          clearable
          hideRawValue
          placeholder="Select anniversary date..."
        />

        <div className="flex items-center gap-2 pt-1">
          {anniversaryDate && (
            <Button
              type="button"
              variant="secondary"
              disabled={saving}
              onClick={async () => {
                setSaving(true);
                try {
                  await onSave(null);
                  onClose();
                } finally {
                  setSaving(false);
                }
              }}
            >
              Clear
            </Button>
          )}
          <Button type="submit" block loading={saving}>
            Save Date
          </Button>
        </div>
      </form>
    </Sheet>
  );
};
