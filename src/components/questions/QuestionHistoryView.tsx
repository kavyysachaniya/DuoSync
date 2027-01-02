import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronRight, Loader2, MessageCircle } from 'lucide-react';
import { api } from '../../services/apiClient';
import type { QuestionSessionDoc } from '../../types';
import { Button } from '../ui';
import { QuestionPhotoImg } from './QuestionPhotoImg';
import { getQuestionCardTheme } from './questionTheme';

interface Props {
  currentUserId: string;
  todayIst?: string;
  onOpenSession: (session: QuestionSessionDoc) => void;
  onOpenChatThread: (threadId: string) => void;
  refreshToken: number;
}

const istYmdFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const istTimeFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

function toIstYmd(isoTs: string | null | undefined): string {
  if (!isoTs) return '';
  try {
    return istYmdFormatter.format(new Date(isoTs));
  } catch {
    return '';
  }
}

function formatDayHeading(dayKey: string, todayKey: string): string {
  if (!dayKey) return 'Earlier';
  if (dayKey === todayKey) return 'Today';
  const [ty, tm, td] = todayKey.split('-').map(Number);
  if (ty && tm && td) {
    const yesterday = new Date(Date.UTC(ty, tm - 1, td - 1)).toISOString().slice(0, 10);
    if (dayKey === yesterday) return 'Yesterday';
  }
  const [y, m, d] = dayKey.split('-').map(Number);
  if (!y || !m || !d) return dayKey;
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const sameYear = String(y) === todayKey.slice(0, 4);
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(dt);
}

function formatClock(isoTs: string): string {
  try {
    return istTimeFormatter.format(new Date(isoTs));
  } catch {
    return '';
  }
}

