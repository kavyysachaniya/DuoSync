// Add / edit a catalogue product. Physical bottles are only entered when the product is first added;
// afterwards they are managed one by one from the product screen.
import React, { useEffect, useRef, useState } from 'react';
import { Camera, Loader2, Trash2 } from 'lucide-react';
import { api, ProductInput } from '../../services/apiClient';
import { CareProduct, CareSegment, WEEKDAY_OPTIONS, WeekDay } from '../../types';
import { cropImageTo3by4 } from '../../utils/imageCropper';
import { ProductPhotoSilhouette } from '../SkinIcons';
import { Button, InlineError, Sheet, useToast } from '../ui';
import { CategoryPicker, fieldClass, Labelled, newRequestId, SectionLabel, Segmented, SizeSelector, Stepper, Toggle } from './formControls';
import { EMPTY_PURCHASE, PurchaseFields, purchaseProblem, PurchaseState, toUnitInput } from './PurchaseFields';

const SEGMENTS: { id: CareSegment; label: string }[] = [
  { id: 'skincare', label: 'Skincare' },
  { id: 'haircare', label: 'Haircare' },
  { id: 'bodycare', label: 'Bodycare' },
];
const MAX_BOTTLES = 24;

interface Props {
  open: boolean;
  onClose: () => void;
  /** null = add a new product */
  product: CareProduct | null;
  segment: CareSegment;
  initialCategory?: string;
  categoriesBySegment: Record<CareSegment, string[]>;
  currency: string;
  /** Show the share switch (partner connected, and you own the product). */
  canShare: boolean;
  onAddCategory: (segment: CareSegment, name: string) => Promise<boolean>;
  /** Resolves truthy when saved. Failures are reported by the caller. */
  onSubmit: (input: ProductInput, id?: string) => Promise<unknown>;
}

