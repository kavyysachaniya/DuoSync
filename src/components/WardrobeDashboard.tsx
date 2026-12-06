import React, { useEffect, useMemo, useState } from 'react';
import { Edit3, GripVertical, Layers, Plus, Send, Trash2 } from 'lucide-react';
import { motion } from 'motion/react';
import {
  ScreenHeader,
  ChipBar,
  TodayRow,
  ItemCard,
  EmptyState,
  FilterSheet,
  SortAndReorderBar,
  useGridReorder,
  type SortOption,
} from './shared';
import { ClothingFormSheet } from './wardrobe/ClothingFormSheet';
import { ClothingViewSheet } from './wardrobe/ClothingViewSheet';
import { FitFormSheet } from './wardrobe/FitFormSheet';
import { PRESET_COLORS, mergeWardrobeColors } from './wardrobe/colours';
import { useToast } from './ui';
import { useBackLayer } from '../design/backStack';
import { spring } from '../design/motion';
import { matchesColourFilter, resolveColourHex } from '../../shared/colour';
import { filterOutfits } from '../../shared/filters';
import { byUse } from '../../shared/categories';
import {
  ClosetSortKey,
  FitsSortKey,
  mergeReorderedSubset,
  sortOutfits,
  sortWardrobeItems,
} from '../../shared/sorting';
import {
  OutfitDoc,
  OutfitInput,
  PartnerFitInput,
  WardrobeColorOption,
  WardrobeItemInput,
  PartnerProfileView,
  WARDROBE_CATEGORIES,
  WARDROBE_OCCASIONS,
  WardrobeCategory,
  WardrobeItemDoc,
} from '../types';

interface WardrobeDashboardProps {
  selfName: string;
  profile: PartnerProfileView;
  partnerProfile: PartnerProfileView | null;
  /** Viewing the partner: browse only. */
  readOnly: boolean;
  /** A partner is connected, so your pieces and fits can be shared. */
  canShare: boolean;
  /** Sends a fit to the other person: "I'm wearing this" from my fits, a suggestion from theirs. */
  onSuggestOutfit?: (outfitId: string) => void;
  /** Creates a temporary fit for the partner using their clothes and sends it via notification. */
  onCreatePartnerFit?: (input: PartnerFitInput) => Promise<boolean>;
  items: WardrobeItemDoc[];
  outfits: OutfitDoc[];
  wardrobeCategories?: string[];
  wardrobeColors?: WardrobeColorOption[];
  /** Resolves true once the category is saved to the workspace. */
  onAddCategory: (name: string) => Promise<boolean>;
  /** Saves or updates a custom workspace colour to Postgres. */
  onSaveColor?: (color: WardrobeColorOption, replaceName?: string) => Promise<boolean>;
  /** Removes a saved custom workspace colour from Postgres. */
  onDeleteColor?: (colorName: string) => Promise<boolean>;
  /** Resolves with the saved record, or nothing if saving failed. */
  onSaveItem: (item: WardrobeItemInput, existingId?: string) => Promise<WardrobeItemDoc | undefined>;
  onDeleteItem: (itemId: string) => Promise<unknown>;
  onSaveOutfit: (outfit: OutfitInput, existingId?: string) => Promise<OutfitDoc | undefined>;
  onDeleteOutfit: (outfitId: string) => Promise<unknown>;
  onReorderItems?: (orderedIds: string[]) => Promise<void>;
  onReorderOutfits?: (orderedIds: string[]) => Promise<void>;
}

const CLOSET_SORT_OPTIONS: ReadonlyArray<SortOption<ClosetSortKey>> = [
  { id: 'custom', label: 'Custom Order' },
  { id: 'newest', label: 'Newest First' },
  { id: 'name', label: 'Name A–Z' },
  { id: 'brand', label: 'Brand A–Z' },
  { id: 'category', label: 'Category' },
];

const FITS_SORT_OPTIONS: ReadonlyArray<SortOption<FitsSortKey>> = [
  { id: 'custom', label: 'Custom Order' },
  { id: 'newest', label: 'Newest First' },
  { id: 'name', label: 'Name A–Z' },
  { id: 'occasion', label: 'Occasion' },
  { id: 'pieces', label: 'Most Pieces' },
];

// Occasion badge color mapper
function getOccasionColor(occasion: string) {
  switch (occasion.toLowerCase()) {
    case 'date night':
      return 'bg-accent-500/15 text-accent-300 border-accent-500/30';
    case 'party':
      return 'bg-purple-500/15 text-purple-300 border-purple-500/30';
    case 'formal':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    case 'college':
      return 'bg-sky-500/15 text-sky-300 border-sky-500/30';
    case 'work':
      return 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30';
    case 'athletic':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
    default:
      return 'bg-zinc-800 text-zinc-300 border-white/10';
  }
}

