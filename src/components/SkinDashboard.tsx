import React, { useEffect, useMemo, useState } from 'react';
import { GripVertical, ListChecks, Plus } from 'lucide-react';
import { motion } from 'motion/react';
import type { WorkspaceApi } from '../state/useWorkspace';
import {
  ScreenHeader,
  ChipBar,
  TodayRow,
  ItemCard,
  EmptyState,
  SortAndReorderBar,
  useGridReorder,
  type SortOption,
} from './shared';
import { spring } from '../design/motion';
import { useBackLayer } from '../design/backStack';
import { CareChecklistSheet } from './skin/CareChecklistSheet';
import { ProductDetailSheet } from './skin/ProductDetailSheet';
import { ProductFormSheet } from './skin/ProductFormSheet';
import { SkinFilterSheet } from './skin/SkinFilterSheet';
import { resolveCareDayPlan } from '../../shared/careRoutines';
import { CareSortKey, mergeReorderedSubset, sortCareProducts } from '../../shared/sorting';
import { filterCareProducts, type SkinRoutineFilter, type SkinStockFilter } from '../../shared/filters';
import {
  CareProduct,
  CareRoutineDayPlan,
  CareRoutineSchedule,
  CareRoutineSlot,
  CareSegment,
  getWeekdayFromDate,
  PartnerProfileView,
} from '../types';

interface SkinDashboardProps {
  profile: PartnerProfileView;
  partnerProfile: PartnerProfileView | null;
  /** Viewing your partner's shelf: visible, not editable. */
  readOnly?: boolean;
  canShare?: boolean;
  todayDate: string;
  products: CareProduct[];
  routineCompletionsMap: Record<string, { completed: boolean }>;
  skincareCategories: string[];
  haircareCategories: string[];
  bodycareCategories: string[];
  /** Product, bottle and routine operations (server-backed). */
  inventory: WorkspaceApi['actions'];
  careRoutineSchedules?: CareRoutineSchedule[];
  onSaveCareRoutine?: (input: {
    slot: CareRoutineSlot;
    enabled?: boolean;
    remindEnabled?: boolean;
    timeHhmm?: string;
    daysOfWeek?: number[];
    selectedProductIds?: string[];
    highlightedProductId?: string | null;
    dayPlans?: Record<string, CareRoutineDayPlan>;
  }) => Promise<unknown>;
  onToggleRoutineCompletion: (productId: string, date: string, completed: boolean, slot?: CareRoutineSlot) => Promise<void>;
  /** Resolves true once the category is saved to the workspace. */
  onAddSubCategory: (segment: CareSegment, categoryName: string) => Promise<boolean>;
  onRemoveSubCategory: (segment: CareSegment, categoryName: string) => Promise<void>;
  onReorderProducts?: (orderedIds: string[]) => Promise<void>;
  focusProductId?: string | null;
  onClearFocusProduct?: () => void;
  openChecklistSignal?: number;
  defaultChecklistSlot?: CareRoutineSlot;
}

const CARE_SORT_OPTIONS: ReadonlyArray<SortOption<CareSortKey>> = [
  { id: 'custom', label: 'Custom Order' },
  { id: 'newest', label: 'Newest First' },
  { id: 'name', label: 'Name A–Z' },
  { id: 'brand', label: 'Brand A–Z' },
  { id: 'routine', label: 'Routine' },
];

const SEGMENT_META: Record<CareSegment, { title: string }> = {
  skincare: { title: 'Skincare' },
  haircare: { title: 'Haircare' },
  bodycare: { title: 'Bodycare' },
};

