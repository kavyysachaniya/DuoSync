import React, { useEffect, useRef, useState } from 'react';
import { UnitEdit, UnitInput } from '../../services/apiClient';
import { purchaseDateError } from '../../../shared/inventory';
import { CareUnit } from '../../types';
import { DuoDatePicker } from '../ui/DuoDatePicker';
import { Button, Field, InlineError, Sheet, TextArea, TextInput, useToast } from '../ui';
import { newRequestId, Stepper, Toggle } from './formControls';
import { EMPTY_PURCHASE, PurchaseFields, purchaseProblem, PurchaseState, toUnitInput } from './PurchaseFields';
import { CURRENCY } from '../../utils/money';

const num = (v: string) => {
  const s = v.trim();
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : Number.NaN;
};

const validPrice = (n: number | null, label: string): string | null => {
  if (n === null) return null;
  if (Number.isNaN(n) || n < 0 || n > 1_000_000) return `${label} must be a valid amount between 0 and 1,000,000.`;
  return null;
};

// ── Record a purchase: one action can add several physical bottles ─────────
interface AddProps {
  open: boolean;
  onClose: () => void;
  productName: string;
  hasInUse: boolean;
  today: string;
  /** Start with "open it now" switched on (e.g. right after finishing the last bottle). */
  defaultOpenNow?: boolean;
  onSubmit: (input: UnitInput) => Promise<unknown>;
}