export const WardrobeDashboard: React.FC<WardrobeDashboardProps> = ({
  selfName,
  profile,
  partnerProfile,
  readOnly,
  canShare,
  onSuggestOutfit,
  onCreatePartnerFit,
  items,
  outfits,
  wardrobeCategories,
  wardrobeColors,
  onAddCategory,
  onSaveColor,
  onDeleteColor,
  onSaveItem,
  onDeleteItem,
  onSaveOutfit,
  onDeleteOutfit,
  onReorderItems,
  onReorderOutfits,
}) => {
  const toast = useToast();

  // Main view toggle: Closet vs Fits (starts from where user left it)
  const [activeTab, setActiveTab] = useState<'closet' | 'fits'>(() => {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem('duosync_wardrobe_active_tab');
      if (saved === 'fits' || saved === 'builder') return 'fits';
    }
    return 'closet';
  });

  // Active categories from workspace or fallback defaults
  const activeCategories = useMemo(() => {
    return wardrobeCategories && wardrobeCategories.length > 0
      ? wardrobeCategories
      : WARDROBE_CATEGORIES;
  }, [wardrobeCategories]);

  // Filters for Closet Inventory (starts from where user left it)
  const [selectedCategory, setSelectedCategory] = useState<string>(() => {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem('duosync_wardrobe_selected_category');
      if (saved) return saved;
    }
    return 'All';
  });

  useEffect(() => {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('duosync_wardrobe_active_tab', activeTab);
    }
  }, [activeTab]);

  useEffect(() => {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('duosync_wardrobe_selected_category', selectedCategory);
    }
  }, [selectedCategory]);
  const [selectedOccasionFilter, setSelectedOccasionFilter] = useState<string>('All');
  const [selectedColorFilter, setSelectedColorFilter] = useState<string>('All');
  const [ownerFilter] = useState<'all' | 'me' | 'partner' | 'shared'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isFilterSheetOpen, setIsFilterSheetOpen] = useState(false);
  useBackLayer(isSearchOpen, () => {
    setIsSearchOpen(false);
    setSearchQuery('');
  });

  // Search & filter state for Fits tab
  const [fitsSearchQuery, setFitsSearchQuery] = useState('');
  const [isFitsSearchOpen, setIsFitsSearchOpen] = useState(false);
  const [fitsOccasionFilter, setFitsOccasionFilter] = useState<string>('All');
  const [fitsColorFilter, setFitsColorFilter] = useState<string>('All');
  const [isFitsFilterSheetOpen, setIsFitsFilterSheetOpen] = useState(false);
  useBackLayer(isFitsSearchOpen, () => {
    setIsFitsSearchOpen(false);
    setFitsSearchQuery('');
  });

  // Sheets. The last id is kept while a sheet closes, so its content does not change mid-animation.
  const [itemSheet, setItemSheet] = useState<{ open: boolean; id: string | null }>({ open: false, id: null });
  const [fitSheet, setFitSheet] = useState<{ open: boolean; id: string | null }>({ open: false, id: null });
  const [viewItemId, setViewItemId] = useState<string | null>(null);
  const [newPieceId, setNewPieceId] = useState<string | null>(null);

  const editingItem = items.find((i) => i.id === itemSheet.id) ?? null;
  const editingFit = outfits.find((o) => o.id === fitSheet.id) ?? null;
  const viewedItem = items.find((i) => i.id === viewItemId) ?? null;

  // The fit waiting for its second "delete" tap.
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  useEffect(() => {
    if (!confirmDeleteId) return;
    const timer = setTimeout(() => setConfirmDeleteId(null), 4000);
    return () => clearTimeout(timer);
  }, [confirmDeleteId]);

  // The category bar lists what this closet holds most of first.
  const chipCategories = useMemo(
    () => byUse(activeCategories, items.filter((i) => i.profileSlot === profile.slot || i.profileSlot === 'shared').map((i) => i.category)),
    [activeCategories, items, profile.slot]
  );
  // A remembered category that no longer exists shows everything.
  const category = chipCategories.includes(selectedCategory) ? selectedCategory : 'All';

  const allColorOptions = useMemo(() => mergeWardrobeColors(wardrobeColors), [wardrobeColors]);
  const [closetSort, setClosetSort] = useState<ClosetSortKey>(() => {
    if (typeof localStorage !== 'undefined') {
      const s = localStorage.getItem('duosync_wardrobe_closet_sort');
      if (s === 'custom' || s === 'newest' || s === 'name' || s === 'brand' || s === 'category') return s;
    }
    return 'custom';
  });
  const [fitsSort, setFitsSort] = useState<FitsSortKey>(() => {
    if (typeof localStorage !== 'undefined') {
      const s = localStorage.getItem('duosync_wardrobe_fits_sort');
      if (s === 'custom' || s === 'newest' || s === 'name' || s === 'occasion' || s === 'pieces') return s;
    }
    return 'custom';
  });
  const [closetReordering, setClosetReordering] = useState(false);
  const [fitsReordering, setFitsReordering] = useState(false);

  useEffect(() => {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('duosync_wardrobe_closet_sort', closetSort);
    }
  }, [closetSort]);

  useEffect(() => {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('duosync_wardrobe_fits_sort', fitsSort);
    }
  }, [fitsSort]);

  useEffect(() => {
    if (readOnly) {
      setClosetReordering(false);
      setFitsReordering(false);
    }
  }, [readOnly, activeTab, profile.slot]);

  // Filtered wardrobe items
  const ownClosetItems = useMemo(
    () => items.filter((item) => item.profileSlot === profile.slot || item.profileSlot === 'shared'),
    [items, profile.slot]
  );

  const filteredItems = useMemo(() => {
    const matched = items.filter((item) => {
      if (category !== 'All' && item.category !== category) return false;
      if (selectedOccasionFilter !== 'All' && item.occasion !== selectedOccasionFilter) return false;
      if (
        selectedColorFilter !== 'All' &&
        !matchesColourFilter(item.color, selectedColorFilter, wardrobeColors, PRESET_COLORS)
      ) {
        return false;
      }

      if (ownerFilter === 'me') {
        if (item.profileSlot !== profile.slot) return false;
      } else if (ownerFilter === 'partner') {
        if (item.profileSlot !== partnerProfile?.slot) return false;
      } else if (ownerFilter === 'shared') {
        if (item.profileSlot !== 'shared') return false;
      } else {
        // 'all' in active profile's view shows this profile's items + shared items
        if (item.profileSlot !== profile.slot && item.profileSlot !== 'shared') return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchName = item.name.toLowerCase().includes(q);
        const matchBrand = item.brand.toLowerCase().includes(q);
        const matchNotes = (item.notes || '').toLowerCase().includes(q);
        const matchColor = item.color.toLowerCase().includes(q);
        if (!matchName && !matchBrand && !matchNotes && !matchColor) return false;
      }
      return true;
    });
    return sortWardrobeItems(matched, closetSort);
  }, [items, category, selectedOccasionFilter, selectedColorFilter, ownerFilter, searchQuery, profile.slot, partnerProfile?.slot, closetSort, wardrobeColors]);

  const hasClosetFilters = Boolean(searchQuery.trim()) || selectedOccasionFilter !== 'All' || selectedColorFilter !== 'All' || category !== 'All';
  const clearClosetFilters = () => {
    setSearchQuery('');
    setIsSearchOpen(false);
    setSelectedOccasionFilter('All');
    setSelectedColorFilter('All');
    setSelectedCategory('All');
  };

  // Helper map of wardrobe items by ID
  const itemsById = useMemo(() => {
    const map = new Map<string, WardrobeItemDoc>();
    items.forEach((it) => map.set(it.id, it));
    return map;
  }, [items]);

  const ownOutfits = useMemo(
    () => outfits.filter((o) => o.profileSlot === profile.slot || o.profileSlot === 'shared'),
    [outfits, profile.slot]
  );

  const fitsOccasionOptions = useMemo(
    () => byUse(WARDROBE_OCCASIONS, ownOutfits.map((o) => o.occasion)),
    [ownOutfits]
  );

  // Filtered outfits
  const filteredOutfits = useMemo(() => {
    const slotMatched = outfits.filter((outfit) => {
      if (ownerFilter === 'me') {
        if (outfit.profileSlot !== profile.slot) return false;
      } else if (ownerFilter === 'partner') {
        if (outfit.profileSlot !== partnerProfile?.slot) return false;
      } else if (ownerFilter === 'shared') {
        if (outfit.profileSlot !== 'shared') return false;
      } else {
        // 'all' in active profile's view shows this profile's outfits + shared outfits
        if (outfit.profileSlot !== profile.slot && outfit.profileSlot !== 'shared') return false;
      }
      return true;
    });
    const matched = filterOutfits(slotMatched, itemsById, {
      occasion: fitsOccasionFilter,
      color: fitsColorFilter,
      searchQuery: fitsSearchQuery,
      customPalette: wardrobeColors,
      basePresets: PRESET_COLORS,
    });
    return sortOutfits(matched, fitsSort);
  }, [outfits, ownerFilter, profile.slot, partnerProfile?.slot, itemsById, fitsOccasionFilter, fitsColorFilter, fitsSearchQuery, wardrobeColors, fitsSort]);

  const hasFitsFilters = Boolean(fitsSearchQuery.trim()) || fitsOccasionFilter !== 'All' || fitsColorFilter !== 'All';
  const clearFitsFilters = () => {
    setFitsSearchQuery('');
    setIsFitsSearchOpen(false);
    setFitsOccasionFilter('All');
    setFitsColorFilter('All');
  };

  // Drag-and-reorder state for Closet items
  const canReorderCloset = !readOnly && Boolean(onReorderItems) && filteredItems.length > 1;
  const visibleClosetIds = useMemo(() => filteredItems.map((i) => i.id), [filteredItems]);
  const commitClosetOrder = async (nextVisibleIds: string[]) => {
    if (!onReorderItems) return;
    const baseIds = sortWardrobeItems(ownClosetItems, closetSort).map((i) => i.id);
    await onReorderItems(mergeReorderedSubset(baseIds, nextVisibleIds));
  };
  const closetReorder = useGridReorder({
    itemIds: visibleClosetIds,
    enabled: closetReordering && canReorderCloset,
    onCommitOrder: commitClosetOrder,
  });
  const orderedClosetItems = useMemo(() => {
    const byId = new Map(filteredItems.map((i) => [i.id, i]));
    return closetReorder.orderedIds.map((id) => byId.get(id)).filter((i): i is WardrobeItemDoc => Boolean(i));
  }, [filteredItems, closetReorder.orderedIds]);
  const toggleClosetReorder = () => {
    if (!canReorderCloset) return;
    if (!closetReordering && closetSort !== 'custom') {
      void commitClosetOrder(visibleClosetIds);
      setClosetSort('custom');
    }
    setClosetReordering((v) => !v);
  };

  // Drag-and-reorder state for Saved Fits
  const canReorderFits = !readOnly && Boolean(onReorderOutfits) && filteredOutfits.length > 1;
  const visibleFitIds = useMemo(() => filteredOutfits.map((o) => o.id), [filteredOutfits]);
  const commitFitsOrder = async (nextVisibleIds: string[]) => {
    if (!onReorderOutfits) return;
    const baseIds = sortOutfits(ownOutfits, fitsSort).map((o) => o.id);
    await onReorderOutfits(mergeReorderedSubset(baseIds, nextVisibleIds));
  };
  const fitsReorder = useGridReorder({
    itemIds: visibleFitIds,
    enabled: fitsReordering && canReorderFits,
    onCommitOrder: commitFitsOrder,
  });
  const orderedOutfits = useMemo(() => {
    const byId = new Map(filteredOutfits.map((o) => [o.id, o]));
    return fitsReorder.orderedIds.map((id) => byId.get(id)).filter((o): o is OutfitDoc => Boolean(o));
  }, [filteredOutfits, fitsReorder.orderedIds]);
  const toggleFitsReorder = () => {
    if (!canReorderFits) return;
    if (!fitsReordering && fitsSort !== 'custom') {
      void commitFitsOrder(visibleFitIds);
      setFitsSort('custom');
    }
    setFitsReordering((v) => !v);
  };

  // Statistics for Saved Fits overview
  const fitsStats = useMemo(() => {
    const totalFits = filteredOutfits.length;
    const uniquePieces = new Set<string>();
    const occasionCounts: Record<string, number> = {};

    filteredOutfits.forEach((fit) => {
      (fit.itemIds || []).forEach((id) => uniquePieces.add(id));
      if (fit.occasion) {
        occasionCounts[fit.occasion] = (occasionCounts[fit.occasion] || 0) + 1;
      }
    });

    let topOccasion = 'Versatile';
    let maxCount = 0;
    Object.entries(occasionCounts).forEach(([occ, count]) => {
      if (count > maxCount) {
        maxCount = count;
        topOccasion = occ;
      }
    });

    return {
      totalFits,
      piecesStyled: uniquePieces.size,
      topOccasion,
    };
  }, [filteredOutfits]);

  const canCreatePartnerFit = Boolean(partnerProfile && onCreatePartnerFit);

  const openItem = (id: string | null) => {
    if (!readOnly) setItemSheet({ open: true, id });
  };
  const openFit = (id: string | null) => {
    if (readOnly && !(id === null && canCreatePartnerFit)) return;
    setNewPieceId(null);
    setFitSheet({ open: true, id });
  };

  const handleDeleteOutfit = async (id: string) => {
    if (confirmDeleteId !== id) {
      setConfirmDeleteId(id);
      return;
    }
    setConfirmDeleteId(null);
    await onDeleteOutfit(id);
    toast('Fit deleted');
  };

  return (
    <div className="space-y-4 pb-28 sm:pb-16 text-zinc-100 min-w-0">
      {/* 1. PERSONAL HEADER */}
      <ScreenHeader
        eyebrow="PERSONAL CLOSET STUDIO"
        title={`${profile.name}’s Closet`}
        subtitle="Your wardrobe pieces, outfits and daily looks, in one place."
      />

      {/* 2. NAVIGATION ROW (Closet / Fits / Create Fit as text only) + Round White "+" Button */}
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex-1 flex items-center p-1 rounded-full bg-[#0A0A0F] border border-white/10 shadow-lg">
          <button
            type="button"
            onClick={() => setActiveTab('closet')}
            className={`relative flex-1 min-h-[40px] px-2 sm:px-4 rounded-full text-xs font-semibold flex items-center justify-center transition-colors ${
              activeTab === 'closet' ? 'text-zinc-950 font-bold' : 'text-zinc-400 hover:text-white'
            }`}
          >
            {activeTab === 'closet' && (
              <motion.span
                layoutId="closetNavPill"
                transition={spring.pill}
                className="absolute inset-0 rounded-full bg-white shadow-md"
              />
            )}
            <span className="relative z-10">Closet</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('fits')}
            className={`relative flex-1 min-h-[40px] px-2 sm:px-4 rounded-full text-xs font-semibold flex items-center justify-center transition-colors ${
              activeTab === 'fits' ? 'text-zinc-950 font-bold' : 'text-zinc-400 hover:text-white'
            }`}
          >
            {activeTab === 'fits' && (
              <motion.span
                layoutId="closetNavPill"
                transition={spring.pill}
                className="absolute inset-0 rounded-full bg-white shadow-md"
              />
            )}
            <span className="relative z-10">Fits</span>
          </button>

        </div>

        {(!readOnly || (activeTab === 'fits' && canCreatePartnerFit)) && (
          <button
            type="button"
            onClick={() => (activeTab === 'fits' ? openFit(null) : openItem(null))}
            className="w-11 h-11 rounded-full bg-white hover:bg-zinc-200 text-zinc-950 flex items-center justify-center shadow-lg transition-transform active:scale-95 shrink-0 cursor-pointer"
            title={activeTab === 'fits' ? (readOnly ? `Create Fit for ${profile.name}` : 'Create Fit') : 'Add Clothing Piece'}
            aria-label={activeTab === 'fits' ? (readOnly ? `Create Fit for ${profile.name}` : 'Create Fit') : 'Add Clothing Piece'}
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
          </button>
        )}
      </div>

      {/* TAB 1: CLOSET INVENTORY */}
      {activeTab === 'closet' && (
        <div className="space-y-4">
          {/* 3. TODAY'S FIT ROW (Hairline above and below, inline expanding search, filter button) */}
          <TodayRow
            title="Today’s Fit"
            statusText={
              outfits.length > 0
                ? `${outfits[0].occasion || 'Casual'} · ${outfits[0].itemIds?.length || 2} pieces`
                : 'No fit styled today'
            }
            showSearchFilter={true}
            isSearchOpen={isSearchOpen}
            onToggleSearch={() => setIsSearchOpen((prev) => !prev)}
            searchValue={searchQuery}
            onSearchChange={setSearchQuery}
            onOpenFilter={() => setIsFilterSheetOpen(true)}
            hasActiveFilters={selectedOccasionFilter !== 'All' || selectedColorFilter !== 'All'}
          />

          {/* 4. CATEGORY CHIP BAR + SORT / REORDER */}
          <div className="space-y-2.5">
            <ChipBar
              categories={[
                { id: 'All', label: 'All' },
                ...chipCategories.map((cat) => ({
                  id: cat,
                  label: cat,
                })),
              ]}
              selectedCategory={category}
              onSelectCategory={(cat) => setSelectedCategory(cat as WardrobeCategory | 'All')}
            />

            <SortAndReorderBar
              options={CLOSET_SORT_OPTIONS}
              sortKey={closetSort}
              onChangeSort={(next) => {
                setClosetSort(next);
                if (next !== 'custom') setClosetReordering(false);
              }}
              canReorder={canReorderCloset}
              reordering={closetReordering}
              onToggleReorder={toggleClosetReorder}
              itemCount={orderedClosetItems.length}
            />
          </div>

          {/* 5. 2-COLUMN CLOTHING GRID OR EMPTY STATE */}
          {orderedClosetItems.length === 0 ? (
            ownClosetItems.length > 0 && hasClosetFilters ? (
              <EmptyState
                title="No matching pieces"
                subtitle="Try clearing your search or active colour/occasion filters."
                actionLabel="Clear filters"
                onAction={clearClosetFilters}
              />
            ) : (
              <EmptyState
                title="No clothing pieces yet"
                subtitle="Add your first piece to start building fits."
                actionLabel={readOnly ? undefined : '+ Add Clothing'}
                onAction={readOnly ? undefined : () => openItem(null)}
              />
            )
          ) : (
            <div className="grid grid-cols-2 gap-3">
              {orderedClosetItems.map((item, idx) => {
                const dragProps = closetReorder.getDragProps(item.id);
                return (
                  <div
                    key={item.id}
                    ref={closetReorder.registerRef(item.id)}
                    style={dragProps.style}
                    className={`relative rounded-[22px] ${
                      dragProps.isDragged ? 'ring-2 ring-accent-500/80 shadow-2xl' : ''
                    }`}
                  >
                    {closetReordering && dragProps.handleProps && (
                      <button
                        type="button"
                        {...dragProps.handleProps}
                        aria-label={`Drag to reorder ${item.name}`}
                        className="touch-none select-none cursor-grab active:cursor-grabbing absolute top-2.5 right-2.5 z-20 min-h-[40px] min-w-[44px] px-3 rounded-full bg-black/85 border border-white/25 text-white shadow-lg backdrop-blur-md flex items-center justify-center gap-1 text-[11px] font-semibold"
                      >
                        <GripVertical className="w-3.5 h-3.5 text-accent-400 shrink-0" />
                        <span>Drag</span>
                      </button>
                    )}
                    <ItemCard
                      id={item.id}
                      name={item.name}
                      brand={item.brand}
                      category={item.category}
                      color={item.color}
                      colorHex={resolveColourHex(item.color, wardrobeColors)}
                      imageUrl={item.imageUrl}
                      thumbnailUrl={item.thumbnailUrl}
                      index={idx}
                      onClick={() => {
                        if (!closetReordering) {
                          if (readOnly) setViewItemId(item.id);
                          else openItem(item.id);
                        }
                      }}
                      onLongPress={canReorderCloset && !closetReordering ? toggleClosetReorder : undefined}
                    />
                  </div>
                );
              })}
            </div>
          )}

          {/* Filter Bottom Sheet */}
          <FilterSheet
            isOpen={isFilterSheetOpen}
            onClose={() => setIsFilterSheetOpen(false)}
            occasionOptions={WARDROBE_OCCASIONS}
            selectedOccasion={selectedOccasionFilter}
            colorOptions={allColorOptions}
            selectedColor={selectedColorFilter}
            onApply={(occ, col) => {
              setSelectedOccasionFilter(occ);
              setSelectedColorFilter(col);
            }}
            onReset={() => {
              setSelectedOccasionFilter('All');
              setSelectedColorFilter('All');
            }}
          />
        </div>
      )}

      {/* TAB 2: SAVED OUTFITS ("FITS") */}
      {activeTab === 'fits' && (
        <div className="space-y-6">
          {/* Section Header & Metrics */}
          <div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg sm:text-xl font-bold text-white tracking-tight">{readOnly ? `${profile.name}’s Saved Fits` : 'Your Saved Fits'}</h2>
                <span className="px-2.5 py-0.5 rounded-full bg-accent-500/15 border border-accent-500/30 text-accent-300 text-xs font-semibold">
                  {filteredOutfits.length}
                </span>
              </div>
              <p className="text-xs sm:text-sm text-zinc-400 mt-0.5">
                Complete coordinated looks and styled combinations ready to wear.
              </p>
            </div>
          </div>

          {/* Metric Summary Cards */}
          <div className="grid grid-cols-3 gap-2.5 sm:gap-4">
            <div className="rounded-2xl bg-[#0A0A0F] border border-white/8 p-3 sm:p-4 space-y-1">
              <span className="text-[10px] sm:text-xs font-medium text-zinc-400 uppercase tracking-wider block">
                Total Fits
              </span>
              <span className="text-lg sm:text-2xl font-bold text-white font-mono tabular-nums block">
                {fitsStats.totalFits}
              </span>
            </div>
            <div className="rounded-2xl bg-[#0A0A0F] border border-white/8 p-3 sm:p-4 space-y-1">
              <span className="text-[10px] sm:text-xs font-medium text-zinc-400 uppercase tracking-wider block">
                Pieces in Looks
              </span>
              <span className="text-lg sm:text-2xl font-bold text-accent-400 font-mono tabular-nums block">
                {fitsStats.piecesStyled}
              </span>
            </div>
            <div className="rounded-2xl bg-[#0A0A0F] border border-white/8 p-3 sm:p-4 space-y-1">
              <span className="text-[10px] sm:text-xs font-medium text-zinc-400 uppercase tracking-wider block">
                Top Occasion
              </span>
              <span className="text-sm sm:text-lg font-bold text-white truncate block">
                {fitsStats.topOccasion}
              </span>
            </div>
          </div>

          <div className="space-y-3">
            <TodayRow
              title="Find a Fit"
              statusText={
                ownOutfits.length === 0
                  ? 'No fits saved'
                  : hasFitsFilters
                    ? `${filteredOutfits.length} of ${ownOutfits.length} fits`
                    : `${ownOutfits.length} ${ownOutfits.length === 1 ? 'fit' : 'fits'}`
              }
              showSearchFilter={true}
              isSearchOpen={isFitsSearchOpen}
              onToggleSearch={() => setIsFitsSearchOpen((prev) => !prev)}
              searchValue={fitsSearchQuery}
              searchPlaceholder="Search fits, pieces, notes..."
              onSearchChange={setFitsSearchQuery}
              onOpenFilter={() => setIsFitsFilterSheetOpen(true)}
              hasActiveFilters={fitsOccasionFilter !== 'All' || fitsColorFilter !== 'All'}
            />

            {fitsOccasionOptions.length > 0 && (
              <ChipBar
                categories={[
                  { id: 'All', label: 'All' },
                  ...fitsOccasionOptions.map((occ) => ({ id: occ, label: occ })),
                ]}
                selectedCategory={fitsOccasionFilter}
                onSelectCategory={setFitsOccasionFilter}
              />
            )}

            <SortAndReorderBar
              options={FITS_SORT_OPTIONS}
              sortKey={fitsSort}
              onChangeSort={(next) => {
                setFitsSort(next);
                if (next !== 'custom') setFitsReordering(false);
              }}
              canReorder={canReorderFits}
              reordering={fitsReordering}
              onToggleReorder={toggleFitsReorder}
              itemCount={orderedOutfits.length}
            />
          </div>

          {orderedOutfits.length === 0 ? (
            ownOutfits.length > 0 && hasFitsFilters ? (
              <EmptyState
                title="No matching fits"
                subtitle="Try clearing your search or occasion/colour filters."
                actionLabel="Clear filters"
                onAction={clearFitsFilters}
              />
            ) : (
            <div className="rounded-3xl bg-[#0A0A0F] border border-white/8 p-10 sm:p-14 text-center space-y-4">
              <div className="w-16 h-16 rounded-3xl bg-zinc-900 border border-white/10 flex items-center justify-center mx-auto text-accent-400 shadow-xl shadow-accent-500/5">
                <Layers className="w-8 h-8" />
              </div>
              <div className="space-y-1.5 max-w-sm mx-auto">
                <h3 className="text-base sm:text-lg font-bold text-white">No styled outfits yet</h3>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  {readOnly
                    ? canCreatePartnerFit
                      ? `Tap + to create a temporary fit for ${profile.name}, or fits they save will show up here.`
                      : 'Fits will show up here once they are saved.'
                    : 'Tap + to combine pieces from your closet into your first fit.'}
                </p>
              </div>
            </div>
            )
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {orderedOutfits.map((outfit) => {
                const outfitItems = (outfit.itemIds || [])
                  .map((id) => itemsById.get(id))
                  .filter((it): it is WardrobeItemDoc => Boolean(it));
                const dragProps = fitsReorder.getDragProps(outfit.id);

                return (
                  <div
                    key={outfit.id}
                    ref={fitsReorder.registerRef(outfit.id)}
                    style={dragProps.style}
                    className={`rounded-3xl bg-[#0A0A0F] border p-5 space-y-4 flex flex-col justify-between transition-all duration-200 shadow-xl ${
                      fitsReordering
                        ? 'border-white/20'
                        : 'border-white/10 hover:border-white/20'
                    } ${dragProps.isDragged ? 'ring-2 ring-accent-500/80 shadow-2xl' : ''}`}
                  >
                    <div className="space-y-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`px-3 py-1 rounded-full border text-xs font-semibold ${getOccasionColor(
                            outfit.occasion
                          )}`}
                        >
                          {outfit.occasion}
                        </span>
                        {fitsReordering && dragProps.handleProps ? (
                          <button
                            type="button"
                            {...dragProps.handleProps}
                            aria-label={`Drag to reorder ${outfit.name}`}
                            className="touch-none select-none cursor-grab active:cursor-grabbing min-h-[40px] min-w-[44px] px-3.5 rounded-xl bg-white/[0.12] border border-white/25 text-white flex items-center justify-center gap-1.5 text-xs font-semibold"
                          >
                            <GripVertical className="w-4 h-4 text-accent-400 shrink-0" />
                            <span>Drag</span>
                          </button>
                        ) : (
                          !readOnly && (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openFit(outfit.id)}
                              className="min-w-[36px] min-h-[36px] rounded-xl bg-white/5 hover:bg-white/10 text-zinc-400 hover:text-white flex items-center justify-center transition-colors active:scale-90"
                              title="Edit Fit"
                              aria-label="Edit Fit"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteOutfit(outfit.id)}
                              className={`min-w-[36px] min-h-[36px] rounded-xl flex items-center justify-center gap-1 text-xs font-semibold transition-colors active:scale-90 ${
                                confirmDeleteId === outfit.id
                                  ? 'bg-rose-600 text-white px-2.5'
                                  : 'bg-white/5 hover:bg-rose-500/15 text-zinc-400 hover:text-rose-400'
                              }`}
                              title="Delete Fit"
                              aria-label={confirmDeleteId === outfit.id ? 'Confirm delete fit' : 'Delete Fit'}
                            >
                              <Trash2 className="w-4 h-4" />
                              {confirmDeleteId === outfit.id && <span>Confirm</span>}
                            </button>
                          </div>
                          )
                        )}
                      </div>

                      <div>
                        <h3 className="text-base sm:text-lg font-bold text-white tracking-tight">{outfit.name}</h3>
                        <p className="text-xs text-zinc-400 mt-0.5">
                          {outfitItems.length} {outfitItems.length === 1 ? 'piece' : 'pieces'} styled
                        </p>
                      </div>

                      {/* Cover photo + piece collage / Strip of pieces */}
                      {outfit.coverUrl ? (
                        outfitItems.length > 0 ? (
                          <div className="grid grid-cols-[1.15fr_1fr] gap-2 pt-1 items-start">
                            <div className="aspect-[3/4] rounded-2xl bg-zinc-950 border border-white/10 overflow-hidden relative group/cover">
                              <img
                                src={outfit.coverUrl}
                                alt={outfit.name}
                                loading="lazy"
                                decoding="async"
                                className="w-full h-full object-cover group-hover/cover:scale-105 transition-transform duration-300"
                              />
                            </div>
                            <div className="grid grid-cols-2 gap-1.5">
                              {outfitItems.slice(0, 4).map((piece, idx) => (
                                <div
                                  key={piece.id}
                                  className="aspect-[3/4] rounded-xl bg-zinc-950 border border-white/8 overflow-hidden relative group/piece"
                                  title={`${piece.category}: ${piece.name}`}
                                >
                                  {piece.imageUrl ? (
                                    <img
                                      src={piece.thumbnailUrl || piece.imageUrl}
                                      alt={piece.name}
                                      loading="lazy"
                                      decoding="async"
                                      className="w-full h-full object-cover group-hover/piece:scale-105 transition-transform duration-300"
                                    />
                                  ) : (
                                    <div className="w-full h-full flex flex-col items-center justify-center p-1 text-[9px] text-zinc-500 font-mono text-center">
                                      <span>{piece.category.slice(0, 4)}</span>
                                    </div>
                                  )}
                                  {idx === 3 && outfitItems.length > 4 && (
                                    <span className="absolute inset-0 bg-black/65 flex items-center justify-center text-[11px] font-bold text-white">
                                      +{outfitItems.length - 4}
                                    </span>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        ) : (
                          <div className="aspect-[3/4] max-w-[200px] rounded-2xl bg-zinc-950 border border-white/10 overflow-hidden relative group/cover">
                            <img
                              src={outfit.coverUrl}
                              alt={outfit.name}
                              loading="lazy"
                              decoding="async"
                              className="w-full h-full object-cover group-hover/cover:scale-105 transition-transform duration-300"
                            />
                          </div>
                        )
                      ) : (
                        <div className="grid grid-cols-4 gap-2 pt-1">
                          {outfitItems.slice(0, 4).map((piece) => (
                            <div
                              key={piece.id}
                              className="aspect-[3/4] rounded-2xl bg-zinc-950 border border-white/8 overflow-hidden relative group/piece"
                              title={`${piece.category}: ${piece.name}`}
                            >
                              {piece.imageUrl ? (
                                <img
                                  src={piece.thumbnailUrl || piece.imageUrl}
                                  alt={piece.name}
                                  loading="lazy"
                                  decoding="async"
                                  className="w-full h-full object-cover group-hover/piece:scale-105 transition-transform duration-300"
                                />
                              ) : (
                                <div className="w-full h-full flex flex-col items-center justify-center p-1 text-[9px] text-zinc-500 font-mono text-center">
                                  <span>{piece.category.slice(0, 4)}</span>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Item Names List */}
                      <div className="space-y-1.5 pt-2 border-t border-white/6">
                        {outfitItems.map((piece) => (
                          <div
                            key={piece.id}
                            className="text-xs text-zinc-300 flex items-center justify-between gap-2"
                          >
                            <span className="truncate flex items-center gap-1.5">
                              <span className="w-1.5 h-1.5 rounded-full bg-accent-400 shrink-0" />
                              <span className="text-zinc-500 font-mono text-[10px]">[{piece.category}]</span>
                              <span className="truncate">{piece.name}</span>
                            </span>
                            <span className="text-[10px] text-zinc-500 font-mono shrink-0">{piece.brand}</span>
                          </div>
                        ))}
                      </div>

                      {outfit.notes && (
                        <div className="border-l-2 border-accent-500/60 bg-white/2 pl-3 py-1.5 rounded-r-xl">
                          <p className="text-xs text-zinc-400 italic">
                            "{outfit.notes}"
                          </p>
                        </div>
                      )}
                    </div>

                    {partnerProfile && onSuggestOutfit && !fitsReordering && (
                      <button
                        type="button"
                        onClick={() => onSuggestOutfit(outfit.id)}
                        className="w-full min-h-[44px] px-4 rounded-2xl bg-white text-zinc-950 hover:bg-zinc-200 text-xs font-bold flex items-center justify-center gap-2 transition-colors active:scale-[0.98]"
                      >
                        <Send className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{readOnly ? `Suggest to ${profile.name}` : 'I’m wearing this'}</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          <FilterSheet
            isOpen={isFitsFilterSheetOpen}
            onClose={() => setIsFitsFilterSheetOpen(false)}
            title="Filter Fits"
            subtitle="Filter by occasion and piece colour"
            colorLabel="Piece Colour"
            ariaLabel="Filter saved fits"
            occasionOptions={WARDROBE_OCCASIONS}
            selectedOccasion={fitsOccasionFilter}
            colorOptions={allColorOptions}
            selectedColor={fitsColorFilter}
            onApply={(occ, col) => {
              setFitsOccasionFilter(occ);
              setFitsColorFilter(col);
            }}
            onReset={() => {
              setFitsOccasionFilter('All');
              setFitsColorFilter('All');
            }}
          />
        </div>
      )}

      <FitFormSheet
        open={fitSheet.open}
        onClose={() => setFitSheet((s) => ({ ...s, open: false }))}
        outfit={editingFit}
        items={items}
        canShare={canShare && (!editingFit || editingFit.ownerUserId === profile.userId)}
        selfName={selfName}
        partnerName={(readOnly ? profile.name : partnerProfile?.name) ?? null}
        initialTarget={readOnly ? 'partner' : 'self'}
        newPieceId={newPieceId}
        onAddPiece={() => setItemSheet({ open: true, id: null })}
        onSubmit={onSaveOutfit}
        onCreatePartnerFit={onCreatePartnerFit}
      />

      <ClothingFormSheet
        open={itemSheet.open}
        onClose={() => setItemSheet((s) => ({ ...s, open: false }))}
        item={editingItem}
        categories={activeCategories}
        savedColors={wardrobeColors}
        initialCategory={category}
        canShare={canShare && (!editingItem || editingItem.ownerUserId === profile.userId)}
        onAddCategory={onAddCategory}
        onSaveColor={onSaveColor}
        onDeleteColor={onDeleteColor}
        onSubmit={onSaveItem}
        onDelete={onDeleteItem}
        onCreated={(item) => setNewPieceId(item.id)}
      />

      <ClothingViewSheet item={viewedItem} ownerName={profile.name} savedColors={wardrobeColors} onClose={() => setViewItemId(null)} />
    </div>
  );
};
