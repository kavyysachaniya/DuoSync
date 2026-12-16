export type FontChoice = 'default' | 'system' | 'native' | 'editorial';

export const FONT_STORAGE_KEY = 'duosync_font_preference';

export const FONT_OPTIONS: ReadonlyArray<{
  id: FontChoice;
  label: string;
  hint: string;
  previewFont: string;
}> = [
  {
    id: 'default',
    label: 'DuoSync Default',
    hint: 'Plus Jakarta Sans & DM Sans',
    previewFont: "'Plus Jakarta Sans', 'DM Sans', sans-serif",
  },
  {
    id: 'system',
    label: 'System Default',
    hint: 'Your phone’s native UI font',
    previewFont: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
  },
  {
    id: 'native',
    label: 'Apple / Google Clean',
    hint: 'SF Pro & Inter geometric precision',
    previewFont: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Inter', sans-serif",
  },
  {
    id: 'editorial',
    label: 'Editorial Serif',
    hint: 'Cormorant Garamond & Outfit',
    previewFont: "'Cormorant Garamond', Georgia, serif",
  },
];

const VALID_FONTS = new Set<FontChoice>(['default', 'system', 'native', 'editorial']);

export function getFontPreference(): FontChoice {
  if (typeof window === 'undefined') return 'default';
  try {
    const raw = window.localStorage.getItem(FONT_STORAGE_KEY) as FontChoice | null;
    return raw && VALID_FONTS.has(raw) ? raw : 'default';
  } catch {
    return 'default';
  }
}

export function applyFontPreference(choice: FontChoice = getFontPreference()): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (choice === 'default') {
    delete root.dataset.font;
  } else {
    root.dataset.font = choice;
  }
}

export function setFontPreference(choice: FontChoice): void {
  if (typeof window !== 'undefined') {
    try {
      if (choice === 'default') {
        window.localStorage.removeItem(FONT_STORAGE_KEY);
      } else {
        window.localStorage.setItem(FONT_STORAGE_KEY, choice);
      }
    } catch {
      /* ignore private mode storage limits */
    }
  }
  applyFontPreference(choice);
}
