// Memory scrapbook sheet with integrated drag/drop photo uploader, queued preview grid,
// per-tile progress bars, custom detail fields ("add anything"), and Google Drive sync.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ExternalLink, GripVertical, MapPin, MessageCircle, Pencil, Plus, RotateCcw, Shirt, Trash2, Upload, X } from 'lucide-react';
import { api } from '../../services/apiClient';
import { useDatesUploadQueue } from '../../state/datesUploadQueue';
import { formatShortDateLabel, formatTime12h, googleMapsSearchUrl } from '../../../shared/dates';
import type {
  DateCustomField,
  DateMemoryDoc,
  DateMemoryPhotoDoc,
  DatePlannedOutfitDoc,
  DatesBundle,
  OutfitDoc,
  WardrobeItemDoc,
  WorkspaceDriveInfo,
} from '../../types';
import { useGridReorder } from '../shared';
import { InlineReorderButton } from '../shared/SortableControls';
import { Button, Field, TextArea, TextInput, useToast } from '../ui';
import { DuoDatePicker } from '../ui/DuoDatePicker';
import { DuoTimeField } from '../ui/DuoTimeField';
import { DrivePhotoImg } from './DrivePhotoImg';
import { MemoryLightbox } from './MemoryLightbox';
import { PhotoEditorSheet } from './PhotoEditorSheet';
import { CustomFieldsEditor } from './CustomFieldsEditor';
import { FullScreenDateModal } from './FullScreenDateModal';
import { DateFitCard, resolveDateFitPieces } from './DateFitCard';
import { DateFitPickerSheet, type DateFitBuilderConfig } from './DateFitPickerSheet';
import { ClothingViewSheet } from '../wardrobe/ClothingViewSheet';

interface DraftPhoto {
  localId: string;
  file: File;
  previewUrl: string;
}

