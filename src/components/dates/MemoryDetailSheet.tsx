// Memory scrapbook sheet with integrated drag/drop photo uploader, queued preview grid,
// per-tile progress bars, custom detail fields ("add anything"), and Google Drive sync.
import React, { useEffect, useRef, useState } from 'react';
import { Check, ExternalLink, MapPin, MessageCircle, Plus, Trash2, Upload, X } from 'lucide-react';
import { api } from '../../services/apiClient';
import { formatShortDateLabel, formatTime12h, googleMapsSearchUrl } from '../../../shared/dates';
import type { DateCustomField, DateMemoryDoc, DatesBundle, WorkspaceDriveInfo } from '../../types';
import { Button, Field, TextArea, TextInput, useToast } from '../ui';
import { DuoDatePicker } from '../ui/DuoDatePicker';
import { DuoTimeField } from '../ui/DuoTimeField';
import { DrivePhotoImg } from './DrivePhotoImg';
import { MemoryLightbox } from './MemoryLightbox';
import { CustomFieldsEditor } from './CustomFieldsEditor';
import { FullScreenDateModal } from './FullScreenDateModal';

interface QueuedPhoto {
  localId: string;
  file: File;
  previewUrl: string;
  status: 'queued' | 'uploading' | 'done' | 'error';
  pct: number;
}

interface MemoryDetailSheetProps {
  open: boolean;
  memory: DateMemoryDoc | null;
  drive: WorkspaceDriveInfo;
  todayDate: string;
  hasPartner?: boolean;
  onClose: () => void;
  onBundleChange: (bundle: DatesBundle) => void;
  onOpenSettings: () => void;
  onOpenChatThread?: (threadId: string) => void;
}

