import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useMotionValue, useTransform, type PanInfo } from 'motion/react';
import {
  ArrowLeft,
  Camera,
  Check,
  ImagePlus,
  Loader2,
  Lock,
  MessageCircle,
  RotateCcw,
  Send,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import { INTIMACY_LEVEL_META, QUESTION_COLLECTIONS, QUESTION_SUBCATEGORIES } from '../../../shared/questions';
import { ApiError, api } from '../../services/apiClient';
import { useBackLayer } from '../../design/backStack';
import { useReduced, useScrollLock } from '../../design/hooks';
import { backdrop, spring } from '../../design/motion';
import type { QuestionCatalogItem, QuestionSessionDoc, QuestionType } from '../../types';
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
  cards: DeckCardItem[];
  selfUserId: string;
  selfName: string;
  partnerUserId: string | null;
  partnerName: string | null;
  driveConnected: boolean;
  onClose: () => void;
  onIgnoreCard: (cardKey: string) => void;
  onUndoIgnore: (cardKey: string) => void;
  onSessionUpdated: (session: QuestionSessionDoc) => void;
  onOpenChatThread: (threadId: string) => void;
  onOpenSettings: () => void;
}

const SWIPE_THRESHOLD = 95;
const VELOCITY_THRESHOLD = 520;

