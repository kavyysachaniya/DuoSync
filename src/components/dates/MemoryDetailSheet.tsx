// Memory scrapbook sheet with integrated drag/drop photo uploader, queued preview grid,
// per-tile progress bars, custom detail fields ("add anything"), and Google Drive sync.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ExternalLink, FolderOutput, GripVertical, Lock, MapPin, MessageCircle, Pencil, Plus, RotateCcw, Shirt, Trash2, Upload, X } from 'lucide-react';
import { api } from '../../services/apiClient';
import { MAX_DATES_UPLOAD_BATCH, useDatesUploadQueue } from '../../state/datesUploadQueue';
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
import { InlineReorderButton, InlineSortButton, type SortOption } from '../shared/SortableControls';
import { Button, Field, HoldToConfirmButton, Sheet, TextArea, TextInput, useToast } from '../ui';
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

type MemoryPhotoSortKey = 'custom' | 'newest' | 'oldest' | 'random';

const MEMORY_PHOTO_SORT_KEY = 'duosync_memory_photo_sort';

const PHOTO_SORT_OPTIONS: ReadonlyArray<SortOption<MemoryPhotoSortKey>> = [
  { id: 'custom', label: 'Custom Order' },
  { id: 'newest', label: 'New to Old' },
  { id: 'oldest', label: 'Old to New' },
  { id: 'random', label: 'Randomize' },
];

