import React, { useEffect, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { UnitEdit, UnitInput } from '../../services/apiClient';
import { CareUnit } from '../../types';
import { DuoDatePicker } from '../ui/DuoDatePicker';
import { Button, Field, InlineError, Sheet, TextArea, TextInput, useToast } from '../ui';

const num = (v: string) => (v.trim() === '' ? null : Number(v));

// ── Record a purchase: one action can add several physical bottles ─────────
interface AddProps {
  open: boolean;
  onClose: () => void;
  productName: string;
  hasInUse: boolean;
  currency: string;
  onSubmit: (input: UnitInput) => Promise<unknown>;
}

export const AddBottlesSheet: React.FC<AddProps> = ({ open, onClose, productName, hasInUse, currency, onSubmit }) => {
  const toast = useToast();
  const [quantity, setQuantity] = useState(1);
  const [openNow, setOpenNow] = useState(false);
  const [orderedOn, setOrderedOn] = useState('');
  const [deliveredOn, setDeliveredOn] = useState('');
  const [openedOn, setOpenedOn] = useState('');
  const [expiryOn, setExpiryOn] = useState('');
  const [price, setPrice] = useState('');
  const [originalPrice, setOriginalPrice] = useState('');
  const [store, setStore] = useState('');
  const [orderRef, setOrderRef] = useState('');
  const [approx, setApprox] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setQuantity(1); setOpenNow(false); setOrderedOn(''); setDeliveredOn(''); setOpenedOn(''); setExpiryOn('');
      setPrice(''); setOriginalPrice(''); setStore(''); setOrderRef(''); setApprox(false); setError(null);
    }
  }, [open]);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const est = approx ? ([['orderedOn', orderedOn], ['deliveredOn', deliveredOn], ['openedOn', openedOn], ['expiryOn', expiryOn]] as const).filter(([, v]) => v).map(([k]) => k) : [];
      const res = await onSubmit({
        status: openNow && !hasInUse ? 'in_use' : 'sealed',
        quantity,
        orderedOn: orderedOn || null,
        deliveredOn: deliveredOn || null,
        openedOn: openNow && !hasInUse ? openedOn || null : null,
        expiryOn: expiryOn || null,
        price: num(price),
        originalPrice: num(originalPrice),
        store: store.trim(),
        orderRef: orderRef.trim(),
        estimatedFields: [...est],
      });
      if (res) {
        toast(quantity === 1 ? 'Bottle added' : `${quantity} bottles added`);
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add bottles.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} size="lg" eyebrow={productName} title="Add bottles" description="Record a purchase. Everything except the quantity is optional." dismissible={!busy}
      footer={<Button block loading={busy} onClick={submit}>{quantity === 1 ? 'Add 1 bottle' : `Add ${quantity} bottles`}</Button>}>
      <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
        <span className="text-sm text-zinc-300">Quantity</span>
        <div className="flex items-center gap-2">
          <Button size="icon" variant="secondary" aria-label="Fewer" disabled={quantity <= 1} onClick={() => setQuantity((q) => Math.max(1, q - 1))}><Minus className="h-4 w-4" /></Button>
          <span className="w-8 text-center font-mono text-lg text-white" aria-live="polite">{quantity}</span>
          <Button size="icon" variant="secondary" aria-label="More" disabled={quantity >= 24} onClick={() => setQuantity((q) => Math.min(24, q + 1))}><Plus className="h-4 w-4" /></Button>
        </div>
      </div>
      {!hasInUse && (
        <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 text-sm text-zinc-300">
          <span className="text-pretty">Start using one of them now</span>
          <input type="checkbox" checked={openNow} onChange={(e) => setOpenNow(e.target.checked)} className="h-5 w-5 accent-white" />
        </label>
      )}
      <div className="grid grid-cols-2 gap-3">
        <DuoDatePicker label="Ordered" value={orderedOn} onChange={setOrderedOn} placeholder="Date" />
        <DuoDatePicker label="Delivered" value={deliveredOn} onChange={setDeliveredOn} placeholder="Date" />
        {openNow && !hasInUse && <DuoDatePicker label="Opened" value={openedOn} onChange={setOpenedOn} placeholder="Date" />}
        <DuoDatePicker label="Expires" value={expiryOn} onChange={setExpiryOn} placeholder="Date" />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label={`Price each (${currency})`} optional>{(p) => <TextInput {...p} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />}</Field>
        <Field label="Original price" optional>{(p) => <TextInput {...p} inputMode="decimal" value={originalPrice} onChange={(e) => setOriginalPrice(e.target.value)} />}</Field>
        <Field label="Store" optional>{(p) => <TextInput {...p} value={store} onChange={(e) => setStore(e.target.value)} maxLength={80} />}</Field>
        <Field label="Order ref" optional>{(p) => <TextInput {...p} value={orderRef} onChange={(e) => setOrderRef(e.target.value)} maxLength={80} />}</Field>
      </div>
      <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 text-sm text-zinc-300">
        <span className="text-pretty">These dates are approximate</span>
        <input type="checkbox" checked={approx} onChange={(e) => setApprox(e.target.checked)} className="h-5 w-5 accent-white" />
      </label>
      <InlineError message={error} />
    </Sheet>
  );
};

