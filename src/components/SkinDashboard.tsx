import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { Check, Eye, Plus } from 'lucide-react';
import {
  CareProduct,
  CareSegment,
  PartnerProfileView,
  completionKey,
  getWeekdayFromDate,
  possessive,
} from '../types';
import type { WorkspaceApi } from '../state/useWorkspace';
import { ChipBar, EmptyState, ItemCard, ScreenHeader, TodayRow } from './shared';
import { Badge, Button } from './ui';
import { InventoryBadges, inventoryLine, summarize } from './skin/inventoryUi';
import { ProductDetailSheet } from './skin/ProductDetailSheet';
import { ProductFormSheet } from './skin/ProductFormSheet';
import { spring } from '../design/motion';

interface SkinDashboardProps {
  /** The person whose shelf is on screen. */
  profile: PartnerProfileView;
  /** True when viewing a partner: everything is visible, nothing is editable. */
  readOnly: boolean;
  canShare: boolean;
  currency: string;
  todayDate: string;
  products: CareProduct[];
  completionSet: Set<string>;
  skincareCategories: string[];
  haircareCategories: string[];
  bodycareCategories: string[];
  actions: WorkspaceApi['actions'];
  onAddSubCategory: (segment: CareSegment, categoryName: string) => Promise<void>;
}

const SEGMENTS: { id: CareSegment; title: string }[] = [
  { id: 'skincare', title: 'Skincare' },
  { id: 'haircare', title: 'Haircare' },
  { id: 'bodycare', title: 'Bodycare' },
];