export const AddBottlesSheet: React.FC<AddProps> = ({ open, onClose, productName, hasInUse, today, defaultOpenNow = false, onSubmit }) => {
  const toast = useToast();
  const requestId = useRef('');
  const [quantity, setQuantity] = useState(1);
  const [openNow, setOpenNow] = useState(false);
  const [purchase, setPurchase] = useState<PurchaseState>(EMPTY_PURCHASE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Reset only when the sheet opens, so a background sync cannot clear what is being typed.
  useEffect(() => {
    if (!open) return;
    requestId.current = newRequestId();
    const startOpen = defaultOpenNow && !hasInUse;
    setQuantity(1);
    setOpenNow(startOpen);
    // "Open it now" suggests today's date, visibly and editably; otherwise nothing is filled in.
    setPurchase({ ...EMPTY_PURCHASE, openedOn: startOpen ? today : '' });
    setBusy(false);
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const openOne = openNow && !hasInUse;

  const submit = async () => {
    const problem = purchaseProblem(purchase, openOne);
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      const res = await onSubmit({ ...toUnitInput(purchase, quantity, openOne), requestId: requestId.current });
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
    <Sheet open={open} onClose={onClose} size="lg" eyebrow={productName} title={quantity === 1 ? 'Add new bottle' : 'Add bottles'} description="Only quantity is required." dismissible={!busy}
      footer={<div className="space-y-2"><InlineError message={error} /><Button block loading={busy} onClick={submit}>{quantity === 1 ? 'Add 1 bottle' : `Add ${quantity} bottles`}</Button></div>}>
      <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-3.5 py-2">
        <div className="flex items-center justify-between gap-3 py-1">
          <span className="text-[13px] text-zinc-200">How many</span>
          <Stepper label="Bottles" value={quantity} min={1} max={24} onChange={setQuantity} />
        </div>
        {!hasInUse && (
          <>
            <Toggle
              label={quantity > 1 ? 'Open one of them now' : 'Open it now'}
              checked={openNow}
              onChange={(v) => { setOpenNow(v); setPurchase((p) => ({ ...p, openedOn: v ? p.openedOn || today : '' })); }}
            />
            {openNow && (
              <div className="pb-2">
                <DuoDatePicker label="Opened on" value={purchase.openedOn} onChange={(v) => setPurchase((p) => ({ ...p, openedOn: v }))} placeholder="Date unknown" />
              </div>
            )}
          </>
        )}
        {hasInUse && <p className="pb-1 text-[11px] text-zinc-500">A bottle is in use, so these are added as sealed backups.</p>}
      </div>
      <PurchaseFields value={purchase} onChange={setPurchase} opened={false} quantity={quantity} />
    </Sheet>
  );
};

// ── Edit one bottle's purchase info and lifecycle dates ────────────────────
interface EditProps {
  open: boolean;
  onClose: () => void;
  unit: CareUnit | null;
  label: string;
  onSubmit: (unitId: string, edit: UnitEdit) => Promise<unknown>;
  onDiscard: (unitId: string) => Promise<unknown>;
  /** Corrects a bottle marked finished by mistake. */
  onReopen: (unitId: string) => Promise<unknown>;
  onDelete: (unitId: string) => Promise<unknown>;
}

type DateKey = 'orderedOn' | 'deliveredOn' | 'openedOn' | 'finishedOn' | 'expiryOn';

export const UnitEditSheet: React.FC<EditProps> = ({ open, onClose, unit, label, onSubmit, onDiscard, onReopen, onDelete }) => {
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
    const problem = purchaseDateError({
      orderedOn: dates.orderedOn || null,
      deliveredOn: dates.deliveredOn || null,
      openedOn: show.openedOn ? dates.openedOn || null : null,
    });
    if (problem) {
      setError(problem);
      return;
    }
    if (show.finishedOn && !dates.finishedOn) {
      setError('A finished bottle needs a finish date.');
      return;
    }
    if (show.finishedOn && dates.finishedOn && dates.openedOn && dates.finishedOn < dates.openedOn) {
      setError('Finish date cannot be before opening date.');
      return;
    }
    const parsedPrice = num(price);
    const parsedOriginalPrice = num(originalPrice);
    const priceErr = validPrice(parsedPrice, 'Price') || validPrice(parsedOriginalPrice, 'Original price');
    if (priceErr) {
      setError(priceErr);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const edit: UnitEdit = {
        orderedOn: dates.orderedOn || null,
        deliveredOn: dates.deliveredOn || null,
        expiryOn: dates.expiryOn || null,
        price: parsedPrice,
        originalPrice: parsedOriginalPrice,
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
        <Field label={`Price (${CURRENCY})`} optional>{(p) => <TextInput {...p} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />}</Field>
        <Field label="Original price" optional>{(p) => <TextInput {...p} inputMode="decimal" value={originalPrice} onChange={(e) => setOriginalPrice(e.target.value)} />}</Field>
        <Field label="Store" optional>{(p) => <TextInput {...p} value={store} onChange={(e) => setStore(e.target.value)} maxLength={80} />}</Field>
        <Field label="Order ref" optional>{(p) => <TextInput {...p} value={orderRef} onChange={(e) => setOrderRef(e.target.value)} maxLength={80} />}</Field>
        <Field label="Batch / lot" optional>{(p) => <TextInput {...p} value={batch} onChange={(e) => setBatch(e.target.value)} maxLength={60} />}</Field>
      </div>
      <Field label="Offer or bottle note" optional>{(p) => <TextArea {...p} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />}</Field>
      <InlineError message={error} />

      <div className="space-y-2 border-t border-white/10 pt-4">
        {unit.status === 'finished' && (
          <Button variant="secondary" block loading={busy} onClick={async () => { setBusy(true); try { await onReopen(unit.id); } finally { setBusy(false); } }}>
            Not finished? Put back in use
          </Button>
        )}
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
            <Button variant="danger" block loading={busy} onClick={async () => { setBusy(true); try { if (await onDelete(unit.id)) onClose(); } finally { setBusy(false); } }}>Delete record</Button>
          </div>
        ) : (
          <Button variant="ghost" block className="text-rose-300 hover:text-rose-200" onClick={() => setConfirm('delete')}>Delete this record (added by mistake)</Button>
        )}
        <p className="text-center text-xs text-zinc-500 leading-relaxed">Finished and discarded bottles stay in your history. Delete only removes a bottle you recorded by mistake.</p>
      </div>
    </Sheet>
  );
};