export const ProductFormSheet: React.FC<Props> = ({
  open,
  onClose,
  product,
  segment: initialSegment,
  initialCategory,
  categoriesBySegment,
  currency,
  canShare,
  onAddCategory,
  onSubmit,
}) => {
  const toast = useToast();
  const editing = Boolean(product);
  const fileRef = useRef<HTMLInputElement>(null);
  const requestId = useRef('');
  /** Photos uploaded in this session that are not (yet) attached to a saved product. */
  const drafts = useRef<string[]>([]);
  const session = useRef(0);

  const [segment, setSegment] = useState<CareSegment>(initialSegment);
  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [category, setCategory] = useState('');
  const [size, setSize] = useState('');
  const [notes, setNotes] = useState('');
  const [shared, setShared] = useState(false);
  const [weekly, setWeekly] = useState<'daily' | 'weekly'>('daily');
  const [time, setTime] = useState<'am' | 'pm' | 'both'>('both');
  const [days, setDays] = useState<WeekDay[]>(['wednesday', 'sunday']);
  const [bottles, setBottles] = useState(1);
  const [openOne, setOpenOne] = useState(true);
  const [purchase, setPurchase] = useState<PurchaseState>(EMPTY_PURCHASE);
  const [photo, setPhoto] = useState('');
  // undefined = unchanged, null = removed, string = newly uploaded
  const [mediaId, setMediaId] = useState<string | null | undefined>(undefined);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formKey, setFormKey] = useState(0);

  // Reset only when the sheet opens: background syncs must not wipe what is being typed.
  useEffect(() => {
    if (!open) return;
    session.current += 1;
    requestId.current = newRequestId();
    drafts.current = [];
    const seg = product?.segment ?? initialSegment;
    setSegment(seg);
    setName(product?.name ?? '');
    setBrand(product?.brand ?? '');
    setCategory(product?.subCategory ?? (initialCategory && initialCategory !== 'all' ? initialCategory : categoriesBySegment[seg][0] ?? ''));
    setSize(product?.size ?? '');
    setNotes(product?.notes ?? '');
    setShared(product?.shared ?? false);
    setWeekly(product && (product.scheduleType === 'weekly' || product.routineTime === 'weekly') ? 'weekly' : 'daily');
    setTime(product && product.routineTime !== 'weekly' ? product.routineTime : 'both');
    setDays(product?.scheduledDays.length ? product.scheduledDays : ['wednesday', 'sunday']);
    setBottles(1);
    setOpenOne(true);
    setPurchase(EMPTY_PURCHASE);
    setPhoto(product?.thumbnailUrl || product?.imageUrl || '');
    setMediaId(undefined);
    setUploading(false);
    setSaving(false);
    setError(null);
    setFormKey((k) => k + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const discardDrafts = (keep?: string | null) => {
    const ids = drafts.current.filter((id) => id !== keep);
    drafts.current = [];
    ids.forEach((id) => void api.media.remove(id).catch(() => undefined));
  };

  const close = () => {
    session.current += 1;
    discardDrafts();
    onClose();
  };

  const pickPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const mine = session.current;
    const previous = photo;
    setUploading(true);
    setError(null);
    try {
      const { dataUrl } = await cropImageTo3by4(file, 750, 0.86);
      if (session.current === mine) setPhoto(dataUrl);
      const media = await api.media.upload('skincare', dataUrl);
      if (session.current !== mine) {
        void api.media.remove(media.id).catch(() => undefined); // form was closed mid-upload
        return;
      }
      drafts.current.push(media.id);
      setPhoto(media.url);
      setMediaId(media.id);
    } catch (err) {
      if (session.current !== mine) return;
      setPhoto(previous);
      setError(err instanceof Error ? err.message : 'Photo upload failed.');
    } finally {
      if (session.current === mine) setUploading(false);
    }
  };

  const toggleDay = (d: WeekDay) => setDays((prev) => (prev.includes(d) ? (prev.length > 1 ? prev.filter((x) => x !== d) : prev) : [...prev, d]));

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (saving || uploading) return;
    setError(null);
    if (!name.trim()) return setError('Give the product a name.');
    if (!editing) {
      const problem = purchaseProblem(purchase, openOne);
      if (problem) return setError(problem);
    }
    const input: ProductInput = {
      segment,
      subCategory: category || categoriesBySegment[segment][0] || 'General',
      name: name.trim(),
      brand: brand.trim(),
      size,
      notes: notes.trim(),
      scheduleType: weekly,
      scheduledDays: weekly === 'weekly' ? days : [],
      routineTime: weekly === 'weekly' ? 'weekly' : time,
      ...(mediaId !== undefined ? { imageMediaId: mediaId } : {}),
      ...(canShare && shared !== (product?.shared ?? false) ? { shared } : {}),
      ...(!editing ? { units: [toUnitInput(purchase, bottles, openOne)], requestId: requestId.current } : {}),
    };
    setSaving(true);
    try {
      const saved = await onSubmit(input, product?.id);
      if (!saved) return;
      discardDrafts(mediaId);
      toast(editing ? 'Product updated' : 'Added to your shelf');
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const sealed = bottles - (openOne ? 1 : 0);

  return (
    <Sheet
      open={open}
      onClose={close}
      size="lg"
      eyebrow={SEGMENTS.find((s) => s.id === segment)!.label}
      title={editing ? 'Edit product' : 'Add a product'}
      dismissible={!saving}
      footer={
        <div className="space-y-2">
          <InlineError message={error} />
          <Button block loading={saving} disabled={uploading} onClick={() => void submit()}>
            {uploading ? 'Uploading photo…' : editing ? 'Save changes' : 'Add to my shelf'}
          </Button>
        </div>
      }
    >
      <form key={formKey} onSubmit={submit} autoComplete="off" className="space-y-5">
        {/* Enter in a text field submits, without a visible second button */}
        <button type="submit" className="hidden" aria-hidden tabIndex={-1} />
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={pickPhoto} />

        {!editing && <Segmented<CareSegment> label="Care type" value={segment} options={SEGMENTS} onChange={(s) => { setSegment(s); setCategory(categoriesBySegment[s][0] ?? ''); }} />}

        <section className="space-y-2.5">
          <SectionLabel>Product</SectionLabel>
          <div className="flex items-start gap-3 max-[339px]:flex-col max-[339px]:items-center">
            <div className="shrink-0 space-y-1">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={uploading}
                aria-label={photo ? 'Change product photo' : 'Add product photo'}
                className="relative block h-[136px] w-[102px] overflow-hidden rounded-2xl border border-white/10 bg-black transition-colors hover:border-white/30 active:scale-[0.98]"
              >
                {photo ? (
                  <img src={photo} alt="" className="h-full w-full object-cover" />
                ) : (
                  <span className="flex h-full w-full flex-col items-center justify-center gap-1.5 text-zinc-500">
                    <ProductPhotoSilhouette className="h-9 w-9 text-zinc-600" />
                    <span className="text-[11px] font-medium">Add photo</span>
                  </span>
                )}
                {!uploading && (
                  <span className="absolute bottom-1.5 right-1.5 flex h-7 w-7 items-center justify-center rounded-full border border-white/20 bg-black/80 text-white">
                    <Camera className="h-3.5 w-3.5" />
                  </span>
                )}
                {uploading && (
                  <span role="status" className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-black/75 text-[11px] text-white">
                    <Loader2 className="h-5 w-5 animate-spin text-rose-400" />
                    Uploading
                  </span>
                )}
              </button>
              {photo && !uploading && (
                <button
                  type="button"
                  onClick={() => { setPhoto(''); setMediaId(null); }}
                  className="flex min-h-[44px] w-[102px] items-center justify-center gap-1 text-[11px] font-medium text-zinc-400 hover:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Remove
                </button>
              )}
            </div>
            <div className="min-w-0 flex-1 space-y-2 max-[339px]:w-full">
              <Labelled label="Product name">
                {(id) => <input id={id} type="text" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="Vitamin C Serum" className={fieldClass} />}
              </Labelled>
              <Labelled label="Brand">
                {(id) => <input id={id} type="text" maxLength={80} value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="Minimalist" className={fieldClass} />}
              </Labelled>
            </div>
          </div>
        </section>

        <section className="space-y-2.5">
          <SectionLabel>Category</SectionLabel>
          <CategoryPicker categories={categoriesBySegment[segment]} value={category} onChange={setCategory} onAdd={(n) => onAddCategory(segment, n)} />
        </section>

        <section className="space-y-2.5">
          <SectionLabel>Size per bottle</SectionLabel>
          <SizeSelector value={size} onChange={setSize} />
        </section>

        <section className="space-y-2.5">
          <SectionLabel>Routine</SectionLabel>
          <Segmented<'daily' | 'weekly'> label="How often" value={weekly} onChange={setWeekly} options={[{ id: 'daily', label: 'Every day' }, { id: 'weekly', label: 'Certain days' }]} />
          {weekly === 'daily' ? (
            <Segmented<'am' | 'pm' | 'both'> label="Time of day" value={time} onChange={setTime} options={[{ id: 'am', label: 'Morning' }, { id: 'pm', label: 'Night' }, { id: 'both', label: 'Both' }]} />
          ) : (
            <div className="grid grid-cols-4 gap-1 min-[372px]:grid-cols-7" role="group" aria-label="Days of the week">
              {WEEKDAY_OPTIONS.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  aria-pressed={days.includes(d.id)}
                  aria-label={d.label}
                  onClick={() => toggleDay(d.id)}
                  className={`min-h-[44px] rounded-xl font-mono text-xs font-bold transition-colors active:scale-95 ${days.includes(d.id) ? 'bg-rose-500 text-white' : 'border border-white/10 bg-black text-zinc-500'}`}
                >
                  {d.shortLabel.slice(0, 2)}
                </button>
              ))}
            </div>
          )}
        </section>

        {!editing && (
          <section className="space-y-2.5">
            <SectionLabel>Bottles you own</SectionLabel>
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-3.5 py-2">
              <div className="flex items-center justify-between gap-3 py-1">
                <span className="min-w-0 text-[13px] text-zinc-200">How many</span>
                <Stepper label="Bottles" value={bottles} min={1} max={MAX_BOTTLES} onChange={setBottles} />
              </div>
              <Toggle label="One is already open and in use" checked={openOne} onChange={setOpenOne} />
              <p className="pb-1 text-[11px] text-zinc-500" aria-live="polite">
                {openOne ? '1 in use' : 'None in use'} · {sealed} sealed {sealed === 1 ? 'backup' : 'backups'}
              </p>
            </div>
            <PurchaseFields key={formKey} value={purchase} onChange={setPurchase} currency={currency} opened={openOne} quantity={bottles} />
          </section>
        )}

        <section className="space-y-2.5">
          <SectionLabel>More</SectionLabel>
          {canShare && (
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-3.5 py-0.5">
              <Toggle label="Share with my partner" checked={shared} onChange={setShared} />
            </div>
          )}
          <textarea
            rows={2}
            maxLength={1000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            aria-label="Notes"
            placeholder="Notes, e.g. apply on damp skin"
            className={`${fieldClass} resize-none py-3 leading-relaxed`}
          />
          {editing && <p className="text-[11px] leading-relaxed text-zinc-500">Bottles, dates and prices are managed from the product screen, one bottle at a time.</p>}
        </section>
      </form>
    </Sheet>
  );
};
