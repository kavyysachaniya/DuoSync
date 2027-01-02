import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Clock,
  ImagePlus,
  Loader2,
  Lock,
  MessageCircle,
  Pencil,
  RefreshCw,
  Send,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import { ApiError, api } from '../../services/apiClient';
import type { QuestionAnswerDoc, QuestionSessionDoc } from '../../types';
import { INTIMACY_LEVEL_META } from '../../../shared/questions';
import { FullScreenDateModal } from '../dates/FullScreenDateModal';
import { Button, useToast } from '../ui';
import { QuestionPhotoImg } from './QuestionPhotoImg';

interface Props {
  open: boolean;
  session: QuestionSessionDoc | null;
  sessionIdToLoad?: string | null;
  selfUserId: string;
  selfName: string;
  partnerUserId: string | null;
  partnerName: string | null;
  driveConnected: boolean;
  onClose: () => void;
  onSessionUpdated: (updated: QuestionSessionDoc) => void;
  onOpenChatThread: (threadId: string) => void;
  onOpenSettings: () => void;
}

interface PendingUploadPhoto {
  driveFileId: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
  width: number | null;
  height: number | null;
  thumbnailData: string | null;
  previewUrl: string;
}

function formatExpiryDays(isoStr: string | null): string | null {
  if (!isoStr) return null;
  const diffMs = new Date(isoStr).getTime() - Date.now();
  if (diffMs <= 0) return 'Expiring soon';
  const hours = Math.ceil(diffMs / 3_600_000);
  if (hours < 24) return `${hours}h left to reply`;
  const days = Math.ceil(hours / 24);
  return `${days}d left to reply`;
}

function formatTimestamp(isoStr: string | null): string {
  if (!isoStr) return '';
  try {
    return new Intl.DateTimeFormat('en-IN', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(isoStr));
  } catch {
    return '';
  }
}

