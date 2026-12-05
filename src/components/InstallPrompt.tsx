import React, { useSyncExternalStore } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { X } from 'lucide-react';
import { pwaInstall } from '../services/pwaInstall';

/** Floating Chrome-style PWA install popup shown near the top when opening DuoSync in a browser. */
export const InstallPrompt: React.FC = () => {
  const snap = useSyncExternalStore(pwaInstall.subscribe, pwaInstall.getSnapshot, pwaInstall.getSnapshot);
  const shouldReduceMotion = useReducedMotion();

  return (
    <AnimatePresence>
      {snap.canInstall && (
        <div className="pointer-events-none fixed inset-x-0 top-[max(0.75rem,env(safe-area-inset-top,0px))] z-[45] flex justify-center px-3">
          <motion.section
            role="region"
            aria-label="Install DuoSync app"
            initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -14, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -14, scale: 0.98 }}
            transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
            className="pointer-events-auto w-full max-w-[390px] rounded-2xl bg-[#202124]/95 backdrop-blur-xl border border-white/[0.12] shadow-[0_14px_38px_rgba(0,0,0,0.65)] px-3.5 py-2.5 flex items-center gap-3 select-none"
          >
            <img
              src="/icon-192.png"
              alt="DuoSync"
              className="w-9 h-9 rounded-xl shrink-0 bg-black object-cover"
            />
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-semibold leading-tight text-white truncate">
                Install DuoSync
              </p>
              <p className="text-[11px] leading-tight text-zinc-400 truncate mt-0.5">
                {snap.hostLabel}
              </p>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => void pwaInstall.promptInstall()}
                disabled={snap.installing}
                className="min-h-[36px] px-3.5 rounded-full text-[13px] font-semibold text-white hover:bg-white/10 active:scale-95 transition-all cursor-pointer disabled:opacity-60"
              >
                {snap.installing ? 'Installing…' : 'Install'}
              </button>
              <button
                type="button"
                onClick={() => pwaInstall.dismiss()}
                aria-label="Dismiss install prompt"
                className="w-8 h-8 min-w-[32px] min-h-[32px] rounded-full flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10 active:scale-95 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </motion.section>
        </div>
      )}
    </AnimatePresence>
  );
};