export const MemoryDetailSheet: React.FC<MemoryDetailSheetProps> = ({
  open,
  memory,
  drive,
  todayDate,
  hasPartner = false,
  onClose,
  onBundleChange,
  onOpenSettings,
  onOpenChatThread,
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
  const [customFields, setCustomFields] = useState<DateCustomField[]>([]);

  const [queuedPhotos, setQueuedPhotos] = useState<QueuedPhoto[]>([]);
  const [queuedCoverIdx, setQueuedCoverIdx] = useState<number>(0);
  const [dragOver, setDragOver] = useState(false);

  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  const cleanupQueued = (list: QueuedPhoto[]) => {
    list.forEach((q) => URL.revokeObjectURL(q.previewUrl));
  };

  useEffect(() => {
    if (!open) {
      setQueuedPhotos((prev) => {
        cleanupQueued(prev);
        return [];
      });
      return;
    }
    setConfirmDelete(false);
    setLightboxIdx(null);
    setQueuedPhotos((prev) => {
      cleanupQueued(prev);
      return [];
    });
    setQueuedCoverIdx(0);
    if (!memory) {
      setEditing(true);
      setTitle('');
      setMemoryDate(todayDate);
      setMemoryTime('');
      setVenue('');
      setWhereWent('');
      setDescription('');
      setMoments('');
      setCustomFields([]);
    }
  }, [open, memory?.id, todayDate]);

  useEffect(() => {
    if (open && memory && !editing) {
      setTitle(memory.title);
      setMemoryDate(memory.memoryDate);
      setMemoryTime(memory.memoryTime || '');
      setVenue(memory.venue);
      setWhereWent(memory.whereWent);
      setDescription(memory.description);
      setMoments(memory.moments);
      setCustomFields(memory.customFields ?? []);
    }
  }, [open, memory, editing]);

  const enqueueFiles = async (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList).filter((f) => f.type.startsWith('image/') || !f.type).slice(0, 10);
    if (incoming.length === 0) return;

    const batch: QueuedPhoto[] = incoming.map((file) => ({
      localId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      file,
      previewUrl: URL.createObjectURL(file),
      status: 'queued',
      pct: 0,
    }));

    if (memory) {
      // Existing memory: upload immediately with per-tile live progress
      if (drive.status !== 'connected') {
        cleanupQueued(batch);
        toast('Connect your shared Google Drive in Settings first.', 'error');
        return;
      }
      setQueuedPhotos((prev) => [...prev, ...batch]);
      await uploadBatchToMemory(memory.id, batch);
    } else {
      // New memory draft: hold in preview strip until user taps Save
      setQueuedPhotos((prev) => [...prev, ...batch]);
    }
  };

  const uploadBatchToMemory = async (memoryId: string, batch: QueuedPhoto[], coverLocalIdx?: number) => {
    let latest: DatesBundle | null = null;
    for (let i = 0; i < batch.length; i++) {
      const item = batch[i];
      setQueuedPhotos((prev) =>
        prev.map((p) => (p.localId === item.localId ? { ...p, status: 'uploading', pct: 5 } : p))
      );
      try {
        latest = await api.dates.uploadPhotoToDrive(
          item.file,
          { targetType: 'memory', targetId: memoryId },
          (pct) => {
            setQueuedPhotos((prev) =>
              prev.map((p) => (p.localId === item.localId ? { ...p, pct } : p))
            );
          }
        );
        setQueuedPhotos((prev) =>
          prev.map((p) => (p.localId === item.localId ? { ...p, status: 'done', pct: 100 } : p))
        );
        // Set chosen cover once uploaded if requested
        if (coverLocalIdx === i && latest) {
          const targetMem = latest.memories.find((m) => m.id === memoryId);
          const uploadedPhoto = targetMem?.photos[targetMem.photos.length - 1];
          if (uploadedPhoto && targetMem?.coverPhotoId !== uploadedPhoto.id) {
            latest = await api.dates.setMemoryCover(memoryId, uploadedPhoto.id);
          }
        }
      } catch (err) {
        setQueuedPhotos((prev) =>
          prev.map((p) => (p.localId === item.localId ? { ...p, status: 'error' } : p))
        );
        toast(err instanceof Error ? err.message : `Could not upload ${item.file.name}`, 'error');
      }
    }
    if (latest) onBundleChange(latest);
    // Clear finished tiles cleanly once gallery refreshes
    setQueuedPhotos((prev) => {
      const remaining = prev.filter((p) => p.status === 'error');
      prev.filter((p) => p.status !== 'error').forEach((p) => URL.revokeObjectURL(p.previewUrl));
      return remaining;
    });
  };

  const removeQueuedPhoto = (localId: string) => {
    setQueuedPhotos((prev) => {
      const idx = prev.findIndex((p) => p.localId === localId);
      if (idx >= 0) URL.revokeObjectURL(prev[idx].previewUrl);
      const next = prev.filter((p) => p.localId !== localId);
      if (queuedCoverIdx >= next.length) setQueuedCoverIdx(0);
      return next;
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const cleanCustom = customFields
        .map((f) => ({ label: f.label.trim() || 'Detail', value: f.value.trim() }))
        .filter((f) => f.value.length > 0);
      const payload = {
        title: title.trim() || 'Untitled Memory',
        memoryDate: memoryDate || todayDate,
        memoryTime: memoryTime.trim() ? memoryTime.trim() : null,
        venue: venue.trim(),
        whereWent: whereWent.trim(),
        description: description.trim(),
        moments: moments.trim(),
        customFields: cleanCustom,
      };
      if (memory) {
        const next = await api.dates.updateMemory(memory.id, payload);
        onBundleChange(next);
        setEditing(false);
        toast('Memory updated');
      } else {
        const created = await api.dates.createMemory(payload);
        onBundleChange(created.bundle);
        const pendingUploads = queuedPhotos.filter((q) => q.status === 'queued');
        if (pendingUploads.length > 0) {
          if (drive.status === 'connected') {
            await uploadBatchToMemory(created.id, pendingUploads, queuedCoverIdx);
            toast('Memory & photos saved');
          } else {
            toast('Memory saved — connect Google Drive in Settings to upload photos');
          }
        } else {
          toast('Memory saved');
        }
        onClose();
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save memory.', 'error');
    } finally {
      setSaving(false);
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

  const isUploadingAny = queuedPhotos.some((p) => p.status === 'uploading');

  return (
    <FullScreenDateModal
      open={open}
      onClose={onClose}
      dismissible={!saving && !isUploadingAny && lightboxIdx === null}
      eyebrow={memory ? (editing ? 'EDIT MEMORY' : 'MEMORY') : 'NEW MEMORY'}
      title={memory ? (editing ? 'Edit Memory' : memory.title) : 'New Memory'}
      subtitle={
        memory && !editing
          ? [formatShortDateLabel(memory.memoryDate), memory.memoryTime ? formatTime12h(memory.memoryTime) : '', memory.venue]
              .filter(Boolean)
              .join(' · ')
          : 'Photos stay private in Google Drive'
      }
      headerAction={
        memory && !editing ? (
          <div className="flex items-center gap-1.5">
            {hasPartner && onOpenChatThread && (
              <button
                type="button"
                onClick={async () => {
                  try {
                    const { threadId } = await api.dates.openEntryChat('memory', memory.id);
                    onClose();
                    onOpenChatThread(threadId);
                  } catch (err) {
                    toast(err instanceof Error ? err.message : 'Could not open chat.', 'error');
                  }
                }}
                title="Discuss this memory in Chat"
                className="h-9 px-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[11px] font-semibold text-zinc-200 flex items-center gap-1.5 cursor-pointer"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Chat</span>
              </button>
            )}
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
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files) void enqueueFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {editing || !memory ? (
        <form onSubmit={handleSave} className="space-y-4 pb-2">
          {/* Integrated Photos Picker & Live Queue right inside New Memory */}
          {!memory && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-medium text-zinc-200">Photos</span>
                <span className="text-[11px] text-zinc-500">
                  {drive.status === 'connected' ? 'Saved privately to Google Drive' : 'Drive optional'}
                </span>
              </div>

              {queuedPhotos.length === 0 ? (
                <button
                  type="button"
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOver(true);
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOver(false);
                    if (e.dataTransfer.files) void enqueueFiles(e.dataTransfer.files);
                  }}
                  onClick={() => {
                    if (drive.status !== 'connected') {
                      onClose();
                      onOpenSettings();
                    } else {
                      fileInputRef.current?.click();
                    }
                  }}
                  className={`w-full rounded-2xl border border-dashed p-5 flex flex-col items-center justify-center gap-1.5 text-center transition-colors cursor-pointer ${
                    dragOver
                      ? 'border-accent-400 bg-accent-500/10'
                      : 'border-white/15 bg-white/[0.02] hover:bg-white/[0.05]'
                  }`}
                >
                  <Upload className="w-5 h-5 text-accent-400" strokeWidth={1.7} />
                  <p className="text-xs font-semibold text-zinc-200">
                    {drive.status === 'connected' ? 'Tap or drop photos to attach' : 'Connect Google Drive to attach photos'}
                  </p>
                  <p className="text-[11px] text-zinc-500">Up to 10 full-resolution images per upload</p>
                </button>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  {queuedPhotos.map((q, idx) => {
                    const isCover = idx === queuedCoverIdx;
                    return (
                      <div
                        key={q.localId}
                        className="relative aspect-square rounded-2xl overflow-hidden border border-white/10 bg-zinc-900"
                      >
                        <img src={q.previewUrl} alt={q.file.name} className="w-full h-full object-cover" />
                        {q.status === 'queued' && (
                          <>
                            <button
                              type="button"
                              onClick={() => setQueuedCoverIdx(idx)}
                              className={`absolute bottom-1.5 left-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold border cursor-pointer ${
                                isCover
                                  ? 'bg-accent-500 text-zinc-950 border-accent-400'
                                  : 'bg-black/70 text-zinc-200 border-white/15'
                              }`}
                            >
                              {isCover ? 'Cover' : 'Set cover'}
                            </button>
                            <button
                              type="button"
                              onClick={() => removeQueuedPhoto(q.localId)}
                              aria-label="Remove queued photo"
                              className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-black/75 text-white flex items-center justify-center cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </>
                        )}
                        {q.status === 'uploading' && (
                          <div className="absolute inset-0 bg-black/65 flex flex-col items-center justify-center gap-1.5 p-2">
                            <span className="text-[11px] font-mono font-semibold text-white">{q.pct}%</span>
                            <div className="w-full h-1 rounded-full bg-white/15 overflow-hidden">
                              <div className="h-full bg-accent-400 transition-all" style={{ width: `${q.pct}%` }} />
                            </div>
                          </div>
                        )}
                        {q.status === 'done' && (
                          <div className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-accent-500 text-zinc-950 flex items-center justify-center">
                            <Check className="w-3 h-3" />
                          </div>
                        )}
                      </div>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={saving}
                    className="aspect-square rounded-2xl border border-dashed border-white/15 bg-white/[0.02] hover:bg-white/[0.06] flex flex-col items-center justify-center gap-1 text-zinc-400 hover:text-white cursor-pointer"
                  >
                    <Plus className="w-5 h-5" />
                    <span className="text-[10px] font-medium">More</span>
                  </button>
                </div>
              )}
            </div>
          )}

          <Field label="Title" hint="Defaults to Untitled Memory" optional>
            {(props) => (
              <TextInput
                {...props}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Sabarmati Riverfront Walk, Evening Chai..."
                maxLength={120}
              />
            )}
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <DuoDatePicker
              label="Date"
              value={memoryDate}
              onChange={(val) => setMemoryDate(val || todayDate)}
              clearable={false}
              hideRawValue
            />
            <DuoTimeField
              label="Time"
              value={memoryTime}
              onChange={setMemoryTime}
              optional
            />
          </div>

          <Field label="Venue / Location" optional>
            {(props) => (
              <TextInput
                {...props}
                value={venue}
                onChange={(e) => setVenue(e.target.value)}
                placeholder="Sindhu Bhavan Road, Manek Chowk..."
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
                placeholder="Strolled the riverfront promenade then got kulfi..."
                maxLength={500}
              />
            )}
          </Field>

          <Field label="Story / Notes" optional>
            {(props) => (
              <TextArea
                {...props}
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Write whatever you want to remember..."
                maxLength={4000}
              />
            )}
          </Field>

          <Field label="Highlights & moments" optional>
            {(props) => (
              <TextArea
                {...props}
                rows={2}
                value={moments}
                onChange={(e) => setMoments(e.target.value)}
                placeholder="Inside jokes, favorite song in the car..."
                maxLength={2000}
              />
            )}
          </Field>

          <CustomFieldsEditor fields={customFields} onChange={setCustomFields} />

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
              {memory ? 'Save Changes' : queuedPhotos.length > 0 ? 'Save Memory & Upload' : 'Save Memory'}
            </Button>
          </div>
        </form>
      ) : (
        <div className="space-y-5 pb-2">
          {/* Meta Pills */}
          <div className="flex flex-wrap gap-2 text-xs text-zinc-300">
            <span className="px-3 py-1 rounded-full bg-white/[0.05] border border-white/[0.08] font-mono text-[11px] text-accent-300">
              {formatShortDateLabel(memory.memoryDate)}
            </span>
            {memory.memoryTime && (
              <span className="px-3 py-1 rounded-full bg-white/[0.05] border border-white/[0.08] font-mono text-[11px] text-zinc-300">
                {formatTime12h(memory.memoryTime)}
              </span>
            )}
            {memory.venue && (
              <a
                href={googleMapsSearchUrl(memory.venue)}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs text-zinc-200 inline-flex items-center gap-1.5 transition-colors"
                title="Open in Google Maps"
              >
                <MapPin className="w-3 h-3 text-accent-400" />
                <span>{memory.venue}</span>
              </a>
            )}
          </div>

          {/* Narrative Details & Custom Fields */}
          {(memory.whereWent || memory.description || memory.moments || memory.customFields.length > 0) && (
            <div className="rounded-3xl bg-black/55 border border-white/[0.08] p-4 space-y-3">
              {memory.whereWent && (
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Where we went</p>
                  <p className="text-sm text-zinc-200 mt-0.5 leading-relaxed">{memory.whereWent}</p>
                </div>
              )}
              {memory.description && (
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">Notes</p>
                  <p className="text-sm text-zinc-200 mt-0.5 leading-relaxed whitespace-pre-wrap">{memory.description}</p>
                </div>
              )}
              {memory.moments && (
                <div className="rounded-2xl bg-white/[0.03] border border-white/[0.08] p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 mb-1">Moments</p>
                  <p className="text-xs text-zinc-200 leading-relaxed whitespace-pre-wrap">{memory.moments}</p>
                </div>
              )}
              {memory.customFields.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 border-t border-white/[0.06]">
                  {memory.customFields.map((cf, idx) => (
                    <div key={idx} className="rounded-xl bg-white/[0.03] px-3 py-2">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">{cf.label}</p>
                      <p className="text-xs text-zinc-200 mt-0.5">{cf.value}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Photo Gallery with Inline Add Tile & Per-Tile Progress */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Photos ({memory.photos.length})
              </h4>
              {drive.status !== 'connected' && (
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

            {memory.photos.length === 0 && queuedPhotos.length === 0 ? (
              <button
                type="button"
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  if (e.dataTransfer.files) void enqueueFiles(e.dataTransfer.files);
                }}
                onClick={() => {
                  if (drive.status === 'connected') fileInputRef.current?.click();
                  else {
                    onClose();
                    onOpenSettings();
                  }
                }}
                className={`w-full rounded-3xl border border-dashed p-7 flex flex-col items-center justify-center gap-2 text-center transition-colors cursor-pointer ${
                  dragOver
                    ? 'border-accent-400 bg-accent-500/10'
                    : 'border-white/15 bg-white/[0.02] hover:bg-white/[0.04]'
                }`}
              >
                <Upload className="w-5 h-5 text-accent-400" strokeWidth={1.7} />
                <p className="text-xs font-semibold text-zinc-200">
                  {drive.status === 'connected'
                    ? 'Tap or drop full-res photos to upload'
                    : 'Connect Google Drive in Settings to store photos'}
                </p>
                <p className="text-[11px] text-zinc-500">
                  Stored privately in your shared Google Drive folder
                </p>
              </button>
            ) : (
              <div className="grid grid-cols-3 gap-2">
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
                        <span className="absolute top-1.5 left-1.5 px-2 py-0.5 rounded-full bg-black/80 border border-accent-400/50 text-[10px] font-semibold text-accent-300">
                          Cover
                        </span>
                      )}
                    </button>
                  );
                })}

                {queuedPhotos.map((q) => (
                  <div
                    key={q.localId}
                    className="relative aspect-square rounded-2xl overflow-hidden border border-white/15 bg-zinc-900"
                  >
                    <img src={q.previewUrl} alt={q.file.name} className="w-full h-full object-cover" />
                    <div className="absolute inset-0 bg-black/65 flex flex-col items-center justify-center gap-1.5 p-2">
                      <span className="text-[11px] font-mono font-semibold text-white">
                        {q.status === 'error' ? 'Failed' : `${q.pct}%`}
                      </span>
                      <div className="w-full h-1 rounded-full bg-white/15 overflow-hidden">
                        <div
                          className={`h-full transition-all ${q.status === 'error' ? 'bg-rose-400' : 'bg-accent-400'}`}
                          style={{ width: `${q.pct}%` }}
                        />
                      </div>
                    </div>
                  </div>
                ))}

                {drive.status === 'connected' && (
                  <button
                    type="button"
                    disabled={isUploadingAny}
                    onClick={() => fileInputRef.current?.click()}
                    className="aspect-square rounded-2xl border border-dashed border-white/15 bg-white/[0.02] hover:bg-white/[0.06] flex flex-col items-center justify-center gap-1 text-zinc-400 hover:text-white transition-colors cursor-pointer disabled:opacity-40"
                  >
                    <Plus className="w-5 h-5" />
                    <span className="text-[10px] font-medium">Add</span>
                  </button>
                )}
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
    </FullScreenDateModal>
  );
};
