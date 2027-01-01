// Shared Future Date Ideas 2-col tiles + FullScreenDateModal for gallery preview,
// Custom Fields, random idea pick, Chat, and Partner Date Invites.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronRight, MessageCircle, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import { api } from '../../services/apiClient';
import { useDatesUploadQueue } from '../../state/datesUploadQueue';
import { DATE_VIBE_TAGS } from '../../../shared/dates';
import type { DateCustomField, DateIdeaDoc, DatesBundle, WorkspaceDriveInfo } from '../../types';
import { Button, Field, HoldToConfirmButton, TextArea, TextInput, useToast } from '../ui';
import { DrivePhotoImg } from './DrivePhotoImg';
import { PhotoEditorSheet } from './PhotoEditorSheet';
import { DateRequestModal } from './DateRequestModal';
import { CustomFieldsEditor } from './CustomFieldsEditor';
import { FullScreenDateModal } from './FullScreenDateModal';
import { collectMergedVibeTags } from './bentoLayout';

interface DateIdeasViewProps {
  ideas: DateIdeaDoc[];
  drive: WorkspaceDriveInfo;
  hasPartner: boolean;
  todayDate: string;
  searchQuery: string;
  vibeFilter: string;
  openCreateToken?: number;
  onConsumedCreateToken?: () => void;
  randomSignal?: number;
  onBundleChange: (bundle: DatesBundle) => void;
  onOpenChatThread?: (threadId: string) => void;
}