const readPref = (key: string, fallback: string) => {
  try {
    return localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
};

export const SkinDashboard: React.FC<SkinDashboardProps> = ({
  profile,
  readOnly,
  canShare,
  currency,
  todayDate,
  products,
  completionSet,
  skincareCategories,
  haircareCategories,
  bodycareCategories,
  actions,
  onAddSubCategory,
}) => {
  const [segment, setSegment] = useState<CareSegment>(() => {
    const saved = readPref('duosync_skin_segment', 'skincare');
    return saved === 'haircare' || saved === 'bodycare' ? saved : 'skincare';
  });
  const [category, setCategory] = useState('all');
  const [showArchived, setShowArchived] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem('duosync_skin_segment', segment);
    } catch {
      /* storage unavailable */
    }
  }, [segment]);

  const categoriesBySegment: Record<CareSegment, string[]> = {
    skincare: skincareCategories,
    haircare: haircareCategories,
    bodycare: bodycareCategories,
  };
  const categories = categoriesBySegment[segment] ?? [];

  // Only the viewed person's products and explicitly shared ones.
  const visible = useMemo(
    () => products.filter((p) => p.segment === segment && (p.profileSlot === profile.slot || p.profileSlot === 'shared')),
    [products, segment, profile.slot]
  );
  const active = useMemo(() => visible.filter((p) => !p.archivedAt), [visible]);
  const archived = useMemo(() => visible.filter((p) => p.archivedAt), [visible]);

  const shelf = useMemo(() => {
    const list = showArchived ? archived : active;
    return category === 'all' ? list : list.filter((p) => p.subCategory === category);
  }, [active, archived, category, showArchived]);

  const summaries = useMemo(() => new Map(visible.map((p) => [p.id, summarize(p, todayDate)])), [visible, todayDate]);

  const totals = useMemo(() => {
    let inUse = 0;
    let sealed = 0;
    let attention = 0;
    for (const p of active) {
      const s = summaries.get(p.id)!;
      inUse += s.inUse;
      sealed += s.sealed;
      if (s.total > 0 && (s.backupLevel === 'none' || s.expired > 0)) attention++;
    }
    return { inUse, sealed, attention };
  }, [active, summaries]);

  // Today's routine: everything due today, daily or on its scheduled weekday.
  const weekday = getWeekdayFromDate(todayDate);
  const dueToday = useMemo(
    () =>
      active.filter((p) => {
        const weekly = p.scheduleType === 'weekly' || p.routineTime === 'weekly';
        return weekly ? p.scheduledDays.includes(weekday) : true;
      }),
    [active, weekday]
  );
  const isDone = (p: CareProduct) => completionSet.has(completionKey(profile.slot, p.id, todayDate));
  const doneCount = dueToday.filter(isDone).length;
  const sortedDue = [...dueToday].sort((a, b) => Number(isDone(a)) - Number(isDone(b)));

  const detail = products.find((p) => p.id === detailId) ?? null;
  const editing = products.find((p) => p.id === editingId) ?? null;
  const segTitle = SEGMENTS.find((s) => s.id === segment)!.title;

  const openAdd = () => {
    setEditingId(null);
    setFormOpen(true);
  };

  return (
    <div className="space-y-4 pb-32 sm:pb-16 min-w-0">
      <ScreenHeader
        eyebrow="PERSONAL CARE"
        title={`${possessive(profile.name)} care shelf`}
        subtitle="Every bottle tracked: what’s open, what’s in reserve, what’s finished."
        badge={readOnly ? <Badge tone="info"><Eye className="h-3 w-3" /> View only</Badge> : undefined}
      />

      <div className="flex items-center justify-between gap-2.5">
        <div className="flex flex-1 items-center rounded-full border border-white/10 bg-[#0A0A0F] p-1">
          {SEGMENTS.map((s) => {
            const on = segment === s.id;
            return (
              <button
                key={s.id}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  setSegment(s.id);
                  setCategory('all');
                  setShowArchived(false);
                }}
                className={`relative flex min-h-[44px] flex-1 items-center justify-center rounded-full px-2 text-xs font-semibold transition-colors sm:px-4 ${on ? 'text-zinc-950' : 'text-zinc-400 hover:text-white'}`}
              >
                {on && <motion.span layoutId="skinSegmentPill" transition={spring.sheet} className="absolute inset-0 rounded-full bg-white" />}
                <span className="relative z-10">{s.title}</span>
              </button>
            );
          })}
        </div>
        {!readOnly && (
          <Button size="icon" aria-label={`Add ${segTitle} product`} onClick={openAdd}>
            <Plus className="h-5 w-5" strokeWidth={2.5} />
          </Button>
        )}
      </div>

      <TodayRow title="Today’s routine" statusText={dueToday.length === 0 ? 'Nothing due today' : `${doneCount}/${dueToday.length} done`}>
        {dueToday.length > 0 && (
          <div className="no-scrollbar -mx-1 flex items-center gap-2 overflow-x-auto px-1 py-1">
            {sortedDue.map((p) => {
              const done = isDone(p);
              const noBottle = summaries.get(p.id)?.total ? summaries.get(p.id)!.inUse === 0 : false;
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={readOnly}
                  aria-pressed={done}
                  onClick={() => actions.toggleRoutine(p.id, todayDate, !done)}
                  className={`flex min-h-[44px] shrink-0 items-center gap-2 rounded-full border px-4 text-[13px] font-medium transition-colors active:scale-[0.97] disabled:cursor-default ${
                    done ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300' : 'border-white/10 bg-white/[0.04] text-white hover:border-white/25'
                  }`}
                >
                  {done ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : <span className={`h-2 w-2 rounded-full ${noBottle ? 'bg-amber-400' : 'bg-white/35'}`} aria-hidden />}
                  <span className={done ? 'line-through opacity-80' : ''}>{p.name}</span>
                  {noBottle && !done && <span className="text-[10px] text-amber-300">no open bottle</span>}
                </button>
              );
            })}
          </div>
        )}
      </TodayRow>

      {active.length > 0 && (
        <p className="text-xs leading-relaxed text-zinc-500" aria-label="Shelf summary">
          {active.length} {active.length === 1 ? 'product' : 'products'} · {totals.inUse} in use · {totals.sealed} sealed {totals.sealed === 1 ? 'backup' : 'backups'}
          {totals.attention > 0 && <span className="text-amber-300"> · {totals.attention} need{totals.attention === 1 ? 's' : ''} attention</span>}
        </p>
      )}

      <ChipBar
        categories={[{ id: 'all', label: 'All' }, ...categories.map((c) => ({ id: c, label: c }))]}
        selectedCategory={category}
        onSelectCategory={setCategory}
      />

      {shelf.length === 0 ? (
        <EmptyState
          title={showArchived ? 'Nothing archived' : readOnly ? 'Nothing here yet' : 'Your shelf is empty'}
          subtitle={
            showArchived
              ? 'Archived products keep their full bottle history and show up here.'
              : readOnly
              ? `${profile.name} has not added any ${segTitle.toLowerCase()} products yet.`
              : category === 'all'
              ? `Add your first ${segTitle.toLowerCase()} product, with as many bottles as you own.`
              : `Nothing in “${category}” yet.`
          }
          actionLabel={readOnly || showArchived ? undefined : '+ Add product'}
          onAction={readOnly || showArchived ? undefined : openAdd}
        />
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {shelf.map((p, idx) => {
            const s = summaries.get(p.id)!;
            return (
              <ItemCard
                key={p.id}
                id={p.id}
                name={p.name}
                brand={p.brand}
                category={inventoryLine(s)}
                imageUrl={p.imageUrl}
                thumbnailUrl={p.thumbnailUrl}
                index={idx}
                badges={<InventoryBadges product={p} summary={s} />}
                onClick={() => setDetailId(p.id)}
              />
            );
          })}
        </div>
      )}

      {archived.length > 0 && (
        <Button variant="ghost" block onClick={() => setShowArchived((v) => !v)}>
          {showArchived ? 'Back to my shelf' : `Archived products (${archived.length})`}
        </Button>
      )}

      <ProductDetailSheet
        product={detail}
        onClose={() => setDetailId(null)}
        today={todayDate}
        currency={currency}
        ownerLabel={profile.name}
        readOnly={readOnly}
        doneToday={detail ? isDone(detail) : false}
        onToggleToday={(done) => detail && actions.toggleRoutine(detail.id, todayDate, done)}
        onEditProduct={() => {
          setEditingId(detail?.id ?? null);
          setFormOpen(true);
        }}
        unitAction={actions.unitAction}
        addUnits={actions.addUnits}
        editUnit={actions.editUnit}
        deleteUnit={actions.deleteUnit}
        setArchived={actions.setArchived}
        deleteProduct={actions.deleteProduct}
      />

      <ProductFormSheet
        open={formOpen}
        onClose={() => setFormOpen(false)}
        product={editing}
        segment={segment}
        defaultCategory={category !== 'all' ? category : categories[0] ?? 'General'}
        categories={categoriesBySegment[editing?.segment ?? segment] ?? categories}
        currency={currency}
        canShare={canShare}
        onSubmit={async (input, id) => {
          if (!categoriesBySegment[input.segment].includes(input.subCategory ?? '') && input.subCategory) {
            await onAddSubCategory(input.segment, input.subCategory);
          }
          return id ? actions.updateProduct(id, input) : actions.createProduct(input);
        }}
      />
    </div>
  );
};