export const QuestionSessionModal: React.FC<Props> = ({
  open,
  session: initialSession,
  sessionIdToLoad,
  selfUserId,
  selfName,
  partnerUserId,
  partnerName,
  driveConnected,
  onClose,
  onSessionUpdated,
  onOpenChatThread,
  onOpenSettings,
}) => {
  const toast = useToast();
  const [session, setSession] = useState<QuestionSessionDoc | null>(initialSession);
  const [loadingSession, setLoadingSession] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [answerText, setAnswerText] = useState('');
  const [selectedPartnerId, setSelectedPartnerId] = useState<string | null>(null);
  const [uploadedPhoto, setUploadedPhoto] = useState<PendingUploadPhoto | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const galleryInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);

  const targetId = initialSession?.id ?? sessionIdToLoad ?? null;

  useEffect(() => {
    setSession(initialSession);
  }, [initialSession]);

  useEffect(() => {
    if (!open || !targetId) return;
    let cancelled = false;
    setLoadingSession(true);
    api.questions
      .getSession(targetId)
      .then((res) => {
        if (cancelled) return;
        setSession(res.session);
        onSessionUpdated(res.session);
      })
      .catch((err) => {
        if (!cancelled) {
          toast(err instanceof Error ? err.message : 'Could not load question.', 'error');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingSession(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, targetId]);

  useEffect(() => {
    if (!open) {
      uploadAbortRef.current?.abort();
      setIsEditing(false);
      setUploadProgress(null);
      setUploadError(null);
      if (uploadedPhoto?.previewUrl) URL.revokeObjectURL(uploadedPhoto.previewUrl);
      setUploadedPhoto(null);
      return;
    }
    if (session?.myAnswer) {
      setAnswerText(session.myAnswer.answerText || '');
      setSelectedPartnerId(session.myAnswer.selectedPartnerId ?? null);
    } else {
      setAnswerText('');
      setSelectedPartnerId(null);
    }
    setIsEditing(false);
    setUploadError(null);
    setUploadProgress(null);
  }, [open, session?.id]);

  const handlePhotoFile = async (file: File | undefined | null) => {
    if (!file || !session) return;
    if (!driveConnected) {
      setUploadError('Google Drive is not connected yet. Connect Drive in Settings to share photos.');
      return;
    }
    uploadAbortRef.current?.abort();
    const controller = new AbortController();
    uploadAbortRef.current = controller;

    setUploadError(null);
    setUploadProgress(4);
    const localPreview = URL.createObjectURL(file);

    try {
      const result = await api.questions.uploadPhoto(
        file,
        session.id,
        (pct) => setUploadProgress(pct),
        controller.signal
      );
      if (uploadedPhoto?.previewUrl) URL.revokeObjectURL(uploadedPhoto.previewUrl);
      setUploadedPhoto({
        ...result,
        previewUrl: localPreview,
      });
      setUploadProgress(null);
    } catch (err) {
      URL.revokeObjectURL(localPreview);
      setUploadProgress(null);
      if (err instanceof ApiError && err.code === 'drive_not_connected') {
        setUploadError('Connect your shared Google Drive in Settings first.');
      } else {
        setUploadError(err instanceof Error ? err.message : 'Photo upload failed. Please try again.');
      }
    }
  };

  const clearPendingPhoto = () => {
    if (uploadedPhoto?.previewUrl) URL.revokeObjectURL(uploadedPhoto.previewUrl);
    setUploadedPhoto(null);
    setUploadError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!session || submitting) return;

    const payload = {
      answerText: answerText.trim(),
      selectedPartnerId: session.questionType === 'wml' ? selectedPartnerId : null,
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

    if (session.questionType === 'text' && !payload.answerText) {
      toast('Write an answer before submitting.', 'error');
      return;
    }
    if (session.questionType === 'wml' && !payload.selectedPartnerId) {
      toast('Pick who is more likely first.', 'error');
      return;
    }
    if (session.questionType === 'photo' && !uploadedPhoto && !session.myAnswer?.hasPhoto) {
      toast('Add or capture a photo before submitting.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const res = isEditing
        ? await api.questions.editAnswer(session.id, payload)
        : await api.questions.submitAnswer(session.id, payload);
      setSession(res.session);
      onSessionUpdated(res.session);
      setIsEditing(false);
      clearPendingPhoto();
      if (res.session.status === 'completed') {
        toast('Unlocked! Both answers are now visible & saved to Chat.', 'success');
      } else if (isEditing) {
        toast('Answer updated.', 'success');
      } else {
        toast('Answer saved. Your partner has been notified.', 'success');
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save answer.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const renderAnswerCard = (ans: QuestionAnswerDoc, label: string, accentTone: 'self' | 'partner') => (
    <div
      className={`rounded-3xl border p-4 space-y-3 ${
        accentTone === 'partner'
          ? 'bg-accent-500/[0.08] border-accent-400/25'
          : 'bg-[#0A0A0F] border-white/[0.08]'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
          <span
            className={`w-2 h-2 rounded-full ${
              accentTone === 'partner' ? 'bg-accent-400' : 'bg-white'
            }`}
          />
          {label}
        </span>
        <span className="text-[11px] text-zinc-400">
          {formatTimestamp(ans.answeredAt)}
          {ans.editedAt ? ' · edited' : ''}
        </span>
      </div>

      {session?.questionType === 'wml' && ans.selectedPartnerName && (
        <div className="inline-flex items-center gap-2 rounded-2xl bg-white/[0.06] border border-white/10 px-3 py-1.5 text-sm font-semibold text-white">
          <UserCheck className="w-4 h-4 text-accent-400 shrink-0" />
          <span>Picked: {ans.selectedPartnerName}</span>
        </div>
      )}

      {ans.hasPhoto && (
        <QuestionPhotoImg
          answerId={ans.id}
          thumbnailUrl={ans.thumbnailUrl}
          alt={`${ans.userName}'s answer photo`}
        />
      )}

      {ans.answerText && (
        <p className="text-sm leading-relaxed text-zinc-100 whitespace-pre-wrap">{ans.answerText}</p>
      )}
    </div>
  );

  const typeLabel =
    session?.questionType === 'wml'
      ? 'Who’s More Likely'
      : session?.questionType === 'photo'
        ? 'Photo Prompt'
        : 'Open Answer';

  const intimacyBadge = session?.intimacyLevel ? INTIMACY_LEVEL_META[session.intimacyLevel]?.label : null;
  const expiryHint = session?.status === 'partial' ? formatExpiryDays(session.expiresAt) : null;
  const showComposer =
    session &&
    session.status !== 'completed' &&
    session.status !== 'expired' &&
    (!session.myAnswer || isEditing);

  return (
    <FullScreenDateModal
      open={open}
      onClose={onClose}
      eyebrow={session ? `${session.collectionTitle} · ${session.subcategoryTitle}` : 'Question'}
      title={session?.source === 'daily' ? 'Daily Challenge' : 'Explore Question'}
      subtitle={typeLabel}
      headerAction={
        session?.canEditMine && !isEditing ? (
          <button
            type="button"
            onClick={() => setIsEditing(true)}
            className="min-h-[36px] px-3 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Pencil className="w-3.5 h-3.5" />
            <span>Edit</span>
          </button>
        ) : undefined
      }
    >
      {loadingSession && !session ? (
        <div className="py-16 flex flex-col items-center justify-center gap-3 text-zinc-400">
          <Loader2 className="w-6 h-6 animate-spin text-accent-400" />
          <p className="text-sm">Opening question…</p>
        </div>
      ) : !session ? (
        <div className="py-12 text-center text-sm text-zinc-400">Question unavailable.</div>
      ) : (
        <div className="space-y-4">
          {/* Prompt Card */}
          <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.09] p-5 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full bg-white/[0.06] border border-white/10 text-[11px] font-medium text-zinc-300">
                {session.source === 'daily' ? 'Daily Challenge' : 'Explore'}
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-white/[0.05] text-[11px] text-zinc-400">
                {typeLabel}
              </span>
              {intimacyBadge && (
                <span className="px-2.5 py-0.5 rounded-full bg-rose-500/15 border border-rose-400/25 text-[11px] font-medium text-rose-200">
                  {intimacyBadge}
                </span>
              )}
              {expiryHint && (
                <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-amber-300">
                  <Clock className="w-3 h-3" />
                  {expiryHint}
                </span>
              )}
            </div>

            <h2 className="text-xl sm:text-2xl font-semibold tracking-tight text-white leading-snug font-[family-name:var(--font-display)] text-pretty">
              {session.prompt}
            </h2>
          </div>

          {/* Partner Reveal Banner / Partner Answer */}
          {session.partnerAnswer &&
            renderAnswerCard(
              session.partnerAnswer,
              session.status === 'partial'
                ? `${session.partnerAnswer.userName} answered — revealed for you`
                : `${session.partnerAnswer.userName}’s Answer`,
              'partner'
            )}

          {/* Waiting state if Partner 1 submitted and Partner 2 hasn't yet */}
          {session.myAnswer && !session.partnerAnswer && session.status === 'partial' && (
            <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.07] p-4 flex items-center gap-3">
              <div className="w-9 h-9 rounded-2xl bg-white/[0.05] border border-white/10 flex items-center justify-center shrink-0">
                <Sparkles className="w-4 h-4 text-accent-400" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-white">
                  Waiting for {partnerName || 'your partner'}
                </p>
                <p className="text-xs text-zinc-400">
                  You can still edit your answer until they reply.
                </p>
              </div>
            </div>
          )}

          {/* Expired Banner */}
          {session.status === 'expired' && (
            <div className="rounded-3xl bg-amber-500/10 border border-amber-400/25 p-4 text-xs text-amber-200 leading-relaxed">
              This question expired after 7 days without a reply from both partners and will return neatly later.
            </div>
          )}

          {/* My Submitted Answer View (when not editing) */}
          {session.myAnswer &&
            !isEditing &&
            renderAnswerCard(session.myAnswer, `${selfName} (You)`, 'self')}

          {/* Completed Chat Handoff */}
          {session.status === 'completed' && (
            <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.09] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-xs text-zinc-400">
                <Lock className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>Completed {formatTimestamp(session.completedAt)} · Answers are saved permanently.</span>
              </div>
              {session.chatThreadId && (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    onClose();
                    onOpenChatThread(session.chatThreadId!);
                  }}
                >
                  <MessageCircle className="w-4 h-4 mr-1.5" />
                  Continue in Chat
                </Button>
              )}
            </div>
          )}

          {/* Answer Composer Form */}
          {showComposer && (
            <form onSubmit={handleSubmit} className="rounded-3xl bg-[#0A0A0F] border border-white/[0.09] p-4 space-y-4">
              {session.questionType === 'wml' && (
                <div className="space-y-2">
                  <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-400">
                    Pick One
                  </label>
                  <div className="grid grid-cols-2 gap-2.5">
                    {[
                      { id: selfUserId, label: selfName },
                      ...(partnerUserId ? [{ id: partnerUserId, label: partnerName || 'Partner' }] : []),
                    ].map((opt) => {
                      const active = selectedPartnerId === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setSelectedPartnerId(opt.id)}
                          className={`min-h-[56px] rounded-2xl border px-3 py-2.5 text-sm font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                            active
                              ? 'bg-accent-500/20 border-accent-400 text-white shadow-sm'
                              : 'bg-white/[0.03] border-white/[0.08] text-zinc-300 hover:bg-white/[0.06]'
                          }`}
                        >
                          {active && <Check className="w-4 h-4 text-accent-300 shrink-0" />}
                          <span className="truncate">{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {(session.questionType === 'photo' || session.questionType === 'text') && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                      {session.questionType === 'photo' ? 'Photo Response (Required)' : 'Optional Photo'}
                    </span>
                    <div className="flex items-center gap-2">
                      <input
                        ref={galleryInputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/gif"
                        className="hidden"
                        onChange={(e) => {
                          void handlePhotoFile(e.target.files?.[0]);
                          e.target.value = '';
                        }}
                      />
                      <input
                        ref={cameraInputRef}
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
                        disabled={uploadProgress !== null}
                        onClick={() => galleryInputRef.current?.click()}
                        className="min-h-[34px] px-3 rounded-full bg-white/[0.06] hover:bg-white/[0.11] border border-white/10 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <ImagePlus className="w-3.5 h-3.5" />
                        <span>Gallery</span>
                      </button>
                      <button
                        type="button"
                        disabled={uploadProgress !== null}
                        onClick={() => cameraInputRef.current?.click()}
                        className="min-h-[34px] px-3 rounded-full bg-white/[0.06] hover:bg-white/[0.11] border border-white/10 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        <span>Camera</span>
                      </button>
                    </div>
                  </div>

                  {uploadProgress !== null && (
                    <div className="rounded-2xl bg-black/50 border border-white/10 p-3 space-y-1.5">
                      <div className="flex items-center justify-between text-xs text-zinc-300">
                        <span>Uploading to shared Drive…</span>
                        <span>{uploadProgress}%</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                        <div
                          className="h-full bg-accent-400 transition-all duration-150"
                          style={{ width: `${uploadProgress}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {uploadError && (
                    <div className="rounded-2xl bg-rose-500/10 border border-rose-400/25 p-3 text-xs text-rose-200 flex items-center justify-between gap-2">
                      <span>{uploadError}</span>
                      {!driveConnected ? (
                        <button
                          type="button"
                          onClick={onOpenSettings}
                          className="shrink-0 underline font-semibold text-white cursor-pointer"
                        >
                          Open Settings
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => galleryInputRef.current?.click()}
                          className="shrink-0 inline-flex items-center gap-1 text-white font-semibold cursor-pointer"
                        >
                          <RefreshCw className="w-3 h-3" /> Retry
                        </button>
                      )}
                    </div>
                  )}

                  {uploadedPhoto && (
                    <div className="relative rounded-2xl overflow-hidden border border-white/15 bg-black">
                      <img
                        src={uploadedPhoto.previewUrl}
                        alt="Uploaded question attachment"
                        className="w-full max-h-64 object-cover"
                      />
                      <button
                        type="button"
                        onClick={clearPendingPhoto}
                        aria-label="Remove selected photo"
                        className="absolute top-2 right-2 w-8 h-8 rounded-full bg-black/75 border border-white/15 flex items-center justify-center text-white hover:bg-black cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  )}

                  {!uploadedPhoto && isEditing && session.myAnswer?.hasPhoto && (
                    <p className="text-[11px] text-zinc-400">
                      Current photo kept unless you upload a replacement.
                    </p>
                  )}
                </div>
              )}

              <div className="space-y-1.5">
                <label htmlFor="question-answer-input" className="block text-xs font-semibold uppercase tracking-wider text-zinc-400">
                  {session.questionType === 'text' ? 'Your Answer' : 'Add a Note (Optional)'}
                </label>
                <textarea
                  id="question-answer-input"
                  rows={session.questionType === 'text' ? 4 : 2}
                  maxLength={session.questionType === 'text' ? 2000 : 500}
                  value={answerText}
                  onChange={(e) => setAnswerText(e.target.value)}
                  placeholder={
                    session.questionType === 'wml'
                      ? 'Why did you pick them?'
                      : session.questionType === 'photo'
                        ? 'Add a caption or memory note…'
                        : 'Write what’s on your mind…'
                  }
                  className="w-full rounded-2xl bg-black/60 border border-white/[0.1] px-3.5 py-3 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-accent-400/60 resize-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2">
                {isEditing && (
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setIsEditing(false);
                      clearPendingPhoto();
                    }}
                  >
                    Cancel
                  </Button>
                )}
                <Button
                  type="submit"
                  variant="primary"
                  disabled={submitting || uploadProgress !== null}
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                      Saving…
                    </>
                  ) : (
                    <>
                      <Send className="w-4 h-4 mr-1.5" />
                      {isEditing ? 'Save Changes' : 'Send Answer'}
                    </>
                  )}
                </Button>
              </div>
            </form>
          )}
        </div>
      )}
    </FullScreenDateModal>
  );
};
