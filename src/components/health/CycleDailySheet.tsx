import React, { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import {
  CYCLE_FLOWS,
  CYCLE_SYMPTOMS,
  type CycleFlow,
} from '../../../shared/cycle';
import { Button, Field, Sheet, TextInput } from '../ui';

interface CycleDailySheetProps {
  open: boolean;
  onClose: () => void;
  selectedDate: string;
  flow: CycleFlow;
  symptoms: string[];
  note: string;
  onSaveDaily: (
    date: string,
    updates: { flow?: CycleFlow; symptoms?: string[]; note?: string }
  ) => Promise<unknown>;
}

const FLOW_SHORT: Record<CycleFlow, string> = {
  none: 'None',
  spotting: 'Spot',
  light: 'Light',
  medium: 'Med',
  heavy: 'Heavy',
};

const SYMPTOM_LABELS: Record<string, string> = {
  cramps: 'Cramps',
  fatigue: 'Fatigue',
  bloating: 'Bloating',
  headache: 'Headache',
  mood_swings: 'Mood swings',
  tender: 'Tenderness',
  cravings: 'Cravings',
  acne: 'Breakouts',
};

function formatHeadingDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

export const CycleDailySheet: React.FC<CycleDailySheetProps> = ({
  open,
  onClose,
  selectedDate,
  flow,
  symptoms,
  note,
  onSaveDaily,
}) => {
  const [draftFlow, setDraftFlow] = useState<CycleFlow>(flow);
  const [draftSymptoms, setDraftSymptoms] = useState<string[]>(symptoms);
  const [draftNote, setDraftNote] = useState<string>(note);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDraftFlow(flow);
    setDraftSymptoms(symptoms);
    setDraftNote(note);
  }, [open, flow, symptoms, note]);

  const toggleSymptom = (sym: string) => {
    setDraftSymptoms((prev) =>
      prev.includes(sym) ? prev.filter((item) => item !== sym) : [...prev, sym]
    );
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await onSaveDaily(selectedDate, {
        flow: draftFlow,
        symptoms: draftSymptoms,
        note: draftNote.trim().slice(0, 500),
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      dismissible={!saving}
      eyebrow={formatHeadingDate(selectedDate)}
      title="Daily Cycle Log"
      description="Log today’s flow intensity, symptoms, and notes."
      footer={
        <div className="grid grid-cols-2 gap-2.5">
          <Button variant="secondary" block disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" block loading={saving} onClick={() => void handleSave()}>
            Save Log
          </Button>
        </div>
      }
    >
      {/* Flow segmented selector */}
      <div className="space-y-2">
        <p className="text-[13px] font-medium text-zinc-200">Flow</p>
        <div
          role="radiogroup"
          aria-label="Flow intensity"
          className="grid grid-cols-5 gap-1 p-1 rounded-2xl bg-black border border-white/10"
        >
          {CYCLE_FLOWS.map((item) => {
            const active = draftFlow === item;
            return (
              <button
                key={item}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setDraftFlow(item)}
                className={`min-h-[44px] rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-accent-500 text-zinc-950 shadow-sm'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                {FLOW_SHORT[item]}
              </button>
            );
          })}
        </div>
      </div>

      {/* Symptom 2-column grid */}
      <div className="space-y-2">
        <p className="text-[13px] font-medium text-zinc-200">Symptoms</p>
        <div className="grid grid-cols-2 gap-2">
          {CYCLE_SYMPTOMS.map((sym) => {
            const active = draftSymptoms.includes(sym);
            return (
              <button
                key={sym}
                type="button"
                aria-pressed={active}
                onClick={() => toggleSymptom(sym)}
                className={`min-h-[44px] px-3 rounded-xl border text-left text-xs font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                  active
                    ? 'bg-accent-500/15 border-accent-500/50 text-white'
                    : 'bg-black/70 border-white/10 text-zinc-400 hover:text-white hover:border-white/20'
                }`}
              >
                <span className="truncate">{SYMPTOM_LABELS[sym] ?? sym}</span>
                {active && <Check className="w-3.5 h-3.5 text-accent-400 shrink-0" />}
              </button>
            );
          })}
        </div>
      </div>

      {/* Optional note */}
      <Field label="Cycle note" optional>
        {(props) => (
          <TextInput
            {...props}
            maxLength={500}
            value={draftNote}
            onChange={(e) => setDraftNote(e.target.value)}
            placeholder="Mood, energy, pain level…"
          />
        )}
      </Field>
    </Sheet>
  );
};