export const DateIdeasView: React.FC<DateIdeasViewProps> = ({
  ideas,
  drive,
  hasPartner,
  todayDate,
  searchQuery,
  vibeFilter,
  openCreateToken = 0,
  onConsumedCreateToken,
  randomSignal = 0,
  onBundleChange,
  onOpenChatThread,
}) => {
  const toast = useToast();
  const uploadQueue = useDatesUploadQueue();
  const fileRef = useRef<HTMLInputElement>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [estimatedBudget, setEstimatedBudget] = useState('');
  const [notes, setNotes] = useState('');
  const [vibeTags, setVibeTags] = useState<string[]>([]);
  const [customFields, setCustomFields] = useState<DateCustomField[]>([]);
  const [saving, setSaving] = useState(false);
  const [inviteIdea, setInviteIdea] = useState<DateIdeaDoc | null>(null);
  const [editSource, setEditSource] = useState<Blob | null>(null);
  const [loadingEdit, setLoadingEdit] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);

  const selectedIdea: DateIdeaDoc | null = useMemo(
    () => (selectedId ? ideas.find((i) => i.id === selectedId) ?? null : null),
    [ideas, selectedId]
  );

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const vf = vibeFilter.trim().toLowerCase();
    return ideas.filter((idea) => {
      if (vf !== 'all' && !idea.vibeTags.some((t) => t.toLowerCase() === vf)) return false;
      if (!q) return true;
      return (
        idea.title.toLowerCase().includes(q) ||
        idea.description.toLowerCase().includes(q) ||
        idea.notes.toLowerCase().includes(q) ||
        idea.vibeTags.some((t) => t.toLowerCase().includes(q)) ||
        idea.customFields.some(
          (f) => f.label.toLowerCase().includes(q) || f.value.toLowerCase().includes(q)
        )
      );
    });
  }, [ideas, searchQuery, vibeFilter]);

  const populateForm = (idea: DateIdeaDoc | null) => {
    setTitle(idea?.title || '');
    setDescription(idea?.description || '');
    setEstimatedBudget(idea?.estimatedBudget || '');
    setNotes(idea?.notes || '');
    setVibeTags(idea?.vibeTags ?? []);
    setCustomFields(idea?.customFields ?? []);
  };

  const openCreate = () => {
    setSelectedId(null);
    setEditing(true);
    setConfirmDelete(false);
    populateForm(null);
    setModalOpen(true);
  };

  const openDetail = (idea: DateIdeaDoc) => {
    setSelectedId(idea.id);
    setEditing(false);
    setConfirmDelete(false);
    populateForm(idea);
    setModalOpen(true);
  };

  useEffect(() => {
    if (openCreateToken > 0) {
      openCreate();
      onConsumedCreateToken?.();
    }
  }, [openCreateToken]);

  useEffect(() => {
    if (randomSignal > 0 && ideas.length > 0) {
      const pool = ideas.filter((i) => i.status === 'wishlist');
      const source = pool.length > 0 ? pool : ideas;
      const pick = source[Math.floor(Math.random() * source.length)];
      if (pick) openDetail(pick);
    }
  }, [randomSignal]);

  useEffect(() => {
    if (selectedIdea && !editing) populateForm(selectedIdea);
  }, [selectedIdea, editing]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      toast('Add a title for this date idea.', 'error');
      return;
    }
    setSaving(true);
    try {
      const cleanCustom = customFields
        .map((f) => ({ label: f.label.trim() || 'Detail', value: f.value.trim() }))
        .filter((f) => f.value.length > 0);
      const payload = {
        title: title.trim(),
        description: description.trim(),
        estimatedBudget: estimatedBudget.trim(),
        notes: notes.trim(),
        vibeTags,
        customFields: cleanCustom,
      };
      if (selectedIdea) {
        const next = await api.dates.updateIdea(selectedIdea.id, payload);
        onBundleChange(next);
        toast('Idea updated');
        setEditing(false);
      } else {
        const res = await api.dates.createIdea(payload);
        onBundleChange(res.bundle);
        toast('Added to wishlist');
        setSelectedId(res.id);
        setEditing(false);
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save idea.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string, permanent = false) => {
    setSaving(true);
    try {
      const next = await api.dates.deleteIdea(id, permanent);
      onBundleChange(next);
      toast(permanent ? 'Idea deleted permanently' : 'Idea deleted');
      setModalOpen(false);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not delete idea.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleUploadRef = (ideaId: string, file: File | undefined) => {
    if (!file) return;
    if (drive.status !== 'connected') {
      toast('Connect your shared Google Drive in Settings to attach images.', 'error');
      return;
    }
    const targetIdea = ideas.find((i) => i.id === ideaId);
    uploadQueue.enqueueUploads({
      targetType: 'idea',
      targetId: ideaId,
      targetLabel: targetIdea?.title || 'Date Idea',
      files: [file],
    });
    toast('Uploading image in background');
    if (fileRef.current) fileRef.current.value = '';
  };

  const toggleTag = (tag: string) => {
    setVibeTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));
  };

  const active = selectedIdea;
  const activeBgUpload = active ? uploadQueue.pendingForTarget('idea', active.id)[0] ?? null : null;
  const activeProgress = activeBgUpload ? activeBgUpload.pct : null;

  return (
    <div className="space-y-4">
      {ideas.length === 0 ? (
        <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-8 text-center space-y-4">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            className="w-8 h-8 mx-auto text-accent-400"
            aria-hidden="true"
          >
            <path
              d="M12 20.2C7.2 16.4 4 12.9 4 8.9A4.4 4.4 0 0 1 8.4 4.5c1.6 0 2.9.8 3.6 2 .7-1.2 2-2 3.6-2A4.4 4.4 0 0 1 20 8.9c0 4-3.2 7.5-8 11.3Z"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
          </svg>
          <div className="space-y-1">
            <h4 className="text-base font-bold font-display text-white">Your shared wishlist is empty</h4>
            <p className="text-xs text-zinc-400 max-w-sm mx-auto">
              Save cafés, trips, or experiences you want to try together, then send a date invite anytime.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreate}
            className="h-10 px-5 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer active:scale-95 transition-transform"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Idea
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <p className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-8 text-center text-xs text-zinc-500">
          No ideas match your current search or filter.
        </p>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          {filtered.map((idea, idx) => {
            const hasImage = Boolean(idea.refDriveFileId || idea.refThumbnailUrl);
            const fullWidthLg = idx === filtered.length - 1 && filtered.length % 2 === 1;
            return (
              <button
                key={idea.id}
                type="button"
                onClick={() => openDetail(idea)}
                className={`group w-full text-left rounded-[24px] bg-[#0A0A0F] border border-white/[0.08] hover:border-white/25 overflow-hidden transition-all cursor-pointer active:scale-[0.99] grid grid-cols-[112px_1fr] sm:grid-cols-[136px_1fr] min-h-[120px] ${
                  fullWidthLg ? 'lg:col-span-2' : ''
                }`}
              >
                {/* Left Bento Reference Photo or Editorial Wishlist Cover */}
                {hasImage ? (
                  <div className="relative h-full min-h-[120px] bg-zinc-950 border-r border-white/[0.08] overflow-hidden">
                    <DrivePhotoImg
                      photoId={idea.id}
                      thumbnailUrl={idea.refThumbnailUrl}
                      version={idea.refPhotoVersion}
                      alt={idea.title}
                      className="absolute inset-0 w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.04]"
                    />
                  </div>
                ) : (
                  <div className="relative h-full min-h-[120px] bg-gradient-to-br from-accent-500/15 via-white/[0.03] to-black border-r border-white/[0.07] p-3 flex flex-col justify-between">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-accent-400 truncate">
                      {idea.vibeTags[0] || 'Wishlist'}
                    </span>
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      className="w-6 h-6 text-accent-300/80 my-auto"
                      aria-hidden="true"
                    >
                      <path
                        d="M12 20.2C7.2 16.4 4 12.9 4 8.9A4.4 4.4 0 0 1 8.4 4.5c1.6 0 2.9.8 3.6 2 .7-1.2 2-2 3.6-2A4.4 4.4 0 0 1 20 8.9c0 4-3.2 7.5-8 11.3Z"
                        stroke="currentColor"
                        strokeWidth="1.6"
                        strokeLinejoin="round"
                      />
                    </svg>
                    <span className="text-[10px] font-mono text-zinc-400 truncate">
                      {idea.estimatedBudget || 'Any budget'}
                    </span>
                  </div>
                )}

                {/* Right Bento Details Cell */}
                <div className="p-3.5 sm:p-4 flex flex-col justify-between gap-2 min-w-0">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {idea.status === 'scheduled' ? (
                          <span className="px-2 py-0.5 rounded-full bg-accent-500/15 border border-accent-400/35 text-[10px] font-semibold text-accent-300 inline-flex items-center gap-1">
                            <Check className="w-2.5 h-2.5" /> Scheduled
                          </span>
                        ) : idea.status === 'requested' ? (
                          <span className="px-2 py-0.5 rounded-full bg-white/[0.1] border border-white/20 text-[10px] font-semibold text-white">
                            Invite Open
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full bg-white/[0.05] border border-white/10 text-[10px] font-medium text-zinc-300">
                            Wishlist
                          </span>
                        )}
                        {hasImage && idea.estimatedBudget && (
                          <span className="px-2 py-0.5 rounded-full bg-white/[0.05] border border-white/10 text-[10px] font-mono text-zinc-300">
                            {idea.estimatedBudget}
                          </span>
                        )}
                      </div>
                      <ChevronRight className="w-4 h-4 text-zinc-500 group-hover:text-white transition-colors shrink-0" />
                    </div>

                    <h4 className="text-[15px] font-bold font-display text-white line-clamp-2 leading-snug">
                      {idea.title}
                    </h4>
                    {idea.description && (
                      <p className="text-xs text-zinc-400 line-clamp-2 leading-relaxed">{idea.description}</p>
                    )}
                  </div>

                  {idea.vibeTags.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {idea.vibeTags.slice(0, 3).map((t) => (
                        <span
                          key={t}
                          className="px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.08] text-[10px] text-zinc-300"
                        >
                          {t}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          if (active) void handleUploadRef(active.id, e.target.files?.[0]);
        }}
      />

      {/* Full-Screen Date Idea View & Editor */}
      <FullScreenDateModal
        open={modalOpen}
        onClose={() => {
          if (active && editing) {
            setEditing(false);
          } else {
            setModalOpen(false);
          }
        }}
        dismissible={!saving && !editSource && !inviteIdea}
        eyebrow={active ? (editing ? 'EDIT IDEA' : 'DATE IDEA') : 'NEW IDEA'}
        title={active ? (editing ? 'Edit Date Idea' : active.title) : 'New Date Idea'}
        subtitle={
          active && !editing
            ? [
                active.status === 'scheduled'
                  ? 'Scheduled'
                  : active.status === 'requested'
                    ? 'Invite Open'
                    : 'Wishlist',
                active.estimatedBudget,
              ]
                .filter(Boolean)
                .join(' · ')
            : 'Save a place or experience — only title is required'
        }
        headerAction={
          active && !editing ? (
            <div className="flex items-center gap-1.5">
              {hasPartner && onOpenChatThread && (
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const { threadId } = await api.dates.openEntryChat('idea', active.id);
                      setModalOpen(false);
                      onOpenChatThread(threadId);
                    } catch (err) {
                      toast(err instanceof Error ? err.message : 'Could not open chat.', 'error');
                    }
                  }}
                  title="Discuss idea in Chat"
                  aria-label="Discuss idea in Chat"
                  className="w-9 h-9 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-zinc-200 flex items-center justify-center cursor-pointer"
                >
                  <MessageCircle className="w-4 h-4" />
                </button>
              )}
              <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
                Edit
              </Button>
            </div>
          ) : undefined
        }
      >
        {editing || !active ? (
          <form onSubmit={handleSave} className="space-y-4">
            <Field label="Idea Title">
              {(props) => (
                <TextInput
                  {...props}
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Kankaria sunset walk, Sabarmati pottery, Manek Chowk midnight food..."
                  maxLength={120}
                />
              )}
            </Field>

            <Field label="Description" optional>
              {(props) => (
                <TextArea
                  {...props}
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="What makes this place special..."
                  maxLength={2000}
                />
              )}
            </Field>

            <Field label="Estimated Budget" optional>
              {(props) => (
                <TextInput
                  {...props}
                  value={estimatedBudget}
                  onChange={(e) => setEstimatedBudget(e.target.value)}
                  placeholder="e.g. ₹1,500 or Free"
                  maxLength={60}
                />
              )}
            </Field>

            <Field label="Notes" optional>
              {(props) => (
                <TextArea
                  {...props}
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Best on weekends, closes at 9 PM..."
                  maxLength={1000}
                />
              )}
            </Field>

            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-zinc-400">Vibe Tags (optional)</span>
              <div className="flex flex-wrap gap-1.5">
                {collectMergedVibeTags(DATE_VIBE_TAGS, active ? [active] : []).map((tag) => {
                  const activeTag = vibeTags.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => toggleTag(tag)}
                      className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
                        activeTag
                          ? 'bg-accent-500/20 border-accent-400/45 text-accent-200'
                          : 'bg-white/[0.04] border-white/10 text-zinc-400 hover:text-white'
                      }`}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
            </div>

            <CustomFieldsEditor
              fields={customFields}
              onChange={setCustomFields}
              suggestions={['Location', 'Link', 'Best time', 'Notes']}
            />

            <div className="flex items-center gap-2 pt-2">
              {active && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setEditing(false)}
                  disabled={saving}
                >
                  Cancel
                </Button>
              )}
              <Button type="submit" block loading={saving}>
                {active ? 'Save Changes' : 'Add to Wishlist'}
              </Button>
            </div>
          </form>
        ) : (
          <div className="space-y-5">
            {(active.refDriveFileId || active.refThumbnailUrl || activeProgress !== null) && (
              <div className="relative aspect-[16/10] rounded-3xl overflow-hidden bg-zinc-950 border border-white/10">
                {(active.refDriveFileId || active.refThumbnailUrl) && (
                  <DrivePhotoImg
                    photoId={active.id}
                    thumbnailUrl={active.refThumbnailUrl}
                    version={active.refPhotoVersion}
                    alt={active.title}
                    className="w-full h-full object-cover"
                  />
                )}
                {active.refDriveFileId && activeProgress === null && (
                  <button
                    type="button"
                    disabled={loadingEdit}
                    onClick={async () => {
                      setLoadingEdit(true);
                      try {
                        const blob = await api.dates.fetchOriginalBlob(active.id, active.refPhotoVersion);
                        setEditSource(blob);
                      } catch (err) {
                        toast(err instanceof Error ? err.message : 'Could not load original photo.', 'error');
                      } finally {
                        setLoadingEdit(false);
                      }
                    }}
                    className="absolute bottom-3 right-3 h-8 px-3 rounded-full bg-black/75 hover:bg-black/90 border border-white/15 text-[11px] font-semibold text-white flex items-center gap-1.5 backdrop-blur-sm cursor-pointer disabled:opacity-50"
                  >
                    <Pencil className="w-3 h-3" />
                    <span>{loadingEdit ? 'Loading…' : 'Edit'}</span>
                  </button>
                )}
                {activeProgress !== null && (
                  <div className="absolute inset-0 bg-black/75 flex flex-col items-center justify-center gap-2 p-6">
                    <span className="text-xs font-mono font-semibold text-white">{activeProgress}%</span>
                    <div className="w-full max-w-[200px] h-1.5 rounded-full bg-white/15 overflow-hidden">
                      <div className="h-full bg-accent-400 transition-all" style={{ width: `${activeProgress}%` }} />
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {active.vibeTags.map((t) => (
                <span
                  key={t}
                  className="px-3 py-1 rounded-full bg-white/[0.05] border border-white/[0.08] text-xs font-medium text-zinc-200"
                >
                  {t}
                </span>
              ))}
              {active.estimatedBudget && (
                <span className="px-3 py-1 rounded-full bg-accent-500/15 border border-accent-400/35 text-xs font-mono text-accent-300">
                  {active.estimatedBudget}
                </span>
              )}
            </div>

            {(active.description || active.notes || active.customFields.length > 0) && (
              <div className="rounded-[24px] bg-[#0A0A0F] border border-white/[0.08] p-3.5 space-y-3">
                {active.description && (
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">About</p>
                    <p className="text-sm text-zinc-200 mt-0.5 leading-relaxed whitespace-pre-wrap">
                      {active.description}
                    </p>
                  </div>
                )}
                {active.notes && (
                  <div className="rounded-[9px] bg-white/[0.03] border border-white/[0.08] p-3">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 mb-1">Notes</p>
                    <p className="text-xs text-zinc-200 leading-relaxed whitespace-pre-wrap">{active.notes}</p>
                  </div>
                )}
                {active.customFields.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 border-t border-white/[0.06]">
                    {active.customFields.map((cf, idx) => (
                      <div key={idx} className="rounded-xl bg-white/[0.03] px-3 py-2">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">{cf.label}</p>
                        <p className="text-xs text-zinc-200 mt-0.5">{cf.value}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {drive.status === 'connected' && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={Boolean(activeBgUpload && activeBgUpload.status !== 'failed')}
                  leading={<Upload className="w-4 h-4" />}
                  onClick={() => fileRef.current?.click()}
                >
                  {active.refDriveFileId ? 'Replace Photo' : 'Attach Reference Photo'}
                </Button>
              )}
              {hasPartner && active.status !== 'requested' && (
                <Button
                  type="button"
                  onClick={() => setInviteIdea(active)}
                >
                  Invite Partner
                </Button>
              )}
            </div>

            <div className="pt-3 border-t border-white/[0.06]">
              {confirmDelete ? (
                <div className="rounded-[22px] bg-rose-500/10 border border-rose-400/30 p-3 space-y-2.5">
                  <p className="text-xs font-semibold text-rose-100">Delete this idea from your wishlist?</p>
                  <div
                    className={`grid gap-2 items-center ${
                      active.refDriveFileId
                        ? 'grid-cols-[auto_auto_minmax(0,1fr)]'
                        : 'grid-cols-[auto_minmax(0,1fr)]'
                    }`}
                  >
                    <Button
                      size="sm"
                      variant="secondary"
                      className="!rounded-[9px] !px-3 !text-xs whitespace-nowrap"
                      disabled={saving}
                      onClick={() => setConfirmDelete(false)}
                    >
                      Keep
                    </Button>
                    {active.refDriveFileId && (
                      <Button
                        size="sm"
                        variant="secondary"
                        className="!rounded-[9px] !px-3.5 !text-xs whitespace-nowrap"
                        disabled={saving}
                        loading={saving}
                        onClick={() => void handleDelete(active.id, false)}
                      >
                        Trash
                      </Button>
                    )}
                    <HoldToConfirmButton
                      size="sm"
                      radius={9}
                      block
                      tone="danger"
                      className="!px-3 !text-xs"
                      label="Delete Permanently"
                      holdMessage="Hold to Delete Idea Permanently"
                      holdingLabel="Deleting…"
                      loading={saving}
                      onConfirm={() => handleDelete(active.id, true)}
                    />
                  </div>
                </div>
              ) : (
                <Button
                  block
                  variant="ghost"
                  size="sm"
                  className="text-rose-300"
                  leading={<Trash2 className="w-4 h-4" />}
                  onClick={() => setConfirmDelete(true)}
                >
                  Delete Idea
                </Button>
              )}
            </div>
          </div>
        )}
      </FullScreenDateModal>

      <DateRequestModal
        open={Boolean(inviteIdea)}
        mode="send"
        ideaTitle={inviteIdea?.title || ''}
        ideaId={inviteIdea?.id}
        defaultDate={todayDate}
        onClose={() => setInviteIdea(null)}
        onBundleChange={onBundleChange}
      />

      {active && (
        <PhotoEditorSheet
          open={Boolean(editSource)}
          source={editSource}
          sourceName={`${active.title || 'idea'}.jpg`}
          saving={savingEdit}
          onCancel={() => setEditSource(null)}
          onSave={async (result) => {
            setSavingEdit(true);
            try {
              const next = await api.dates.replacePhotoInDrive(
                result.blob,
                { targetType: 'idea', targetId: active.id },
                {
                  mimeType: result.mimeType,
                  width: result.width,
                  height: result.height,
                  thumbnailData: result.thumbnailData,
                }
              );
              onBundleChange(next);
              setEditSource(null);
              toast('Reference photo updated in Google Drive');
            } catch (err) {
              toast(err instanceof Error ? err.message : 'Could not update photo in Drive.', 'error');
            } finally {
              setSavingEdit(false);
            }
          }}
        />
      )}
    </div>
  );
};
