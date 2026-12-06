import { DEFAULT_WARDROBE_COLORS, type ColourOptionLike, matchesColourFilter } from './colour';
import { summarizeUnits, type UnitLike } from './inventory';

export type SkinRoutineFilter = 'all' | 'am' | 'pm' | 'both' | 'weekly';
export type SkinStockFilter = 'all' | 'in_use' | 'sealed' | 'low' | 'expiring';

export interface CareFilterCriteria {
  subCategory: string;
  searchQuery?: string;
  routineFilter: SkinRoutineFilter;
  stockFilter: SkinStockFilter;
  todayDate: string;
}

export interface CareFilterableProduct {
  id: string;
  name: string;
  brand?: string;
  subCategory: string;
  notes?: string;
  routineTime: 'am' | 'pm' | 'both' | 'weekly';
  scheduleType: 'daily' | 'weekly';
  units: UnitLike[];
}

export function filterCareProducts<T extends CareFilterableProduct>(
  products: ReadonlyArray<T>,
  criteria: CareFilterCriteria
): T[] {
  const q = (criteria.searchQuery ?? '').trim().toLowerCase();
  return products.filter((product) => {
    if (criteria.subCategory !== 'all' && product.subCategory !== criteria.subCategory) return false;

    const isWeekly = product.scheduleType === 'weekly' || product.routineTime === 'weekly';
    switch (criteria.routineFilter) {
      case 'weekly':
        if (!isWeekly) return false;
        break;
      case 'am':
        if (isWeekly || (product.routineTime !== 'am' && product.routineTime !== 'both')) return false;
        break;
      case 'pm':
        if (isWeekly || (product.routineTime !== 'pm' && product.routineTime !== 'both')) return false;
        break;
      case 'both':
        if (isWeekly || product.routineTime !== 'both') return false;
        break;
      case 'all':
      default:
        break;
    }

    if (criteria.stockFilter !== 'all') {
      const summary = summarizeUnits(product.units, criteria.todayDate);
      if (criteria.stockFilter === 'in_use' && summary.inUse === 0) return false;
      if (criteria.stockFilter === 'sealed' && summary.sealed === 0) return false;
      if (criteria.stockFilter === 'low' && summary.sealed > 0) return false;
      if (criteria.stockFilter === 'expiring' && summary.expiringSoon === 0 && summary.expired === 0) return false;
    }

    if (q) {
      const matches =
        product.name.toLowerCase().includes(q) ||
        (product.brand ?? '').toLowerCase().includes(q) ||
        product.subCategory.toLowerCase().includes(q) ||
        (product.notes ?? '').toLowerCase().includes(q);
      if (!matches) return false;
    }

    return true;
  });
}

export interface FitFilterCriteria {
  occasion: string;
  color: string;
  searchQuery?: string;
  customPalette?: ReadonlyArray<ColourOptionLike>;
  basePresets?: ReadonlyArray<ColourOptionLike>;
}

export interface FitFilterablePiece {
  id: string;
  name: string;
  brand?: string;
  category?: string;
  color?: string;
}

export interface FitFilterableOutfit {
  id: string;
  name: string;
  occasion: string;
  notes?: string;
  itemIds: string[];
}

export function filterOutfits<T extends FitFilterableOutfit, P extends FitFilterablePiece>(
  outfits: ReadonlyArray<T>,
  piecesById: ReadonlyMap<string, P>,
  criteria: FitFilterCriteria
): T[] {
  const q = (criteria.searchQuery ?? '').trim().toLowerCase();
  const basePresets = criteria.basePresets ?? DEFAULT_WARDROBE_COLORS;

  return outfits.filter((outfit) => {
    if (criteria.occasion !== 'All' && outfit.occasion.toLowerCase() !== criteria.occasion.toLowerCase()) {
      return false;
    }

    const pieces = (outfit.itemIds ?? [])
      .map((id) => piecesById.get(id))
      .filter((p): p is P => Boolean(p));

    if (criteria.color !== 'All') {
      const hasMatchingColor = pieces.some((p) =>
        matchesColourFilter(p.color, criteria.color, criteria.customPalette, basePresets)
      );
      if (!hasMatchingColor) return false;
    }

    if (q) {
      const matchesOutfit =
        outfit.name.toLowerCase().includes(q) ||
        outfit.occasion.toLowerCase().includes(q) ||
        (outfit.notes ?? '').toLowerCase().includes(q);
      const matchesPiece = pieces.some(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.brand ?? '').toLowerCase().includes(q) ||
          (p.category ?? '').toLowerCase().includes(q) ||
          (p.color ?? '').toLowerCase().includes(q)
      );
      if (!matchesOutfit && !matchesPiece) return false;
    }

    return true;
  });
}
