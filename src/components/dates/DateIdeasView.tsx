// Shared Future Date Ideas wishlist with optional Drive reference image & "Invite Partner" trigger.
import React, { useRef, useState } from 'react';
import { Camera, Check, Edit3, Heart, Loader2, Plus, Send, Sparkles, Trash2 } from 'lucide-react';
import { api } from '../../services/apiClient';
import { DATE_VIBE_TAGS } from '../../../shared/dates';
import type { DateIdeaDoc, DatesBundle, WorkspaceDriveInfo } from '../../types';
import { Button, Field, Sheet, TextArea, TextInput, useToast } from '../ui';
import { DrivePhotoImg } from './DrivePhotoImg';
import { DateRequestModal } from './DateRequestModal';

interface DateIdeasViewProps {
  ideas: DateIdeaDoc[];
  drive: WorkspaceDriveInfo;
  hasPartner: boolean;
  todayDate: string;
  onBundleChange: (bundle: DatesBundle) => void;
}

export const DateIdeasView: React.FC<DateIdeasViewProps> = ({
  ideas,
  drive,
  hasPartner,
  todayDate,
  onBundleChange,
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
  const [saving, setSaving] = useState(false);
  const [uploadingIdeaId, setUploadingIdeaId] = useState<string | null>(null);
  const [inviteIdea, setInviteIdea] = useState<DateIdeaDoc | null>(null);

  const openCreate = () => {
    setEditing(null);
    setTitle('');
    setDescription('');
    setEstimatedBudget('');
    setNotes('');
    setVibeTags([]);
    setSheetOpen(true);
  };

  const openEdit = (idea: DateIdeaDoc) => {
    setEditing(idea);
    setTitle(idea.title);
    setDescription(idea.description);
    setEstimatedBudget(idea.estimatedBudget);
    setNotes(idea.notes);
    setVibeTags(idea.vibeTags);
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
      const payload = {
        title: title.trim(),
        description: description.trim(),
        estimatedBudget: estimatedBudget.trim(),
        notes: notes.trim(),
        vibeTags,
      };
      if (editing) {
        const next = await api.dates.updateIdea(editing.id, payload);
        onBundleChange(next);
        toast('Idea updated');
      } else {
        const res = await api.dates.createIdea(payload);
        onBundleChange(res.bundle);
        toast('Saved to wishlist');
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
    setUploadingIdeaId(ideaId);
    try {
      const next = await api.dates.uploadPhotoToDrive(file, { targetType: 'idea', targetId: ideaId });
      onBundleChange(next);
      toast('Reference image saved to Google Drive');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not upload image.', 'error');
    } finally {
      setUploadingIdeaId(null);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const toggleTag = (tag: string) => {
    setVibeTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold font-display text-white">Date Wishlist</h3>
          <p className="text-[11px] text-zinc-400">Places & experiences to dream about together</p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="h-10 px-4 rounded-2xl bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-bold flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer active:scale-95"
        >
          <Plus className="w-4 h-4" />
          <span>Add Idea</span>
        </button>
      </div>

      {ideas.length === 0 ? (
        <div className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-8 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-rose-500/15 border border-rose-400/30 text-rose-300 flex items-center justify-center mx-auto">
            <Sparkles className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h4 className="text-base font-bold text-white">Save places you want to try together</h4>
            <p className="text-xs text-zinc-400 max-w-sm mx-auto">
              Keep spots, cafes, and spontaneous adventures here, then send a cute invite anytime.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreate}
            className="h-10 px-5 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add First Idea
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          {ideas.map((idea) => {
            const isUploading = uploadingIdeaId === idea.id;
            return (
              <div
                key={idea.id}
                className="rounded-3xl bg-[#0A0A0F] border border-white/[0.08] p-4 space-y-3 flex flex-col justify-between"
              >
                <div className="space-y-3">
                  {(idea.refDriveFileId || idea.refThumbnailUrl) && (
                    <div className="relative aspect-[16/9] rounded-2xl overflow-hidden bg-zinc-950 border border-white/10">
                      <DrivePhotoImg
                        photoId={idea.id}
                        thumbnailUrl={idea.refThumbnailUrl}
                        alt={idea.title}
                        className="w-full h-full object-cover"
                      />
                    </div>
                  )}

                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {idea.status === 'scheduled' && (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/35 text-[10px] font-semibold text-emerald-300 flex items-center gap-1">
                            <Check className="w-2.5 h-2.5" /> Scheduled
                          </span>
                        )}
                        {idea.status === 'requested' && (
                          <span className="px-2 py-0.5 rounded-full bg-rose-500/15 border border-rose-400/35 text-[10px] font-semibold text-rose-200 flex items-center gap-1">
                            <Heart className="w-2.5 h-2.5 fill-current" /> Invite Open
                          </span>
                        )}
                        {idea.estimatedBudget && (
                          <span className="px-2 py-0.5 rounded-full bg-white/[0.06] border border-white/10 text-[10px] font-mono text-zinc-300">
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
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {idea.description && (
                    <p className="text-xs text-zinc-300 leading-relaxed whitespace-pre-wrap">{idea.description}</p>
                  )}
                  {idea.notes && (
                    <p className="text-xs text-zinc-400 italic leading-relaxed">{idea.notes}</p>
                  )}
                  {idea.vibeTags.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {idea.vibeTags.map((t) => (
                        <span
                          key={t}
                          className="px-2.5 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.08] text-[10px] font-medium text-zinc-300"
                        >
                          {t}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
                  {drive.status === 'connected' ? (
                    <button
                      type="button"
                      disabled={isUploading}
                      onClick={() => {
                        setEditing(idea);
                        fileRef.current?.click();
                      }}
                      className="h-9 px-3 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-[11px] font-medium text-zinc-300 flex items-center gap-1.5 cursor-pointer"
                    >
                      {isUploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5" />}
                      <span>{idea.refDriveFileId ? 'Change Image' : 'Add Ref Image'}</span>
                    </button>
                  ) : (
                    <span className="text-[11px] text-zinc-500">Wishlist idea</span>
                  )}

                  {hasPartner && idea.status !== 'requested' && (
                    <button
                      type="button"
                      onClick={() => setInviteIdea(idea)}
                      className="h-9 px-3.5 rounded-full bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-xs font-semibold text-rose-200 flex items-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Invite Partner</span>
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
        description="Only a title is required"
      >
        <form onSubmit={handleSave} className="space-y-4 pb-2">
          <Field label="Idea Title">
            {(props) => (
              <TextInput
                {...props}
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Stargazing picnic, Late-night ramen, Art museum..."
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
                        ? 'bg-rose-500/20 border-rose-400/45 text-rose-200'
                        : 'bg-white/[0.04] border-white/10 text-zinc-400 hover:text-white'
                    }`}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
          </div>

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
