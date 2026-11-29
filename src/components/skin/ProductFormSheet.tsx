import React, { useEffect, useRef, useState } from 'react';
import { Camera, ChevronDown, Minus, Plus, Trash2 } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { ProductInput } from '../../services/apiClient';
import { CareProduct, CareSegment, WEEKDAY_OPTIONS, WeekDay } from '../../types';
import { processAndUploadPhoto } from '../../utils/photoUpload';
import { ProductPhotoSilhouette } from '../SkinIcons';
import { DuoDatePicker } from '../ui/DuoDatePicker';
import { Button, Field, InlineError, Sheet, TextArea, TextInput, useToast } from '../ui';
import { tween } from '../../design/motion';

interface Props {
  open: boolean;
  onClose: () => void;
  product: CareProduct | null; // null = create
  segment: CareSegment;
  defaultCategory: string;
  categories: string[];
  currency: string;
  canShare: boolean;
  onSubmit: (input: ProductInput, id?: string) => Promise<unknown>;
}

const SEGMENT_NOUN: Record<CareSegment, string> = { skincare: 'skincare', haircare: 'haircare', bodycare: 'bodycare' };

export const ProductFormSheet: React.FC<Props> = ({ open, onClose, product, segment, defaultCategory, categories, currency, canShare, onSubmit }) => {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const editing = Boolean(product);

  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [category, setCategory] = useState(defaultCategory);
  const [customCategory, setCustomCategory] = useState('');
  const [size, setSize] = useState('');
  const [notes, setNotes] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [thumbUrl, setThumbUrl] = useState('');
  const [mediaId, setMediaId] = useState<string | null | undefined>(undefined);
  const [shared, setShared] = useState(false);
  const [timeOfDay, setTimeOfDay] = useState<'am' | 'pm' | 'both'>('both');
  const [weekly, setWeekly] = useState(false);
  const [days, setDays] = useState<WeekDay[]>(['wednesday', 'sunday']);

  const [quantity, setQuantity] = useState(1);
  const [usingNow, setUsingNow] = useState(true);
  const [moreOpen, setMoreOpen] = useState(false);
  const [orderedOn, setOrderedOn] = useState('');
  const [deliveredOn, setDeliveredOn] = useState('');
  const [openedOn, setOpenedOn] = useState('');
  const [expiryOn, setExpiryOn] = useState('');
  const [price, setPrice] = useState('');
  const [originalPrice, setOriginalPrice] = useState('');
  const [store, setStore] = useState('');
  const [orderRef, setOrderRef] = useState('');
  const [approx, setApprox] = useState(false);

  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setMoreOpen(false);
    setMediaId(undefined);
    if (product) {
      setName(product.name);
      setBrand(product.brand);
      setCategory(product.subCategory);
      setSize(product.size);
      setNotes(product.notes);
      setImageUrl(product.imageUrl);
      setThumbUrl(product.thumbnailUrl);
      setShared(product.shared);
      const isWeekly = product.scheduleType === 'weekly' || product.routineTime === 'weekly';
      setWeekly(isWeekly);
      setTimeOfDay(product.routineTime === 'weekly' ? 'both' : (product.routineTime as 'am' | 'pm' | 'both'));
      setDays(product.scheduledDays.length ? product.scheduledDays : ['wednesday', 'sunday']);
    } else {
      setName(''); setBrand(''); setCategory(defaultCategory); setSize(''); setNotes(''); setImageUrl(''); setThumbUrl('');
      setShared(false); setWeekly(false); setTimeOfDay('both'); setDays(['wednesday', 'sunday']);
      setQuantity(1); setUsingNow(true); setOrderedOn(''); setDeliveredOn(''); setOpenedOn(''); setExpiryOn('');
      setPrice(''); setOriginalPrice(''); setStore(''); setOrderRef(''); setApprox(false); setCustomCategory('');
    }
  }, [open, product, defaultCategory]);

  const pickPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    try {
      const res = await processAndUploadPhoto(file, 'skincare');
      setImageUrl(res.url);
      setThumbUrl(res.url);
      setMediaId(res.mediaId);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not use that photo.', 'error');
    } finally {
      setUploading(false);
    }
  };

  const submit = async () => {
    setError(null);
    if (!name.trim()) return setError('Give the product a name.');
    const subCategory = (customCategory.trim() || category || categories[0] || 'General').slice(0, 60);
    const input: ProductInput = {
      segment: product?.segment ?? segment,
      subCategory,
      name: name.trim(),
      brand: brand.trim(),
      size: size.trim(),
      notes: notes.trim(),
      ...(mediaId !== undefined ? { imageMediaId: mediaId } : {}),
      scheduleType: weekly ? 'weekly' : 'daily',
      scheduledDays: weekly ? days : [],
      routineTime: weekly ? 'weekly' : timeOfDay,
      shared: canShare ? shared : false,
    };
    if (!editing && quantity > 0) {
      const est = approx ? (['orderedOn', 'deliveredOn', 'openedOn', 'expiryOn'] as const).filter((k) => ({ orderedOn, deliveredOn, openedOn, expiryOn }[k])) : [];
      input.units = [
        {
          status: usingNow ? 'in_use' : 'sealed',
          quantity,
          orderedOn: orderedOn || null,
          deliveredOn: deliveredOn || null,
          openedOn: usingNow ? openedOn || null : null,
          expiryOn: expiryOn || null,
          price: price ? Number(price) : null,
          originalPrice: originalPrice ? Number(originalPrice) : null,
          store: store.trim(),
          orderRef: orderRef.trim(),
          estimatedFields: [...est],
        },
      ];
    }
    setBusy(true);
    try {
      const res = await onSubmit(input, product?.id);
      if (res) {
        toast(editing ? 'Product updated' : 'Product added');
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save this product.');
    } finally {
      setBusy(false);
    }
  };

  const toggleDay = (d: WeekDay) => setDays((prev) => (prev.includes(d) ? (prev.length > 1 ? prev.filter((x) => x !== d) : prev) : [...prev, d]));

  return (
    <Sheet
      open={open}
      onClose={onClose}
      size="lg"
      eyebrow={SEGMENT_NOUN[product?.segment ?? segment]}
      title={editing ? 'Edit product' : 'Add a product'}
      dismissible={!busy}
      footer={<Button block loading={busy} onClick={submit}>{editing ? 'Save changes' : 'Add to my shelf'}</Button>}
    >
      <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={pickPhoto} />

      <div className="flex items-start gap-4">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={uploading}
          aria-label={imageUrl ? 'Change photo' : 'Add photo'}
          className="relative aspect-[3/4] w-24 shrink-0 overflow-hidden rounded-2xl border border-white/10 bg-zinc-900 transition-colors hover:border-white/30"
        >
          {imageUrl ? <img src={thumbUrl || imageUrl} alt="" className="h-full w-full object-cover" /> : <span className="flex h-full w-full flex-col items-center justify-center gap-1 text-zinc-600"><ProductPhotoSilhouette className="h-8 w-8" /><span className="text-[10px]">Add photo</span></span>}
          <span className="absolute bottom-1.5 right-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/80 text-white"><Camera className="h-3.5 w-3.5" /></span>
          {uploading && <span className="absolute inset-0 flex items-center justify-center bg-black/70 text-[11px] text-white">Uploading…</span>}
        </button>
        <div className="min-w-0 flex-1 space-y-3">
          <Field label="Product name">{(p) => <TextInput {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="Vitamin C Serum" />}</Field>
          <Field label="Brand" optional>{(p) => <TextInput {...p} value={brand} onChange={(e) => setBrand(e.target.value)} maxLength={80} placeholder="Minimalist" />}</Field>
        </div>
      </div>
      {imageUrl && <Button variant="ghost" size="sm" leading={<Trash2 className="h-4 w-4" />} onClick={() => { setImageUrl(''); setThumbUrl(''); setMediaId(null); }}>Remove photo</Button>}

      <section className="space-y-2">
        <h3 className="text-[13px] font-medium text-zinc-200">Category</h3>
        <div className="flex flex-wrap gap-2">
          {categories.map((c) => (
            <button key={c} type="button" aria-pressed={!customCategory && category === c} onClick={() => { setCategory(c); setCustomCategory(''); }} className={`min-h-[40px] rounded-full border px-3.5 text-[13px] font-medium transition-colors ${!customCategory && category === c ? 'border-white bg-white text-zinc-950' : 'border-white/10 text-zinc-300 hover:border-white/25'}`}>{c}</button>
          ))}
        </div>
        <TextInput value={customCategory} onChange={(e) => setCustomCategory(e.target.value)} maxLength={40} placeholder="Or type a new category" aria-label="New category" />
      </section>

      <Field label="Size" optional hint="For example 30 ml or 100 g.">{(p) => <TextInput {...p} value={size} onChange={(e) => setSize(e.target.value)} maxLength={40} placeholder="30 ml" />}</Field>

      <section className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
        <h3 className="text-[13px] font-medium text-zinc-200">When do you use it?</h3>
        <div className="flex items-center rounded-2xl border border-white/10 bg-black p-1 text-[13px] font-semibold" role="tablist" aria-label="Schedule">
          {([false, true] as const).map((w) => (
            <button key={String(w)} type="button" role="tab" aria-selected={weekly === w} onClick={() => setWeekly(w)} className={`min-h-[44px] flex-1 rounded-xl transition-colors ${weekly === w ? 'bg-white text-zinc-950' : 'text-zinc-400 hover:text-white'}`}>{w ? 'Certain days' : 'Every day'}</button>
          ))}
        </div>
        {weekly ? (
          <div className="grid grid-cols-7 gap-1.5" role="group" aria-label="Days of the week">
            {WEEKDAY_OPTIONS.map((d) => (
              <button key={d.id} type="button" aria-pressed={days.includes(d.id)} aria-label={d.label} onClick={() => toggleDay(d.id)} className={`min-h-[44px] rounded-xl text-xs font-semibold transition-colors ${days.includes(d.id) ? 'bg-white text-zinc-950' : 'border border-white/10 text-zinc-400'}`}>{d.shortLabel.slice(0, 2)}</button>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Time of day">
            {(['am', 'pm', 'both'] as const).map((t) => (
              <button key={t} type="button" role="radio" aria-checked={timeOfDay === t} onClick={() => setTimeOfDay(t)} className={`min-h-[44px] rounded-xl border text-[13px] font-medium transition-colors ${timeOfDay === t ? 'border-white bg-white text-zinc-950' : 'border-white/10 text-zinc-300'}`}>{t === 'am' ? 'Morning' : t === 'pm' ? 'Night' : 'Both'}</button>
            ))}
          </div>
        )}
      </section>

      {!editing && (
        <section className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
          <div>
            <h3 className="text-[13px] font-medium text-zinc-200">Bottles you have</h3>
            <p className="mt-0.5 text-xs text-zinc-500 leading-relaxed">Each bottle or tube is tracked separately, so you always know what is open and what is in reserve.</p>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm text-zinc-300">How many?</span>
            <div className="flex items-center gap-2">
              <Button size="icon" variant="secondary" aria-label="Fewer bottles" disabled={quantity <= 0} onClick={() => setQuantity((q) => Math.max(0, q - 1))}><Minus className="h-4 w-4" /></Button>
              <span className="w-8 text-center font-mono text-lg text-white" aria-live="polite">{quantity}</span>
              <Button size="icon" variant="secondary" aria-label="More bottles" disabled={quantity >= 12} onClick={() => setQuantity((q) => Math.min(12, q + 1))}><Plus className="h-4 w-4" /></Button>
            </div>
          </div>
          {quantity > 0 && (
            <>
              <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 text-sm text-zinc-300">
                <span className="text-pretty">{quantity > 1 ? 'One of them is open and in use now' : 'It is open and in use now'}</span>
                <input type="checkbox" checked={usingNow} onChange={(e) => setUsingNow(e.target.checked)} className="h-5 w-5 accent-white" />
              </label>
              <button type="button" onClick={() => setMoreOpen((v) => !v)} aria-expanded={moreOpen} className="flex min-h-[44px] w-full items-center justify-between text-sm font-medium text-zinc-300 hover:text-white">
                <span>Purchase details</span>
                <ChevronDown className={`h-4 w-4 transition-transform ${moreOpen ? 'rotate-180' : ''}`} />
              </button>
              <AnimatePresence initial={false}>
                {moreOpen && (
                  <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1, transition: tween.base }} exit={{ height: 0, opacity: 0, transition: tween.fast }} className="overflow-hidden">
                    <div className="space-y-3 pb-1">
                      <div className="grid grid-cols-2 gap-3">
                        <DuoDatePicker label="Ordered" value={orderedOn} onChange={setOrderedOn} placeholder="Date" />
                        <DuoDatePicker label="Delivered" value={deliveredOn} onChange={setDeliveredOn} placeholder="Date" />
                        {usingNow && <DuoDatePicker label="Opened" value={openedOn} onChange={setOpenedOn} placeholder="Date" />}
                        <DuoDatePicker label="Expires" value={expiryOn} onChange={setExpiryOn} placeholder="Date" />
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <Field label={`Price paid (${currency})`} optional>{(p) => <TextInput {...p} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />}</Field>
                        <Field label="Original price" optional>{(p) => <TextInput {...p} inputMode="decimal" value={originalPrice} onChange={(e) => setOriginalPrice(e.target.value)} />}</Field>
                        <Field label="Store" optional>{(p) => <TextInput {...p} value={store} onChange={(e) => setStore(e.target.value)} maxLength={80} />}</Field>
                        <Field label="Order ref" optional>{(p) => <TextInput {...p} value={orderRef} onChange={(e) => setOrderRef(e.target.value)} maxLength={80} />}</Field>
                      </div>
                      <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 text-sm text-zinc-300">
                        <span className="text-pretty">These dates are approximate</span>
                        <input type="checkbox" checked={approx} onChange={(e) => setApprox(e.target.checked)} className="h-5 w-5 accent-white" />
                      </label>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </>
          )}
        </section>
      )}

      {canShare && (
        <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 text-sm text-zinc-200">
          <span className="text-pretty">Share with my partner so we can both use it</span>
          <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} className="h-5 w-5 accent-white" />
        </label>
      )}

      <Field label="Notes" optional>{(p) => <TextArea {...p} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} placeholder="Patch test, how it feels, anything to remember" />}</Field>
      <InlineError message={error} />
    </Sheet>
  );
};
