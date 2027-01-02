import React from 'react';
import { Flame, RotateCcw, ShieldCheck } from 'lucide-react';
import type { QuestionStreakDoc } from '../../types';
import { FullScreenDateModal } from '../dates/FullScreenDateModal';

interface Props {
  open: boolean;
  streak: QuestionStreakDoc | null;
  onClose: () => void;
}

export const StreakDetailModal: React.FC<Props> = ({ open, streak, onClose }) => {
  const days = streak?.recentDays ?? [];
  const current = streak?.currentStreak ?? 0;
  const longest = streak?.longestStreak ?? 0;
  const recoveryUsed = Boolean(streak?.recoveredUsedThisMonth);

  return (
    <FullScreenDateModal
      open={open}
      onClose={onClose}
      eyebrow="Shared Connection"
      title="Question Streak"
      subtitle="Refreshes on 12:00 AM IST calendar days"
    >
      <div className="space-y-4">
        {/* Summary Metrics */}
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4">
            <div className="flex items-center gap-2 text-xs text-zinc-400">
              <Flame className="w-4 h-4 text-accent-400" strokeWidth={1.7} />
              <span>Current Streak</span>
            </div>
            <p className="mt-2 text-3xl font-bold tracking-tight text-white">
              {current} <span className="text-sm font-medium text-zinc-400">{current === 1 ? 'day' : 'days'}</span>
            </p>
          </div>
          <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4">
            <div className="flex items-center gap-2 text-xs text-zinc-400">
              <ShieldCheck className="w-4 h-4 text-emerald-400" strokeWidth={1.7} />
              <span>Longest Streak</span>
            </div>
            <p className="mt-2 text-3xl font-bold tracking-tight text-white">
              {longest} <span className="text-sm font-medium text-zinc-400">{longest === 1 ? 'day' : 'days'}</span>
            </p>
          </div>
        </div>

        {/* Monthly Auto-Recovery Status */}
        <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 flex items-start gap-3">
          <div className="w-9 h-9 rounded-2xl bg-accent-500/15 border border-accent-500/25 flex items-center justify-center shrink-0">
            <RotateCcw className="w-4 h-4 text-accent-300" strokeWidth={1.7} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-white">
              {recoveryUsed ? 'Monthly Recovery Used' : 'Monthly Streak Grace Ready'}
            </p>
            <p className="mt-0.5 text-xs text-zinc-400 leading-relaxed">
              {recoveryUsed && streak?.activeRecoveryDateIst
                ? `Automatically protected your streak after missing ${streak.activeRecoveryDateIst}. Resets next month.`
                : 'If you miss one IST day, answering together the next day automatically preserves your streak once per calendar month.'}
            </p>
          </div>
        </div>

        {/* Last 35 Days Activity Grid */}
        <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-zinc-400">Last 35 Days (IST)</p>
            <div className="flex items-center gap-3 text-[11px] text-zinc-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-accent-500 inline-block" /> Completed
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-amber-400/75 inline-block" /> Recovered
              </span>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-2">
            {days.map((d) => {
              const dayNum = d.dateIst.slice(8, 10);
              const bgClass = d.recovered
                ? 'bg-amber-400/20 border-amber-400/60 text-amber-200'
                : d.completed
                  ? 'bg-accent-500/25 border-accent-400/70 text-white font-semibold'
                  : 'bg-white/[0.03] border-white/[0.06] text-zinc-500';
              return (
                <div
                  key={d.dateIst}
                  title={`${d.dateIst}${d.recovered ? ' (Recovered)' : d.completed ? ' (Completed)' : ''}`}
                  className={`h-10 rounded-xl border flex flex-col items-center justify-center text-xs ${bgClass}`}
                >
                  <span>{dayNum}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </FullScreenDateModal>
  );
};
