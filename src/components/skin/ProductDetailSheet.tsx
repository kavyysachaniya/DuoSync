import React, { useMemo, useRef, useState } from 'react';
import { Archive, ArchiveRestore, Check, Pencil, PackagePlus, PlayCircle, Trash2, Flag } from 'lucide-react';
import { buildTimeline, usageDuration, isExpired, isExpiringSoon } from '../../../shared/inventory';
import { ApiError, UnitEdit, UnitInput } from '../../services/apiClient';
import { CareProduct, CareUnit } from '../../types';
import { ProductPhotoSilhouette } from '../SkinIcons';
import { Badge, Button, Sheet, useToast } from '../ui';
import { formatDate, inventoryLine, KIND_LABEL, STATUS_LABEL, summarize } from './inventoryUi';
import { AddBottlesSheet, UnitEditSheet } from './UnitSheets';

interface UnitActionResult {
  needsBackup: boolean;
  backupsAvailable: number;
}

interface Props {
  product: CareProduct | null;
  onClose: () => void;
  today: string;
  currency: string;
  ownerLabel: string;
  readOnly: boolean;
  doneToday: boolean;
  onToggleToday: (done: boolean) => void;
  onEditProduct: () => void;
  unitAction: (unitId: string, action: 'open' | 'finish' | 'discard', opts?: { date?: string; replaceCurrent?: boolean }) => Promise<UnitActionResult | undefined>;
  addUnits: (productId: string, input: UnitInput) => Promise<unknown>;
  editUnit: (unitId: string, edit: UnitEdit) => Promise<unknown>;
  deleteUnit: (unitId: string) => Promise<unknown>;
  setArchived: (productId: string, archived: boolean) => Promise<unknown>;
  deleteProduct: (productId: string) => Promise<unknown>;
}

const TONE: Record<CareUnit['status'], 'success' | 'info' | 'neutral' | 'warning'> = {
  in_use: 'success',
  sealed: 'info',
  finished: 'neutral',
  discarded: 'warning',
};

