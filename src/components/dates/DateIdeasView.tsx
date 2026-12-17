// Shared Future Date Ideas wishlist with optional Drive reference image, custom details & Partner Invites.
import React, { useEffect, useRef, useState } from 'react';
import { Check, MessageCircle, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import { api } from '../../services/apiClient';
import { DATE_VIBE_TAGS } from '../../../shared/dates';
import type { DateCustomField, DateIdeaDoc, DatesBundle, WorkspaceDriveInfo } from '../../types';
import { Button, Field, Sheet, TextArea, TextInput, useToast } from '../ui';
import { DrivePhotoImg } from './DrivePhotoImg';
import { DateRequestModal } from './DateRequestModal';
import { CustomFieldsEditor } from './CustomFieldsEditor';

interface DateIdeasViewProps {
  ideas: DateIdeaDoc[];
  drive: WorkspaceDriveInfo;
  hasPartner: boolean;
  todayDate: string;
  openCreateToken?: number;
  onBundleChange: (bundle: DatesBundle) => void;
  onOpenChatThread?: (threadId: string) => void;
}

export const DateIdeasView: React.FC<DateIdeasViewProps> = ({
  ideas,
  drive,
  hasPartner,
  todayDate,
  openCreateToken = 0,
  onBundleChange,
  onOpenChatThread,
}) => {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<DateIdeaDoc | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [estimatedBudget, setEstimatedBudget] = useState('');
  const [notes, setNotes] = useState('');
  const [vibeTags, setVibeTags] = useState<string[]>([]);
  const [customFields, setCustomFields] = useState<DateCustomField[]>([]);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState<{ ideaId: string; pct: number } | null>(null);
  const [inviteIdea, setInviteIdea] = useState<DateIdeaDoc | null>(null);

  const openCreate = () => {
    setEditing(null);
    setTitle('');
    setDescription('');
    setEstimatedBudget('');
    setNotes('');
    setVibeTags([]);
    setCustomFields([]);
    setSheetOpen(true);
  };

  useEffect(() => {
    if (openCreateToken > 0) openCreate();
  }, [openCreateToken]);

  const openEdit = (idea: DateIdeaDoc) => {
    setEditing(idea);
    setTitle(idea.title);
    setDescription(idea.description);
    setEstimatedBudget(idea.estimatedBudget);
    setNotes(idea.notes);
    setVibeTags(idea.vibeTags);
    setCustomFields(idea.customFields ?? []);
    setSheetOpen(true);
  };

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
      if (editing) {
        const next = await api.dates.updateIdea(editing.id, payload);
        onBundleChange(next);
        toast('Idea updated');
      } else {
        const res = await api.dates.createIdea(payload);
        onBundleChange(res.bundle);
        toast('Added to wishlist');
      }
      setSheetOpen(false);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save idea.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    setSaving(true);
    try {
      const next = await api.dates.deleteIdea(id);
      onBundleChange(next);
      toast('Idea deleted');
      setSheetOpen(false);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not delete idea.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleUploadRef = async (ideaId: string, file: File | undefined) => {
    if (!file) return;
    if (drive.status !== 'connected') {
      toast('Connect your shared Google Drive in Settings to attach images.', 'error');
      return;
    }
    setUploading({ ideaId, pct: 5 });
    try {
      const next = await api.dates.uploadPhotoToDrive(
        file,
        { targetType: 'idea', targetId: ideaId },
        (pct) => setUploading({ ideaId, pct })
      );
      onBundleChange(next);
      toast('Image saved to Google Drive');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not upload image.', 'error');
    } finally {
      setUploading(null);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const toggleTag = (tag: string) => {
    setVibeTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));
  };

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
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          {ideas.map((idea) => {
            const ideaProgress = uploading?.ideaId === idea.id ? uploading.pct : null;
            return (
              <div
                key={idea.id}
                className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 space-y-3 flex flex-col justify-between"
              >
                <div className="space-y-3">
                  {(idea.refDriveFileId || idea.refThumbnailUrl || ideaProgress !== null) && (
                    <div className="relative aspect-[16/9] rounded-2xl overflow-hidden bg-zinc-950 border border-white/10">
                      {(idea.refDriveFileId || idea.refThumbnailUrl) && (
                        <DrivePhotoImg
                          photoId={idea.id}
                          thumbnailUrl={idea.refThumbnailUrl}
                          alt={idea.title}
                          className="w-full h-full object-cover"
                        />
                      )}
                      {ideaProgress !== null && (
                        <div className="absolute inset-0 bg-black/70 flex flex-col items-center justify-center gap-2 p-6">
                          <span className="text-xs font-mono font-semibold text-white">{ideaProgress}%</span>
                          <div className="w-full max-w-[180px] h-1.5 rounded-full bg-white/15 overflow-hidden">
                            <div className="h-full bg-accent-400 transition-all" style={{ width: `${ideaProgress}%` }} />
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {idea.status === 'scheduled' && (
                          <span className="px-2 py-0.5 rounded-full bg-accent-500/15 border border-accent-400/35 text-[10px] font-semibold text-accent-300 flex items-center gap-1">
                            <Check className="w-2.5 h-2.5" /> Scheduled
                          </span>
                        )}
                        {idea.status === 'requested' && (
                          <span className="px-2 py-0.5 rounded-full bg-white/[0.1] border border-white/20 text-[10px] font-semibold text-white">
                            Invite Open
                          </span>
                        )}
                        {idea.estimatedBudget && (
                          <span className="px-2 py-0.5 rounded-full bg-white/[0.05] border border-white/10 text-[10px] font-mono text-zinc-300">
                            {idea.estimatedBudget}
                          </span>
                        )}
                      </div>
                      <h4 className="text-base font-bold font-display text-white">{idea.title}</h4>
                    </div>

                    <button
                      type="button"
                      onClick={() => openEdit(idea)}
                      aria-label="Edit idea"
                      className="w-8 h-8 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-zinc-300 flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {idea.description && (
                    <p className="text-xs text-zinc-300 leading-relaxed whitespace-pre-wrap">{idea.description}</p>
                  )}
                  {idea.notes && (
                    <p className="text-xs text-zinc-400 italic leading-relaxed">{idea.notes}</p>
                  )}
                  {(idea.vibeTags.length > 0 || idea.customFields.length > 0) && (
                    <div className="flex flex-wrap gap-1.5">
                      {idea.vibeTags.map((t) => (
                        <span
                          key={t}
                          className="px-2.5 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.08] text-[10px] font-medium text-zinc-300"
                        >
                          {t}
                        </span>
                      ))}
                      {idea.customFields.map((cf, i) => (
                        <span
                          key={i}
                          className="px-2.5 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.08] text-[10px] text-zinc-300"
                        >
                          {cf.label}: {cf.value}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
                  <div className="flex items-center gap-1.5">
                    {drive.status === 'connected' && (
                      <button
                        type="button"
                        disabled={Boolean(uploading)}
                        onClick={() => {
                          setEditing(idea);
                          fileRef.current?.click();
                        }}
                        className="h-9 px-3 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-[11px] font-medium text-zinc-300 flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>{idea.refDriveFileId ? 'Replace Image' : 'Image'}</span>
                      </button>
                    )}
                    {hasPartner && onOpenChatThread && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const { threadId } = await api.dates.openEntryChat('idea', idea.id);
                            onOpenChatThread(threadId);
                          } catch (err) {
                            toast(err instanceof Error ? err.message : 'Could not open chat.', 'error');
                          }
                        }}
                        aria-label="Discuss idea in Chat"
                        className="h-9 px-3 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-[11px] font-medium text-zinc-300 flex items-center gap-1.5 cursor-pointer"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>Chat</span>
                      </button>
                    )}
                    {drive.status !== 'connected' && (!hasPartner || !onOpenChatThread) && (
                      <span className="text-[11px] text-zinc-500">Wishlist</span>
                    )}
                  </div>

                  {hasPartner && idea.status !== 'requested' && (
                    <button
                      type="button"
                      onClick={() => setInviteIdea(idea)}
                      className="h-9 px-4 rounded-full bg-accent-500/20 hover:bg-accent-500/30 border border-accent-400/40 text-xs font-semibold text-accent-200 transition-colors cursor-pointer"
                    >
                      Invite Partner
                    </button>
                  )}
                </div>
              </div>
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
          const targetId = editing?.id;
          if (targetId) void handleUploadRef(targetId, e.target.files?.[0]);
        }}
      />

      <Sheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title={editing ? 'Edit Date Idea' : 'New Date Idea'}
        description="Save a place or experience — only title is required"
      >
        <form onSubmit={handleSave} className="space-y-4 pb-2">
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
              {DATE_VIBE_TAGS.map((tag) => {
                const active = vibeTags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleTag(tag)}
                    className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
                      active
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
            {editing && (
              <Button
                type="button"
                variant="ghost"
                className="text-rose-300"
                leading={<Trash2 className="w-4 h-4" />}
                onClick={() => void handleDelete(editing.id)}
                disabled={saving}
              >
                Delete
              </Button>
            )}
            <Button type="submit" block loading={saving}>
              {editing ? 'Save Changes' : 'Add to Wishlist'}
            </Button>
          </div>
        </form>
      </Sheet>

      <DateRequestModal
        open={Boolean(inviteIdea)}
        mode="send"
        ideaTitle={inviteIdea?.title || ''}
        ideaId={inviteIdea?.id}
        defaultDate={todayDate}
        onClose={() => setInviteIdea(null)}
        onBundleChange={onBundleChange}
      />
    </div>
  );
};