export const QuestionSwipeDeckModal: React.FC<Props> = ({
  open,
  cards,
  selfUserId,
  selfName,
  partnerUserId,
  partnerName,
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

  // Composer / active session state for the front card
  const [composerOpen, setComposerOpen] = useState(false);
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
  const rotate = useTransform(dragX, [-220, 0, 220], [-8, 0, 8]);
  const ignoreOpacity = useTransform(dragX, [-110, -35, 35, 110], [1, 0, 0, 1]);

  // Initialize snapshot of deck when modal opens cleanly
  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      setComposerOpen(false);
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
    setIdx(0);
    setSkippedStack([]);
    setComposerOpen(false);
    dragX.set(0);
  }, [open]);

  const currentCard = deck[idx] ?? null;
  const nextCard = deck[idx + 1] ?? null;

  // Hydrate full session details (reveals Partner 1's answer when opening card #2!)
  useEffect(() => {
    if (!open || !currentCard) {
      setHydratedSession(null);
      return;
    }
    dragX.set(0);
    setComposerOpen(false);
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
          /* keep preview card */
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
      if (e.key === 'Escape') {
        if (composerOpen) setComposerOpen(false);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, composerOpen, onClose]);

  const performIgnore = (direction: -1 | 1 = -1) => {
    if (!currentCard || composerOpen || submitting) return;
    setExitDir(direction);
    setSkippedStack((prev) => [...prev, { card: currentCard, index: idx }]);
    onIgnoreCard(currentCard.key);
    setIdx((i) => i + 1);
  };

  const handleDragEnd = (_e: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    if (composerOpen) return;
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

  // Ensure a session exists before uploading a photo or submitting an answer
  const ensureSessionForCurrent = async (): Promise<QuestionSessionDoc> => {
    if (hydratedSession) return hydratedSession;
    if (currentCard?.session) return currentCard.session;
    if (currentCard?.catalog) {
      const res = await api.questions.startExplore(currentCard.catalog.id);
      setHydratedSession(res.session);
      setDeck((prev) =>
        prev.map((c, i) =>
          i === idx ? { ...c, kind: 'session', session: res.session } : c
        )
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

  const handleSubmitAnswer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentCard || submitting) return;

    const qType = currentCard.questionType;
    const trimmed = answerText.trim();
    if (qType === 'text' && !trimmed) {
      toast('Write an answer before submitting.', 'error');
      return;
    }
    if (qType === 'wml' && !selectedPartnerId) {
      toast('Pick who is more likely first.', 'error');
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
        selectedPartnerId: qType === 'wml' ? selectedPartnerId : null,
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
      setComposerOpen(false);
      if (uploadedPhoto?.previewUrl) URL.revokeObjectURL(uploadedPhoto.previewUrl);
      setUploadedPhoto(null);
      onSessionUpdated(res.session);
      toast(
        res.session.status === 'completed'
          ? 'Unlocked! Both answers saved to Chat.'
          : isEdit
            ? 'Answer updated.'
            : 'Answer sent! Your partner was notified.',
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
  const remainingCount = Math.max(0, deck.length - idx);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          key="question-swipe-deck-modal"
          className="fixed inset-0 z-[72] flex flex-col bg-black/95 backdrop-blur-md"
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
          aria-label="Us Question Deck"
        >
          {/* Header */}
          <div className="shrink-0 h-14 px-4 border-b border-white/[0.08] flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close deck"
              className="w-10 h-10 -ml-1 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] flex items-center justify-center text-zinc-200 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>

            <div className="text-center min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#8BB8FF]">
                Question Deck
              </p>
              <p className="text-xs font-medium text-zinc-300">
                {remainingCount > 0 ? `${remainingCount} ${remainingCount === 1 ? 'card' : 'cards'} in stack` : 'Deck complete'}
              </p>
            </div>

            <button
              type="button"
              onClick={handleUndo}
              disabled={skippedStack.length === 0}
              aria-label="Undo last ignore"
              title="Bring back ignored question"
              className="w-10 h-10 -mr-1 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] flex items-center justify-center text-zinc-200 disabled:opacity-30 cursor-pointer disabled:cursor-default"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>

          {/* Center Card Stage */}
          <div className="flex-1 min-h-0 flex flex-col items-center justify-center px-4 py-4 overflow-y-auto">
            {!currentCard ? (
              <div className="w-full max-w-md rounded-3xl bg-[#0A0A0F] border border-white/[0.09] p-7 text-center space-y-4">
                <Sparkles className="w-7 h-7 text-[#8BB8FF] mx-auto" />
                <div className="space-y-1">
                  <h3 className="text-lg font-semibold text-white">You’re caught up!</h3>
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    Swipe ignored cards can be restored with Undo, or browse all 7 collections in Explore.
                  </p>
                </div>
                <div className="flex items-center justify-center gap-2 pt-1">
                  {skippedStack.length > 0 && (
                    <Button variant="secondary" size="sm" onClick={handleUndo}>
                      Undo Last Skip
                    </Button>
                  )}
                  <Button variant="primary" size="sm" onClick={onClose}>
                    Done
                  </Button>
                </div>
              </div>
            ) : (
              <div className="relative w-full max-w-md flex flex-col items-center">
                {/* Underlying stacked card preview for tactile depth */}
                {nextCard && !composerOpen && (
                  <div
                    aria-hidden="true"
                    className="w-[92%] h-12 -mb-9 rounded-t-3xl bg-[#0A0A0F]/60 border border-white/[0.06] pointer-events-none"
                  />
                )}

                <AnimatePresence mode="wait" initial={false}>
                  <motion.div
                    key={currentCard.key}
                    drag={composerOpen || reduced ? false : 'x'}
                    dragConstraints={{ left: 0, right: 0 }}
                    dragElastic={0.85}
                    onDragEnd={handleDragEnd}
                    style={composerOpen ? undefined : { x: dragX, rotate }}
                    initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: 14 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={
                      reduced
                        ? { opacity: 0 }
                        : { opacity: 0, x: exitDir * 280, rotate: exitDir * 10, transition: { duration: 0.2 } }
                    }
                    transition={spring.swipe}
                    className="relative w-full rounded-[28px] bg-[#0A0A0F] border border-white/[0.11] shadow-2xl shadow-black p-5 space-y-4 select-none touch-pan-y"
                  >
                    {/* Live "Ignore" badge on horizontal swipe */}
                    {!composerOpen && (
                      <motion.div
                        style={{ opacity: ignoreOpacity }}
                        className="pointer-events-none absolute top-4 right-4 px-3 py-1 rounded-full bg-zinc-900/95 border border-white/20 text-xs font-semibold text-zinc-200 z-10"
                      >
                        Ignore
                      </motion.div>
                    )}

                    {/* Card Badges */}
                    <div className="flex flex-wrap items-center gap-2 pr-14">
                      <span className="px-2.5 py-0.5 rounded-full bg-[#8BB8FF]/[0.14] border border-[#8BB8FF]/25 text-[11px] font-semibold text-[#8BB8FF]">
                        {currentCard.sourceBadge}
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full bg-white/[0.06] text-[11px] text-zinc-300">
                        {currentCard.collectionTitle}
                      </span>
                      {currentCard.intimacyLabel && (
                        <span className="px-2.5 py-0.5 rounded-full bg-rose-500/15 text-[11px] text-rose-200">
                          {currentCard.intimacyLabel}
                        </span>
                      )}
                    </div>

                    {/* Subcategory + Prompt */}
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-medium text-zinc-400">{currentCard.subcategoryTitle}</p>
                      <h2 className="text-xl font-semibold tracking-tight text-white leading-snug text-pretty">
                        {currentCard.prompt}
                      </h2>
                    </div>

                    {loadingCardSession && (
                      <div className="flex items-center gap-2 text-xs text-zinc-400">
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#8BB8FF]" />
                        <span>Checking partner status…</span>
                      </div>
                    )}

                    {/* Revealed Partner Answer */}
                    {partnerAnswer && (
                      <div className="rounded-2xl bg-[#8BB8FF]/[0.08] border border-[#8BB8FF]/25 p-3.5 space-y-2">
                        <span className="text-[11px] font-semibold text-[#8BB8FF] block">
                          {partnerAnswer.userName} answered ❤️
                        </span>
                        {partnerAnswer.selectedPartnerName && (
                          <div className="inline-flex items-center gap-1.5 rounded-xl bg-white/[0.08] px-2.5 py-1 text-xs font-semibold text-white">
                            <UserCheck className="w-3.5 h-3.5 text-[#8BB8FF]" />
                            Picked: {partnerAnswer.selectedPartnerName}
                          </div>
                        )}
                        {partnerAnswer.hasPhoto && (
                          <QuestionPhotoImg
                            answerId={partnerAnswer.id}
                            thumbnailUrl={partnerAnswer.thumbnailUrl}
                            className="w-full max-h-44 object-cover rounded-xl"
                          />
                        )}
                        {partnerAnswer.answerText && (
                          <p className="text-sm text-zinc-100 leading-relaxed whitespace-pre-wrap">
                            {partnerAnswer.answerText}
                          </p>
                        )}
                      </div>
                    )}

                    {/* My Submitted Answer Preview */}
                    {myAnswer && !composerOpen && (
                      <div className="rounded-2xl bg-black/50 border border-white/[0.08] p-3.5 space-y-2">
                        <span className="text-[11px] font-semibold text-zinc-300 block">
                          {selfName} (You)
                        </span>
                        {myAnswer.selectedPartnerName && (
                          <p className="text-xs font-semibold text-white">
                            Picked: {myAnswer.selectedPartnerName}
                          </p>
                        )}
                        {myAnswer.hasPhoto && (
                          <QuestionPhotoImg
                            answerId={myAnswer.id}
                            thumbnailUrl={myAnswer.thumbnailUrl}
                            className="w-full max-h-44 object-cover rounded-xl"
                          />
                        )}
                        {myAnswer.answerText && (
                          <p className="text-sm text-zinc-200 whitespace-pre-wrap">{myAnswer.answerText}</p>
                        )}
                      </div>
                    )}

                    {/* Inline Answer Form right inside card */}
                    {composerOpen && !isCompleted && (
                      <form onSubmit={handleSubmitAnswer} className="space-y-3 pt-1 border-t border-white/[0.08]">
                        {currentCard.questionType === 'wml' && (
                          <div className="grid grid-cols-2 gap-2">
                            {[
                              { id: selfUserId, label: selfName },
                              ...(partnerUserId ? [{ id: partnerUserId, label: partnerName || 'Partner' }] : []),
                            ].map((opt) => {
                              const picked = selectedPartnerId === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  onClick={() => setSelectedPartnerId(opt.id)}
                                  className={`min-h-[48px] rounded-2xl border px-3 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                                    picked
                                      ? 'bg-[#8BB8FF]/20 border-[#8BB8FF] text-white'
                                      : 'bg-white/[0.04] border-white/[0.08] text-zinc-300'
                                  }`}
                                >
                                  {picked && <Check className="w-3.5 h-3.5 text-[#8BB8FF]" />}
                                  <span className="truncate">{opt.label}</span>
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {(currentCard.questionType === 'photo' || currentCard.questionType === 'text') && (
                          <div className="space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-medium text-zinc-400">
                                {currentCard.questionType === 'photo' ? 'Photo (Required)' : 'Optional photo'}
                              </span>
                              <div className="flex items-center gap-1.5">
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
                                <button
                                  type="button"
                                  onClick={() => galleryRef.current?.click()}
                                  className="px-2.5 py-1 rounded-full bg-white/[0.06] border border-white/10 text-[11px] text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <ImagePlus className="w-3 h-3" /> Gallery
                                </button>
                                <button
                                  type="button"
                                  onClick={() => cameraRef.current?.click()}
                                  className="px-2.5 py-1 rounded-full bg-white/[0.06] border border-white/10 text-[11px] text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Camera className="w-3 h-3" /> Camera
                                </button>
                              </div>
                            </div>

                            {uploadProgress !== null && (
                              <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                                <div className="h-full bg-[#8BB8FF] transition-all" style={{ width: `${uploadProgress}%` }} />
                              </div>
                            )}
                            {uploadError && (
                              <div className="text-[11px] text-rose-300 flex items-center justify-between gap-2">
                                <span>{uploadError}</span>
                                {!driveConnected && (
                                  <button type="button" onClick={onOpenSettings} className="underline text-white cursor-pointer">
                                    Settings
                                  </button>
                                )}
                              </div>
                            )}
                            {uploadedPhoto && (
                              <div className="relative rounded-xl overflow-hidden border border-white/15">
                                <img src={uploadedPhoto.previewUrl} alt="Upload preview" className="w-full max-h-44 object-cover" />
                                <button
                                  type="button"
                                  onClick={() => {
                                    URL.revokeObjectURL(uploadedPhoto.previewUrl);
                                    setUploadedPhoto(null);
                                  }}
                                  className="absolute top-1.5 right-1.5 w-7 h-7 rounded-full bg-black/75 flex items-center justify-center text-white cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </div>
                        )}

                        <textarea
                          rows={currentCard.questionType === 'text' ? 3 : 2}
                          maxLength={currentCard.questionType === 'text' ? 2000 : 500}
                          value={answerText}
                          onChange={(e) => setAnswerText(e.target.value)}
                          placeholder={
                            currentCard.questionType === 'wml'
                              ? 'Optional note…'
                              : currentCard.questionType === 'photo'
                                ? 'Add a caption…'
                                : 'Write your answer…'
                          }
                          className="w-full rounded-2xl bg-black/70 border border-white/[0.1] px-3 py-2.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#8BB8FF]/60 resize-none"
                        />

                        <div className="flex items-center justify-end gap-2">
                          <Button type="button" variant="secondary" size="sm" onClick={() => setComposerOpen(false)}>
                            Back
                          </Button>
                          <Button type="submit" variant="primary" size="sm" disabled={submitting || uploadProgress !== null}>
                            {submitting ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin mr-1.5" />
                            ) : (
                              <Send className="w-3.5 h-3.5 mr-1.5" />
                            )}
                            {myAnswer ? 'Save Edit' : 'Send Answer'}
                          </Button>
                        </div>
                      </form>
                    )}

                    {/* Action Footer when not composing */}
                    {!composerOpen && (
                      <div className="pt-2 border-t border-white/[0.06] space-y-2.5">
                        {isCompleted ? (
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-xs text-emerald-300">
                              <Lock className="w-3.5 h-3.5" /> Completed
                            </span>
                            <div className="flex items-center gap-2">
                              {hydratedSession?.chatThreadId && (
                                <Button
                                  size="sm"
                                  variant="primary"
                                  onClick={() => {
                                    onClose();
                                    onOpenChatThread(hydratedSession.chatThreadId!);
                                  }}
                                >
                                  <MessageCircle className="w-3.5 h-3.5 mr-1.5" />
                                  Open Chat
                                </Button>
                              )}
                              <Button size="sm" variant="secondary" onClick={() => setIdx((i) => i + 1)}>
                                Next
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="flex items-center gap-2.5">
                              <button
                                type="button"
                                onClick={() => performIgnore(-1)}
                                className="flex-1 min-h-[44px] rounded-2xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs font-semibold text-zinc-300 flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <X className="w-4 h-4" />
                                <span>Ignore</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setComposerOpen(true)}
                                className="flex-[1.6] min-h-[44px] rounded-2xl bg-[#8BB8FF] hover:bg-[#9ec4ff] text-xs font-bold text-zinc-950 flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <Send className="w-3.5 h-3.5" />
                                <span>{myAnswer ? 'Edit Answer' : 'Answer'}</span>
                              </button>
                            </div>
                            <p className="text-center text-[10px] text-zinc-500">
                              Swipe left or right to ignore · Tap Answer to reply
                            </p>
                          </>
                        )}
                      </div>
                    )}
                  </motion.div>
                </AnimatePresence>
              </div>
            )}
          </div>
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
      sourceBadge: 'Explore Pick',
    });
    if (items.length >= 18) break;
  }

  return items;
}
