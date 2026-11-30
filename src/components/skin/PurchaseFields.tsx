// Optional purchase details for one purchase (applies to every bottle in it). Collapsed by default.
import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronDown } from 'lucide-react';
import type { UnitInput } from '../../services/apiClient';
import { purchaseDateError } from '../../../shared/inventory';
import { DuoDatePicker } from '../ui/DuoDatePicker';
import { tween } from '../../design/motion';
import { fieldClass, Labelled, Toggle } from './formControls';
import { CURRENCY } from '../../utils/money';

export interface PurchaseState {
  orderedOn: string;
  deliveredOn: string;
  openedOn: string;
  expiryOn: string;
  price: string;
  originalPrice: string;
  store: string;
  orderRef: string;
  offer: string;
  approximate: boolean;
}

export const EMPTY_PURCHASE: PurchaseState = {
  orderedOn: '',
  deliveredOn: '',
  openedOn: '',
  expiryOn: '',
  price: '',
  originalPrice: '',
  store: '',
  orderRef: '',
  offer: '',
  approximate: false,
};

const amount = (v: string) => (v.trim() === '' || Number.isNaN(Number(v)) ? null : Math.min(10_000_000, Math.max(0, Number(v))));

export function purchaseProblem(p: PurchaseState, opened: boolean): string | null {
  return purchaseDateError({ orderedOn: p.orderedOn, deliveredOn: p.deliveredOn, openedOn: opened ? p.openedOn : null });
}

/** Turns the fields into the API shape. Empty fields stay unknown; nothing is filled in. */
export function toUnitInput(p: PurchaseState, quantity: number, openOne: boolean): UnitInput {
  const dates = { orderedOn: p.orderedOn, deliveredOn: p.deliveredOn, openedOn: openOne ? p.openedOn : '', expiryOn: p.expiryOn };
  return {
    status: openOne ? 'in_use' : 'sealed',
    quantity,
    orderedOn: dates.orderedOn || null,
    deliveredOn: dates.deliveredOn || null,
    openedOn: dates.openedOn || null,
    expiryOn: dates.expiryOn || null,
    price: amount(p.price),
    originalPrice: amount(p.originalPrice),
    store: p.store.trim(),
    orderRef: p.orderRef.trim(),
    notes: p.offer.trim(),
    estimatedFields: p.approximate ? Object.entries(dates).filter(([, v]) => v).map(([k]) => k) : [],
  };
}

interface Props {
  value: PurchaseState;
  onChange: (next: PurchaseState) => void;
  /** Show the opening date (one bottle of this purchase is already open). */
  opened: boolean;
  quantity: number;
}

export const PurchaseFields: React.FC<Props> = ({ value, onChange, opened, quantity }) => {
  const [open, setOpen] = useState(false);
  const set = <K extends keyof PurchaseState>(k: K, v: PurchaseState[K]) => onChange({ ...value, [k]: v });
  const filled = Object.entries(value).filter(([k, v]) => k !== 'approximate' && v !== '').length;
  const problem = purchaseProblem(value, opened);

  const text = (k: 'store' | 'orderRef' | 'offer', label: string, placeholder: string, max: number) => (
    <Labelled label={label}>
      {(id) => <input id={id} type="text" maxLength={max} value={value[k]} placeholder={placeholder} onChange={(e) => set(k, e.target.value)} className={fieldClass} />}
    </Labelled>
  );
  const money = (k: 'price' | 'originalPrice', label: string) => (
    <Labelled label={label}>
      {(id) => (
        <input id={id} type="number" inputMode="decimal" min="0" step="0.01" value={value[k]} placeholder="0.00" onChange={(e) => set(k, e.target.value)} className={`${fieldClass} font-mono`} />
      )}
    </Labelled>
  );

  return (
    <section className="rounded-2xl border border-white/10 bg-white/[0.03] px-3.5">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="flex min-h-[48px] w-full items-center justify-between gap-2 text-left">
        <span className="text-[13px] font-semibold text-zinc-200">Purchase details</span>
        <span className="flex items-center gap-2 text-[11px] text-zinc-500">
          {filled ? `${filled} added` : 'Optional'}
          <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} />
        </span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0, overflow: 'hidden' }}
            animate={{ height: 'auto', opacity: 1, transition: tween.base, transitionEnd: { overflow: 'visible' } }}
            exit={{ height: 0, opacity: 0, overflow: 'hidden', transition: tween.fast }}
          >
            <div className="space-y-3 pb-3.5">
              <div className="grid grid-cols-2 gap-2.5">
                <DuoDatePicker label="Purchased" value={value.orderedOn} onChange={(v) => set('orderedOn', v)} placeholder="Date" />
                <DuoDatePicker label="Delivered" value={value.deliveredOn} onChange={(v) => set('deliveredOn', v)} placeholder="Date" align="right" />
                {opened && <DuoDatePicker label="Opened" value={value.openedOn} onChange={(v) => set('openedOn', v)} placeholder="Date" />}
                <DuoDatePicker label="Expires" value={value.expiryOn} onChange={(v) => set('expiryOn', v)} placeholder="Date" align={opened ? 'right' : 'left'} />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                {money('price', quantity > 1 ? `Price each (${CURRENCY})` : `Price paid (${CURRENCY})`)}
                {money('originalPrice', `Original price (${CURRENCY})`)}
                {text('store', 'Store', 'e.g. Nykaa', 80)}
                {text('orderRef', 'Order reference', 'Order ID', 80)}
              </div>
              {text('offer', 'Offer or sale note', 'e.g. Buy 1 get 1', 200)}
              <Toggle label="These dates are approximate" checked={value.approximate} onChange={(v) => set('approximate', v)} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      {problem && (
        <p role="alert" className="pb-3 text-xs text-rose-400">
          {problem}
        </p>
      )}
    </section>
  );
};
