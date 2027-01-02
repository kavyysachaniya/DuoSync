import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useMotionValue, useTransform, type PanInfo } from 'motion/react';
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
import { backdrop, spring } from '../../design/motion';
import type { QuestionCatalogItem, QuestionSessionDoc, QuestionType } from '../../types';
import { UserAvatar } from '../UserAvatar';
import { Button, useToast } from '../ui';
import { QuestionPhotoImg } from './QuestionPhotoImg';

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

export interface CandlePalette {
  cardBg: string;
  stageBg: string;
  badgeText: string;
}

export function getCandlePalette(slug: string, intimacyLabel?: string | null): CandlePalette {
  if (slug === 'intimacy-desire') {
    if (intimacyLabel === 'Spicy') {
      return { cardBg: 'bg-[#7A182B]', stageBg: 'bg-[#17060A]', badgeText: 'Hot & Spicy' };
    }
    if (intimacyLabel === 'Deep Intimacy') {
      return { cardBg: 'bg-[#9E175E]', stageBg: 'bg-[#180511]', badgeText: 'Deep Intimacy' };
    }
    if (intimacyLabel === 'Romantic') {
      return { cardBg: 'bg-[#B81D66]', stageBg: 'bg-[#1A0611]', badgeText: 'Romantic' };
    }
    return { cardBg: 'bg-[#8E1572]', stageBg: 'bg-[#150513]', badgeText: 'Soft Intimacy' };
  }
  switch (slug) {
    case 'love-romance':
      return { cardBg: 'bg-[#DF247C]', stageBg: 'bg-[#1B0511]', badgeText: 'Love & Romance' };
    case 'deep-talks':
      return { cardBg: 'bg-[#117A54]', stageBg: 'bg-[#051811]', badgeText: 'Deep Talks' };
    case 'fun-playful':
      return { cardBg: 'bg-[#6F16A8]', stageBg: 'bg-[#12061D]', badgeText: 'Fun' };
    case 'our-memories':
      return { cardBg: 'bg-[#1E4B80]', stageBg: 'bg-[#07111E]', badgeText: 'Our Memories' };
    case 'future-together':
      return { cardBg: 'bg-[#E26A1B]', stageBg: 'bg-[#190B04]', badgeText: 'Future Together' };
    default:
      return { cardBg: 'bg-[#0F767E]', stageBg: 'bg-[#051518]', badgeText: 'Everyday Us' };
  }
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

const SWIPE_THRESHOLD = 90;
const VELOCITY_THRESHOLD = 480;

export const QuestionSwipeDeckModal: React.FC<Props> = ({
  open,
  title = 'Question Deck',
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
  const [exitDir, setExitDir] = useState<-1 | 1>(1);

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

  const dragX = useMotionValue(0);
  const rotate = useTransform(dragX, [-220, 0, 220], [-10, 0, 10]);
  const ignoreOpacity = useTransform(dragX, [-110, -35, 35, 110], [1, 0, 0, 1]);
  const backScale = useTransform(dragX, [-180, 0, 180], [1, 0.95, 1]);

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      setInputFocused(false);
      setHydratedSession(null);
      setAnswerText('');
      setSelectedPartnerId(null);
      setUploadProgress(null);
      setUploadError(null);
      if (uploadedPhoto?.previewUrl) URL.revokeObjectURL(uploadedPhoto.previewUrl);
      setUploadedPhoto(null);
      dragX.set(0);
      return;
    }
    setDeck(cards);
    const startIdx = initialKey ? Math.max(0, cards.findIndex((c) => c.key === initialKey)) : 0;
    setIdx(startIdx);
    setSkippedStack([]);
    setInputFocused(false);
    dragX.set(0);
  }, [open, initialKey]);

  const currentCard = deck[idx] ?? null;
  const nextCard = deck[idx + 1] ?? null;

  useEffect(() => {
    if (!open || !currentCard) {
      setHydratedSession(null);
      return;
    }
    dragX.set(0);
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

  const performIgnore = (direction: -1 | 1 = -1) => {
    if (!currentCard || submitting) return;
    setExitDir(direction);
    setSkippedStack((prev) => [...prev, { card: currentCard, index: idx }]);
    onIgnoreCard(currentCard.key);
    setIdx((i) => i + 1);
  };

  const handleDragEnd = (_e: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    if (inputFocused) return;
    const offset = info.offset.x;
    const velocity = info.velocity.x;
    if (Math.abs(offset) > SWIPE_THRESHOLD || Math.abs(velocity) > VELOCITY_THRESHOLD) {
      performIgnore(offset >= 0 ? 1 : -1);
    }
  };

  const handleUndo = () => {
    const last = skippedStack.at(-1);
    if (!last) return;
    setSkippedStack((prev) => prev.slice(0, -1));
    onUndoIgnore(last.card.key);
    setIdx(last.index);
  };

  const ensureSessionForCurrent = async (): Promise<QuestionSessionDoc> => {
    if (hydratedSession) return hydratedSession;
    if (currentCard?.session) return currentCard.session;
    if (currentCard?.catalog) {
      const res = await api.questions.startExplore(currentCard.catalog.id);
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

  const partnerAnswer = hydratedSession?.partnerAnswer ?? null;
  const myAnswer = hydratedSession?.myAnswer ?? null;
  const isCompleted = hydratedSession?.status === 'completed';
  const palette = currentCard
    ? getCandlePalette(currentCard.collectionSlug, currentCard.intimacyLabel)
    : { cardBg: 'bg-[#1E4B80]', stageBg: 'bg-[#07111E]', badgeText: title };
  const nextPalette = nextCard
    ? getCandlePalette(nextCard.collectionSlug, nextCard.intimacyLabel)
    : null;

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          key="question-swipe-deck-modal"
          className={`fixed inset-0 z-[72] flex flex-col transition-colors duration-300 ${palette.stageBg}`}
          style={{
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
          {/* Minimal Candle Top Bar: Close (left), Undo (right) */}
          <div className="shrink-0 h-14 px-4 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close cards"
              className="w-10 h-10 -ml-1 rounded-full flex items-center justify-center text-white/90 hover:bg-white/10 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>

            <span className="text-xs font-medium text-white/60">
              {currentCard ? `${idx + 1} / ${deck.length}` : ''}
            </span>

            <button
              type="button"
              onClick={handleUndo}
              disabled={skippedStack.length === 0}
              aria-label="Undo last skip"
              title="Bring back ignored card"
              className="w-10 h-10 -mr-1 rounded-full flex items-center justify-center text-white/90 hover:bg-white/10 disabled:opacity-30 transition-colors cursor-pointer disabled:cursor-default"
            >
              <RotateCcw className="w-5 h-5" />
            </button>
          </div>

          {/* Centered Tall Jewel-Toned Candle Card */}
          <div className="flex-1 min-h-0 flex flex-col items-center justify-center px-5 pb-2">
            {!currentCard ? (
              <div className="w-full max-w-[360px] rounded-[28px] bg-white/[0.06] border border-white/10 p-8 text-center space-y-4">
                <Sparkles className="w-8 h-8 text-[#8BB8FF] mx-auto" />
                <div className="space-y-1.5">
                  <h3 className="font-serif text-2xl font-bold text-white">You’re caught up</h3>
                  <p className="text-xs text-white/70 leading-relaxed">
                    Swipe-ignored cards can be restored with Undo, or pick another colorful deck.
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
              <div className="relative w-full max-w-[360px]">
                {/* Underlying card peek */}
                {nextCard && nextPalette && (
                  <motion.div
                    aria-hidden="true"
                    style={{ scale: backScale }}
                    className={`pointer-events-none absolute inset-0 translate-y-2.5 rounded-[28px] opacity-65 ${nextPalette.cardBg}`}
                  />
                )}

                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={currentCard.key}
                    drag={inputFocused || reduced ? false : 'x'}
                    dragConstraints={{ left: 0, right: 0 }}
                    dragElastic={0.85}
                    onDragEnd={handleDragEnd}
                    style={inputFocused ? undefined : { x: dragX, rotate }}
                    initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: 12 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={
                      reduced
                        ? { opacity: 0 }
                        : { opacity: 0, x: exitDir * 320, rotate: exitDir * 12, transition: { duration: 0.18 } }
                    }
                    transition={spring.swipe}
                    className={`relative w-full min-h-[395px] sm:min-h-[430px] rounded-[28px] ${palette.cardBg} shadow-2xl shadow-black/70 p-7 flex flex-col justify-between gap-4 select-none touch-pan-y`}
                  >
                    {/* Live "IGNORE" stamp while dragging */}
                    <motion.div
                      style={{ opacity: ignoreOpacity }}
                      className="pointer-events-none absolute top-5 right-5 px-3 py-1 rounded-full bg-black/55 border border-white/30 text-[11px] font-bold tracking-wider uppercase text-white"
                    >
                      Ignore
                    </motion.div>

                    {/* Top-left large bold editorial prompt */}
                    <div className="space-y-4">
                      <h2
                        className="text-[26px] sm:text-[30px] font-bold leading-[1.2] tracking-[-0.015em] text-white text-pretty"
                        style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}
                      >
                        {currentCard.prompt}
                      </h2>

                      {loadingCardSession && (
                        <div className="flex items-center gap-2 text-xs text-white/75">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Loading…</span>
                        </div>
                      )}

                      {/* Partner 1 Answer Reveal when waiting on Partner 2 or completed */}
                      {partnerAnswer && (
                        <div className="rounded-2xl bg-black/30 backdrop-blur-sm border border-white/15 p-3.5 space-y-2">
                          <span className="text-[11px] font-semibold text-white/85 block">
                            {partnerAnswer.userName} answered ❤️
                          </span>
                          {partnerAnswer.selectedPartnerName && (
                            <p className="text-sm font-semibold text-white">
                              Picked {partnerAnswer.selectedPartnerName}
                            </p>
                          )}
                          {partnerAnswer.hasPhoto && (
                            <QuestionPhotoImg
                              answerId={partnerAnswer.id}
                              thumbnailUrl={partnerAnswer.thumbnailUrl}
                              className="w-full max-h-36 object-cover rounded-xl"
                            />
                          )}
                          {partnerAnswer.answerText && (
                            <p className="text-sm text-white leading-snug whitespace-pre-wrap">
                              {partnerAnswer.answerText}
                            </p>
                          )}
                        </div>
                      )}

                      {/* My Answer card if already submitted */}
                      {myAnswer && !inputFocused && (
                        <div className="rounded-2xl bg-black/25 border border-white/15 p-3 space-y-1.5">
                          <span className="text-[11px] font-semibold text-white/75 block">
                            {selfName} (You)
                          </span>
                          {myAnswer.selectedPartnerName && (
                            <p className="text-sm font-semibold text-white">
                              Picked {myAnswer.selectedPartnerName}
                            </p>
                          )}
                          {myAnswer.hasPhoto && (
                            <QuestionPhotoImg
                              answerId={myAnswer.id}
                              thumbnailUrl={myAnswer.thumbnailUrl}
                              className="w-full max-h-32 object-cover rounded-xl"
                            />
                          )}
                          {myAnswer.answerText && (
                            <p className="text-sm text-white/95 whitespace-pre-wrap">{myAnswer.answerText}</p>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Bottom-left clean serif subcategory label */}
                    <div className="flex items-center justify-between gap-2 pt-2">
                      <span
                        className="text-sm font-medium text-white/90"
                        style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}
                      >
                        {currentCard.subcategoryTitle}
                      </span>
                      {currentCard.sourceBadge === 'Daily 3' && (
                        <span className="text-[11px] font-medium text-white/70">Daily 3</span>
                      )}
                    </div>
                  </motion.div>
                </AnimatePresence>
              </div>
            )}
          </div>

          {/* Candle Bottom Interaction Zone (BELOW the card) */}
          {currentCard && (
            <div className="shrink-0 w-full max-w-[390px] mx-auto px-5 pb-6 pt-2">
              {isCompleted ? (
                <div className="flex items-center justify-between gap-3 rounded-2xl bg-white/[0.06] border border-white/10 px-4 py-3">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-300">
                    <Lock className="w-3.5 h-3.5" /> Both answered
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
                      onClick={() => setIdx((i) => i + 1)}
                      className="px-3.5 py-1.5 rounded-full bg-white/10 text-white text-xs font-semibold cursor-pointer"
                    >
                      Next
                    </button>
                  </div>
                </div>
              ) : currentCard.questionType === 'wml' ? (
                /* Twin circular partner photos below Who's More Likely cards (Candle style) */
                <div className="space-y-3">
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
                          className="group flex flex-col items-center gap-1.5 cursor-pointer disabled:opacity-60"
                        >
                          <span
                            className={`relative rounded-full p-1 transition-all ${
                              picked
                                ? 'ring-2 ring-white bg-white/15 scale-105'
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
                          <span className="text-xs font-medium text-white/85">{p.name}</span>
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-center text-[11px] text-white/45">
                    Tap a face to pick · Swipe card to ignore
                  </p>
                </div>
              ) : (
                /* Direct "Write answer..." bar (plus Camera/Gallery) below Text/Photo cards */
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
                    <div className="h-1.5 rounded-full bg-white/15 overflow-hidden">
                      <div className="h-full bg-white transition-all" style={{ width: `${uploadProgress}%` }} />
                    </div>
                  )}

                  {uploadError && (
                    <div className="text-xs text-rose-200 flex items-center justify-between gap-2 bg-black/40 rounded-xl px-3 py-2">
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
                        className="h-16 w-16 rounded-xl object-cover border border-white/25"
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

                  <div className="flex items-center gap-2 rounded-2xl bg-white/[0.07] border border-white/[0.12] px-3 py-1.5 focus-within:border-white/35">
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
                            : 'Tap camera or gallery for photo…'
                          : myAnswer
                            ? 'Edit your answer…'
                            : 'Write answer…'
                      }
                      className="flex-1 bg-transparent py-2 text-sm text-white placeholder:text-white/50 focus:outline-none min-w-0"
                    />
                    <button
                      type="button"
                      onClick={() => galleryRef.current?.click()}
                      aria-label="Choose photo from gallery"
                      className="w-8 h-8 rounded-xl flex items-center justify-center text-white/75 hover:text-white hover:bg-white/10 cursor-pointer shrink-0"
                    >
                      <ImagePlus className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => cameraRef.current?.click()}
                      aria-label="Take photo"
                      className="w-8 h-8 rounded-xl flex items-center justify-center text-white/75 hover:text-white hover:bg-white/10 cursor-pointer shrink-0"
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
  daily3: QuestionSessionDoc[],
  exploreActive: QuestionSessionDoc[],
  extraCatalog: QuestionCatalogItem[],
  ignoredKeys: Set<string>
): DeckCardItem[] {
  const seenSessionIds = new Set<string>();
  const seenQuestionIds = new Set<string>();
  const items: DeckCardItem[] = [];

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
  daily3.forEach((s) => pushSession(s, 'Daily 3'));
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
      sourceBadge: 'Explore Deck',
    });
    if (items.length >= 24) break;
  }

  return items;
}
