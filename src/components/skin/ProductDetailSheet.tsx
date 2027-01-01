// One product: identity, what's open, what's in reserve, its routine, every bottle's history and purchases.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Archive, ArchiveRestore, Check, Edit3, Loader2, PackagePlus, Trash2 } from 'lucide-react';
import { api, ApiError, UnitEdit, UnitInput } from '../../services/apiClient';
import type { WorkspaceApi } from '../../state/useWorkspace';
import { bottleHistory, isExpired, isExpiringSoon, summarizeUnits, usageDuration } from '../../../shared/inventory';
import { CareProduct, CareUnit, completionKey, formatLocalDate, formatShortDate, ProfileSlot, WeekDay } from '../../types';
import { PhotoAdjustSheet } from '../forms/PhotoAdjustSheet';
import { CameraUploadIcon, ProductPhotoSilhouette } from '../SkinIcons';
import { Badge, Button, Sheet, Tone, useToast } from '../ui';
import { SectionLabel } from './formControls';
import { AddBottlesSheet, UnitEditSheet } from './UnitSheets';
import { CURRENCY } from '../../utils/money';

const STATUS: Record<CareUnit['status'], { label: string; tone: Tone }> = {
  in_use: { label: 'In use', tone: 'success' },
  sealed: { label: 'Sealed backup', tone: 'warning' },
  finished: { label: 'Finished', tone: 'neutral' },
  discarded: { label: 'Discarded', tone: 'danger' },
};
const STEP_LABEL = { ordered: 'Purchased', delivered: 'Delivered', opened: 'Opened', finished: 'Finished', discarded: 'Discarded' } as const;
const WEEK: { id: WeekDay; letter: string; label: string }[] = [
  { id: 'sunday', letter: 'S', label: 'Sunday' },
  { id: 'monday', letter: 'M', label: 'Monday' },
  { id: 'tuesday', letter: 'T', label: 'Tuesday' },
  { id: 'wednesday', letter: 'W', label: 'Wednesday' },
  { id: 'thursday', letter: 'T', label: 'Thursday' },
  { id: 'friday', letter: 'F', label: 'Friday' },
  { id: 'saturday', letter: 'S', label: 'Saturday' },
];

const Card: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className = '' }) => (
  <div className={`rounded-2xl border border-white/10 bg-black p-3.5 ${className}`}>{children}</div>
);

const Row: React.FC<{ k: string; v: React.ReactNode }> = ({ k, v }) => (
  <div className="flex items-start justify-between gap-3 text-xs">
    <dt className="shrink-0 text-zinc-400">{k}</dt>
    <dd className="min-w-0 text-right font-mono text-zinc-200">{v}</dd>
  </div>
);

interface Props {
  /** null closes the sheet */
  product: CareProduct | null;
  onClose: () => void;
  today: string;
  ownerLabel: string;
  readOnly: boolean;
  viewSlot: ProfileSlot;
  completions: Record<string, { completed: boolean }>;
  actions: WorkspaceApi['actions'];
  onEdit: () => void;
}