export const ProductDetailSheet: React.FC<Props> = (props) => {
  const { product, onClose, today, currency, readOnly } = props;
  const toast = useToast();
  const [addOpen, setAddOpen] = useState(false);
  const [editUnitId, setEditUnitId] = useState<string | null>(null);
  const [replaceFor, setReplaceFor] = useState<string | null>(null);
  const [nextPrompt, setNextPrompt] = useState<{ backups: number } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busyUnit, setBusyUnit] = useState<string | null>(null);
  const lastProduct = useRef<CareProduct | null>(null);
  if (product) lastProduct.current = product;
  const p = product ?? lastProduct.current; // keep content mounted while the sheet animates out

  const summary = useMemo(() => (p ? summarize(p, today) : null), [p, today]);
  const numbered = useMemo(() => new Map((p?.units ?? []).map((u, i) => [u.id, i + 1])), [p?.units]);
  const timeline = useMemo(() => (p ? buildTimeline(p.units) : []), [p]);

  if (!p || !summary) return null;

  const current = p.units.find((u) => u.status === 'in_use');
  const backups = p.units.filter((u) => u.status === 'sealed');
  const history = p.units.filter((u) => u.status === 'finished' || u.status === 'discarded');
  const label = (u: CareUnit) => `Bottle ${numbered.get(u.id)}`;
  const editing = p.units.find((u) => u.id === editUnitId) ?? null;

  const run = async (unitId: string, action: 'open' | 'finish' | 'discard', replaceCurrent = false) => {
    setBusyUnit(unitId);
    try {
      const res = await props.unitAction(unitId, action, { date: today, replaceCurrent });
      if (res) {
        if (action === 'finish' || action === 'discard') {
          if (res.needsBackup && res.backupsAvailable > 0) setNextPrompt({ backups: res.backupsAvailable });
          else if (res.needsBackup) toast('That was your last bottle. Add a new one when you restock.');
          else toast(action === 'finish' ? 'Marked as finished' : 'Discarded');
        } else toast('Bottle opened');
        return true;
      }
      return false;
    } catch (err) {
      if (err instanceof ApiError && err.code === 'current_in_use') setReplaceFor(unitId);
      return false;
    } finally {
      setBusyUnit(null);
    }
  };

  const openNextBackup = async () => {
    const next = p.units.find((u) => u.status === 'sealed');
    setNextPrompt(null);
    if (next) await run(next.id, 'open');
  };

  const duration = (u: CareUnit) => usageDuration(u);
  const photo = p.thumbnailUrl || p.imageUrl;

  return (
    <>
      <Sheet open={Boolean(product)} onClose={onClose} size="lg" eyebrow={p.brand || 'Care essential'} title={p.name}>
        <div className="flex items-start gap-4">
          <div className="aspect-[3/4] w-24 shrink-0 overflow-hidden rounded-2xl border border-white/10 bg-zinc-900">
            {photo ? <img src={photo} alt={p.name} className="h-full w-full object-cover" /> : <div className="flex h-full w-full items-center justify-center text-zinc-700"><ProductPhotoSilhouette className="h-9 w-9" /></div>}
          </div>
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap gap-1.5">
              <Badge>{p.subCategory}</Badge>
              <Badge>{ownerLabelFor(p, props.ownerLabel)}</Badge>
              {p.size && <Badge>{p.size}</Badge>}
              {p.archivedAt && <Badge tone="neutral"><Archive className="h-3 w-3" /> Archived</Badge>}
            </div>
            <p className="text-lg font-semibold text-white">{inventoryLine(summary)}</p>
            <div className="flex flex-wrap gap-1.5">
              {summary.expired > 0 && <Badge tone="danger">Expired</Badge>}
              {summary.expiringSoon > 0 && <Badge tone="warning">Expiring soon</Badge>}
              {summary.total > 0 && !p.archivedAt && (summary.backupLevel === 'none' ? <Badge tone="warning">No backup</Badge> : summary.backupLevel === 'one' ? <Badge>1 backup</Badge> : <Badge tone="success">{summary.sealed} backups</Badge>)}
            </div>
            {!readOnly && <Button size="sm" variant="secondary" leading={<Pencil className="h-4 w-4" />} onClick={props.onEditProduct}>Edit details</Button>}
          </div>
        </div>

        <dl className="grid grid-cols-4 gap-2 text-center" aria-label="Inventory">
          {([['In use', summary.inUse], ['Sealed', summary.sealed], ['Finished', summary.finished], ['Discarded', summary.discarded]] as const).map(([name, n]) => (
            <div key={name} className="rounded-2xl border border-white/10 bg-white/[0.03] py-3">
              <dd className="font-mono text-xl font-semibold text-white">{n}</dd>
              <dt className="mt-0.5 text-[11px] text-zinc-500">{name}</dt>
            </div>
          ))}
        </dl>

        {nextPrompt && !readOnly && (
          <div role="status" className="space-y-3 rounded-2xl border border-emerald-500/25 bg-emerald-500/10 p-4">
            <p className="text-sm text-emerald-100 leading-relaxed">
              Finished! You have {nextPrompt.backups} sealed {nextPrompt.backups === 1 ? 'backup' : 'backups'}. Open the next one now?
            </p>
            <div className="flex gap-2">
              <Button size="sm" onClick={openNextBackup}>Open next bottle</Button>
              <Button size="sm" variant="ghost" onClick={() => setNextPrompt(null)}>Not yet</Button>
            </div>
          </div>
        )}

        {replaceFor && !readOnly && (
          <div role="alertdialog" className="space-y-3 rounded-2xl border border-amber-500/25 bg-amber-500/10 p-4">
            <p className="text-sm text-amber-100 leading-relaxed">Another bottle is in use. Mark it finished today and open this one instead?</p>
            <div className="flex gap-2">
              <Button size="sm" onClick={async () => { const id = replaceFor; setReplaceFor(null); await run(id, 'open', true); }}>Finish current &amp; open</Button>
              <Button size="sm" variant="ghost" onClick={() => setReplaceFor(null)}>Cancel</Button>
            </div>
          </div>
        )}

        {!readOnly && !p.archivedAt && (
          <div className="grid grid-cols-2 gap-3">
            {!current && backups.length > 0 ? (
              <Button leading={<PlayCircle className="h-4 w-4" />} loading={busyUnit === backups[0].id} onClick={() => run(backups[0].id, 'open')}>Open a bottle</Button>
            ) : current ? (
              <Button variant="secondary" leading={<Flag className="h-4 w-4" />} loading={busyUnit === current.id} onClick={() => run(current.id, 'finish')}>Mark finished</Button>
            ) : (
              <Button leading={<PackagePlus className="h-4 w-4" />} onClick={() => setAddOpen(true)}>Add bottles</Button>
            )}
            <Button variant="secondary" leading={<PackagePlus className="h-4 w-4" />} onClick={() => setAddOpen(true)}>Add bottles</Button>
          </div>
        )}

        <section className="space-y-2 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-white">Routine</h3>
              <p className="text-xs text-zinc-500 leading-relaxed">{routineText(p)}</p>
            </div>
            {!readOnly && !p.archivedAt && (
              <Button size="sm" variant={props.doneToday ? 'secondary' : 'primary'} leading={<Check className="h-4 w-4" />} onClick={() => props.onToggleToday(!props.doneToday)}>
                {props.doneToday ? 'Done today' : 'Mark done'}
              </Button>
            )}
          </div>
          {!current && summary.total > 0 && <p className="text-xs text-amber-300">No bottle is open right now{backups.length ? '. Open a backup to keep your routine going.' : ' and none are in reserve.'}</p>}
        </section>

        {(current || backups.length > 0) && (
          <UnitGroup title="Current and in reserve">
            {[...(current ? [current] : []), ...backups].map((u) => (
              <UnitRow key={u.id} u={u} name={label(u)} today={today} currency={currency} readOnly={readOnly}
                busy={busyUnit === u.id}
                primary={u.status === 'sealed' ? { label: 'Open', onClick: () => run(u.id, 'open') } : { label: 'Finish', onClick: () => run(u.id, 'finish') }}
                onEdit={() => setEditUnitId(u.id)} />
            ))}
          </UnitGroup>
        )}

        {history.length > 0 && (
          <UnitGroup title="History">
            {history.map((u) => (
              <UnitRow key={u.id} u={u} name={label(u)} today={today} currency={currency} readOnly={readOnly} busy={false} duration={duration(u)} onEdit={() => setEditUnitId(u.id)} />
            ))}
          </UnitGroup>
        )}

        <section className="space-y-2">
          <h3 className="text-sm font-semibold text-white">Usage</h3>
          <div className="grid grid-cols-2 gap-2 text-sm">
            <Stat k="Average per bottle" v={summary.averageUsageDays == null ? 'Not enough dates yet' : `${summary.averageIsEstimate ? '≈ ' : ''}${summary.averageUsageDays} days`} sub={summary.averageUsageDays == null ? undefined : `from ${summary.averageBasedOn} finished ${summary.averageBasedOn === 1 ? 'bottle' : 'bottles'}${summary.averageIsEstimate ? ', some dates approximate' : ''}`} />
            <Stat k="Bottles bought" v={String(summary.total)} />
            <Stat k="Last ordered" v={formatDate(summary.lastOrderedOn)} />
            <Stat k="Last finished" v={formatDate(summary.lastFinishedOn)} />
          </div>
        </section>

        {timeline.length > 0 && (
          <section className="space-y-2">
            <h3 className="text-sm font-semibold text-white">Timeline</h3>
            <ol className="relative space-y-3 border-l border-white/10 pl-5">
              {[...timeline].reverse().map((e, i) => (
                <li key={`${e.unitId}-${e.kind}-${i}`} className="relative">
                  <span className="absolute -left-[25px] top-1.5 h-2 w-2 rounded-full bg-white/60" aria-hidden />
                  <p className="text-sm text-white">{KIND_LABEL[e.kind]} <span className="text-zinc-500">· Bottle {numbered.get(e.unitId)}</span></p>
                  <p className="text-xs text-zinc-500">{formatDate(e.date)}{e.estimated ? ' (approximate)' : ''}</p>
                </li>
              ))}
            </ol>
          </section>
        )}

        {p.notes && <p className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-sm leading-relaxed text-zinc-300 text-pretty">{p.notes}</p>}

        {!readOnly && (
          <div className="space-y-2 border-t border-white/10 pt-4">
            <Button variant="ghost" block leading={p.archivedAt ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />} onClick={async () => { await props.setArchived(p.id, !p.archivedAt); toast(p.archivedAt ? 'Restored to your shelf' : 'Archived. History is kept.'); }}>
              {p.archivedAt ? 'Restore to shelf' : 'Archive product'}
            </Button>
            {confirmDelete ? (
              <div className="flex gap-2">
                <Button variant="secondary" block onClick={() => setConfirmDelete(false)}>Keep it</Button>
                <Button variant="danger" block onClick={async () => { await props.deleteProduct(p.id); onClose(); }}>Delete forever</Button>
              </div>
            ) : (
              <Button variant="ghost" block className="text-rose-300 hover:text-rose-200" leading={<Trash2 className="h-4 w-4" />} onClick={() => setConfirmDelete(true)}>Delete product and all history</Button>
            )}
          </div>
        )}
      </Sheet>

      <AddBottlesSheet open={addOpen} onClose={() => setAddOpen(false)} productName={p.name} hasInUse={Boolean(current)} currency={currency} onSubmit={(input) => props.addUnits(p.id, input)} />
      <UnitEditSheet
        open={Boolean(editing)}
        onClose={() => setEditUnitId(null)}
        unit={editing}
        label={editing ? label(editing) : ''}
        currency={currency}
        onSubmit={props.editUnit}
        onDiscard={async (id) => run(id, 'discard')}
        onDelete={props.deleteUnit}
      />
    </>
  );
};

