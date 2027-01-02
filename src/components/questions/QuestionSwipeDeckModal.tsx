import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, animate, motion, useMotionValue, useTransform, type MotionValue } from 'motion/react';
import {
  Camera,
  Check,
  ImagePlus,
  Loader2,
  Lock,
  MessageCircle,
  RotateCcw,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import { INTIMACY_LEVEL_META, QUESTION_COLLECTIONS, QUESTION_SUBCATEGORIES } from '../../../shared/questions';
import { ApiError, api } from '../../services/apiClient';
import { useBackLayer } from '../../design/backStack';
import { useReduced, useScrollLock } from '../../design/hooks';
import { backdrop } from '../../design/motion';
import type { QuestionCatalogItem, QuestionSessionDoc, QuestionType } from '../../types';
import { UserAvatar } from '../UserAvatar';
import { Button, useToast } from '../ui';
import { QuestionPhotoImg } from './QuestionPhotoImg';
import { getQuestionCardTheme } from './questionTheme';

export interface DeckCardItem {
  key: string;
  kind: 'session' | 'catalog';
  session?: QuestionSessionDoc;
  catalog?: QuestionCatalogItem;
  prompt: string;
  questionType: QuestionType;
  collectionSlug: string;
  collectionTitle: string;
  subcategoryTitle: string;
  intimacyLabel: string | null;
  sourceBadge: string;
}

interface PendingPhoto {
  driveFileId: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
  width: number | null;
  height: number | null;
  thumbnailData: string | null;
  previewUrl: string;
}

interface Props {
  open: boolean;
  title?: string;
  mode?: 'challenge' | 'explore';
  dailyQuota?: { used: number; limit: number; remaining: number };
  cards: DeckCardItem[];
  initialKey?: string | null;
  selfUserId: string;
  selfName: string;
  selfPhotoUrl?: string | null;
  partnerUserId: string | null;
  partnerName: string | null;
  partnerPhotoUrl?: string | null;
  driveConnected: boolean;
  onClose: () => void;
  onIgnoreCard: (cardKey: string) => void;
  onUndoIgnore: (cardKey: string) => void;
  onSessionUpdated: (session: QuestionSessionDoc) => void;
  onOpenChatThread: (threadId: string) => void;
  onOpenSettings: () => void;
}

const HYST_PX = 5;
const SWIPE_OFFSET_PX = 64;
const SWIPE_VELOCITY_PX_S = 260;

interface StackCardProps {
  card: DeckCardItem;
  stackPos: number; // 0 = front, 1 = second, 2 = third
  isFront: boolean;
  canDrag: boolean;
  reduced: boolean;
  selfName: string;
  hydratedSession: QuestionSessionDoc | null;
  loadingCardSession: boolean;
  dragProgress: MotionValue<number>;
  onDismiss: (dir: -1 | 1) => void;
}

interface ActiveDrag {
  id: number;
  x0: number;
  y0: number;
  locked: 'x' | 'y' | null;
  samples: Array<[number, number]>;
}

const SwipeStackCard: React.FC<StackCardProps> = ({
  card,
  stackPos,
  isFront,
  canDrag,
  reduced,
  selfName,
  hydratedSession,
  loadingCardSession,
  dragProgress,
  onDismiss,
}) => {
  const theme = getQuestionCardTheme(card.collectionSlug, card.intimacyLabel);
  const x = useMotionValue(0);
  const cardTransform = useTransform(
    x,
    (v) => `translate3d(${v}px, 0, 0) rotate(${Math.max(-12, Math.min(12, (v / 220) * 8.5))}deg)`
  );
  const cardFade = useTransform(x, [-420, -240, 0, 240, 420], [0.15, 0.92, 1, 0.92, 0.15]);
  const skipOpacity = useTransform(x, [-95, -22, 22, 95], [1, 0, 0, 1]);

  // Smooth real-time forward promotion for the card directly behind the front card
  const behindScale = useTransform(dragProgress, [0, 150], [0.94, 1]);
  const behindY = useTransform(dragProgress, [0, 150], [14, 0]);
  const behindOpacity = useTransform(dragProgress, [0, 150], [0.88, 1]);

  const dragRef = useRef<HTMLDivElement>(null);
  const dismissingRef = useRef(false);
  const lastTouchAtRef = useRef(0);
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  const partnerAnswer = isFront ? hydratedSession?.partnerAnswer ?? null : null;
  const myAnswer = isFront ? hydratedSession?.myAnswer ?? null : null;
  const hasAnswers = Boolean(partnerAnswer || myAnswer);

  useEffect(() => {
    if (!isFront) {
      x.set(0);
      dismissingRef.current = false;
    }
  }, [isFront, x]);

  const flyOutAndDismiss = async (dir: -1 | 1) => {
    if (dismissingRef.current) return;
    dismissingRef.current = true;
    try {
      await Promise.all([
        animate(x, dir * 460, {
          duration: reduced ? 0.08 : 0.21,
          ease: [0.22, 1, 0.36, 1],
        }),
        animate(dragProgress, 150, {
          duration: reduced ? 0.08 : 0.18,
          ease: [0.22, 1, 0.36, 1],
        }),
      ]);
    } finally {
      onDismissRef.current(dir);
    }
  };

  const snapHome = () => {
    animate(x, 0, { type: 'spring', stiffness: 460, damping: 32 });
    animate(dragProgress, 0, { type: 'spring', stiffness: 460, damping: 32 });
  };

  // Native non-passive touch listeners + desktop mouse listeners so Android/iOS PWAs NEVER hijack card swipes
  useEffect(() => {
    const el = dragRef.current;
    if (!el || !isFront || !canDrag) return;

    let touchDrag: ActiveDrag | null = null;
    let mouseDrag: ActiveDrag | null = null;

    const isInteractiveTarget = (target: EventTarget | null) =>
      target instanceof HTMLElement &&
      Boolean(target.closest('button, a, input, textarea, [data-no-swipe]'));

    const updateMove = (grip: ActiveDrag, clientX: number, clientY: number) => {
      const dx = clientX - grip.x0;
      const dy = clientY - grip.y0;
      if (grip.locked === null) {
        if (Math.abs(dx) < HYST_PX && Math.abs(dy) < HYST_PX) return false;
        if (!hasAnswers || Math.abs(dx) >= Math.abs(dy) * 0.75) {
          grip.locked = 'x';
        } else {
          grip.locked = 'y';
          return false;
        }
      }
      if (grip.locked !== 'x') return false;
      const clampedDx = dx - Math.sign(dx) * HYST_PX;
      x.set(clampedDx);
      dragProgress.set(Math.min(150, Math.abs(clampedDx)));
      const now = performance.now();
      grip.samples.push([now, clampedDx]);
      if (grip.samples.length > 5) grip.samples.shift();
      return true;
    };

    const finishDrag = (grip: ActiveDrag, cancelled: boolean) => {
      if (grip.locked !== 'x') return;
      const offset = x.get();
      if (cancelled) {
        if (Math.abs(offset) >= 75) {
          void flyOutAndDismiss(offset > 0 ? 1 : -1);
        } else {
          snapHome();
        }
        return;
      }
      let vx = 0;
      if (grip.samples.length >= 2) {
        const first = grip.samples[0];
        const last = grip.samples[grip.samples.length - 1];
        const dt = Math.max(16, last[0] - first[0]);
        vx = ((last[1] - first[1]) / dt) * 1000;
      }
      const shouldDismiss =
        Math.abs(offset) >= SWIPE_OFFSET_PX ||
        (Math.abs(offset) >= 20 && Math.abs(vx) >= SWIPE_VELOCITY_PX_S);
      if (shouldDismiss) {
        const dir: -1 | 1 = offset !== 0 ? (offset > 0 ? 1 : -1) : vx >= 0 ? 1 : -1;
        void flyOutAndDismiss(dir);
      } else {
        snapHome();
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      if (dismissingRef.current || e.touches.length !== 1) return;
      if (isInteractiveTarget(e.target)) return;
      lastTouchAtRef.current = performance.now();
      x.stop();
      const t = e.touches[0];
      touchDrag = {
        id: t.identifier,
        x0: t.clientX,
        y0: t.clientY,
        locked: null,
        samples: [[performance.now(), 0]],
      };
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!touchDrag || dismissingRef.current) return;
      const t = Array.from(e.touches).find((item) => item.identifier === touchDrag!.id);
      if (!t) return;
      const movedX = updateMove(touchDrag, t.clientX, t.clientY);
      if (movedX && e.cancelable) {
        e.preventDefault();
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (!touchDrag) return;
      const ended = Array.from(e.changedTouches).some((item) => item.identifier === touchDrag!.id);
      if (!ended) return;
      const grip = touchDrag;
      touchDrag = null;
      finishDrag(grip, e.type === 'touchcancel');
    };

    const onMouseMove = (e: MouseEvent) => {
      if (!mouseDrag || dismissingRef.current) return;
      updateMove(mouseDrag, e.clientX, e.clientY);
    };

    const onMouseUp = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      if (!mouseDrag) return;
      const grip = mouseDrag;
      mouseDrag = null;
      finishDrag(grip, false);
    };

    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0 || dismissingRef.current) return;
      if (performance.now() - lastTouchAtRef.current < 700) return;
      if (isInteractiveTarget(e.target)) return;
      x.stop();
      mouseDrag = {
        id: 0,
        x0: e.clientX,
        y0: e.clientY,
        locked: null,
        samples: [[performance.now(), 0]],
      };
      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });
    el.addEventListener('mousedown', onMouseDown);

    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
      el.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [isFront, canDrag, hasAnswers, x, dragProgress]);

  const staticScale = stackPos === 0 ? 1 : stackPos === 1 ? 0.94 : 0.88;
  const staticY = stackPos === 0 ? 0 : stackPos === 1 ? 14 : 26;

  return (
    <motion.div
      initial={reduced ? { opacity: 0 } : { scale: staticScale, y: staticY + 12, opacity: 0 }}
      animate={
        isFront
          ? { scale: 1, y: 0, opacity: 1 }
          : stackPos === 1
            ? undefined
            : { scale: 0.88, y: 26, opacity: 0.68 }
      }
      transition={{ type: 'spring', stiffness: 360, damping: 30 }}
      style={{
        zIndex: 10 - stackPos,
        ...(stackPos === 1
          ? {
              scale: behindScale,
              y: behindY,
              opacity: behindOpacity,
            }
          : {}),
      }}
      className={`absolute inset-0 ${isFront ? '' : 'pointer-events-none'}`}
    >
      <motion.div
        ref={dragRef}
        style={{
          backgroundColor: theme.cardHex,
          color: theme.inkHex,
          touchAction: hasAnswers ? 'pan-y' : 'none',
          ...(isFront ? { transform: cardTransform, opacity: cardFade } : {}),
        }}
        className={`chat-no-select relative w-full h-full rounded-[28px] shadow-2xl shadow-black/75 border border-black/10 overflow-hidden flex flex-col justify-between p-6 sm:p-7 select-none ${
          isFront ? 'cursor-grab active:cursor-grabbing' : ''
        }`}
      >
        {/* Subtle scrim on stacked background cards so foreground pastel pops cleanly */}
        {stackPos > 0 && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-black/25 z-20"
          />
        )}

        {/* Subtle Candle top-edge matte highlight */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-white/25 to-transparent"
        />

        {/* Live SKIP stamp while swiping left or right */}
        {isFront && (
          <motion.div
            style={{ opacity: skipOpacity }}
            className="pointer-events-none absolute top-5 right-5 z-30 px-3 py-1 rounded-full bg-zinc-950/90 border border-white/15 text-[11px] font-bold tracking-wider uppercase text-white shadow-md"
          >
            Skip
          </motion.div>
        )}

        {/* Main Prompt & Reveal Area */}
        <div
          className={`relative z-10 flex-1 min-h-0 space-y-4 ${
            hasAnswers
              ? 'overflow-y-auto overscroll-contain touch-pan-y no-scrollbar'
              : 'overflow-hidden touch-none'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="px-2.5 py-0.5 rounded-full bg-black/10 border border-black/10 text-[11px] font-semibold text-zinc-950">
              {card.collectionTitle}
            </span>
            {card.intimacyLabel && (
              <span className="px-2.5 py-0.5 rounded-full bg-zinc-950 text-[11px] font-semibold text-white">
                {card.intimacyLabel}
              </span>
            )}
          </div>

          <h2 className="text-[23px] sm:text-[26px] font-bold leading-[1.22] tracking-[-0.02em] text-zinc-950 font-[family-name:var(--font-display)] text-pretty">
            {card.prompt}
          </h2>

          {isFront && loadingCardSession && (
            <div className="flex items-center gap-2 text-xs text-zinc-900/75 font-medium">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Syncing…</span>
            </div>
          )}

          {partnerAnswer && (
            <div className="rounded-2xl bg-zinc-950/90 border border-black/20 p-3.5 space-y-2 shadow-sm">
              <span className="text-[11px] font-semibold text-accent-300 block">
                {partnerAnswer.userName} answered ❤️
              </span>
              {partnerAnswer.selectedPartnerName && (
                <p className="text-sm font-semibold text-white">Picked {partnerAnswer.selectedPartnerName}</p>
              )}
              {partnerAnswer.hasPhoto && (
                <QuestionPhotoImg
                  answerId={partnerAnswer.id}
                  thumbnailUrl={partnerAnswer.thumbnailUrl}
                  className="w-full max-h-36 object-cover rounded-xl"
                />
              )}
              {partnerAnswer.answerText && (
                <p className="text-sm text-zinc-100 leading-snug whitespace-pre-wrap">
                  {partnerAnswer.answerText}
                </p>
              )}
            </div>
          )}

          {myAnswer && (
            <div className="rounded-2xl bg-zinc-950/75 border border-black/15 p-3 space-y-1.5">
              <span className="text-[11px] font-semibold text-zinc-300 block">{selfName} (You)</span>
              {myAnswer.selectedPartnerName && (
                <p className="text-sm font-semibold text-white">Picked {myAnswer.selectedPartnerName}</p>
              )}
              {myAnswer.hasPhoto && (
                <QuestionPhotoImg
                  answerId={myAnswer.id}
                  thumbnailUrl={myAnswer.thumbnailUrl}
                  className="w-full max-h-32 object-cover rounded-xl"
                />
              )}
              {myAnswer.answerText && (
                <p className="text-sm text-zinc-100 whitespace-pre-wrap">{myAnswer.answerText}</p>
              )}
            </div>
          )}
        </div>

        {/* Bottom Subcategory Footer */}
        <div className="relative z-10 flex items-center justify-between gap-2 pt-3 border-t border-black/10">
          <span className="text-xs font-semibold text-zinc-900/75">{card.subcategoryTitle}</span>
          <span className="text-[11px] font-medium text-zinc-900/60">{card.sourceBadge}</span>
        </div>
      </motion.div>
    </motion.div>
  );
};

export const QuestionSwipeDeckModal: React.FC<Props> = ({
  open,
  title = 'Daily Challenge',
  mode = 'challenge',
  dailyQuota,
  cards,
  initialKey = null,
  selfUserId,
  selfName,
  selfPhotoUrl = null,
  partnerUserId,
  partnerName,
  partnerPhotoUrl = null,
  driveConnected,
  onClose,
  onIgnoreCard,
  onUndoIgnore,
  onSessionUpdated,
  onOpenChatThread,
  onOpenSettings,
}) => {
  const toast = useToast();
  const reduced = useReduced();
  useScrollLock(open);
  useBackLayer(open, onClose, true);

  const [deck, setDeck] = useState<DeckCardItem[]>([]);
  const [idx, setIdx] = useState(0);
  const [skippedStack, setSkippedStack] = useState<Array<{ card: DeckCardItem; index: number }>>([]);
  const dragProgress = useMotionValue(0);

  const [inputFocused, setInputFocused] = useState(false);
  const [hydratedSession, setHydratedSession] = useState<QuestionSessionDoc | null>(null);
  const [loadingCardSession, setLoadingCardSession] = useState(false);
  const [answerText, setAnswerText] = useState('');
  const [selectedPartnerId, setSelectedPartnerId] = useState<string | null>(null);
  const [uploadedPhoto, setUploadedPhoto] = useState<PendingPhoto | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const galleryRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      dragProgress.set(0);
      setInputFocused(false);
      setHydratedSession(null);
      setAnswerText('');
      setSelectedPartnerId(null);
      setUploadProgress(null);
      setUploadError(null);
      if (uploadedPhoto?.previewUrl) URL.revokeObjectURL(uploadedPhoto.previewUrl);
      setUploadedPhoto(null);
      return;
    }
    dragProgress.set(0);
    setDeck(cards);
    const startIdx = initialKey ? Math.max(0, cards.findIndex((c) => c.key === initialKey)) : 0;
    setIdx(startIdx);
    setSkippedStack([]);
    setInputFocused(false);
  }, [open, initialKey]);

  const currentCard = deck[idx] ?? null;

  useEffect(() => {
    if (!open || !currentCard) {
      setHydratedSession(null);
      return;
    }
    setInputFocused(false);
    setUploadError(null);
    setUploadProgress(null);
    if (uploadedPhoto?.previewUrl) URL.revokeObjectURL(uploadedPhoto.previewUrl);
    setUploadedPhoto(null);

    if (currentCard.kind === 'session' && currentCard.session) {
      const s = currentCard.session;
      setHydratedSession(s);
      setAnswerText(s.myAnswer?.answerText || '');
      setSelectedPartnerId(s.myAnswer?.selectedPartnerId ?? null);

      let cancelled = false;
      setLoadingCardSession(true);
      api.questions
        .getSession(s.id)
        .then((res) => {
          if (cancelled) return;
          setHydratedSession(res.session);
          setAnswerText(res.session.myAnswer?.answerText || '');
          setSelectedPartnerId(res.session.myAnswer?.selectedPartnerId ?? null);
        })
        .catch(() => {
          /* keep preview */
        })
        .finally(() => {
          if (!cancelled) setLoadingCardSession(false);
        });
      return () => {
        cancelled = true;
      };
    }

    setHydratedSession(null);
    setAnswerText('');
    setSelectedPartnerId(null);
    setLoadingCardSession(false);
  }, [open, currentCard?.key]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useLayoutEffect(() => {
    dragProgress.set(0);
  }, [idx, dragProgress]);

  const performDismiss = (_direction: -1 | 1) => {
    if (!currentCard || submitting) return;
    setSkippedStack((prev) => [...prev, { card: currentCard, index: idx }]);
    onIgnoreCard(currentCard.key);
    setIdx((i) => i + 1);
  };

  const handleUndo = () => {
    const last = skippedStack.at(-1);
    if (!last) return;
    dragProgress.set(0);
    setSkippedStack((prev) => prev.slice(0, -1));
    onUndoIgnore(last.card.key);
    setIdx(last.index);
  };

  const ensureSessionForCurrent = async (): Promise<QuestionSessionDoc> => {
    if (hydratedSession) return hydratedSession;
    if (currentCard?.session) return currentCard.session;
    if (currentCard?.catalog) {
      const res =
        mode === 'challenge'
          ? await api.questions.startChallenge(currentCard.catalog.id)
          : await api.questions.startExplore(currentCard.catalog.id);
      setHydratedSession(res.session);
      setDeck((prev) =>
        prev.map((c, i) => (i === idx ? { ...c, kind: 'session', session: res.session } : c))
      );
      onSessionUpdated(res.session);
      return res.session;
    }
    throw new Error('Question is unavailable.');
  };

  const handlePhotoFile = async (file: File | undefined | null) => {
    if (!file || !currentCard) return;
    if (!driveConnected) {
      setUploadError('Connect shared Google Drive in Settings first.');
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setUploadError(null);
    setUploadProgress(5);
    const localPreview = URL.createObjectURL(file);

    try {
      const sess = await ensureSessionForCurrent();
      const uploaded = await api.questions.uploadPhoto(
        file,
        sess.id,
        (pct) => setUploadProgress(pct),
        controller.signal
      );
      if (uploadedPhoto?.previewUrl) URL.revokeObjectURL(uploadedPhoto.previewUrl);
      setUploadedPhoto({ ...uploaded, previewUrl: localPreview });
      setUploadProgress(null);
    } catch (err) {
      URL.revokeObjectURL(localPreview);
      setUploadProgress(null);
      if (err instanceof ApiError && err.code === 'drive_not_connected') {
        setUploadError('Connect shared Google Drive in Settings first.');
      } else {
        setUploadError(err instanceof Error ? err.message : 'Photo upload failed.');
      }
    }
  };

  const submitAnswerPayload = async (overridePartnerPick?: string) => {
    if (!currentCard || submitting) return;

    const qType = currentCard.questionType;
    const trimmed = answerText.trim();
    const partnerPick = overridePartnerPick ?? selectedPartnerId;

    if (qType === 'text' && !trimmed) {
      toast('Write an answer first.', 'error');
      return;
    }
    if (qType === 'wml' && !partnerPick) {
      toast('Tap one of your photos to pick!', 'error');
      return;
    }
    if (qType === 'photo' && !uploadedPhoto && !hydratedSession?.myAnswer?.hasPhoto) {
      toast('Add or capture a photo first.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const sess = await ensureSessionForCurrent();
      const payload = {
        answerText: trimmed,
        selectedPartnerId: qType === 'wml' ? partnerPick : null,
        ...(uploadedPhoto
          ? {
              driveFileId: uploadedPhoto.driveFileId,
              fileName: uploadedPhoto.fileName,
              mimeType: uploadedPhoto.mimeType,
              byteSize: uploadedPhoto.byteSize,
              width: uploadedPhoto.width,
              height: uploadedPhoto.height,
              thumbnailData: uploadedPhoto.thumbnailData,
            }
          : {}),
      };
      const isEdit = Boolean(sess.myAnswer && sess.status === 'partial');
      const res = isEdit
        ? await api.questions.editAnswer(sess.id, payload)
        : await api.questions.submitAnswer(sess.id, payload);

      setHydratedSession(res.session);
      setDeck((prev) =>
        prev.map((c, i) => (i === idx ? { ...c, kind: 'session', session: res.session } : c))
      );
      setInputFocused(false);
      if (uploadedPhoto?.previewUrl) URL.revokeObjectURL(uploadedPhoto.previewUrl);
      setUploadedPhoto(null);
      onSessionUpdated(res.session);
      toast(
        res.session.status === 'completed'
          ? 'Unlocked! Both answers saved to Chat.'
          : isEdit
            ? 'Updated!'
            : 'Sent! Your partner has been notified.',
        'success'
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save answer.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const myAnswer = hydratedSession?.myAnswer ?? null;
  const isCompleted = hydratedSession?.status === 'completed';
  const visibleStack = deck.slice(idx, idx + 3);
  const stackRenderOrder = visibleStack
    .map((card, i) => ({ card, stackPos: i }))
    .reverse();

  const frontTheme = currentCard
    ? getQuestionCardTheme(currentCard.collectionSlug, currentCard.intimacyLabel)
    : null;

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          key="question-swipe-deck-modal"
          className="fixed inset-0 z-[72] flex flex-col backdrop-blur-md overflow-hidden transition-colors duration-300"
          style={{
            backgroundColor: frontTheme?.stageHex ?? '#050508',
            paddingTop: 'env(safe-area-inset-top, 0px)',
            paddingBottom: 'env(safe-area-inset-bottom, 0px)',
          }}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={backdrop}
          role="dialog"
          aria-modal="true"
          aria-label={title}
        >
          {/* Header Bar */}
          <div className="shrink-0 h-14 px-4 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close cards"
              className="w-10 h-10 -ml-1 rounded-full flex items-center justify-center text-zinc-200 hover:bg-white/10 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="text-center min-w-0">
              <p className="text-xs font-semibold text-white truncate">{title}</p>
              {mode === 'challenge' && dailyQuota ? (
                <p className="text-[11px] text-accent-300 font-medium">
                  {dailyQuota.used} / {dailyQuota.limit} answered today
                </p>
              ) : (
                <p className="text-[11px] text-zinc-400">
                  {currentCard ? `${idx + 1} of ${deck.length}` : 'Complete'}
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={handleUndo}
              disabled={skippedStack.length === 0}
              aria-label="Undo last skip"
              title="Bring back skipped card"
              className="w-10 h-10 -mr-1 rounded-full flex items-center justify-center text-zinc-200 hover:bg-white/10 disabled:opacity-30 transition-colors cursor-pointer disabled:cursor-default"
            >
              <RotateCcw className="w-5 h-5" />
            </button>
          </div>

          {/* Center Fixed-Height Layered Card Stack (Candle style with DuoSync pastels) */}
          <div className="flex-1 min-h-0 flex flex-col items-center justify-center px-5 py-2">
            {!currentCard ? (
              <div className="w-full max-w-[356px] rounded-[28px] bg-[#0D0D14] border border-white/[0.1] p-8 text-center space-y-4">
                <Sparkles className="w-8 h-8 text-accent-400 mx-auto" />
                <div className="space-y-1.5">
                  <h3 className="text-xl font-bold text-white font-[family-name:var(--font-display)]">
                    You’re caught up
                  </h3>
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    Swipe-skipped prompts can be brought back with Undo, or browse another deck.
                  </p>
                </div>
                <div className="flex items-center justify-center gap-2 pt-2">
                  {skippedStack.length > 0 && (
                    <Button variant="secondary" size="sm" onClick={handleUndo}>
                      Undo Skip
                    </Button>
                  )}
                  <Button variant="primary" size="sm" onClick={onClose}>
                    Done
                  </Button>
                </div>
              </div>
            ) : (
              <div className="relative w-full max-w-[356px] h-[390px] sm:h-[425px]">
                {stackRenderOrder.map(({ card, stackPos }) => (
                  <SwipeStackCard
                    key={card.key}
                    card={card}
                    stackPos={stackPos}
                    isFront={stackPos === 0}
                    canDrag={stackPos === 0 && !inputFocused && !submitting}
                    reduced={reduced}
                    selfName={selfName}
                    hydratedSession={hydratedSession}
                    loadingCardSession={loadingCardSession}
                    dragProgress={dragProgress}
                    onDismiss={performDismiss}
                  />
                ))}
              </div>
            )}
          </div>

          {/* Bottom Composer Area below the Card */}
          {currentCard && (
            <div className="shrink-0 w-full max-w-[380px] mx-auto px-5 pb-6 pt-3">
              {isCompleted ? (
                <div className="flex items-center justify-between gap-3 rounded-2xl bg-[#0D0D14] border border-white/[0.1] px-4 py-3">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-300">
                    <Lock className="w-3.5 h-3.5" /> Unlocked
                  </span>
                  <div className="flex items-center gap-2">
                    {hydratedSession?.chatThreadId && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenChatThread(hydratedSession.chatThreadId!);
                        }}
                        className="px-3.5 py-1.5 rounded-full bg-white text-zinc-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        Open Chat
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => performDismiss(1)}
                      className="px-3.5 py-1.5 rounded-full bg-white/10 text-white text-xs font-semibold cursor-pointer"
                    >
                      Next
                    </button>
                  </div>
                </div>
              ) : currentCard.questionType === 'wml' ? (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-around py-1">
                    {[
                      { id: selfUserId, name: selfName, photo: selfPhotoUrl },
                      ...(partnerUserId
                        ? [{ id: partnerUserId, name: partnerName || 'Partner', photo: partnerPhotoUrl }]
                        : []),
                    ].map((p) => {
                      const picked = (selectedPartnerId ?? myAnswer?.selectedPartnerId) === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          disabled={submitting}
                          onClick={() => {
                            setSelectedPartnerId(p.id);
                            void submitAnswerPayload(p.id);
                          }}
                          className="flex flex-col items-center gap-1.5 cursor-pointer disabled:opacity-60"
                        >
                          <span
                            className={`relative rounded-full p-1 transition-all ${
                              picked
                                ? 'ring-2 ring-accent-400 bg-accent-500/20 scale-105'
                                : 'ring-1 ring-white/20 hover:ring-white/60 hover:scale-105'
                            }`}
                          >
                            <UserAvatar name={p.name} photoUrl={p.photo} size="lg" />
                            {picked && (
                              <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 rounded-full bg-white text-zinc-950 flex items-center justify-center shadow">
                                <Check className="w-3 h-3 stroke-[3]" />
                              </span>
                            )}
                          </span>
                          <span className="text-xs font-medium text-zinc-200">{p.name}</span>
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-center text-[11px] text-zinc-500">
                    Tap a face to pick · Swipe card to skip
                  </p>
                </div>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void submitAnswerPayload();
                  }}
                  className="space-y-2.5"
                >
                  <input
                    ref={galleryRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/gif"
                    className="hidden"
                    onChange={(e) => {
                      void handlePhotoFile(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                  <input
                    ref={cameraRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => {
                      void handlePhotoFile(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />

                  {uploadProgress !== null && (
                    <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                      <div className="h-full bg-accent-400 transition-all" style={{ width: `${uploadProgress}%` }} />
                    </div>
                  )}

                  {uploadError && (
                    <div className="text-xs text-rose-300 flex items-center justify-between gap-2 bg-[#0D0D14] border border-rose-500/25 rounded-xl px-3 py-2">
                      <span>{uploadError}</span>
                      {!driveConnected && (
                        <button type="button" onClick={onOpenSettings} className="underline text-white cursor-pointer">
                          Settings
                        </button>
                      )}
                    </div>
                  )}

                  {uploadedPhoto && (
                    <div className="relative inline-block">
                      <img
                        src={uploadedPhoto.previewUrl}
                        alt="Attached photo"
                        className="h-16 w-16 rounded-xl object-cover border border-white/20"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          URL.revokeObjectURL(uploadedPhoto.previewUrl);
                          setUploadedPhoto(null);
                        }}
                        className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-black text-white flex items-center justify-center border border-white/20 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  )}

                  <div className="flex items-center gap-2 rounded-2xl bg-[#0D0D14] border border-white/[0.11] px-3 py-1.5 focus-within:border-accent-400/50">
                    <input
                      type="text"
                      value={answerText}
                      onFocus={() => setInputFocused(true)}
                      onBlur={() => setInputFocused(false)}
                      onChange={(e) => setAnswerText(e.target.value)}
                      maxLength={currentCard.questionType === 'text' ? 2000 : 500}
                      placeholder={
                        currentCard.questionType === 'photo'
                          ? uploadedPhoto
                            ? 'Add caption (optional)…'
                            : 'Tap camera or gallery…'
                          : myAnswer
                            ? 'Edit your answer…'
                            : 'Write answer…'
                      }
                      className="flex-1 bg-transparent py-2 text-sm text-white placeholder:text-zinc-500 focus:outline-none min-w-0"
                    />
                    <button
                      type="button"
                      onClick={() => galleryRef.current?.click()}
                      aria-label="Choose photo from gallery"
                      className="w-8 h-8 rounded-xl flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer shrink-0"
                    >
                      <ImagePlus className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => cameraRef.current?.click()}
                      aria-label="Take photo"
                      className="w-8 h-8 rounded-xl flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer shrink-0"
                    >
                      <Camera className="w-4 h-4" />
                    </button>
                    <button
                      type="submit"
                      disabled={
                        submitting ||
                        uploadProgress !== null ||
                        (currentCard.questionType === 'photo' && !uploadedPhoto && !myAnswer?.hasPhoto) ||
                        (currentCard.questionType === 'text' && !answerText.trim())
                      }
                      aria-label="Send answer"
                      className="w-9 h-9 rounded-xl bg-white text-zinc-950 flex items-center justify-center disabled:opacity-35 cursor-pointer shrink-0"
                    >
                      {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};

export function buildDeckCards(
  pendingFromPartner: QuestionSessionDoc[],
  activeTodaySessions: QuestionSessionDoc[],
  exploreActive: QuestionSessionDoc[],
  extraCatalog: QuestionCatalogItem[],
  ignoredKeys: Set<string>,
  opts?: { sourceBadgeFallback?: string; maxCards?: number }
): DeckCardItem[] {
  const seenSessionIds = new Set<string>();
  const seenQuestionIds = new Set<string>();
  const items: DeckCardItem[] = [];
  const cap = opts?.maxCards ?? 24;
  const fallbackBadge = opts?.sourceBadgeFallback ?? 'Daily Challenge';

  const pushSession = (s: QuestionSessionDoc, sourceBadge: string) => {
    if (seenSessionIds.has(s.id) || s.status === 'completed' || s.status === 'expired') return;
    const key = `session:${s.id}`;
    if (ignoredKeys.has(key)) return;
    seenSessionIds.add(s.id);
    seenQuestionIds.add(s.questionId);
    items.push({
      key,
      kind: 'session',
      session: s,
      prompt: s.prompt,
      questionType: s.questionType,
      collectionSlug: s.collectionSlug,
      collectionTitle: s.collectionTitle,
      subcategoryTitle: s.subcategoryTitle,
      intimacyLabel: s.intimacyLevel ? INTIMACY_LEVEL_META[s.intimacyLevel]?.label ?? null : null,
      sourceBadge,
    });
  };

  pendingFromPartner.forEach((s) => pushSession(s, 'Waiting on You'));
  activeTodaySessions.forEach((s) => pushSession(s, 'Daily Challenge'));
  exploreActive.forEach((s) => pushSession(s, s.source === 'daily' ? 'Carryover' : 'Open'));

  for (const cat of extraCatalog) {
    if (seenQuestionIds.has(cat.id) || cat.activeSessionId) continue;
    const key = `catalog:${cat.id}`;
    if (ignoredKeys.has(key)) continue;
    seenQuestionIds.add(cat.id);
    const colTitle = QUESTION_COLLECTIONS.find((c) => c.slug === cat.collectionSlug)?.title ?? 'Explore';
    const subTitle = QUESTION_SUBCATEGORIES.find((s) => s.slug === cat.subcategorySlug)?.title ?? 'Prompt';
    items.push({
      key,
      kind: 'catalog',
      catalog: cat,
      prompt: cat.prompt,
      questionType: cat.questionType,
      collectionSlug: cat.collectionSlug,
      collectionTitle: colTitle,
      subcategoryTitle: subTitle,
      intimacyLabel: cat.intimacyLevel ? INTIMACY_LEVEL_META[cat.intimacyLevel]?.label ?? null : null,
      sourceBadge: fallbackBadge,
    });
    if (items.length >= cap) break;
  }

  return items;
}