// ── Edit one bottle's purchase info and lifecycle dates ────────────────────
interface EditProps {
  open: boolean;
  onClose: () => void;
  unit: CareUnit | null;
  label: string;
  currency: string;
  onSubmit: (unitId: string, edit: UnitEdit) => Promise<unknown>;
  onDiscard: (unitId: string) => Promise<unknown>;
  onDelete: (unitId: string) => Promise<unknown>;
}

type DateKey = 'orderedOn' | 'deliveredOn' | 'openedOn' | 'finishedOn' | 'expiryOn';

export const UnitEditSheet: React.FC<EditProps> = ({ open, onClose, unit, label, currency, onSubmit, onDiscard, onDelete }) => {
  const [dates, setDates] = useState<Record<DateKey, string>>({ orderedOn: '', deliveredOn: '', openedOn: '', finishedOn: '', expiryOn: '' });
  const [estimated, setEstimated] = useState<string[]>([]);
  const [price, setPrice] = useState('');
  const [originalPrice, setOriginalPrice] = useState('');
  const [store, setStore] = useState('');
  const [orderRef, setOrderRef] = useState('');
  const [batch, setBatch] = useState('');
  const [notes, setNotes] = useState('');
  const [confirm, setConfirm] = useState<'discard' | 'delete' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !unit) return;
    setDates({ orderedOn: unit.orderedOn ?? '', deliveredOn: unit.deliveredOn ?? '', openedOn: unit.openedOn ?? '', finishedOn: unit.finishedOn ?? '', expiryOn: unit.expiryOn ?? '' });
    setEstimated(unit.estimatedFields);
    setPrice(unit.price == null ? '' : String(unit.price));
    setOriginalPrice(unit.originalPrice == null ? '' : String(unit.originalPrice));
    setStore(unit.store); setOrderRef(unit.orderRef); setBatch(unit.batchNo); setNotes(unit.notes);
    setConfirm(null); setError(null);
  }, [open, unit]);

  if (!unit) return null;

  const show: Record<DateKey, boolean> = {
    orderedOn: true,
    deliveredOn: true,
    openedOn: unit.status !== 'sealed',
    finishedOn: unit.status === 'finished',
    expiryOn: true,
  };
  const names: Record<DateKey, string> = { orderedOn: 'Ordered', deliveredOn: 'Delivered', openedOn: 'Opened', finishedOn: 'Finished', expiryOn: 'Expires' };

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const edit: UnitEdit = {
        orderedOn: dates.orderedOn || null,
        deliveredOn: dates.deliveredOn || null,
        expiryOn: dates.expiryOn || null,
        price: num(price),
        originalPrice: num(originalPrice),
        store: store.trim(),
        orderRef: orderRef.trim(),
        batchNo: batch.trim(),
        notes: notes.trim(),
        estimatedFields: estimated.filter((k) => dates[k as DateKey]),
      };
      if (show.openedOn) edit.openedOn = dates.openedOn || null;
      if (show.finishedOn) edit.finishedOn = dates.finishedOn || null;
      if (await onSubmit(unit.id, edit)) onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  };

  const toggleEst = (k: DateKey) => setEstimated((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]));

  return (
    <Sheet open={open} onClose={onClose} size="lg" eyebrow={label} title="Edit bottle" dismissible={!busy}
      description="Leave a date empty if you do not know it. Mark a date as approximate if it is a guess."
      footer={<Button block loading={busy} onClick={save}>Save changes</Button>}>
      <div className="grid grid-cols-2 gap-x-3 gap-y-4">
        {(Object.keys(dates) as DateKey[]).filter((k) => show[k]).map((k) => (
          <div key={k} className="space-y-1">
            <DuoDatePicker label={names[k]} value={dates[k]} onChange={(v) => setDates((d) => ({ ...d, [k]: v }))} placeholder="Unknown" />
            {dates[k] && (
              <label className="flex min-h-[32px] cursor-pointer items-center gap-2 text-xs text-zinc-500">
                <input type="checkbox" checked={estimated.includes(k)} onChange={() => toggleEst(k)} className="h-4 w-4 accent-white" />
                Approximate
              </label>
            )}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label={`Price (${currency})`} optional>{(p) => <TextInput {...p} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />}</Field>
        <Field label="Original price" optional>{(p) => <TextInput {...p} inputMode="decimal" value={originalPrice} onChange={(e) => setOriginalPrice(e.target.value)} />}</Field>
        <Field label="Store" optional>{(p) => <TextInput {...p} value={store} onChange={(e) => setStore(e.target.value)} maxLength={80} />}</Field>
        <Field label="Order ref" optional>{(p) => <TextInput {...p} value={orderRef} onChange={(e) => setOrderRef(e.target.value)} maxLength={80} />}</Field>
        <Field label="Batch / lot" optional>{(p) => <TextInput {...p} value={batch} onChange={(e) => setBatch(e.target.value)} maxLength={60} />}</Field>
      </div>
      <Field label="Notes" optional>{(p) => <TextArea {...p} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />}</Field>
      <InlineError message={error} />

      <div className="space-y-2 border-t border-white/10 pt-4">
        {(unit.status === 'sealed' || unit.status === 'in_use') && (
          confirm === 'discard' ? (
            <div className="flex gap-2">
              <Button variant="secondary" block onClick={() => setConfirm(null)}>Keep it</Button>
              <Button variant="danger" block loading={busy} onClick={async () => { setBusy(true); try { if (await onDiscard(unit.id)) onClose(); } finally { setBusy(false); } }}>Yes, discard</Button>
            </div>
          ) : (
            <Button variant="ghost" block onClick={() => setConfirm('discard')}>Discard this bottle</Button>
          )
        )}
        {confirm === 'delete' ? (
          <div className="flex gap-2">
            <Button variant="secondary" block onClick={() => setConfirm(null)}>Cancel</Button>
            <Button variant="danger" block loading={busy} onClick={async () => { setBusy(true); try { await onDelete(unit.id); onClose(); } finally { setBusy(false); } }}>Delete record</Button>
          </div>
        ) : (
          <Button variant="ghost" block className="text-rose-300 hover:text-rose-200" onClick={() => setConfirm('delete')}>Delete this record (added by mistake)</Button>
        )}
        <p className="text-center text-xs text-zinc-500 leading-relaxed">Finished and discarded bottles stay in your history. Delete only removes a bottle you recorded by mistake.</p>
      </div>
    </Sheet>
  );
};