export const SkinDashboard: React.FC<SkinDashboardProps> = ({
  profile,
  readOnly = false,
  canShare = true,
  todayDate,
  products,
  routineCompletionsMap,
  skincareCategories,
  haircareCategories,
  bodycareCategories,
  inventory,
  careRoutineSchedules = [],
  onSaveCareRoutine,
  onToggleRoutineCompletion,
  onAddSubCategory,
  onReorderProducts,
  focusProductId,
  onClearFocusProduct,
  openChecklistSignal = 0,
  defaultChecklistSlot,
}) => {
  // 1. Top segment toggle - starts from where user left it
  const [activeSegment, setActiveSegment] = useState<CareSegment>(() => {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem('duosync_skin_active_segment');
      if (saved === 'skincare' || saved === 'haircare' || saved === 'bodycare') return saved;
    }
    return 'skincare';
  });
  const [selectedSubCategory, setSelectedSubCategory] = useState<string>(() => {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem('duosync_skin_selected_subcategory');
      if (saved) return saved;
    }
    return 'all';
  });

  useEffect(() => {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('duosync_skin_active_segment', activeSegment);
    }
  }, [activeSegment]);

  useEffect(() => {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('duosync_skin_selected_subcategory', selectedSubCategory);
    }
  }, [selectedSubCategory]);

  const [detailId, setDetailId] = useState<string | null>(null);
  const [checklistOpen, setChecklistOpen] = useState(false);
  const [blinkChecklist, setBlinkChecklist] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isFilterSheetOpen, setIsFilterSheetOpen] = useState(false);
  const [routineFilter, setRoutineFilter] = useState<SkinRoutineFilter>('all');
  const [stockFilter, setStockFilter] = useState<SkinStockFilter>('all');
  const [reordering, setReordering] = useState(false);
  const [sortKey, setSortKey] = useState<CareSortKey>(() => {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem('duosync_skin_sort');
      if (saved === 'custom' || saved === 'newest' || saved === 'name' || saved === 'brand' || saved === 'routine') return saved;
    }
    return 'custom';
  });
  useBackLayer(showArchived, () => setShowArchived(false));
  useBackLayer(isSearchOpen, () => {
    setIsSearchOpen(false);
    setSearchQuery('');
  });

  useEffect(() => {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('duosync_skin_sort', sortKey);
    }
  }, [sortKey]);

  useEffect(() => {
    if (readOnly || showArchived) setReordering(false);
  }, [readOnly, showArchived, activeSegment, profile.slot]);

  useEffect(() => {
    if (!focusProductId) return;
    const match = products.find((p) => p.id === focusProductId);
    if (match) {
      setActiveSegment(match.segment);
      setSelectedSubCategory('all');
      setShowArchived(Boolean(match.archivedAt));
      setDetailId(match.id);
    }
    onClearFocusProduct?.();
  }, [focusProductId, products, onClearFocusProduct]);

  useEffect(() => {
    if (openChecklistSignal > 0) setChecklistOpen(true);
  }, [openChecklistSignal]);

  const categoriesBySegment: Record<CareSegment, string[]> = useMemo(
    () => ({
      skincare: skincareCategories,
      haircare: haircareCategories,
      bodycare: bodycareCategories,
    }),
    [skincareCategories, haircareCategories, bodycareCategories]
  );
  const activeCategories = categoriesBySegment[activeSegment] || [];
  const todayWeekday = useMemo(() => getWeekdayFromDate(todayDate), [todayDate]);

  // Only the viewed person's products and explicitly shared ones.
  const ownSegment = useMemo(
    () => products.filter((p) => p.segment === activeSegment && (p.profileSlot === profile.slot || p.profileSlot === 'shared')),
    [products, activeSegment, profile.slot]
  );
  const segmentProducts = useMemo(() => ownSegment.filter((p) => !p.archivedAt), [ownSegment]);
  const archivedProducts = useMemo(() => ownSegment.filter((p) => p.archivedAt), [ownSegment]);

  const hasActiveSkinFilters = routineFilter !== 'all' || stockFilter !== 'all';
  const hasActiveSearchOrFilters = Boolean(searchQuery.trim()) || hasActiveSkinFilters || selectedSubCategory !== 'all';
  const activeShelf = showArchived ? archivedProducts : segmentProducts;

  const filteredGridProducts = useMemo(() => {
    const filtered = filterCareProducts(activeShelf, {
      subCategory: selectedSubCategory,
      searchQuery,
      routineFilter,
      stockFilter,
      todayDate,
    });
    return sortCareProducts(filtered, sortKey);
  }, [activeShelf, selectedSubCategory, searchQuery, routineFilter, stockFilter, todayDate, sortKey]);

  const clearSkinFilters = () => {
    setSearchQuery('');
    setIsSearchOpen(false);
    setRoutineFilter('all');
    setStockFilter('all');
    setSelectedSubCategory('all');
  };

  const canReorder = !readOnly && !showArchived && Boolean(onReorderProducts) && filteredGridProducts.length > 1;
  const visibleIds = useMemo(() => filteredGridProducts.map((p) => p.id), [filteredGridProducts]);
  const segmentAllIds = useMemo(
    () => sortCareProducts(segmentProducts, 'custom').map((p) => p.id),
    [segmentProducts]
  );

  const commitProductOrder = async (nextVisibleIds: string[]) => {
    if (!onReorderProducts) return;
    const baseIds = sortKey === 'custom' ? segmentAllIds : sortCareProducts(segmentProducts, sortKey).map((p) => p.id);
    const merged = mergeReorderedSubset(baseIds, nextVisibleIds);
    await onReorderProducts(merged);
  };

  const reorder = useGridReorder({
    itemIds: visibleIds,
    enabled: reordering && canReorder,
    onCommitOrder: commitProductOrder,
  });

  const orderedGridProducts = useMemo(() => {
    const byId = new Map(filteredGridProducts.map((p) => [p.id, p]));
    return reorder.orderedIds.map((id) => byId.get(id)).filter((p): p is CareProduct => Boolean(p));
  }, [filteredGridProducts, reorder.orderedIds]);

  const toggleReorderMode = () => {
    if (!canReorder) return;
    if (!reordering && sortKey !== 'custom') {
      void commitProductOrder(visibleIds);
      setSortKey('custom');
    }
    setReordering((v) => !v);
  };

  // 2. Today's Weekly Routine Checklist. The routine follows the product, so it stays listed between bottles.
  const todayScheduledProducts = useMemo(() => {
    return segmentProducts.filter((p) => {
      const isWeekly =
        p.scheduleType === 'weekly' || (p.routineTime === 'weekly' && p.scheduleType !== 'daily');
      return isWeekly && p.scheduledDays.includes(todayWeekday);
    });
  }, [segmentProducts, todayWeekday]);

  const isDoneToday = (id: string) => Boolean(routineCompletionsMap[`${profile.slot}_${id}_${todayDate}`]?.completed);
  // Sort checklist: pending items first, completed items moved to the end
  const sortedChecklist = [...todayScheduledProducts].sort((a, b) => Number(isDoneToday(a.id)) - Number(isDoneToday(b.id)));
  const checklistDoneCount = todayScheduledProducts.filter((p) => isDoneToday(p.id)).length;

  // All-category daily checklist completeness across Skincare, Haircare & Bodycare (for top button dot + blink)
  const dailyChecklistStatus = useMemo(() => {
    const jsDay = new Date(`${todayDate}T12:00:00Z`).getUTCDay();
    const visibleShelf = products.filter(
      (p) => !p.archivedAt && (p.profileSlot === profile.slot || p.profileSlot === 'shared')
    );
    const seen = new Set<string>();
    const pairs: { productId: string; slot: CareRoutineSlot }[] = [];

    for (const slot of ['day', 'night'] as const) {
      const sched = careRoutineSchedules.find((s) => s.slot === slot);
      if (sched && (!sched.enabled || !sched.daysOfWeek.includes(jsDay))) continue;
      const plan = resolveCareDayPlan(sched, visibleShelf, jsDay, slot);
      for (const pid of plan.selectedProductIds) {
        const key = `${pid}_${slot}`;
        if (!seen.has(key)) {
          seen.add(key);
          pairs.push({ productId: pid, slot });
        }
      }
    }

    const done = pairs.filter(
      ({ productId, slot }) =>
        Boolean(routineCompletionsMap[`${profile.slot}_${productId}_${todayDate}_${slot}`]?.completed) ||
        Boolean(routineCompletionsMap[`${profile.slot}_${productId}_${todayDate}`]?.completed)
    ).length;

    return { total: pairs.length, done, incomplete: Math.max(0, pairs.length - done) };
  }, [careRoutineSchedules, products, profile.slot, routineCompletionsMap, todayDate]);

  useEffect(() => {
    if (dailyChecklistStatus.incomplete <= 0) {
      setBlinkChecklist(false);
      return;
    }
    setBlinkChecklist(true);
    const t = window.setTimeout(() => setBlinkChecklist(false), 5000);
    return () => window.clearTimeout(t);
  }, [dailyChecklistStatus.incomplete, profile.slot]);

  const detail = products.find((p) => p.id === detailId) ?? null;
  const editing = products.find((p) => p.id === editingId) ?? null;

  const handleOpenAddProduct = () => {
    setEditingId(null);
    setFormOpen(true);
  };

  return (
    <div className="space-y-4 pb-32 sm:pb-16 min-w-0">
      {/* 1. PERSONAL HEADER with Top Checklist Button across Skincare / Haircare / Bodycare */}
      <ScreenHeader
        eyebrow="PERSONAL CARE STUDIO"
        title={`${profile.name}’s Personal Care Routine`}
        subtitle="Your skincare, haircare and bodycare, in one shelf."
        badge={
          <button
            type="button"
            onClick={() => setChecklistOpen(true)}
            aria-label="Open Day & Night Routine Checklist"
            className="hit-44 relative inline-flex items-center gap-1.5 h-9 px-3 rounded-full bg-[#0A0A0F] hover:bg-white/[0.08] border border-white/12 text-xs font-semibold text-white transition-colors cursor-pointer"
          >
            <span className="relative inline-flex items-center justify-center">
              <ListChecks className="w-4 h-4 text-accent-300" />
              {dailyChecklistStatus.incomplete > 0 && (
                <span
                  aria-hidden="true"
                  style={blinkChecklist ? { animation: 'checklistHalo 1.2s ease-in-out 4' } : undefined}
                  className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-rose-500 border border-black"
                />
              )}
            </span>
            <span>Checklist</span>
            {dailyChecklistStatus.total > 0 && (
              <span className="text-[10px] font-mono text-zinc-400">
                {dailyChecklistStatus.done}/{dailyChecklistStatus.total}
              </span>
            )}
          </button>
        }
      />

      {/* 2. SEGMENTED CONTROL (Skincare / Haircare / Bodycare) + Round White "+" Button */}
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex-1 flex items-center p-1 rounded-full bg-[#0A0A0F] border border-white/10 shadow-lg">
          {(['skincare', 'haircare', 'bodycare'] as CareSegment[]).map((seg) => {
            const meta = SEGMENT_META[seg];
            const isActive = activeSegment === seg;
            return (
              <button
                key={seg}
                type="button"
                onClick={() => {
                  setActiveSegment(seg);
                  setSelectedSubCategory('all');
                }}
                className={`hit-44 relative flex-1 min-h-[40px] px-2 sm:px-4 rounded-full text-xs font-semibold flex items-center justify-center transition-colors ${
                  isActive ? 'text-zinc-950 font-bold' : 'text-zinc-400 hover:text-white'
                }`}
              >
                {isActive && (
                  <motion.span
                    layoutId="skinSegmentPill"
                    transition={spring.pill}
                    className="absolute inset-0 rounded-full bg-white shadow-md"
                  />
                )}
                <span className="relative z-10">{meta.title}</span>
              </button>
            );
          })}
        </div>

        {/* Round White "+" Add Product Button */}
        {!readOnly && <button
          type="button"
          onClick={() => handleOpenAddProduct()}
          className="w-11 h-11 rounded-full bg-white hover:bg-zinc-200 text-zinc-950 flex items-center justify-center shadow-lg transition-transform active:scale-95 shrink-0 cursor-pointer"
          title={`Add ${SEGMENT_META[activeSegment].title} Product`}
          aria-label={`Add ${SEGMENT_META[activeSegment].title} Product`}
        >
          <Plus className="w-4 h-4 stroke-[2.5]" />
        </button>}
      </div>

      {/* 3. TODAY'S CARE ROUTINE ROW (1px hairline above and below, no box, no fill) */}
      <TodayRow
        title="Today’s Care Routine"
        statusText={
          todayScheduledProducts.length === 0
            ? 'No routine today'
            : `${checklistDoneCount}/${todayScheduledProducts.length} completed`
        }
        showSearchFilter={true}
        isSearchOpen={isSearchOpen}
        onToggleSearch={() => setIsSearchOpen((prev) => !prev)}
        searchValue={searchQuery}
        searchPlaceholder="Search products, brands, notes..."
        onSearchChange={setSearchQuery}
        onOpenFilter={() => setIsFilterSheetOpen(true)}
        hasActiveFilters={hasActiveSkinFilters}
      >
        {todayScheduledProducts.length > 0 && (
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-1.5">
            {sortedChecklist.map((prod) => {
              const isDone = Boolean(
                routineCompletionsMap[`${profile.slot}_${prod.id}_${todayDate}`]?.completed
              );
              return (
                <button
                  key={prod.id}
                  type="button"
                  onClick={() => !readOnly && onToggleRoutineCompletion(prod.id, todayDate, !isDone)}
                  disabled={readOnly}
                  className={`hit-44 min-h-[34px] px-3.5 py-1 rounded-full border text-xs font-medium whitespace-nowrap transition-all active:scale-95 shrink-0 flex items-center gap-1.5 ${
                    isDone
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300 line-through opacity-75'
                      : 'bg-white/[0.04] border-white/10 text-white hover:border-white/20'
                  }`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${isDone ? 'bg-emerald-400' : 'bg-white/40'}`} />
                  <span>{prod.name}</span>
                  <span className="text-[10px] text-white/40 font-mono">({prod.subCategory})</span>
                  {prod.units.length > 0 && !prod.units.some((u) => u.status === 'in_use') && (
                    <span className="text-[10px] font-medium text-amber-300">no open bottle</span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </TodayRow>

      {/* 4. CATEGORY CHIP BAR + SORT / REORDER */}
      <div className="space-y-2.5">
        <ChipBar
          categories={[
            { id: 'all', label: 'All' },
            ...activeCategories.map((cat) => ({
              id: cat,
              label: cat,
            })),
          ]}
          selectedCategory={selectedSubCategory}
          onSelectCategory={setSelectedSubCategory}
        />

        <SortAndReorderBar
          options={CARE_SORT_OPTIONS}
          sortKey={sortKey}
          onChangeSort={(next) => {
            setSortKey(next);
            if (next !== 'custom') setReordering(false);
          }}
          canReorder={canReorder}
          reordering={reordering}
          onToggleReorder={toggleReorderMode}
          itemCount={orderedGridProducts.length}
        />
      </div>

      {/* 5. 2-COLUMN PRODUCT GRID OR TEXT-ONLY EMPTY STATE */}
      {orderedGridProducts.length === 0 ? (
        activeShelf.length > 0 && hasActiveSearchOrFilters ? (
          <EmptyState
            title="No matching products"
            subtitle="Try adjusting your search or active filters."
            actionLabel="Clear filters"
            onAction={clearSkinFilters}
          />
        ) : (
          <EmptyState
            title={showArchived ? 'Nothing archived here' : 'No products yet'}
            subtitle={
              showArchived
                ? 'Archived products keep their full bottle history.'
                : selectedSubCategory === 'all'
                ? `Add your first ${SEGMENT_META[activeSegment].title.toLowerCase()} product to start your care routine.`
                : `No products in "${selectedSubCategory}". Add your first product to this shelf.`
            }
            actionLabel={readOnly || showArchived ? undefined : '+ Add Product'}
            onAction={readOnly || showArchived ? undefined : () => handleOpenAddProduct()}
          />
        )
      ) : (
        <div className="grid grid-cols-2 gap-3">
          {orderedGridProducts.map((product, idx) => {
            const dragProps = reorder.getDragProps(product.id);
            return (
              <div
                key={product.id}
                ref={reorder.registerRef(product.id)}
                style={dragProps.style}
                className={`relative rounded-[22px] ${
                  dragProps.isDragged ? 'ring-2 ring-accent-500/80 shadow-2xl' : ''
                }`}
              >
                {reordering && dragProps.handleProps && (
                  <button
                    type="button"
                    {...dragProps.handleProps}
                    aria-label={`Drag to reorder ${product.name}`}
                    className="touch-none select-none cursor-grab active:cursor-grabbing absolute top-2.5 right-2.5 z-20 min-h-[40px] min-w-[44px] px-3 rounded-full bg-black/85 border border-white/25 text-white shadow-lg backdrop-blur-md flex items-center justify-center gap-1 text-[11px] font-semibold"
                  >
                    <GripVertical className="w-3.5 h-3.5 text-accent-400 shrink-0" />
                    <span>Drag</span>
                  </button>
                )}
                <ItemCard
                  id={product.id}
                  name={product.name}
                  brand={product.brand}
                  category={product.subCategory}
                  imageUrl={product.imageUrl}
                  thumbnailUrl={product.thumbnailUrl}
                  index={idx}
                  onClick={() => {
                    if (!reordering) setDetailId(product.id);
                  }}
                  onLongPress={canReorder && !reordering ? toggleReorderMode : undefined}
                />
              </div>
            );
          })}
        </div>
      )}

      {(archivedProducts.length > 0 || showArchived) && (
        <button
          type="button"
          onClick={() => setShowArchived((v) => !v)}
          className="w-full min-h-[44px] rounded-2xl text-xs font-semibold text-zinc-400 hover:text-white hover:bg-white/5 transition-colors"
        >
          {showArchived ? 'Back to my shelf' : `Archived products (${archivedProducts.length})`}
        </button>
      )}

      <CareChecklistSheet
        open={checklistOpen}
        onClose={() => setChecklistOpen(false)}
        userId={profile.userId}
        profileName={profile.name}
        profileSlot={profile.slot}
        readOnly={readOnly}
        todayDate={todayDate}
        defaultSlot={defaultChecklistSlot}
        products={products}
        schedules={careRoutineSchedules}
        completionsMap={routineCompletionsMap}
        onToggleCompletion={onToggleRoutineCompletion}
        onSaveSchedule={onSaveCareRoutine ?? (async () => {})}
      />

      <ProductDetailSheet
        product={detail}
        onClose={() => setDetailId(null)}
        today={todayDate}
        ownerLabel={profile.name}
        readOnly={readOnly}
        viewSlot={profile.slot}
        completions={routineCompletionsMap}
        actions={{ ...inventory, toggleRoutine: onToggleRoutineCompletion }}
        onEdit={() => {
          setEditingId(detail?.id ?? null);
          setDetailId(null);
          setFormOpen(true);
        }}
      />

      <ProductFormSheet
        open={formOpen}
        onClose={() => setFormOpen(false)}
        product={editing}
        segment={activeSegment}
        initialCategory={selectedSubCategory}
        categoriesBySegment={categoriesBySegment}
        canShare={canShare && (!editing || editing.ownerUserId === profile.userId)}
        onAddCategory={onAddSubCategory}
        onSubmit={(input, id) => (id ? inventory.updateProduct(id, input) : inventory.createProduct(input))}
      />

      <SkinFilterSheet
        isOpen={isFilterSheetOpen}
        onClose={() => setIsFilterSheetOpen(false)}
        routineFilter={routineFilter}
        stockFilter={stockFilter}
        onApply={(routine, stock) => {
          setRoutineFilter(routine);
          setStockFilter(stock);
        }}
        onReset={() => {
          setRoutineFilter('all');
          setStockFilter('all');
        }}
      />
    </div>
  );
};
