// Pure responsive Bento grid placement calculator for Memory cards (zero orphan holes on lg+).
import type { DateMemoryDoc, DateMemoryPhotoDoc } from '../../types';

export type MemoryBentoVariant = 'hero-3plus' | 'hero-2' | 'row';

export interface MemoryBentoPlacement {
  memory: DateMemoryDoc;
  variant: MemoryBentoVariant;
  /** True when the card spans all 2 columns on lg+ screens so no orphan half-row appears. */
  fullWidthLg: boolean;
  cover: DateMemoryPhotoDoc | null;
  extras: DateMemoryPhotoDoc[];
}

export function computeMemoryBentoPlacements(
  memories: readonly DateMemoryDoc[]
): MemoryBentoPlacement[] {
  const placements: MemoryBentoPlacement[] = memories.map((memory) => {
    const cover =
      memory.photos.find((p) => p.id === memory.coverPhotoId) || memory.photos[0] || null;
    const extras = cover ? memory.photos.filter((p) => p.id !== cover.id) : [];

    if (cover && extras.length >= 2) {
      return { memory, variant: 'hero-3plus', fullWidthLg: true, cover, extras };
    }
    if (cover && extras.length === 1) {
      return { memory, variant: 'hero-2', fullWidthLg: true, cover, extras };
    }
    return { memory, variant: 'row', fullWidthLg: false, cover, extras };
  });

  // Any contiguous run of compact `row` tiles bounded by full-width heroes or list end
  // with odd count expands its final tile to span 2 columns on lg+ to avoid orphan gaps.
  let runStart = -1;
  for (let i = 0; i <= placements.length; i++) {
    const isRow = i < placements.length && placements[i].variant === 'row';
    if (isRow && runStart === -1) {
      runStart = i;
    } else if (!isRow && runStart !== -1) {
      const runLen = i - runStart;
      if (runLen % 2 === 1) {
        placements[i - 1].fullWidthLg = true;
      }
      runStart = -1;
    }
  }

  return placements;
}

/** Merge default preset vibe tags with any custom tags present on saved ideas (case-insensitive dedupe). */
export function collectMergedVibeTags(
  presets: readonly string[],
  ideas: readonly { vibeTags: readonly string[] }[]
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (tag: string) => {
    const clean = tag.trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };
  presets.forEach(push);
  ideas.forEach((idea) => idea.vibeTags.forEach(push));
  return out;
}
