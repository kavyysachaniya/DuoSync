// Memory scrapbook sheet: create/view/edit a shared memory, upload full-res photos directly to Google Drive,
// manage cover selection, open Drive folder, or move to Google Drive Trash.
import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Calendar,
  Clock,
  ExternalLink,
  Heart,
  Loader2,
  MapPin,
  Sparkles,
  Star,
  Trash2,
} from 'lucide-react';
import { api } from '../../services/apiClient';
import { formatShortDateLabel, formatTime12h } from '../../../shared/dates';
import type { DateMemoryDoc, DatesBundle, WorkspaceDriveInfo } from '../../types';
import { Button, Field, Sheet, TextArea, TextInput, useToast } from '../ui';
import { DuoDatePicker } from '../ui/DuoDatePicker';
import { DrivePhotoImg } from './DrivePhotoImg';
import { MemoryLightbox } from './MemoryLightbox';

interface MemoryDetailSheetProps {
  open: boolean;
  memory: DateMemoryDoc | null;
  drive: WorkspaceDriveInfo;
  todayDate: string;
  onClose: () => void;
  onBundleChange: (bundle: DatesBundle) => void;
  onOpenSettings: () => void;
}

export const MemoryDetailSheet: React.FC<MemoryDetailSheetProps> = ({
  open,
  memory,
  drive,
  todayDate,
  onClose,
  onBundleChange,
  onOpenSettings,
}) => {
  const toast = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState('');
  const [memoryDate, setMemoryDate] = useState(todayDate);
  const [memoryTime, setMemoryTime] = useState('');
  const [venue, setVenue] = useState('');
  const [whereWent, setWhereWent] = useState('');
  const [description, setDescription] = useState('');
  const [moments, setMoments] = useState('');

  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [uploadingQueue, setUploadingQueue] = useState<{ name: string; pct: number } | null>(null);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  useEffect(() => {
    if (!open) return;
    setConfirmDelete(false);
    setLightboxIdx(null);
    if (memory) {
      setEditing(false);
      setTitle(memory.title);
      setMemoryDate(memory.memoryDate);
      setMemoryTime(memory.memoryTime || '');
      setVenue(memory.venue);
      setWhereWent(memory.whereWent);
      setDescription(memory.description);
      setMoments(memory.moments);
    } else {
      setEditing(true);
      setTitle('');
      setMemoryDate(todayDate);
      setMemoryTime('');
      setVenue('');
      setWhereWent('');
      setDescription('');
      setMoments('');
    }
  }, [open, memory?.id, todayDate]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        title: title.trim() || 'Untitled Memory',
        memoryDate: memoryDate || todayDate,
        memoryTime: memoryTime.trim() ? memoryTime.trim() : null,
        venue: venue.trim(),
        whereWent: whereWent.trim(),
        description: description.trim(),
        moments: moments.trim(),
      };
      if (memory) {
        const next = await api.dates.updateMemory(memory.id, payload);
        onBundleChange(next);
        setEditing(false);
        toast('Memory updated');
      } else {
        const created = await api.dates.createMemory(payload);
        onBundleChange(created.bundle);
        toast('Memory saved — add photos anytime ❤️');
        onClose();
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save memory.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handlePickPhotos = async (files: FileList | null) => {
    if (!files || files.length === 0 || !memory) return;
    if (drive.status !== 'connected') {
      toast('Connect your shared Google Drive in Settings first.', 'error');
      return;
    }
    const list = Array.from(files).slice(0, 10);
    let latest: DatesBundle | null = null;
    try {
      for (let i = 0; i < list.length; i++) {
        const file = list[i];
        setUploadingQueue({ name: `${i + 1}/${list.length} · ${file.name}`, pct: 5 });
        latest = await api.dates.uploadPhotoToDrive(
          file,
          { targetType: 'memory', targetId: memory.id },
          (pct) => setUploadingQueue({ name: `${i + 1}/${list.length} · ${file.name}`, pct })
        );
      }
      if (latest) onBundleChange(latest);
      toast(list.length === 1 ? 'Photo saved to Google Drive' : `${list.length} photos saved to Google Drive`);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not upload photo.', 'error');
    } finally {
      setUploadingQueue(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSetCover = async (photoId: string) => {
    if (!memory) return;
    try {
      const next = await api.dates.setMemoryCover(memory.id, photoId);
      onBundleChange(next);
      toast('Cover photo updated');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update cover.', 'error');
    }
  };

  const handleDeletePhoto = async (photoId: string) => {
    try {
      const next = await api.dates.deletePhoto(photoId);
      onBundleChange(next);
      toast('Photo moved to Drive Trash');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not delete photo.', 'error');
    }
  };

  const handleDeleteMemory = async () => {
    if (!memory) return;
    setSaving(true);
    try {
      const next = await api.dates.deleteMemory(memory.id);
      onBundleChange(next);
      toast('Memory deleted');
      onClose();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not delete memory.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={memory ? (editing ? 'Edit Memory' : memory.title) : 'New Memory'}
      description={
        memory && !editing
          ? [formatShortDateLabel(memory.memoryDate), memory.memoryTime ? formatTime12h(memory.memoryTime) : '', memory.venue]
              .filter(Boolean)
              .join(' · ')
          : 'All details except title are optional'
      }
      headerAction={
        memory && !editing ? (
          <div className="flex items-center gap-1.5">
            {memory.driveFolderUrl && (
              <a
                href={memory.driveFolderUrl}
                target="_blank"
                rel="noopener noreferrer"
                title="Open Google Drive folder"
                className="h-9 px-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[11px] font-semibold text-zinc-200 flex items-center gap-1.5"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Drive</span>
              </a>
            )}
            <Button size="sm" variant="secondary" onClick={() => setEditing(true)}>
              Edit
            </Button>
          </div>
        ) : undefined
      }
    >
      {editing || !memory ? (
        <form onSubmit={handleSave} className="space-y-4 pb-2">
          <Field label="Title" hint="Defaults to Untitled Memory" optional>
            {(props) => (
              <TextInput
                {...props}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Marine Drive Sunset, Coffee Run..."
                maxLength={120}
              />
            )}
          </Field>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <DuoDatePicker
              label="Date"
              value={memoryDate}
              onChange={(val) => setMemoryDate(val || todayDate)}
              clearable={false}
            />
            <Field label="Time" optional>
              {(props) => (
                <TextInput
                  {...props}
                  type="time"
                  value={memoryTime}
                  onChange={(e) => setMemoryTime(e.target.value)}
                />
              )}
            </Field>
          </div>

          <Field label="Venue / Location" optional>
            {(props) => (
              <TextInput
                {...props}
                value={venue}
                onChange={(e) => setVenue(e.target.value)}
                placeholder="Carter Road, Favorite Bakery..."
                maxLength={160}
              />
            )}
          </Field>

          <Field label="Where we went" optional>
            {(props) => (
              <TextInput
                {...props}
                value={whereWent}
                onChange={(e) => setWhereWent(e.target.value)}
                placeholder="Walked along the boardwalk then got gelato..."
                maxLength={500}
              />
            )}
          </Field>

          <Field label="What we did / Story" optional>
            {(props) => (
              <TextArea
                {...props}
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Write whatever you never want to forget..."
                maxLength={4000}
              />
            )}
          </Field>

          <Field label="Little moments & notes" optional>
            {(props) => (
              <TextArea
                {...props}
                rows={2}
                value={moments}
                onChange={(e) => setMoments(e.target.value)}
                placeholder="Inside jokes, favorite song in the car, what they wore..."
                maxLength={2000}
              />
            )}
          </Field>

          <div className="flex items-center gap-2 pt-2">
            {memory && (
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
              {memory ? 'Save Changes' : 'Save Memory'}
            </Button>
          </div>
        </form>
      ) : (
        <div className="space-y-5 pb-2">
          {/* Meta Pills */}
          <div className="flex flex-wrap gap-2 text-xs text-zinc-300">
            <span className="px-3 py-1.5 rounded-full bg-white/[0.05] border border-white/[0.08] flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-rose-300" />
              {formatShortDateLabel(memory.memoryDate)}
            </span>
            {memory.memoryTime && (
              <span className="px-3 py-1.5 rounded-full bg-white/[0.05] border border-white/[0.08] flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-zinc-400" />
                {formatTime12h(memory.memoryTime)}
              </span>
            )}
            {memory.venue && (
              <span className="px-3 py-1.5 rounded-full bg-white/[0.05] border border-white/[0.08] flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-amber-300" />
                {memory.venue}
              </span>
            )}
          </div>

          {/* Narrative Details */}
          {(memory.whereWent || memory.description || memory.moments) && (
            <div className="rounded-3xl bg-black/55 border border-white/[0.08] p-4 space-y-3">
              {memory.whereWent && (
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Where we went</p>
                  <p className="text-sm text-zinc-200 mt-0.5 leading-relaxed">{memory.whereWent}</p>
                </div>
              )}
              {memory.description && (
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Our story</p>
                  <p className="text-sm text-zinc-200 mt-0.5 leading-relaxed whitespace-pre-wrap">{memory.description}</p>
                </div>
              )}
              {memory.moments && (
                <div className="rounded-2xl bg-rose-500/[0.07] border border-rose-400/20 p-3 flex items-start gap-2">
                  <Sparkles className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
                  <p className="text-xs text-rose-100/90 leading-relaxed whitespace-pre-wrap">{memory.moments}</p>
                </div>
              )}
            </div>
          )}

          {/* Photo Gallery & Direct-to-Drive Uploader */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-zinc-400">
                  Photos ({memory.photos.length})
                </h4>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => void handlePickPhotos(e.target.files)}
              />

              {drive.status === 'connected' ? (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={Boolean(uploadingQueue)}
                  leading={uploadingQueue ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5" />}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {uploadingQueue ? `${uploadingQueue.pct}%` : 'Add Photos'}
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    onClose();
                    onOpenSettings();
                  }}
                >
                  Connect Google Drive
                </Button>
              )}
            </div>

            {uploadingQueue && (
              <div className="rounded-2xl bg-white/[0.04] border border-white/[0.08] p-3 space-y-1.5">
                <div className="flex items-center justify-between text-xs text-zinc-300">
                  <span className="truncate">{uploadingQueue.name}</span>
                  <span className="font-mono">{uploadingQueue.pct}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full bg-rose-400 transition-all duration-200"
                    style={{ width: `${uploadingQueue.pct}%` }}
                  />
                </div>
              </div>
            )}

            {memory.photos.length === 0 ? (
              <button
                type="button"
                onClick={() => {
                  if (drive.status === 'connected') fileInputRef.current?.click();
                  else {
                    onClose();
                    onOpenSettings();
                  }
                }}
                className="w-full rounded-3xl border border-dashed border-white/15 bg-white/[0.02] hover:bg-white/[0.04] p-7 flex flex-col items-center justify-center gap-2 text-center transition-colors cursor-pointer"
              >
                <Heart className="w-6 h-6 text-rose-300/80" />
                <p className="text-xs font-semibold text-zinc-200">
                  {drive.status === 'connected'
                    ? 'Tap to upload full-res photos to Google Drive'
                    : 'Connect Google Drive in Settings to store full-res photos'}
                </p>
                <p className="text-[11px] text-zinc-500">
                  Kept private in your shared couple Google Drive folder
                </p>
              </button>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {memory.photos.map((photo, idx) => {
                  const isCover = photo.id === memory.coverPhotoId;
                  return (
                    <button
                      key={photo.id}
                      type="button"
                      onClick={() => setLightboxIdx(idx)}
                      className="group relative aspect-square rounded-2xl overflow-hidden border border-white/10 bg-zinc-900 cursor-pointer"
                    >
                      <DrivePhotoImg
                        photoId={photo.id}
                        thumbnailUrl={photo.thumbnailUrl}
                        alt={photo.fileName}
                        className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                      {isCover && (
                        <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-black/75 border border-rose-400/50 text-[10px] font-semibold text-rose-200 flex items-center gap-1">
                          <Star className="w-2.5 h-2.5 fill-current" /> Cover
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Delete Memory */}
          <div className="pt-3 border-t border-white/[0.06]">
            {confirmDelete ? (
              <div className="flex items-center justify-between gap-2 rounded-2xl bg-rose-500/10 border border-rose-400/30 p-3">
                <span className="text-xs text-rose-200">Move Drive folder to Trash?</span>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setConfirmDelete(false)}>
                    Keep
                  </Button>
                  <Button size="sm" loading={saving} onClick={() => void handleDeleteMemory()}>
                    Delete
                  </Button>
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
                Delete Memory
              </Button>
            )}
          </div>
        </div>
      )}

      <MemoryLightbox
        photos={memory?.photos ?? []}
        initialIndex={lightboxIdx ?? 0}
        open={lightboxIdx !== null && Boolean(memory)}
        coverPhotoId={memory?.coverPhotoId ?? null}
        driveFolderUrl={memory?.driveFolderUrl ?? null}
        onClose={() => setLightboxIdx(null)}
        onSetCover={(pid) => void handleSetCover(pid)}
        onDeletePhoto={(pid) => void handleDeletePhoto(pid)}
      />
    </Sheet>
  );
};
