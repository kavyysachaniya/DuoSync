import React from 'react';
import { AlertTriangle, Archive } from 'lucide-react';
import { summarizeUnits, InventorySummary } from '../../../shared/inventory';
import { CareProduct, CareUnit } from '../../types';
import { Badge } from '../ui';

export const unitsForSummary = (units: CareUnit[]) => units;

export function summarize(product: CareProduct, today: string): InventorySummary {
  return summarizeUnits(product.units, today);
}

/** "1 in use · 2 sealed" — counts physical bottles, not products. */
export function inventoryLine(s: InventorySummary): string {
  const parts: string[] = [];
  if (s.inUse) parts.push(`${s.inUse} in use`);
  if (s.sealed) parts.push(`${s.sealed} sealed`);
  if (!parts.length) parts.push(s.total === 0 ? 'No bottles yet' : 'No bottle in use');
  return parts.join(' · ');
}

/** The few badges worth showing on a product card. Most urgent first, never more than two. */
export const InventoryBadges: React.FC<{ product: CareProduct; summary: InventorySummary }> = ({ product, summary }) => {
  const out: React.ReactNode[] = [];
  if (product.archivedAt) out.push(<Badge key="arch" tone="neutral"><Archive className="h-3 w-3" /> Archived</Badge>);
  else if (summary.expired > 0) out.push(<Badge key="exp" tone="danger"><AlertTriangle className="h-3 w-3" /> Expired</Badge>);
  else if (summary.expiringSoon > 0) out.push(<Badge key="soon" tone="warning">Expiring soon</Badge>);
  if (!product.archivedAt && summary.total > 0 && out.length < 2) {
    if (summary.backupLevel === 'none') out.push(<Badge key="nb" tone="warning">No backup</Badge>);
    else if (summary.backupLevel === 'one') out.push(<Badge key="b1" tone="neutral">1 backup</Badge>);
    else out.push(<Badge key="bn" tone="success">{summary.sealed} backups</Badge>);
  }
  return <>{out}</>;
};

export function formatDate(d: string | null | undefined): string {
  if (!d) return '—';
  const [y, m, day] = d.split('-').map(Number);
  return new Date(y, m - 1, day).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export const KIND_LABEL = {
  ordered: 'Ordered',
  delivered: 'Delivered',
  opened: 'Opened',
  finished: 'Finished',
  discarded: 'Discarded',
} as const;

export const STATUS_LABEL: Record<CareUnit['status'], string> = {
  sealed: 'Sealed',
  in_use: 'In use',
  finished: 'Finished',
  discarded: 'Discarded',
};
