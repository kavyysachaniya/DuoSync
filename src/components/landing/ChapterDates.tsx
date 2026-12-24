import React from 'react';
import { motion, useReducedMotion, useTransform, type MotionValue } from 'motion/react';
import { Calendar, Check, Cloud, EyeOff, Heart, MapPin } from 'lucide-react';
import { THEME } from './theme';

interface ChapterDatesProps {
  progress: MotionValue<number>;
}

export const ChapterDates: React.FC<ChapterDatesProps> = ({ progress }) => {
  const shouldReduceMotion = useReducedMotion();

  const cardY = useTransform(progress, [0, 0.35], [14, 0]);
  const cardOpacity = useTransform(progress, [0, 0.25], [0.4, 1]);
  const check2Opacity = useTransform(progress, [0.3, 0.52], [0.4, 1]);
  const footerScale = useTransform(progress, [0.45, 0.72], [0.95, 1]);
  const footerOpacity = useTransform(progress, [0.45, 0.72], [0, 1]);

  return (
    <div className="w-full space-y-6 text-center">
      <motion.div
        style={{
          y: shouldReduceMotion ? 0 : cardY,
          opacity: shouldReduceMotion ? 1 : cardOpacity,
        }}
        className="mx-auto w-full max-w-[340px] rounded-[28px] bg-[#0B0C11]/95 border border-white/[0.1] p-4 text-left shadow-2xl relative overflow-hidden"
      >
        <div className="space-y-3">
          {/* Header Row */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span
                className="w-7 h-7 rounded-xl flex items-center justify-center border border-white/10"
                style={{ backgroundColor: 'rgba(244, 160, 193, 0.14)', color: THEME.partnerA }}
              >
                <Heart className="w-3.5 h-3.5" strokeWidth={2} />
              </span>
              <div>
                <p className="text-xs font-semibold text-white">Rooftop Dinner</p>
                <p className="text-[10px] text-zinc-400 flex items-center gap-1">
                  <Calendar className="w-2.5 h-2.5" />
                  <span>Sat · 7:30 PM</span>
                </p>
              </div>
            </div>
            <span className="px-2 py-0.5 rounded-full bg-white/[0.06] border border-white/10 text-[10px] font-mono text-zinc-200">
              In 2d
            </span>
          </div>

          {/* Mystery & Venue Strip */}
          <div className="rounded-2xl bg-[#12131A] border border-white/[0.08] p-3 space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-zinc-300 flex items-center gap-1.5">
                <MapPin className="w-3 h-3 text-zinc-400" />
                <span>Agashiye Terrace</span>
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.06] text-[10px] text-zinc-300">
                <EyeOff className="w-2.5 h-2.5" />
                <span>Surprise On</span>
              </span>
            </div>

            <div className="space-y-1.5 pt-1 border-t border-white/[0.06]">
              <div className="flex items-center gap-2 text-[11px] text-zinc-200">
                <span
                  className="w-4 h-4 rounded-[5px] flex items-center justify-center text-zinc-950"
                  style={{ backgroundColor: THEME.partnerA }}
                >
                  <Check className="w-2.5 h-2.5" strokeWidth={3} />
                </span>
                <span className="line-through text-zinc-500">Reserve corner table</span>
              </div>
              <motion.div
                style={{ opacity: shouldReduceMotion ? 1 : check2Opacity }}
                className="flex items-center gap-2 text-[11px] text-zinc-200"
              >
                <span
                  className="w-4 h-4 rounded-[5px] flex items-center justify-center text-zinc-950"
                  style={{ backgroundColor: THEME.partnerB }}
                >
                  <Check className="w-2.5 h-2.5" strokeWidth={3} />
                </span>
                <span>Outfit paired from Fits</span>
              </motion.div>
            </div>
          </div>

          {/* Private Drive Memory Sync Row */}
          <motion.div
            style={{
              scale: shouldReduceMotion ? 1 : footerScale,
              opacity: shouldReduceMotion ? 1 : footerOpacity,
            }}
            className="rounded-xl bg-white/[0.04] border border-white/[0.07] px-3 py-2 flex items-center justify-between"
          >
            <div className="flex items-center gap-2">
              <Cloud className="w-3.5 h-3.5 text-zinc-300" />
              <span className="text-[11px] font-medium text-white/90">
                Shared Drive Memories
              </span>
            </div>
            <span className="text-[10px] font-mono text-white/50">2d · 1d · 2h Alerts</span>
          </motion.div>
        </div>
      </motion.div>

      <div className="space-y-2 px-4 max-w-[310px] mx-auto">
        <h3 className="text-xl sm:text-2xl font-light tracking-tight text-[#F5F5F7]">
          Shared Dates
        </h3>
        <p className="text-[14px] leading-relaxed text-[rgba(245,245,247,0.6)]">
          Plan upcoming dates, keep surprises hidden, and store shared memories in your own Drive.
        </p>

        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/[0.04] border border-white/[0.08] text-[11px] font-mono text-white/70">
          <span className="w-1.5 h-1.5 rounded-full bg-white" />
          <span>Surprise Mode · Shared Memories</span>
        </div>
      </div>
    </div>
  );
};