export const ProductDetailSheet: React.FC<Props> = ({ product, onClose, today, ownerLabel, readOnly, viewSlot, completions, actions, onEdit }) => {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const last = useRef<CareProduct | null>(null);
  if (product) last.current = product;
  const p = product ?? last.current; // keeps content on screen while the sheet slides away

  const [addOpen, setAddOpen] = useState(false);
  const [openNewNow, setOpenNewNow] = useState(false);
  const [editUnitId, setEditUnitId] = useState<string | null>(null);
  const [replaceId, setReplaceId] = useState<string | null>(null);
  /** The last finish, offered for undo. `opened` is set when another bottle was opened in the same step. */
  const [justFinished, setJustFinished] = useState<{ unitId: string; backups: number; opened: boolean } | null>(null);
  /** A bottle waiting for "put the open one back to sealed?" before it can be reopened. */
  const [swapId, setSwapId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [photoFile, setPhotoFile] = useState<File | null>(null);

  useEffect(() => {
    setPhotoFile(null);
    setJustFinished(null);
    setReplaceId(null);
    setSwapId(null);
    setConfirmDelete(false);
  }, [product?.id]);

  const summary = useMemo(() => (p ? summarizeUnits(p.units, today) : null), [p, today]);

  if (!p || !summary) return null;

  // Server order is the order bottles were recorded, so numbers stay put as bottles change state.
  const number = new Map(p.units.map((u, i) => [u.id, i + 1]));
  const current = p.units.find((u) => u.status === 'in_use') ?? null;
  const sealed = p.units.filter((u) => u.status === 'sealed');
  const editingUnit = p.units.find((u) => u.id === editUnitId) ?? null;
  const archived = Boolean(p.archivedAt);

  const act = async (unitId: string, action: 'open' | 'finish' | 'discard', replaceCurrent = false) => {
    setBusy(unitId);
    // Opening with "finish & open" also finishes the bottle that was in use.
    const replaced = action === 'open' && replaceCurrent ? current?.id : undefined;
    try {
      const res = await actions.unitAction(unitId, action, { date: today, replaceCurrent });
      if (!res) return false;
      setReplaceId(null);
      setSwapId(null);
      if (action === 'open') {
        setJustFinished(replaced ? { unitId: replaced, backups: res.backupsAvailable, opened: true } : null);
        toast('Bottle opened');
      } else if (action === 'finish') {
        setJustFinished({ unitId, backups: res.backupsAvailable, opened: false });
      } else {
        setJustFinished(null);
        toast('Discarded');
      }
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.code === 'current_in_use') setReplaceId(unitId);
      return false;
    } finally {
      setBusy(null);
    }
  };

  /** Puts a finished bottle back in use. Resolves false when it still needs the user's answer, or failed. */
  const reopen = async (unitId: string, swap = false) => {
    setBusy(unitId);
    try {
      if (!(await actions.reopenUnit(unitId, swap))) return false;
      setJustFinished(null);
      setSwapId(null);
      toast('Back in use');
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.code === 'current_in_use') setSwapId(unitId);
      return false;
    } finally {
      setBusy(null);
    }
  };

  const openAdd = (openNow: boolean) => {
    setOpenNewNow(openNow);
    setAddOpen(true);
  };

  const changePhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) setPhotoFile(file);
  };

  const savePhoto = async (dataUrl: string) => {
    setPhotoFile(null);
    setUploading(true);
    try {
      const media = await api.media.upload('skincare', dataUrl);
      const saved = await actions.updateProduct(p.id, { imageMediaId: media.id });
      if (saved) toast('Photo updated');
      else await api.media.remove(media.id).catch(() => undefined);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Photo upload failed.', 'error');
    } finally {
      setUploading(false);
    }
  };

  const removePhoto = async () => {
    setUploading(true);
    const saved = await actions.updateProduct(p.id, { imageMediaId: null });
    if (saved) toast('Photo removed');
    setUploading(false);
  };

  // Routine
  const weekly = p.scheduleType === 'weekly' || p.routineTime === 'weekly';
  const done = (date: string) =>
    Boolean(
      completions[completionKey(viewSlot, p.id, date)]?.completed ||
        completions[completionKey(viewSlot, p.id, date, 'day')]?.completed ||
        completions[completionKey(viewSlot, p.id, date, 'night')]?.completed
    );
  const doneDay = Boolean(completions[completionKey(viewSlot, p.id, today, 'day')]?.completed);
  const doneNight = Boolean(completions[completionKey(viewSlot, p.id, today, 'night')]?.completed);
  const doneLegacy = Boolean(completions[completionKey(viewSlot, p.id, today)]?.completed);
  const doneToday =
    p.routineTime === 'pm'
      ? doneNight || doneLegacy
      : p.routineTime === 'am'
        ? doneDay || doneLegacy
        : doneDay || doneNight || doneLegacy;
  const toggleTodayRoutine = async () => {
    if (p.routineTime === 'pm') {
      await actions.toggleRoutine(p.id, today, !doneToday, 'night');
      return;
    }
    if (p.routineTime === 'am') {
      await actions.toggleRoutine(p.id, today, !doneToday, 'day');
      return;
    }
    if (doneToday) {
      if (doneDay || doneLegacy) await actions.toggleRoutine(p.id, today, false, 'day');
      if (doneNight) await actions.toggleRoutine(p.id, today, false, 'night');
    } else {
      await actions.toggleRoutine(p.id, today, true, 'day');
    }
  };
  const [y, m, d] = today.split('-').map(Number);
  const todayIndex = new Date(y, m - 1, d).getDay();
  const week = WEEK.map((w, i) => {
    const date = new Date(y, m - 1, d + (i - todayIndex));
    const applied = done(formatLocalDate(date));
    return { ...w, scheduled: p.scheduledDays.includes(w.id), isToday: i === todayIndex, status: applied ? 'applied' : i < todayIndex ? 'missed' : 'upcoming' };
  });

  // Purchases
  const priced = p.units.filter((u) => u.price != null);
  const latestBuy = [...p.units].reverse().find((u) => u.price != null || u.store || u.orderRef || u.orderedOn || u.notes) ?? null;
  const off = latestBuy?.price != null && latestBuy.originalPrice && latestBuy.originalPrice > latestBuy.price ? Math.round(((latestBuy.originalPrice - latestBuy.price) / latestBuy.originalPrice) * 100) : 0;
  const money = (n: number) => `${CURRENCY}${Math.round(n * 100) / 100}`;
  const photo = p.thumbnailUrl || p.imageUrl;

  return (
    <>
      <Sheet open={Boolean(product)} onClose={onClose} size="lg" eyebrow={p.brand || 'Care essential'} title={p.name}>
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={changePhoto} />
        <PhotoAdjustSheet file={photoFile} shape="portrait" onCancel={() => setPhotoFile(null)} onConfirm={(dataUrl) => void savePhoto(dataUrl)} />

        {/* Identity */}
        <section className="flex items-start gap-3.5" aria-label="Product">
          <div className="relative shrink-0">
            <div className="relative h-[152px] w-[114px] overflow-hidden rounded-2xl border border-white/10 bg-zinc-950">
              {photo ? (
                <img src={photo} alt={p.name} className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-zinc-700">
                  <ProductPhotoSilhouette className="h-10 w-10" />
                </div>
              )}
              {uploading && (
                <div role="status" className="absolute inset-0 flex items-center justify-center bg-black/75">
                  <Loader2 className="h-6 w-6 animate-spin text-accent-400" />
                </div>
              )}
            </div>
            {!readOnly && (
              <>
                <button type="button" disabled={uploading} onClick={() => fileRef.current?.click()} aria-label={photo ? 'Change photo' : 'Add photo'} className="absolute bottom-0 right-0 flex h-11 w-11 items-center justify-center text-white active:scale-90">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-black/75">
                    <CameraUploadIcon className="h-4 w-4" />
                  </span>
                </button>
                {photo && (
                  <button type="button" disabled={uploading} onClick={removePhoto} aria-label="Remove photo" className="absolute bottom-0 left-0 flex h-11 w-11 items-center justify-center text-zinc-300 hover:text-rose-400 active:scale-90">
                    <span className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-black/75">
                      <Trash2 className="h-4 w-4" />
                    </span>
                  </button>
                )}
              </>
            )}
          </div>
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap gap-1.5">
              <Badge>{p.subCategory}</Badge>
              {p.size && <Badge>{p.size}</Badge>}
              <Badge>{p.shared ? 'Shared' : ownerLabel}</Badge>
              {archived && <Badge><Archive className="h-3 w-3" /> Archived</Badge>}
            </div>
            <p className="text-base font-semibold leading-snug text-white">
              {current ? `Bottle ${number.get(current.id)} is open` : summary.total === 0 ? 'No bottles recorded' : 'No bottle open'}
            </p>
            <p className="text-xs leading-relaxed text-zinc-400">
              {sealed.length} sealed {sealed.length === 1 ? 'backup' : 'backups'} · {summary.finished} finished
              {summary.discarded > 0 && ` · ${summary.discarded} discarded`}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {summary.expired > 0 && <Badge tone="danger">Expired</Badge>}
              {summary.expiringSoon > 0 && <Badge tone="warning">Expiring soon</Badge>}
              {summary.total > 0 && sealed.length === 0 && <Badge tone="warning">No backup</Badge>}
            </div>
          </div>
        </section>

        {/* Current bottle & next step */}
        <section className="space-y-2" aria-label="Current inventory">
          <SectionLabel>Current bottle</SectionLabel>
          <Card className="space-y-3">
            {current ? (
              <dl className="space-y-1.5">
                <Row k="Bottle" v={`Bottle ${number.get(current.id)}`} />
                <Row k="Opened" v={current.openedOn ? `${formatShortDate(current.openedOn)}${current.estimatedFields.includes('openedOn') ? ' (approx.)' : ''}` : 'Date not recorded'} />
                <Row k="Expires" v={current.expiryOn ? formatShortDate(current.expiryOn) : 'Not recorded'} />
              </dl>
            ) : (
              <p className="text-xs leading-relaxed text-zinc-400">
                {sealed.length ? 'Nothing is open. Open a backup to carry on your routine.' : summary.total ? 'You are out of this product. It stays in your routine until you restock.' : 'Add a bottle to start tracking it.'}
              </p>
            )}

            {justFinished && !readOnly && !swapId && (
              <div role="status" className="flex items-center gap-2 rounded-2xl border border-emerald-500/25 bg-emerald-500/10 py-1.5 pl-3 pr-1.5 text-xs leading-relaxed text-emerald-100">
                <span className="min-w-0 flex-1 py-1.5">
                  {justFinished.opened
                    ? `Bottle ${number.get(justFinished.unitId)} finished and the next one opened.`
                    : justFinished.backups > 0
                      ? `Done. You have ${justFinished.backups} sealed ${justFinished.backups === 1 ? 'backup' : 'backups'}. Open the next one?`
                      : 'That was your last bottle. Add a new one when you restock.'}
                </span>
                {/* Undoing "finish & open" also reseals the bottle that was just opened, so no further question is needed. */}
                <Button size="sm" variant="ghost" className="shrink-0 text-white" loading={busy === justFinished.unitId} onClick={() => void reopen(justFinished.unitId, justFinished.opened)}>
                  Undo
                </Button>
              </div>
            )}

            {swapId && !readOnly && (
              <div role="alertdialog" aria-label="Put the finished bottle back in use" className="space-y-2 rounded-2xl border border-amber-500/25 bg-amber-500/10 p-3">
                <p className="text-xs leading-relaxed text-amber-100">
                  Bottle {current ? number.get(current.id) : ''} is open now. Put it back to sealed and use bottle {number.get(swapId)} again?
                </p>
                <div className="flex gap-2">
                  <Button size="sm" loading={busy === swapId} onClick={() => void reopen(swapId, true)}>Swap back</Button>
                  <Button size="sm" variant="ghost" onClick={() => setSwapId(null)}>Cancel</Button>
                </div>
              </div>
            )}

            {replaceId && !readOnly && (
              <div role="alertdialog" aria-label="Replace the open bottle" className="space-y-2 rounded-2xl border border-amber-500/25 bg-amber-500/10 p-3">
                <p className="text-xs leading-relaxed text-amber-100">Another bottle is open. Mark it finished today and open this one?</p>
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => act(replaceId, 'open', true)}>Finish &amp; open</Button>
                  <Button size="sm" variant="ghost" onClick={() => setReplaceId(null)}>Cancel</Button>
                </div>
              </div>
            )}

            {!readOnly && !archived && (
              <div className="grid grid-cols-2 gap-2">
                {current ? (
                  <Button variant="secondary" size="sm" loading={busy === current.id} onClick={() => act(current.id, 'finish')}>Mark finished</Button>
                ) : sealed.length > 0 ? (
                  <Button size="sm" loading={busy === sealed[0].id} onClick={() => act(sealed[0].id, 'open')}>Open next bottle</Button>
                ) : null}
                <Button
                  size="sm"
                  variant={!current && sealed.length === 0 ? 'primary' : 'secondary'}
                  className={!current && sealed.length === 0 ? 'col-span-2' : ''}
                  leading={<PackagePlus className="h-4 w-4" />}
                  onClick={() => openAdd(!current && sealed.length === 0)}
                >
                  {!current && sealed.length === 0 ? 'Add new bottle' : 'Add bottles'}
                </Button>
              </div>
            )}
          </Card>
        </section>

        {/* Routine */}
        <section className="space-y-2" aria-label="Routine">
          <SectionLabel>Routine</SectionLabel>
          <Card className="space-y-3">
            <p className="text-xs text-zinc-300">
              {weekly
                ? `Weekly${p.routineTime === 'am' ? ' · Morning' : p.routineTime === 'pm' ? ' · Night' : p.routineTime === 'both' ? ' · Morning & Night' : ''} · ${p.scheduledDays.map((x) => x.charAt(0).toUpperCase() + x.slice(1, 3)).join(', ') || 'No days chosen'}`
                : `Every day · ${p.routineTime === 'am' ? 'Morning' : p.routineTime === 'pm' ? 'Night' : 'Morning & Night'}`}
            </p>
            {weekly && (
              <>
                <div className="grid grid-cols-7 gap-1.5" aria-label="This week">
                  {week.map((w) => (
                    <div
                      key={w.id}
                      title={w.scheduled ? `${w.label}: ${w.status}` : `${w.label}: not scheduled`}
                      className={`flex h-8 items-center justify-center rounded-xl font-mono text-[10px] ${
                        !w.scheduled ? 'bg-zinc-900/60 text-zinc-600' : w.status === 'applied' ? 'bg-emerald-500 font-bold text-white' : w.status === 'missed' ? 'bg-rose-500 font-bold text-white' : 'bg-amber-400 font-bold text-zinc-950'
                      } ${w.isToday ? 'ring-2 ring-white' : ''}`}
                    >
                      {w.letter}
                    </div>
                  ))}
                </div>
                <div className="flex justify-between font-mono text-[11px] text-zinc-500">
                  <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-emerald-500" /> Applied</span>
                  <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-rose-500" /> Missed</span>
                  <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-amber-400" /> Upcoming</span>
                </div>
              </>
            )}
            {!readOnly && !archived && (
              <Button block size="sm" variant={doneToday ? 'secondary' : 'primary'} leading={<Check className="h-4 w-4" />} onClick={() => void toggleTodayRoutine()}>
                {doneToday ? 'Applied today' : 'Mark applied for today'}
              </Button>
            )}
          </Card>
        </section>

        {/* History */}
        <section className="space-y-2" aria-label="Product history">
          <SectionLabel aside={<span className="text-[11px] text-zinc-500">{summary.total} {summary.total === 1 ? 'bottle' : 'bottles'}</span>}>Product history</SectionLabel>
          {p.units.length === 0 && <Card><p className="text-xs text-zinc-500">No bottles recorded yet.</p></Card>}
          <ol className="space-y-2">
            {p.units.map((u) => {
              const steps = bottleHistory(u);
              const lasted = usageDuration(u);
              return (
                <li key={u.id}>
                  <Card className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <h4 className="text-[13px] font-semibold text-white">Bottle {number.get(u.id)}</h4>
                        <Badge tone={STATUS[u.status].tone}>{u.status === 'in_use' ? 'Currently in use' : STATUS[u.status].label}</Badge>
                        {isExpired(u, today) && <Badge tone="danger">Expired</Badge>}
                        {isExpiringSoon(u, today) && <Badge tone="warning">Expiring soon</Badge>}
                      </div>
                      {!readOnly && (
                        <div className="flex shrink-0 gap-1">
                          {u.status === 'sealed' && !archived && <Button size="sm" variant="secondary" loading={busy === u.id} onClick={() => act(u.id, 'open')}>Open</Button>}
                          <button type="button" onClick={() => setEditUnitId(u.id)} aria-label={`Edit bottle ${number.get(u.id)}`} className="flex h-11 w-11 items-center justify-center rounded-xl text-zinc-400 hover:bg-white/10 hover:text-white">
                            <Edit3 className="h-4 w-4" />
                          </button>
                        </div>
                      )}
                    </div>
                    {steps.length > 0 ? (
                      <ol className="ml-1 space-y-2 border-l border-white/10 pl-4">
                        {steps.map((s) => (
                          <li key={s.kind} className="relative flex items-start justify-between gap-3 text-xs">
                            <span aria-hidden className={`absolute -left-[20.5px] top-1.5 h-2 w-2 rounded-full ${s.date ? 'bg-white/70' : 'border border-white/30 bg-black'}`} />
                            <span className="text-zinc-400">{STEP_LABEL[s.kind]}</span>
                            <span className={`min-w-0 text-right font-mono ${s.date ? 'text-zinc-200' : 'text-zinc-600'}`}>
                              {s.date ? formatShortDate(s.date) : 'Date unknown'}
                              {s.estimated && <span className="ml-1.5 rounded-md bg-amber-500/15 px-1 py-0.5 text-[10px] text-amber-300">approx.</span>}
                            </span>
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <p className="text-xs text-zinc-600">No dates recorded.</p>
                    )}
                    {lasted && <p className="text-[11px] text-zinc-400">Lasted {lasted.estimated ? 'about ' : ''}{lasted.days} days</p>}
                  </Card>
                </li>
              );
            })}
          </ol>
        </section>

        {/* Purchases */}
        {(latestBuy || summary.averageUsageDays != null) && (
          <section className="space-y-2" aria-label="Purchase information">
            <SectionLabel>Purchases</SectionLabel>
            {latestBuy?.price != null && (
              <div className="grid grid-cols-3 gap-2">
                {([['Price paid', money(latestBuy.price), 'text-white'], ['Original', latestBuy.originalPrice != null ? money(latestBuy.originalPrice) : '—', 'text-zinc-400'], ['Discount', off ? `${off}%` : '—', 'text-emerald-400']] as const).map(([k, v, c]) => (
                  <Card key={k} className="!p-2.5">
                    <span className="block font-mono text-[10px] text-zinc-400">{k}</span>
                    <span className={`block break-all font-mono text-sm font-bold ${c}`}>{v}</span>
                  </Card>
                ))}
              </div>
            )}
            <Card>
              <dl className="space-y-1.5">
                {latestBuy?.orderedOn && <Row k="Last purchased" v={formatShortDate(latestBuy.orderedOn)} />}
                {latestBuy?.store && <Row k="Store" v={latestBuy.store} />}
                {latestBuy?.orderRef && <Row k="Order reference" v={<span className="break-all">{latestBuy.orderRef}</span>} />}
                {latestBuy?.notes && <Row k="Offer / note" v={latestBuy.notes} />}
                {priced.length > 0 && <Row k="Total spent" v={`${money(priced.reduce((t, u) => t + (u.price ?? 0), 0))} on ${priced.length} ${priced.length === 1 ? 'bottle' : 'bottles'}`} />}
                {summary.averageUsageDays != null && <Row k="Average use" v={`${summary.averageIsEstimate ? '≈ ' : ''}${summary.averageUsageDays} days (${summary.averageBasedOn} finished)`} />}
              </dl>
            </Card>
          </section>
        )}

        {p.notes && (
          <section className="space-y-2" aria-label="Notes">
            <SectionLabel>Notes</SectionLabel>
            <Card><p className="whitespace-pre-wrap text-xs italic leading-relaxed text-zinc-300">{p.notes}</p></Card>
          </section>
        )}

        {!readOnly && (
          <div className="space-y-2 pt-1">
            <div className="grid grid-cols-2 gap-2">
              <Button variant="secondary" size="sm" leading={<Edit3 className="h-4 w-4" />} onClick={onEdit}>Edit product</Button>
              <Button variant="secondary" size="sm" leading={archived ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />} onClick={async () => { const saved = await actions.setArchived(p.id, !archived); if (saved) toast(archived ? 'Restored to your shelf' : 'Archived. History is kept.'); }}>
                {archived ? 'Restore' : 'Archive'}
              </Button>
            </div>
            {confirmDelete ? (
              <div className="grid grid-cols-2 gap-2">
                <Button variant="secondary" size="sm" onClick={() => setConfirmDelete(false)}>Keep it</Button>
                <Button variant="danger" size="sm" onClick={async () => { const ok = await actions.deleteProduct(p.id); if (ok) { onClose(); toast('Product deleted'); } }}>Delete forever</Button>
              </div>
            ) : (
              <Button block variant="ghost" size="sm" className="text-rose-300" leading={<Trash2 className="h-4 w-4" />} onClick={() => setConfirmDelete(true)}>Delete product and its history</Button>
            )}
          </div>
        )}
      </Sheet>

      <AddBottlesSheet
        open={addOpen}
        onClose={() => setAddOpen(false)}
        productName={p.name}
        hasInUse={Boolean(current)}
        today={today}
        defaultOpenNow={openNewNow}
        onSubmit={async (input: UnitInput) => {
          const saved = await actions.addUnits(p.id, input);
          if (saved) setJustFinished(null);
          return saved;
        }}
      />
      <UnitEditSheet
        open={Boolean(editingUnit)}
        onClose={() => setEditUnitId(null)}
        unit={editingUnit}
        label={editingUnit ? `Bottle ${number.get(editingUnit.id)}` : ''}
        onSubmit={(id: string, edit: UnitEdit) => actions.editUnit(id, edit)}
        onDiscard={(id) => act(id, 'discard')}
        onReopen={async (id) => {
          // The question about another open bottle is asked on the product screen, so the editor closes either way.
          await reopen(id);
          setEditUnitId(null);
        }}
        onDelete={actions.deleteUnit}
      />
    </>
  );
};
