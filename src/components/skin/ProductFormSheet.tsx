// Add / edit a catalogue product. Physical bottles are only entered when the product is first added;
// afterwards they are managed one by one from the product screen.
import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ProductInput } from '../../services/apiClient';
import { CareProduct, CareSegment, WEEKDAY_OPTIONS, WeekDay } from '../../types';
import { PhotoField, usePhotoUpload } from '../forms/photo';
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
  canShare,
  onAddCategory,
  onSubmit,
}) => {
  const toast = useToast();
  const editing = Boolean(product);
  const requestId = useRef('');
  const upload = usePhotoUpload('skincare');

  const [segment, setSegment] = useState<CareSegment>(initialSegment);
  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [category, setCategory] = useState('');
  const [size, setSize] = useState('');
  const [notes, setNotes] = useState('');
  const [shared, setShared] = useState(false);
  const [weekly, setWeekly] = useState<'daily' | 'weekly'>('daily');
  const [time, setTime] = useState<'am' | 'pm' | 'both'>('both');
  const [timeTouched, setTimeTouched] = useState(false);
  const [days, setDays] = useState<WeekDay[]>(['wednesday', 'sunday']);
  const [bottles, setBottles] = useState(1);
  const [openOne, setOpenOne] = useState(true);
  const [purchase, setPurchase] = useState<PurchaseState>(EMPTY_PURCHASE);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formKey, setFormKey] = useState(0);

  // Reset only when the sheet opens: background syncs must not wipe what is being typed.
  useEffect(() => {
    if (!open) return;
    requestId.current = newRequestId();
    const seg = product?.segment ?? initialSegment;
    setSegment(seg);
    setName(product?.name ?? '');
    setBrand(product?.brand ?? '');
    setCategory(product?.subCategory ?? (initialCategory && initialCategory !== 'all' ? initialCategory : categoriesBySegment[seg][0] ?? ''));
    setSize(product?.size ?? '');
    setNotes(product?.notes ?? '');
    setShared(product?.shared ?? false);
    const isWeekly = Boolean(product && (product.scheduleType === 'weekly' || product.routineTime === 'weekly'));
    setWeekly(isWeekly ? 'weekly' : 'daily');
    setTime(product ? (product.routineTime === 'weekly' ? 'pm' : product.routineTime) : 'both');
    setTimeTouched(Boolean(product));
    setDays(product?.scheduledDays.length ? product.scheduledDays : ['wednesday', 'sunday']);
    setBottles(1);
    setOpenOne(true);
    setPurchase(EMPTY_PURCHASE);
    upload.reset(product?.thumbnailUrl || product?.imageUrl || '');
    setSaving(false);
    setError(null);
    setFormKey((k) => k + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const close = () => {
    upload.cancel();
    onClose();
  };

  const toggleDay = (d: WeekDay) => setDays((prev) => (prev.includes(d) ? (prev.length > 1 ? prev.filter((x) => x !== d) : prev) : [...prev, d]));

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (saving || upload.uploading) return;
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
      routineTime: time,
      ...(upload.mediaId !== undefined ? { imageMediaId: upload.mediaId } : {}),
      ...(canShare && shared !== (product?.shared ?? false) ? { shared } : {}),
      ...(!editing ? { units: [toUnitInput(purchase, bottles, openOne)], requestId: requestId.current } : {}),
    };
    setSaving(true);
    try {
      const saved = await onSubmit(input, product?.id);
      if (!saved) return;
      upload.saved();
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
          <InlineError message={error || upload.error} />
          <Button block loading={saving} disabled={upload.uploading} onClick={() => void submit()}>
            {upload.uploading ? 'Uploading photo…' : editing ? 'Save changes' : 'Add to my shelf'}
          </Button>
        </div>
      }
    >
      <form key={formKey} onSubmit={submit} autoComplete="off" className="space-y-5">
        {/* Enter in a text field submits, without a visible second button */}
        <button type="submit" className="hidden" aria-hidden tabIndex={-1} />

        {!editing && <Segmented<CareSegment> label="Care type" value={segment} options={SEGMENTS} onChange={(s) => { setSegment(s); setCategory(categoriesBySegment[s][0] ?? ''); }} />}

        <section className="space-y-2.5">
          <SectionLabel>Product</SectionLabel>
          <div className="flex items-start gap-3 max-[339px]:flex-col max-[339px]:items-center">
            <PhotoField upload={upload} noun="product" placeholder={<ProductPhotoSilhouette className="h-9 w-9 text-zinc-600" />} />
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
          <Segmented<'daily' | 'weekly'>
            label="How often"
            value={weekly}
            onChange={(next) => {
              setWeekly(next);
              if (!timeTouched) {
                setTime(next === 'weekly' ? 'pm' : 'both');
              }
            }}
            options={[{ id: 'daily', label: 'Every day' }, { id: 'weekly', label: 'Certain days' }]}
          />
          <Segmented<'am' | 'pm' | 'both'>
            label="Time of day"
            value={time}
            onChange={(next) => {
              setTimeTouched(true);
              setTime(next);
            }}
            options={[{ id: 'am', label: 'Morning' }, { id: 'pm', label: 'Night' }, { id: 'both', label: 'Both' }]}
          />
          <AnimatePresence initial={false}>
            {weekly === 'weekly' && (
              <motion.div
                key="weekly-days"
                initial={{ opacity: 0, height: 0, x: 20 }}
                animate={{ opacity: 1, height: 'auto', x: 0 }}
                exit={{ opacity: 0, height: 0, x: -20 }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                className="overflow-hidden"
              >
                <div className="grid grid-cols-4 gap-1 pt-0.5 min-[372px]:grid-cols-7" role="group" aria-label="Days of the week">
                  {WEEKDAY_OPTIONS.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      aria-pressed={days.includes(d.id)}
                      aria-label={d.label}
                      onClick={() => toggleDay(d.id)}
                      className={`min-h-[44px] rounded-xl font-mono text-xs font-bold transition-colors active:scale-95 ${days.includes(d.id) ? 'bg-accent-500 text-zinc-950' : 'border border-white/10 bg-black text-zinc-500'}`}
                    >
                      {d.shortLabel.slice(0, 2)}
                    </button>
                  ))}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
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
            <PurchaseFields key={formKey} value={purchase} onChange={setPurchase} opened={openOne} quantity={bottles} />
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