function ownerLabelFor(p: CareProduct, ownerLabel: string) {
  return p.shared ? 'Shared' : ownerLabel;
}

function routineText(p: CareProduct): string {
  if (p.scheduleType === 'weekly' || p.routineTime === 'weekly') {
    return `Weekly · ${p.scheduledDays.map((d) => d.slice(0, 3)).join(', ') || 'no days set'}`;
  }
  return `Daily · ${p.routineTime === 'am' ? 'morning' : p.routineTime === 'pm' ? 'night' : 'morning & night'}`;
}

const Stat: React.FC<{ k: string; v: string; sub?: string }> = ({ k, v, sub }) => (
  <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3">
    <p className="text-[11px] text-zinc-500">{k}</p>
    <p className="mt-0.5 font-semibold text-white leading-snug">{v}</p>
    {sub && <p className="mt-0.5 text-[11px] text-zinc-500 leading-snug">{sub}</p>}
  </div>
);

const UnitGroup: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="space-y-2">
    <h3 className="text-sm font-semibold text-white">{title}</h3>
    <ul className="space-y-2">{children}</ul>
  </section>
);

const UnitRow: React.FC<{
  u: CareUnit;
  name: string;
  today: string;
  currency: string;
  readOnly: boolean;
  busy: boolean;
  duration?: { days: number; estimated: boolean } | null;
  primary?: { label: string; onClick: () => void };
  onEdit: () => void;
}> = ({ u, name, today, currency, readOnly, busy, duration, primary, onEdit }) => {
  const expired = isExpired(u, today);
  const soon = isExpiringSoon(u, today);
  const facts: string[] = [];
  if (u.orderedOn) facts.push(`Ordered ${formatDate(u.orderedOn)}`);
  if (u.openedOn) facts.push(`Opened ${formatDate(u.openedOn)}${u.estimatedFields.includes('openedOn') ? ' (approx.)' : ''}`);
  if (u.finishedOn) facts.push(`Finished ${formatDate(u.finishedOn)}`);
  if (u.discardedOn) facts.push(`Discarded ${formatDate(u.discardedOn)}`);
  if (u.price != null) facts.push(`${currency}${u.price}`);
  return (
    <li className="rounded-2xl border border-white/10 bg-white/[0.03] p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-sm font-semibold text-white">{name}</span>
            <Badge tone={TONE[u.status]}>{STATUS_LABEL[u.status]}</Badge>
            {expired && <Badge tone="danger">Expired</Badge>}
            {!expired && soon && <Badge tone="warning">Expires {formatDate(u.expiryOn)}</Badge>}
          </div>
          <p className="text-xs leading-relaxed text-zinc-500">{facts.length ? facts.join(' · ') : 'No dates recorded yet'}</p>
          {duration && <p className="text-xs text-zinc-300">Lasted {duration.estimated ? 'about ' : ''}{duration.days} days</p>}
        </div>
        {!readOnly && (
          <div className="flex shrink-0 flex-col gap-1.5">
            {primary && <Button size="sm" loading={busy} onClick={primary.onClick}>{primary.label}</Button>}
            <Button size="sm" variant="ghost" onClick={onEdit}>Edit</Button>
          </div>
        )}
      </div>
    </li>
  );
};