function seededShufflePhotos<T extends { id: string }>(items: readonly T[], seed: number): T[] {
  const arr = [...items];
  let s = (seed || 1) >>> 0;
  for (let i = arr.length - 1; i > 0; i--) {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    const j = s % (i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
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
  safeToken?: string;
  onSafeMemoriesChange?: (memories: DateMemoryDoc[]) => void;
  onBeginExternalPicker?: () => void;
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
  safeToken,
  onSafeMemoriesChange,
  onBeginExternalPicker,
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
  const [photoSort, setPhotoSort] = useState<MemoryPhotoSortKey>(() => {
    try {
      const saved = localStorage.getItem(MEMORY_PHOTO_SORT_KEY);
      if (saved === 'custom' || saved === 'newest' || saved === 'oldest' || saved === 'random') return saved;
    } catch {
      /* ignore */
    }
    return 'custom';
  });
  const [shuffleSeed, setShuffleSeed] = useState<number>(1);
  const [measuredDims, setMeasuredDims] = useState<Record<string, { w: number; h: number }>>({});
  const galleryRef = useRef<HTMLDivElement | null>(null);
  const [galleryWidth, setGalleryWidth] = useState<number>(340);
  const lastSortChangeAtRef = useRef<number>(0);

  const selectPhotoSort = (next: MemoryPhotoSortKey) => {
    lastSortChangeAtRef.current = Date.now();
    if (next === 'random') setShuffleSeed((s) => s + 1);
    setPhotoSort(next);
    if (next !== 'custom') setReorderingPhotos(false);
    try {
      localStorage.setItem(MEMORY_PHOTO_SORT_KEY, next);
    } catch {
      /* ignore */
    }
  };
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
  const [safeCandidate, setSafeCandidate] = useState<DateMemoryPhotoDoc | null>(null);
  const [movingToSafe, setMovingToSafe] = useState(false);
  const safePressTimerRef = useRef<number | null>(null);
  const safePressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const safeLongPressedRef = useRef(false);

  const clearSafePressTimer = () => {
    if (safePressTimerRef.current != null) {
      window.clearTimeout(safePressTimerRef.current);
      safePressTimerRef.current = null;
    }
    safePressOriginRef.current = null;
  };
  useEffect(() => clearSafePressTimer, []);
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
      const next = await api.dates.reorderPhotos(memory.id, orderedIds, safeToken, onSafeMemoriesChange);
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

  const displayedPhotos = useMemo(() => {
    if (reorderingPhotos || photoSort === 'custom') return orderedPhotos;
    if (photoSort === 'newest') {
      return [...orderedPhotos].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    }
    if (photoSort === 'oldest') {
      return [...orderedPhotos].sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
    }
    return seededShufflePhotos(orderedPhotos, shuffleSeed + (memory?.id ? memory.id.charCodeAt(0) : 0));
  }, [orderedPhotos, reorderingPhotos, photoSort, shuffleSeed, memory?.id]);

  // Keep DOM element array in a deterministic order by ID so dragging NEVER unmounts/remounts DrivePhotoImg
  const stableDomPhotos = useMemo(
    () => [...displayedPhotos].sort((a, b) => a.id.localeCompare(b.id)),
    [displayedPhotos]
  );

  useEffect(() => {
    const el = galleryRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      if (el.clientWidth > 0) setGalleryWidth(el.clientWidth);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, memory?.id, memory?.photos.length, editing]);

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
      clearSafePressTimer();
      setSafeCandidate(null);
      setMovingToSafe(false);
      setEditing(false);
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
    const incoming = Array.from(fileList).filter((f) => f.type.startsWith('image/') || !f.type);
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
        existingPhotos: memory.photos,
        inSafe: Boolean(safeToken),
        safeToken,
        onSafeMemoriesChange,
      });
      toast(`Uploading photos to ${memory.title || 'Memory'} in background`);
    } else {
      const seen = new Set(draftPhotos.map((d) => `${d.file.name.toLowerCase()}::${d.file.size}`));
      const uniqueIncoming: File[] = [];
      let skipped = 0;
      for (const file of incoming) {
        const key = `${file.name.toLowerCase()}::${file.size}`;
        if (file.size > 0 && seen.has(key)) {
          skipped++;
          continue;
        }
        if (file.size > 0) seen.add(key);
        uniqueIncoming.push(file);
      }
      if (skipped > 0) {
        toast(`Skipped ${skipped} duplicate photo${skipped === 1 ? '' : 's'}`);
      }
      if (uniqueIncoming.length === 0) return;
      const batch: DraftPhoto[] = uniqueIncoming.map((file) => ({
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

  const openFilePicker = () => {
    onBeginExternalPicker?.();
    fileInputRef.current?.click();
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memory && safeToken) {
      const hasNoteContent = Boolean(
        title.trim() ||
          venue.trim() ||
          whereWent.trim() ||
          description.trim() ||
          moments.trim() ||
          customFields.some((f) => f.value.trim().length > 0)
      );
      if (draftPhotos.length > 0 && drive.status !== 'connected') {
        toast('Connect Google Drive in Settings first to attach photos.', 'error');
        return;
      }
      if (draftPhotos.length === 0 && !hasNoteContent) {
        toast('Write a note or attach a photo to save inside Safe.', 'error');
        return;
      }
    }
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
        const next = await api.dates.updateMemory(memory.id, payload, safeToken, onSafeMemoriesChange);
        onBundleChange(next);
        setEditing(false);
        toast('Memory updated');
      } else {
        const created = await api.dates.createMemory(
          safeToken ? { ...payload, isSafe: true } : payload,
          safeToken,
          onSafeMemoriesChange
        );
        onBundleChange(created.bundle);
        if (draftPhotos.length > 0) {
          if (drive.status === 'connected') {
            uploadQueue.enqueueUploads({
              targetType: 'memory',
              targetId: created.id,
              targetLabel: payload.title,
              files: draftPhotos.map((d) => d.file),
              coverIdx: queuedCoverIdx,
              inSafe: Boolean(safeToken),
              safeToken,
              onSafeMemoriesChange,
            });
            toast(`Memory saved — uploading ${draftPhotos.length} photo${draftPhotos.length === 1 ? '' : 's'} in background`);
          } else {
            toast('Memory saved — connect Google Drive in Settings to upload photos');
          }
        } else {
          toast(safeToken ? 'Private Safe note saved' : 'Memory saved');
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
      const next = await api.dates.setMemoryCover(memory.id, photoId, safeToken, onSafeMemoriesChange);
      onBundleChange(next);
      toast('Cover photo updated');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not update cover.', 'error');
    }
  };

  const handleDeletePhoto = async (photoId: string, permanent = false): Promise<boolean> => {
    try {
      const next = await api.dates.deletePhoto(photoId, permanent, safeToken, onSafeMemoriesChange);
      setMeasuredDims((prev) => {
        if (!prev[photoId]) return prev;
        const copy = { ...prev };
        delete copy[photoId];
        return copy;
      });
      onBundleChange(next);
      toast(permanent ? 'Photo deleted permanently' : 'Photo moved to Drive Trash');
      return true;
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not delete photo.', 'error');
      return false;
    }
  };

  const handleDeleteMemory = async (permanent = false) => {
    if (!memory) return;
    setSaving(true);
    try {
      const next = await api.dates.deleteMemory(memory.id, permanent, safeToken, onSafeMemoriesChange);
      onBundleChange(next);
      toast(permanent ? 'Memory deleted permanently' : 'Memory moved to Drive Trash');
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
      dismissible={!saving && lightboxIdx === null && !editingDraft && !fitPicker && !viewedPiece}
      eyebrow={memory ? (editing ? 'EDIT MEMORY' : 'MEMORY') : 'NEW MEMORY'}
      title={memory ? (editing ? 'Edit Memory' : memory.title) : 'New Memory'}
      subtitle={
        memory && !editing
          ? [formatShortDateLabel(memory.memoryDate), memory.memoryTime ? formatTime12h(memory.memoryTime) : '', memory.venue]
              .filter(Boolean)
              .join(' · ')
          : safeToken
            ? 'Locked private note or Drive Safe photos'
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
                        openFilePicker();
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
                  <p className="text-[11px] text-zinc-500">Multi-wave {MAX_DATES_UPLOAD_BATCH}-photo batches · Tap to edit</p>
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
                  {draftPhotos.length < MAX_DATES_UPLOAD_BATCH * 4 && (
                    <button
                      type="button"
                      onClick={openFilePicker}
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
            <div className="rounded-[24px] bg-black/55 border border-white/[0.08] p-3.5 space-y-3">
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
                <div className="rounded-[9px] bg-white/[0.03] border border-white/[0.08] p-3">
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

          {/* Photo Gallery — Pinterest-style 2-column Masonry (original aspect ratios) + Sort + Smooth Reorder */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Photos ({memory.photos.length})
              </h4>
              <div className="flex items-center gap-2">
                {!reorderingPhotos && (
                  <InlineSortButton
                    options={PHOTO_SORT_OPTIONS}
                    sortKey={photoSort}
                    onChangeSort={selectPhotoSort}
                    itemCount={memory.photos.length}
                  />
                )}
                <InlineReorderButton
                  canReorder={memory.photos.length > 1 && activeBgUploads.length === 0}
                  reordering={reorderingPhotos}
                  onToggleReorder={() => {
                    setReorderingPhotos((v) => {
                      const next = !v;
                      if (next && photoSort !== 'custom') selectPhotoSort('custom');
                      return next;
                    });
                  }}
                  itemCount={memory.photos.length}
                />
                {drive.status === 'connected' ? (
                  <button
                    type="button"
                    onClick={openFilePicker}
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
                Drag to reorder, then tap Done.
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
                  if (drive.status === 'connected') openFilePicker();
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
                  Saved to shared Drive
                </p>
              </button>
            ) : (() => {
              // Flat single-container 2-column masonry positioning: zero DOM unmounts/flicker during reorder,
              // smooth 380ms glide on non-dragged tiles as photos shift between/within columns.
              const colGap = galleryWidth >= 640 ? 12 : 10;
              const colWidth = Math.max(110, (galleryWidth - colGap) / 2);
              const colHeights: [number, number] = [0, 0];

              const photoPosById = new Map<
                string,
                { left: number; top: number; height: number; displayIndex: number; ratio: number }
              >();
              displayedPhotos.forEach((photo, idx) => {
                const dim = photo.width && photo.height ? { w: photo.width, h: photo.height } : measuredDims[photo.id];
                const ratio = dim && dim.w > 0 ? Math.max(0.2, Math.min(5, dim.h / dim.w)) : 1;
                const estHeight = Math.round(colWidth * ratio);
                const col = colHeights[0] <= colHeights[1] ? 0 : 1;
                photoPosById.set(photo.id, {
                  left: col === 0 ? 0 : colWidth + colGap,
                  top: colHeights[col],
                  height: estHeight,
                  displayIndex: idx,
                  ratio,
                });
                colHeights[col] += estHeight + colGap;
              });

              const extraPositions: {
                key: string;
                kind: 'upload';
                item: (typeof activeBgUploads)[number];
                left: number;
                top: number;
                height: number;
              }[] = [];

              if (!reorderingPhotos) {
                activeBgUploads.forEach((q) => {
                  const col = colHeights[0] <= colHeights[1] ? 0 : 1;
                  const h = Math.round(colWidth);
                  extraPositions.push({
                    key: q.localId,
                    kind: 'upload',
                    item: q,
                    left: col === 0 ? 0 : colWidth + colGap,
                    top: colHeights[col],
                    height: h,
                  });
                  colHeights[col] += h + colGap;
                });
              }

              const totalHeight = Math.max(120, colHeights[0], colHeights[1]);

              return (
                <div className="space-y-3">
                <div
                  ref={galleryRef}
                  className="relative w-full"
                  style={{ height: `${totalHeight}px` }}
                >
                  {stableDomPhotos.map((photo) => {
                    const pos = photoPosById.get(photo.id);
                    if (!pos) return null;
                    const isCover = photo.id === memory.coverPhotoId;
                    const drag = photoReorder.getDragProps(photo.id);
                    return (
                      <div
                        key={photo.id}
                        ref={photoReorder.registerRef(photo.id)}
                        style={{
                          position: 'absolute',
                          left: `${pos.left}px`,
                          top: `${pos.top}px`,
                          width: `${colWidth}px`,
                          height: `${pos.height}px`,
                          transition: drag.isDragged
                            ? 'box-shadow 180ms ease'
                            : 'left 380ms cubic-bezier(0.22, 1, 0.36, 1), top 380ms cubic-bezier(0.22, 1, 0.36, 1)',
                          ...drag.style,
                        }}
                        className={`group rounded-2xl overflow-hidden border bg-zinc-900 select-none ${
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
                          onPointerDown={(e) => {
                            if (reorderingPhotos || editing || e.button === 2) return;
                            clearSafePressTimer();
                            safeLongPressedRef.current = false;
                            safePressOriginRef.current = { x: e.clientX, y: e.clientY };
                            safePressTimerRef.current = window.setTimeout(() => {
                              safePressTimerRef.current = null;
                              safePressOriginRef.current = null;
                              safeLongPressedRef.current = true;
                              try {
                                navigator.vibrate?.(12);
                              } catch {
                                /* ignore */
                              }
                              setSafeCandidate(photo);
                            }, 520);
                          }}
                          onPointerMove={(e) => {
                            const origin = safePressOriginRef.current;
                            if (!origin) return;
                            if (Math.hypot(e.clientX - origin.x, e.clientY - origin.y) > 10) {
                              clearSafePressTimer();
                            }
                          }}
                          onPointerUp={clearSafePressTimer}
                          onPointerCancel={clearSafePressTimer}
                          onPointerLeave={clearSafePressTimer}
                          onContextMenu={(e) => e.preventDefault()}
                          onClick={(e) => {
                            if (safeLongPressedRef.current) {
                              safeLongPressedRef.current = false;
                              e.preventDefault();
                              return;
                            }
                            if (reorderingPhotos) return;
                            if (Date.now() - lastSortChangeAtRef.current < 320) return;
                            setLightboxIdx(pos.displayIndex);
                          }}
                          className={`block w-full h-full text-left ${reorderingPhotos ? 'cursor-default' : 'cursor-pointer'}`}
                        >
                          <DrivePhotoImg
                            photoId={photo.id}
                            thumbnailUrl={photo.thumbnailUrl}
                            safeToken={safeToken}
                            version={photo.version}
                            alt={photo.fileName}
                            onDimensions={(w, h) => {
                              setMeasuredDims((prev) => {
                                const ex = prev[photo.id];
                                if (ex && ex.w === w && ex.h === h) return prev;
                                return { ...prev, [photo.id]: { w, h } };
                              });
                            }}
                            className={`w-full h-full object-cover block transition-transform duration-300 ${
                              reorderingPhotos ? '' : 'group-hover:scale-[1.02]'
                            }`}
                          />
                        </button>
                        {isCover && (
                          <span className="pointer-events-none absolute top-2 left-2 px-2 py-0.5 rounded-full bg-black/80 border border-accent-400/50 text-[10px] font-semibold text-accent-300">
                            Cover
                          </span>
                        )}
                        {!reorderingPhotos && photo.caption && (
                          <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-2.5 pb-2 pt-5 text-[11px] leading-snug text-zinc-100 line-clamp-2">
                            {photo.caption}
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
                  })}

                  {extraPositions.map((entry) => {
                    if (entry.kind === 'upload' && entry.item) {
                      const q = entry.item;
                      return (
                        <div
                          key={entry.key}
                          style={{
                            position: 'absolute',
                            left: `${entry.left}px`,
                            top: `${entry.top}px`,
                            width: `${colWidth}px`,
                            height: `${entry.height}px`,
                          }}
                          className="rounded-2xl overflow-hidden border border-white/15 bg-zinc-900"
                        >
                          <img src={q.previewUrl} alt={q.file.name} className="w-full h-full object-cover block" />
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

                    return null;
                  })}
                </div>
                {!reorderingPhotos && drive.status === 'connected' && (
                  <button
                    type="button"
                    onClick={openFilePicker}
                    className="w-full min-h-[56px] py-3.5 px-4 rounded-2xl border border-dashed border-white/15 bg-white/[0.02] hover:bg-white/[0.06] flex items-center justify-center gap-2 text-zinc-300 hover:text-white transition-colors cursor-pointer"
                  >
                    <Plus className="w-4 h-4 text-accent-400" />
                    <span className="text-xs font-semibold">Add Photos</span>
                  </button>
                )}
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
                                  const next = await api.dates.linkMemoryOutfit(
                                    memory.id,
                                    {
                                      outfitId: null,
                                      forUserId: doc.userId,
                                      mode: 'remove',
                                      replaceOutfitId: doc.outfitId,
                                    },
                                    safeToken,
                                    onSafeMemoriesChange
                                  );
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
              <div className="rounded-[22px] bg-rose-500/10 border border-rose-400/30 p-3 space-y-2.5">
                <p className="text-xs font-semibold text-rose-100">Delete this memory?</p>
                <div className="grid grid-cols-[auto_auto_minmax(0,1fr)] gap-2 items-center">
                  <Button
                    size="sm"
                    variant="secondary"
                    className="!rounded-[9px] !px-3 !text-xs whitespace-nowrap"
                    disabled={saving}
                    onClick={() => setConfirmDelete(false)}
                  >
                    Keep
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="!rounded-[9px] !px-3.5 !text-xs whitespace-nowrap"
                    disabled={saving}
                    loading={saving}
                    onClick={() => void handleDeleteMemory(false)}
                  >
                    Trash
                  </Button>
                  <HoldToConfirmButton
                    size="sm"
                    radius={9}
                    block
                    tone="danger"
                    className="!px-3 !text-xs"
                    label="Delete Permanently"
                    holdMessage="Hold to Delete Memory Permanently"
                    holdingLabel="Deleting…"
                    loading={saving}
                    onConfirm={() => handleDeleteMemory(true)}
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
                Delete Memory
              </Button>
            )}
          </div>
        </div>
      )}

      <MemoryLightbox
        photos={displayedPhotos}
        initialIndex={lightboxIdx ?? 0}
        open={lightboxIdx !== null && Boolean(memory)}
        coverPhotoId={memory?.coverPhotoId ?? null}
        driveFolderUrl={memory?.driveFolderUrl ?? null}
        safeToken={safeToken}
        onClose={() => setLightboxIdx(null)}
        onSetCover={(pid) => void handleSetCover(pid)}
        onDeletePhoto={(pid, permanent) => handleDeletePhoto(pid, permanent)}
        onPhotoReplaced={(pid) =>
          setMeasuredDims((prev) => {
            if (!prev[pid]) return prev;
            const copy = { ...prev };
            delete copy[pid];
            return copy;
          })
        }
        onBundleChange={onBundleChange}
        onSafeMemoriesChange={onSafeMemoriesChange}
        onMoveOutOfSafe={
          safeToken
            ? async (pid) => {
                try {
                  const res = await api.dates.movePhotoSafe(pid, false, safeToken);
                  onBundleChange(res.bundle);
                  if (res.safeMemories) {
                    onSafeMemoriesChange?.(res.safeMemories);
                    if (memory && !res.safeMemories.some((m) => m.id === memory.id)) {
                      setLightboxIdx(null);
                      onClose();
                    }
                  }
                  toast('Moved back to album');
                } catch (err) {
                  toast(err instanceof Error ? err.message : 'Could not move photo back.', 'error');
                }
              }
            : undefined
        }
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
        safeToken={safeToken}
        onSafeMemoriesChange={onSafeMemoriesChange}
        onClose={() => setFitPicker(null)}
        onBundleChange={onBundleChange}
      />

      <Sheet
        open={Boolean(safeCandidate)}
        onClose={() => {
          if (!movingToSafe) setSafeCandidate(null);
        }}
        dismissible={!movingToSafe}
        title={safeToken ? 'Move back to Album?' : 'Move photo to Safe?'}
        description={
          safeToken
            ? 'Returns this photo to its regular Memory album and moves it out of Drive Safe.'
            : 'Hides this photo from your album and moves it into a Safe subfolder in Google Drive.'
        }
        footer={
          <div className="grid grid-cols-2 gap-2">
            <Button
              variant="secondary"
              disabled={movingToSafe}
              onClick={() => setSafeCandidate(null)}
            >
              Cancel
            </Button>
            <Button
              loading={movingToSafe}
              onClick={async () => {
                if (!safeCandidate) return;
                setMovingToSafe(true);
                try {
                  if (safeToken) {
                    const res = await api.dates.movePhotoSafe(safeCandidate.id, false, safeToken);
                    onBundleChange(res.bundle);
                    if (res.safeMemories) {
                      onSafeMemoriesChange?.(res.safeMemories);
                      if (memory && !res.safeMemories.some((m) => m.id === memory.id)) {
                        onClose();
                      }
                    }
                    setSafeCandidate(null);
                    toast('Moved back to album');
                  } else {
                    const res = await api.dates.movePhotoSafe(safeCandidate.id, true);
                    onBundleChange(res.bundle);
                    setSafeCandidate(null);
                    toast('Moved to Safe');
                  }
                } catch (err) {
                  toast(err instanceof Error ? err.message : 'Could not update Safe status.', 'error');
                } finally {
                  setMovingToSafe(false);
                }
              }}
            >
              {safeToken ? (
                <>
                  <FolderOutput className="w-3.5 h-3.5 mr-1.5" />
                  Move back
                </>
              ) : (
                <>
                  <Lock className="w-3.5 h-3.5 mr-1.5" />
                  Move to Safe
                </>
              )}
            </Button>
          </div>
        }
      >
        {safeCandidate && (
          <div className="flex items-center gap-3 rounded-2xl bg-white/[0.03] border border-white/[0.08] p-2.5">
            <div className="w-14 h-14 rounded-xl overflow-hidden bg-zinc-900 shrink-0">
              <DrivePhotoImg
                photoId={safeCandidate.id}
                thumbnailUrl={safeCandidate.thumbnailUrl}
                safeToken={safeToken}
                version={safeCandidate.version}
                alt={safeCandidate.fileName}
                className="w-full h-full object-cover"
              />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white truncate">{safeCandidate.fileName}</p>
              <p className="text-[11px] text-zinc-400 truncate">
                {safeToken ? 'Moves back to main Memory album' : 'Hidden from Memories & moved to Drive / Safe'}
              </p>
            </div>
          </div>
        )}
      </Sheet>
    </FullScreenDateModal>
  );
};
