import React, { useCallback, useEffect, useState } from 'react';
import { ChevronRight, Loader2, MessageCircle, Search, X } from 'lucide-react';
import { QUESTION_COLLECTIONS } from '../../../shared/questions';
import { api } from '../../services/apiClient';
import type { QuestionSessionDoc, QuestionType } from '../../types';
import { Button } from '../ui';

interface Props {
  onOpenSession: (session: QuestionSessionDoc) => void;
  onOpenChatThread: (threadId: string) => void;
  refreshToken: number;
}

const TYPE_FILTERS: Array<{ id: QuestionType | 'all'; label: string }> = [
  { id: 'all', label: 'All Types' },
  { id: 'text', label: 'Text' },
  { id: 'wml', label: 'Who’s More Likely' },
  { id: 'photo', label: 'Photo' },
];

export const QuestionHistoryView: React.FC<Props> = ({
  onOpenSession,
  onOpenChatThread,
  refreshToken,
}) => {
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [collection, setCollection] = useState<string>('all');
  const [questionType, setQuestionType] = useState<QuestionType | 'all'>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [items, setItems] = useState<QuestionSessionDoc[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => setSearchQuery(searchInput.trim()), 280);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const fetchPage = useCallback(
    async (offset: number, append: boolean) => {
      if (append) setLoadingMore(true);
      else setLoading(true);
      try {
        const res = await api.questions.history({
          collection: collection === 'all' ? undefined : collection,
          questionType: questionType === 'all' ? undefined : questionType,
          search: searchQuery || undefined,
          fromDate: fromDate || undefined,
          toDate: toDate || undefined,
          limit: 20,
          offset,
        });
        setItems((prev) => (append ? [...prev, ...res.sessions] : res.sessions));
        setTotal(res.total);
        setHasMore(res.hasMore);
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [collection, questionType, searchQuery, fromDate, toDate]
  );

  useEffect(() => {
    void fetchPage(0, false);
  }, [fetchPage, refreshToken]);

  return (
    <div className="space-y-4">
      {/* Search + Collection + Type Filters */}
      <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-3.5 space-y-3">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search completed questions or answers…"
              className="w-full h-10 rounded-2xl bg-black/60 border border-white/[0.08] pl-9 pr-8 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-accent-400/50"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <select
            aria-label="Filter by collection"
            value={collection}
            onChange={(e) => setCollection(e.target.value)}
            className="h-10 rounded-2xl bg-black/60 border border-white/[0.08] px-3 text-xs font-medium text-zinc-200 focus:outline-none focus:border-accent-400/50"
          >
            <option value="all">All Collections</option>
            {QUESTION_COLLECTIONS.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.title}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-[11px] text-zinc-400">
            <span>From</span>
            <input
              type="date"
              aria-label="From date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="h-8 rounded-xl bg-black/60 border border-white/[0.08] px-2.5 text-xs text-zinc-200 focus:outline-none focus:border-accent-400/50 [color-scheme:dark]"
            />
          </label>
          <label className="flex items-center gap-1.5 text-[11px] text-zinc-400">
            <span>To</span>
            <input
              type="date"
              aria-label="To date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="h-8 rounded-xl bg-black/60 border border-white/[0.08] px-2.5 text-xs text-zinc-200 focus:outline-none focus:border-accent-400/50 [color-scheme:dark]"
            />
          </label>
          {(fromDate || toDate) && (
            <button
              type="button"
              onClick={() => {
                setFromDate('');
                setToDate('');
              }}
              className="text-[11px] font-medium text-accent-300 hover:text-accent-200 cursor-pointer"
            >
              Clear dates
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {TYPE_FILTERS.map((tf) => {
            const active = questionType === tf.id;
            return (
              <button
                key={tf.id}
                type="button"
                onClick={() => setQuestionType(tf.id)}
                className={`min-h-[32px] px-3 rounded-full text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'bg-white text-zinc-950 font-semibold'
                    : 'bg-white/[0.05] text-zinc-400 hover:text-white hover:bg-white/[0.09]'
                }`}
              >
                {tf.label}
              </button>
            );
          })}
          {!loading && (
            <span className="ml-auto text-[11px] text-zinc-500 whitespace-nowrap pl-2">
              {total} {total === 1 ? 'memory' : 'memories'}
            </span>
          )}
        </div>
      </div>

      {/* History List */}
      {loading ? (
        <div className="py-12 flex justify-center">
          <Loader2 className="w-6 h-6 text-accent-400 animate-spin" />
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.07] p-8 text-center space-y-1.5">
          <p className="text-sm font-semibold text-white">No completed questions yet</p>
          <p className="text-xs text-zinc-400">
            Once both of you answer a question, it unlocks permanently here and in Chat.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((sess) => (
            <div
              key={sess.id}
              className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 space-y-3 hover:border-white/15 transition-colors"
            >
              <div className="flex items-start justify-between gap-3">
                <button
                  type="button"
                  onClick={() => onOpenSession(sess)}
                  className="text-left min-w-0 flex-1 space-y-1 cursor-pointer"
                >
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400">
                    <span className="text-accent-300 font-medium">{sess.collectionTitle}</span>
                    <span>·</span>
                    <span>{sess.subcategoryTitle}</span>
                  </div>
                  <p className="text-base font-semibold text-white leading-snug">{sess.prompt}</p>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenSession(sess)}
                  aria-label="Open completed question"
                  className="w-8 h-8 rounded-full bg-white/[0.05] hover:bg-white/[0.1] flex items-center justify-center text-zinc-300 shrink-0 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              {(sess.myAnswer || sess.partnerAnswer) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {[sess.myAnswer, sess.partnerAnswer].filter(Boolean).map((ans) => (
                    <div
                      key={ans!.id}
                      className="rounded-2xl bg-black/50 border border-white/[0.06] px-3 py-2 text-xs space-y-0.5"
                    >
                      <span className="font-semibold text-zinc-300">{ans!.userName}</span>
                      <p className="text-zinc-400 line-clamp-2">
                        {ans!.selectedPartnerName
                          ? `Picked: ${ans!.selectedPartnerName}${ans!.answerText ? ` — ${ans!.answerText}` : ''}`
                          : ans!.hasPhoto && !ans!.answerText
                            ? '📷 Shared a photo answer'
                            : ans!.answerText}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              {sess.chatThreadId && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => onOpenChatThread(sess.chatThreadId!)}
                    className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 px-3 py-1 text-xs font-medium text-zinc-200 cursor-pointer"
                  >
                    <MessageCircle className="w-3.5 h-3.5 text-accent-300" />
                    <span>Open Chat</span>
                  </button>
                </div>
              )}
            </div>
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
      )}
    </div>
  );
};