interface MemoryDetailSheetProps {
  open: boolean;
  memory: DateMemoryDoc | null;
  drive: WorkspaceDriveInfo;
  todayDate: string;
  currentUserId?: string;
  partnerId?: string | null;
  partnerName?: string | null;
  hasPartner?: boolean;
  outfits?: OutfitDoc[];
  wardrobeItems?: WardrobeItemDoc[];
  fitBuilder?: DateFitBuilderConfig;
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
  currentUserId,
  partnerId = null,
  partnerName = null,
  hasPartner = false,
  outfits = [],
  wardrobeItems = [],
  fitBuilder,
  onClose,
  onBundleChange,
  onOpenSettings,
  onOpenChatThread,
}) => {
  const toast = useToast();
  const uploadQueue = useDatesUploadQueue();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [editing, setEditing] = useState(false);
  const [reorderingPhotos, setReorderingPhotos] = useState(false);
  const [title, setTitle] = useState('');
  const [memoryDate, setMemoryDate] = useState(todayDate);
  const [memoryTime, setMemoryTime] = useState('');
  const [venue, setVenue] = useState('');
  const [whereWent, setWhereWent] = useState('');
  const [description, setDescription] = useState('');
  const [moments, setMoments] = useState('');
  const [customFields, setCustomFields] = useState<DateCustomField[]>([]);

  const [draftPhotos, setDraftPhotos] = useState<DraftPhoto[]>([]);
  const draftPhotosRef = useRef<DraftPhoto[]>([]);
  draftPhotosRef.current = draftPhotos;
  useEffect(() => () => cleanupDrafts(draftPhotosRef.current), []);
  const [queuedCoverIdx, setQueuedCoverIdx] = useState<number>(0);
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [viewedPiece, setViewedPiece] = useState<{ item: WardrobeItemDoc; ownerName: string } | null>(null);
  const [fitPicker, setFitPicker] = useState<{
    targetUserId: string;
    mode: 'replace' | 'add';
    replaceOutfitId?: string;
  } | null>(null);
  const [removingFitKey, setRemovingFitKey] = useState<string | null>(null);

  const outfitsById = useMemo(
    () => new Map(outfits.map((o) => [o.id, { itemIds: o.itemIds, coverUrl: o.coverUrl }])),
    [outfits]
  );
  const itemsById = useMemo(() => new Map(wardrobeItems.map((i) => [i.id, i])), [wardrobeItems]);

  const memoryOutfitGroups = useMemo(() => {
    if (!memory) return { my: [] as DatePlannedOutfitDoc[], partner: [] as DatePlannedOutfitDoc[], other: [] as DatePlannedOutfitDoc[] };
    const sourceMap: Record<string, DatePlannedOutfitDoc[]> = {};
    if (memory.memoryOutfits) {
      for (const [uid, list] of Object.entries(memory.memoryOutfits)) {
        if (list?.length) sourceMap[uid] = list;
      }
    }
    if (memory.plannedOutfits) {
      for (const [uid, doc] of Object.entries(memory.plannedOutfits)) {
        if (!doc) continue;
        const cur = sourceMap[uid] ?? [];
        if (!cur.some((x) => x.outfitId === doc.outfitId)) {
          sourceMap[uid] = [...cur, doc];
        }
      }
    }
    const my = currentUserId ? sourceMap[currentUserId] ?? [] : [];
    const partner = partnerId ? sourceMap[partnerId] ?? [] : [];
    const other = Object.entries(sourceMap)
      .filter(([uid]) => uid !== currentUserId && uid !== partnerId)
      .flatMap(([, list]) => list);
    return { my, partner, other };
  }, [memory, currentUserId, partnerId]);

  const activeBgUploads = memory ? uploadQueue.pendingForTarget('memory', memory.id) : [];

  const memoryPhotoIds = useMemo(() => (memory?.photos ?? []).map((p) => p.id), [memory?.photos]);
  const photoById = useMemo(
    () => new Map((memory?.photos ?? []).map((p) => [p.id, p])),
    [memory?.photos]
  );

  const handleCommitPhotoOrder = async (orderedIds: string[]) => {
    if (!memory) return;
    try {
      const next = await api.dates.reorderPhotos(memory.id, orderedIds);
      onBundleChange(next);
      toast('Photo order updated');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save photo order.', 'error');
    }
  };

  const photoReorder = useGridReorder({
    itemIds: memoryPhotoIds,
    enabled: reorderingPhotos && Boolean(memory) && !editing,
    onCommitOrder: handleCommitPhotoOrder,
  });

  const orderedPhotos = useMemo(() => {
    const resolved = photoReorder.orderedIds
      .map((id) => photoById.get(id))
      .filter((p): p is DateMemoryPhotoDoc => Boolean(p));
    return resolved.length > 0 ? resolved : memory?.photos ?? [];
  }, [photoReorder.orderedIds, photoById, memory?.photos]);

  useEffect(() => {
    if (!open) {
      setReorderingPhotos(false);
    } else if ((memory?.photos.length ?? 0) <= 1 || editing) {
      setReorderingPhotos(false);
    }
  }, [open, memory?.id, memory?.photos.length, editing]);

  const cleanupDrafts = (list: DraftPhoto[]) => {
    list.forEach((q) => URL.revokeObjectURL(q.previewUrl));
  };

  useEffect(() => {
    if (!open) {
      setEditingDraftId(null);
      setDraftPhotos((prev) => {
        cleanupDrafts(prev);
        return [];
      });
      return;
    }
    setConfirmDelete(false);
    setLightboxIdx(null);
    setEditingDraftId(null);
    setDraftPhotos((prev) => {
      cleanupDrafts(prev);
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

  const enqueueFiles = (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList).filter((f) => f.type.startsWith('image/') || !f.type).slice(0, 10);
    if (incoming.length === 0) return;

    if (memory) {
      if (drive.status !== 'connected') {
        toast('Connect your shared Google Drive in Settings first.', 'error');
        return;
      }
      uploadQueue.enqueueUploads({
        targetType: 'memory',
        targetId: memory.id,
        targetLabel: memory.title || 'Memory',
        files: incoming,
      });
      toast(`Uploading ${incoming.length} photo${incoming.length === 1 ? '' : 's'} in background`);
    } else {
      const remaining = Math.max(0, 10 - draftPhotos.length);
      if (remaining === 0) {
        toast('Up to 10 photos can be uploaded per batch.', 'error');
        return;
      }
      const batch: DraftPhoto[] = incoming.slice(0, remaining).map((file) => ({
        localId: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        file,
        previewUrl: URL.createObjectURL(file),
      }));
      setDraftPhotos((prev) => [...prev, ...batch]);
    }
  };

  const removeDraftPhoto = (localId: string) => {
    setDraftPhotos((prev) => {
      const idx = prev.findIndex((p) => p.localId === localId);
      if (idx >= 0) URL.revokeObjectURL(prev[idx].previewUrl);
      const next = prev.filter((p) => p.localId !== localId);
      if (queuedCoverIdx >= next.length) setQueuedCoverIdx(0);
      return next;
    });
  };

  const editingDraft = editingDraftId ? draftPhotos.find((d) => d.localId === editingDraftId) ?? null : null;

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
        if (draftPhotos.length > 0) {
          if (drive.status === 'connected') {
            uploadQueue.enqueueUploads({
              targetType: 'memory',
              targetId: created.id,
              targetLabel: payload.title,
              files: draftPhotos.map((d) => d.file),
              coverIdx: queuedCoverIdx,
            });
            toast(`Memory saved — uploading ${draftPhotos.length} photo${draftPhotos.length === 1 ? '' : 's'} in background`);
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

  return (
    <FullScreenDateModal
      open={open}
      onClose={memory && editing ? () => setEditing(false) : onClose}
      dismissible={!saving && lightboxIdx === null && !editingDraft && !fitPicker}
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

              {draftPhotos.length === 0 ? (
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
                    if (e.dataTransfer.files) enqueueFiles(e.dataTransfer.files);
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
                  <p className="text-[11px] text-zinc-500">Up to 10 full-resolution images · Tap any photo to edit</p>
                </button>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  {draftPhotos.map((q, idx) => {
                    const isCover = idx === queuedCoverIdx;
                    return (
                      <div
                        key={q.localId}
                        className="relative aspect-square rounded-2xl overflow-hidden border border-white/10 bg-zinc-900"
                      >
                        <button
                          type="button"
                          onClick={() => setEditingDraftId(q.localId)}
                          aria-label={`Edit ${q.file.name}`}
                          className="block w-full h-full cursor-pointer"
                        >
                          <img src={q.previewUrl} alt={q.file.name} className="w-full h-full object-cover" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setQueuedCoverIdx(idx)}
                          className={`absolute bottom-1.5 left-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold border cursor-pointer ${
                            isCover
                              ? 'bg-accent-500 text-zinc-950 border-accent-400'
                              : 'bg-black/75 text-zinc-200 border-white/15'
                          }`}
                        >
                          {isCover ? 'Cover' : 'Set cover'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingDraftId(q.localId)}
                          aria-label="Crop or rotate photo"
                          className="absolute top-1.5 left-1.5 w-7 h-7 rounded-full bg-black/75 text-white flex items-center justify-center cursor-pointer active:scale-90 transition-transform before:absolute before:-inset-2"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeDraftPhoto(q.localId)}
                          aria-label="Remove queued photo"
                          className="absolute top-1.5 right-1.5 w-7 h-7 rounded-full bg-black/75 text-white flex items-center justify-center cursor-pointer active:scale-90 transition-transform before:absolute before:-inset-2"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                  {draftPhotos.length < 10 && (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={saving}
                      className="aspect-square rounded-2xl border border-dashed border-white/15 bg-white/[0.02] hover:bg-white/[0.06] flex flex-col items-center justify-center gap-1 text-zinc-400 hover:text-white cursor-pointer"
                    >
                      <Plus className="w-5 h-5" />
                      <span className="text-[10px] font-medium">More</span>
                    </button>
                  )}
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
              {memory ? 'Save Changes' : draftPhotos.length > 0 ? 'Save Memory & Upload' : 'Save Memory'}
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

          {/* Photo Gallery — Pinterest-style 2-column Masonry (original aspect ratios) + Reorder */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Photos ({memory.photos.length})
              </h4>
              <div className="flex items-center gap-2">
                <InlineReorderButton
                  canReorder={memory.photos.length > 1 && activeBgUploads.length === 0}
                  reordering={reorderingPhotos}
                  onToggleReorder={() => setReorderingPhotos((v) => !v)}
                  itemCount={memory.photos.length}
                />
                {drive.status === 'connected' ? (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="h-8 px-3 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[11px] font-semibold text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add</span>
                  </button>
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
            </div>

            {reorderingPhotos && (
              <p className="text-[11px] text-zinc-400 px-0.5">
                Drag any photo handle to rearrange its position in the gallery, then tap Done.
              </p>
            )}

            {memory.photos.length === 0 && activeBgUploads.length === 0 ? (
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
            ) : (() => {
              // Height-balanced 2-column Pinterest masonry so photos flow naturally at original aspect ratios
              type MasonryItem =
                | { key: string; kind: 'photo'; photo: DateMemoryPhotoDoc; index: number }
                | { key: string; kind: 'upload'; item: (typeof activeBgUploads)[number] }
                | { key: string; kind: 'add' };

              const cols: [MasonryItem[], MasonryItem[]] = [[], []];
              let leftH = 0;
              let rightH = 0;

              const pushToShorter = (entry: MasonryItem, estimatedRatio: number) => {
                if (leftH <= rightH) {
                  cols[0].push(entry);
                  leftH += estimatedRatio;
                } else {
                  cols[1].push(entry);
                  rightH += estimatedRatio;
                }
              };

              orderedPhotos.forEach((photo, idx) => {
                const ratio =
                  photo.width && photo.height && photo.width > 0
                    ? Math.max(0.4, Math.min(2.4, photo.height / photo.width))
                    : 1;
                pushToShorter({ key: photo.id, kind: 'photo', photo, index: idx }, ratio);
              });

              if (!reorderingPhotos) {
                activeBgUploads.forEach((q) => {
                  pushToShorter({ key: q.localId, kind: 'upload', item: q }, 1);
                });
                if (drive.status === 'connected') {
                  pushToShorter({ key: '__add__', kind: 'add' }, 0.72);
                }
              }

              return (
                <div className="flex items-start gap-2.5 sm:gap-3">
                  {cols.map((colItems, colIdx) => (
                    <div key={colIdx} className="flex-1 min-w-0 flex flex-col gap-2.5 sm:gap-3">
                      {colItems.map((entry) => {
                        if (entry.kind === 'photo') {
                          const { photo, index: photoIdx } = entry;
                          const isCover = photo.id === memory.coverPhotoId;
                          const drag = photoReorder.getDragProps(photo.id);
                          const naturalStyle =
                            photo.width && photo.height
                              ? { aspectRatio: `${photo.width} / ${photo.height}` }
                              : undefined;
                          return (
                            <div
                              key={photo.id}
                              ref={photoReorder.registerRef(photo.id)}
                              style={drag.style}
                              className={`group relative rounded-2xl overflow-hidden border bg-zinc-900 select-none ${
                                drag.isDragged
                                  ? 'border-accent-400 shadow-2xl shadow-black/80 ring-2 ring-accent-400/50'
                                  : reorderingPhotos
                                    ? 'border-white/20'
                                    : 'border-white/10 hover:border-white/25'
                              }`}
                            >
                              <button
                                type="button"
                                disabled={reorderingPhotos}
                                onClick={() => !reorderingPhotos && setLightboxIdx(photoIdx)}
                                className={`block w-full text-left ${reorderingPhotos ? 'cursor-default' : 'cursor-pointer'}`}
                              >
                                <DrivePhotoImg
                                  photoId={photo.id}
                                  thumbnailUrl={photo.thumbnailUrl}
                                  version={photo.version}
                                  alt={photo.fileName}
                                  style={naturalStyle}
                                  className={`w-full h-auto block transition-transform duration-300 ${
                                    reorderingPhotos ? '' : 'group-hover:scale-[1.02]'
                                  }`}
                                />
                              </button>
                              {isCover && (
                                <span className="pointer-events-none absolute top-2 left-2 px-2 py-0.5 rounded-full bg-black/80 border border-accent-400/50 text-[10px] font-semibold text-accent-300">
                                  Cover
                                </span>
                              )}
                              {reorderingPhotos && drag.handleProps && (
                                <button
                                  type="button"
                                  {...drag.handleProps}
                                  aria-label={`Reorder ${photo.fileName}`}
                                  className="absolute top-2 right-2 w-8 h-8 rounded-full bg-black/85 border border-white/20 text-white flex items-center justify-center shadow-lg cursor-grab active:cursor-grabbing before:absolute before:-inset-2"
                                >
                                  <GripVertical className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          );
                        }

                        if (entry.kind === 'upload') {
                          const q = entry.item;
                          return (
                            <div
                              key={q.localId}
                              className="relative rounded-2xl overflow-hidden border border-white/15 bg-zinc-900"
                            >
                              <img src={q.previewUrl} alt={q.file.name} className="w-full h-auto block" />
                              <div className="absolute inset-0 bg-black/70 flex flex-col items-center justify-center gap-1.5 p-2">
                                {q.status === 'failed' ? (
                                  <>
                                    <span className="text-[10px] font-semibold text-rose-300">Failed</span>
                                    <div className="flex items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => uploadQueue.retryItem(q.localId)}
                                        aria-label="Retry upload"
                                        className="w-7 h-7 rounded-full bg-accent-500/20 border border-accent-400/40 text-accent-200 flex items-center justify-center cursor-pointer"
                                      >
                                        <RotateCcw className="w-3 h-3" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => uploadQueue.dismissItem(q.localId)}
                                        aria-label="Dismiss failed upload"
                                        className="w-7 h-7 rounded-full bg-white/10 text-zinc-200 flex items-center justify-center cursor-pointer"
                                      >
                                        <X className="w-3 h-3" />
                                      </button>
                                    </div>
                                  </>
                                ) : (
                                  <>
                                    <span className="text-[11px] font-mono font-semibold text-white">
                                      {q.status === 'pending' ? 'Queued' : `${q.pct}%`}
                                    </span>
                                    <div className="w-full h-1 rounded-full bg-white/15 overflow-hidden">
                                      <div
                                        className="h-full bg-accent-400 transition-all"
                                        style={{ width: `${Math.max(4, q.pct)}%` }}
                                      />
                                    </div>
                                  </>
                                )}
                              </div>
                            </div>
                          );
                        }

                        return (
                          <button
                            key={entry.key}
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="w-full py-7 rounded-2xl border border-dashed border-white/15 bg-white/[0.02] hover:bg-white/[0.06] flex flex-col items-center justify-center gap-1 text-zinc-400 hover:text-white transition-colors cursor-pointer"
                          >
                            <Plus className="w-5 h-5" />
                            <span className="text-[11px] font-medium">Add Photos</span>
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
              );
            })()}
          </div>

          {/* Outfits Worn on this Date — Below Photo Gallery, matching Fits 2x2 collage cards */}
          <div className="space-y-3 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                What We Wore
              </h4>
              <div className="flex flex-wrap items-center gap-1.5">
                {currentUserId && (
                  <button
                    type="button"
                    onClick={() =>
                      setFitPicker({
                        targetUserId: currentUserId,
                        mode: memoryOutfitGroups.my.length > 0 ? 'add' : 'replace',
                      })
                    }
                    className="h-7 px-2.5 rounded-full bg-white/[0.07] hover:bg-white/[0.14] border border-white/10 text-[11px] font-semibold text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>{memoryOutfitGroups.my.length > 0 ? 'Add Your Fit' : 'Your Fit'}</span>
                  </button>
                )}
                {partnerId && (
                  <button
                    type="button"
                    onClick={() =>
                      setFitPicker({
                        targetUserId: partnerId,
                        mode: memoryOutfitGroups.partner.length > 0 ? 'add' : 'replace',
                      })
                    }
                    className="h-7 px-2.5 rounded-full bg-white/[0.07] hover:bg-white/[0.14] border border-white/10 text-[11px] font-semibold text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>
                      {memoryOutfitGroups.partner.length > 0
                        ? `Add ${partnerName || 'Partner'}'s Fit`
                        : `${partnerName || 'Partner'}'s Fit`}
                    </span>
                  </button>
                )}
              </div>
            </div>

            {memoryOutfitGroups.my.length === 0 &&
            memoryOutfitGroups.partner.length === 0 &&
            memoryOutfitGroups.other.length === 0 ? (
              <div className="rounded-2xl bg-[#0A0A0F] border border-white/[0.08] p-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Shirt className="w-4 h-4 text-accent-400 shrink-0" />
                  <p className="text-xs text-zinc-400 truncate">
                    No outfits linked to this memory yet.
                  </p>
                </div>
                {currentUserId && (
                  <button
                    type="button"
                    onClick={() => setFitPicker({ targetUserId: currentUserId, mode: 'replace' })}
                    className="h-8 px-3 rounded-full bg-white text-zinc-950 hover:bg-zinc-200 text-[11px] font-bold shrink-0 cursor-pointer"
                  >
                    Add Fit
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
                {[
                  ...memoryOutfitGroups.my.map((doc) => ({ doc, ownerLabel: 'Your Fit', ownerName: 'You', canEdit: true })),
                  ...memoryOutfitGroups.partner.map((doc) => ({
                    doc,
                    ownerLabel: `${partnerName || 'Partner'}'s Fit`,
                    ownerName: partnerName || 'Partner',
                    canEdit: true,
                  })),
                  ...memoryOutfitGroups.other.map((doc) => ({ doc, ownerLabel: 'Saved Fit', ownerName: 'Saved Fit', canEdit: false })),
                ].map(({ doc, ownerLabel, ownerName, canEdit }) => {
                  const resolved = resolveDateFitPieces(doc, outfitsById, itemsById);
                  const fitKey = `${doc.userId}:${doc.outfitId}`;
                  return (
                    <DateFitCard
                      key={fitKey}
                      fitName={doc.outfitName}
                      occasion={doc.occasion}
                      coverUrl={resolved.coverUrl}
                      items={resolved.items}
                      ownerLabel={ownerLabel}
                      compactPieces
                      onTapFit={
                        canEdit
                          ? () =>
                              setFitPicker({
                                targetUserId: doc.userId,
                                mode: 'replace',
                                replaceOutfitId: doc.outfitId,
                              })
                          : undefined
                      }
                      onTapPiece={(item) => setViewedPiece({ item, ownerName })}
                      footerAction={
                        canEdit ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setFitPicker({
                                  targetUserId: doc.userId,
                                  mode: 'replace',
                                  replaceOutfitId: doc.outfitId,
                                })
                              }
                              className="flex-1 min-w-[68px] h-7 px-2 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-[10px] font-semibold text-white cursor-pointer"
                            >
                              Change
                            </button>
                            <button
                              type="button"
                              disabled={removingFitKey === fitKey}
                              onClick={async () => {
                                setRemovingFitKey(fitKey);
                                try {
                                  const next = await api.dates.linkMemoryOutfit(memory.id, {
                                    outfitId: null,
                                    forUserId: doc.userId,
                                    mode: 'remove',
                                    replaceOutfitId: doc.outfitId,
                                  });
                                  onBundleChange(next);
                                  toast('Removed outfit from memory');
                                } catch (err) {
                                  toast(err instanceof Error ? err.message : 'Could not remove outfit.', 'error');
                                } finally {
                                  setRemovingFitKey(null);
                                }
                              }}
                              className="h-7 px-2.5 rounded-full bg-white/[0.04] hover:bg-white/[0.1] text-[10px] text-zinc-400 hover:text-white cursor-pointer disabled:opacity-45"
                            >
                              Remove
                            </button>
                          </div>
                        ) : undefined
                      }
                    />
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
        photos={orderedPhotos}
        initialIndex={lightboxIdx ?? 0}
        open={lightboxIdx !== null && Boolean(memory)}
        coverPhotoId={memory?.coverPhotoId ?? null}
        driveFolderUrl={memory?.driveFolderUrl ?? null}
        onClose={() => setLightboxIdx(null)}
        onSetCover={(pid) => void handleSetCover(pid)}
        onDeletePhoto={(pid) => void handleDeletePhoto(pid)}
        onBundleChange={onBundleChange}
      />

      <PhotoEditorSheet
        open={Boolean(editingDraft)}
        source={editingDraft?.file ?? null}
        sourceName={editingDraft?.file.name}
        sourceMimeType={editingDraft?.file.type}
        onCancel={() => setEditingDraftId(null)}
        onSave={(result) => {
          if (!editingDraftId) return;
          setDraftPhotos((prev) =>
            prev.map((d) => {
              if (d.localId !== editingDraftId) return d;
              URL.revokeObjectURL(d.previewUrl);
              const nextName =
                result.mimeType === 'image/png'
                  ? d.file.name.replace(/\.[^.]+$/, '') + '.png'
                  : d.file.name.replace(/\.[^.]+$/, '') + '.jpg';
              const nextFile = new File([result.blob], nextName, { type: result.mimeType });
              return { localId: d.localId, file: nextFile, previewUrl: URL.createObjectURL(nextFile) };
            })
          );
          setEditingDraftId(null);
          toast('Photo updated');
        }}
      />

      <ClothingViewSheet
        item={viewedPiece?.item ?? null}
        ownerName={viewedPiece?.ownerName ?? ''}
        onClose={() => setViewedPiece(null)}
      />

      <DateFitPickerSheet
        open={Boolean(fitPicker && memory)}
        memory={memory}
        mode={fitPicker?.mode ?? 'replace'}
        replaceOutfitId={fitPicker?.replaceOutfitId}
        targetUserId={fitPicker?.targetUserId || currentUserId || ''}
        targetName={
          fitPicker && fitPicker.targetUserId === partnerId ? partnerName || 'Partner' : 'Yourself'
        }
        partnerName={partnerName}
        isForPartner={Boolean(fitPicker && partnerId && fitPicker.targetUserId === partnerId)}
        outfits={outfits}
        items={wardrobeItems}
        fitBuilder={fitBuilder}
        onClose={() => setFitPicker(null)}
        onBundleChange={onBundleChange}
      />
    </FullScreenDateModal>
  );
};