export const QuestionHistoryView: React.FC<Props> = ({
  currentUserId,
  todayIst,
  onOpenSession,
  onOpenChatThread,
  refreshToken,
}) => {
  const [items, setItems] = useState<QuestionSessionDoc[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const effectiveTodayIst = useMemo(
    () => todayIst || istYmdFormatter.format(new Date()),
    [todayIst]
  );

  const fetchPage = useCallback(async (offset: number, append: boolean) => {
    if (append) setLoadingMore(true);
    else setLoading(true);
    try {
      const res = await api.questions.history({
        limit: 50,
        offset,
      });
      setItems((prev) => (append ? [...prev, ...res.sessions] : res.sessions));
      setHasMore(res.hasMore);
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, []);

  useEffect(() => {
    void fetchPage(0, false);
  }, [fetchPage, refreshToken]);

  const dayGroups = useMemo(() => {
    const groups: Array<{ dayKey: string; label: string; sessions: QuestionSessionDoc[] }> = [];
    const byKey = new Map<string, QuestionSessionDoc[]>();
    for (const sess of items) {
      const dayKey = toIstYmd(sess.completedAt || sess.updatedAt || sess.createdAt);
      const list = byKey.get(dayKey);
      if (list) {
        list.push(sess);
      } else {
        const nextList = [sess];
        byKey.set(dayKey, nextList);
        groups.push({
          dayKey,
          label: formatDayHeading(dayKey, effectiveTodayIst),
          sessions: nextList,
        });
      }
    }
    return groups;
  }, [items, effectiveTodayIst]);

  if (loading) {
    return (
      <div className="py-14 flex justify-center">
        <Loader2 className="w-6 h-6 text-accent-400 animate-spin" />
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-8 text-center space-y-1.5">
        <p className="text-sm font-semibold text-white">No question chats yet</p>
        <p className="text-xs text-zinc-400">
          Answer prompts together and every question with its chat history will appear here day by day.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {dayGroups.map((group) => (
        <section key={group.dayKey || 'earlier'} className="space-y-3">
          {/* Day Section Header */}
          <div className="flex items-center justify-between px-1">
            <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-zinc-400">
              {group.label}
            </h2>
            <span className="text-[11px] text-zinc-500">
              {group.sessions.length} {group.sessions.length === 1 ? 'question' : 'questions'}
            </span>
          </div>

          <div className="space-y-3">
            {group.sessions.map((sess) => {
              const theme = getQuestionCardTheme(sess.collectionSlug, sess.intimacyLevel);
              const allMessages = sess.chatMessages ?? [];
              // Follow-up conversation replies sent after the initial 2 seeded Q&A answer messages
              const followUpMessages = allMessages.length > 2 ? allMessages.slice(2) : [];

              return (
                <article
                  key={sess.id}
                  className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 space-y-3"
                >
                  {/* Prompt Header */}
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => onOpenSession(sess)}
                      className="text-left min-w-0 flex-1 space-y-1 cursor-pointer"
                    >
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400">
                        <span
                          aria-hidden="true"
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: theme.cardHex }}
                        />
                        <span className="font-medium text-zinc-200">{sess.collectionTitle}</span>
                        <span>·</span>
                        <span>{sess.subcategoryTitle}</span>
                      </div>
                      <p className="text-[15px] sm:text-base font-bold text-white leading-snug font-[family-name:var(--font-display)]">
                        {sess.prompt}
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => onOpenSession(sess)}
                      aria-label="Open question details"
                      className="w-8 h-8 rounded-full bg-white/[0.05] hover:bg-white/[0.1] flex items-center justify-center text-zinc-300 shrink-0 cursor-pointer"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Both Partners' Answers */}
                  {(sess.myAnswer || sess.partnerAnswer) && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {[sess.myAnswer, sess.partnerAnswer].filter(Boolean).map((ans) => (
                        <div
                          key={ans!.id}
                          className="rounded-2xl bg-black/55 border border-white/[0.07] px-3 py-2.5 text-xs space-y-1.5"
                        >
                          <span className="font-semibold text-zinc-300 block">{ans!.userName}</span>
                          {ans!.hasPhoto && (
                            <QuestionPhotoImg
                              answerId={ans!.id}
                              thumbnailUrl={ans!.thumbnailUrl}
                              className="w-full max-h-32 object-cover rounded-xl"
                            />
                          )}
                          {(ans!.selectedPartnerName || ans!.answerText) && (
                            <p className="text-zinc-200 leading-snug whitespace-pre-wrap">
                              {ans!.selectedPartnerName
                                ? `Picked ${ans!.selectedPartnerName}${ans!.answerText ? ` — ${ans!.answerText}` : ''}`
                                : ans!.answerText}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Inline Chat History */}
                  <div className="rounded-2xl bg-black/45 border border-white/[0.06] p-3 space-y-2.5">
                    {followUpMessages.length > 0 ? (
                      <div className="space-y-2">
                        {followUpMessages.map((msg) => {
                          const mine = msg.senderId === currentUserId;
                          return (
                            <div
                              key={msg.id}
                              className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}
                            >
                              <div
                                className={`max-w-[88%] rounded-2xl px-3 py-2 text-xs leading-snug border ${
                                  mine
                                    ? 'bg-accent-500/15 border-accent-500/30 text-white'
                                    : 'bg-white/[0.05] border-white/[0.08] text-zinc-100'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2 text-[10px] text-zinc-400 mb-0.5">
                                  <span className="font-semibold text-zinc-300">{msg.senderName}</span>
                                  <span>{formatClock(msg.createdAt)}</span>
                                </div>
                                <p className="whitespace-pre-wrap break-words">{msg.body}</p>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-[11px] text-zinc-500">
                        {allMessages.length > 0
                          ? 'Answers saved to chat · No follow-up messages yet'
                          : 'Chat thread ready'}
                      </p>
                    )}

                    {sess.chatThreadId && (
                      <div className="flex justify-end pt-0.5">
                        <button
                          type="button"
                          onClick={() => onOpenChatThread(sess.chatThreadId!)}
                          className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.07] hover:bg-white/[0.13] border border-white/10 px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                        >
                          <MessageCircle className="w-3.5 h-3.5 text-accent-300" />
                          <span>{followUpMessages.length > 0 ? 'Continue Chat' : 'Open Chat'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      ))}

      {hasMore && (
        <div className="pt-2 flex justify-center">
          <Button
            variant="secondary"
            size="sm"
            disabled={loadingMore}
            onClick={() => void fetchPage(items.length, true)}
          >
            {loadingMore ? 'Loading…' : 'Load more'}
          </Button>
        </div>
      )}
    </div>
  );
};
