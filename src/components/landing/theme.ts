/**
 * DuoSync Landing Page Unified Theme System
 *
 * Strictly matched with the in-app obsidian surfaces, partner accents (#f4a0c1 / #8ab4f8),
 * and health ring colors:
 * Steps: Soft Emerald (#86efac)
 * Weight: His/Her Accent (#8ab4f8 / #f4a0c1)
 * Sleep: Soft Purple (#d8b4fe)
 * Water: Soft Yellow (#fde047)
 */

export const THEME = {
  // Base Surface & Typography (Monochromatic Minimal Base)
  bg: '#000000',
  surface: '#0A0A0F',
  border: 'rgba(255, 255, 255, 0.08)',
  borderLight: 'rgba(255, 255, 255, 0.15)',
  text: '#F5F5F7',
  textDim: 'rgba(245, 245, 247, 0.6)',
  textFaint: 'rgba(245, 245, 247, 0.15)',

  // Partner Accents (Matches src/design/accent.ts and src/index.css)
  partnerA: '#f4a0c1', // Her Accent
  partnerB: '#8ab4f8', // His Accent

  // Concentric Rings: Matched with in-app HealthDashboard rings
  rings: {
    steps: {
      name: 'Steps',
      base: '#86efac',
      tint: '#bbf7d0',
      targetPct: 84,
      targetValue: '10,480',
      unit: 'steps',
    },
    weight: {
      name: 'Weight',
      base: '#8ab4f8',
      tint: '#bcd4fc',
      targetPct: 92,
      targetValue: '62.4',
      unit: 'kg',
    },
    sleep: {
      name: 'Sleep',
      base: '#d8b4fe',
      tint: '#e9d5ff',
      targetPct: 88,
      targetValue: '7h 45m',
      unit: 'sleep',
    },
    water: {
      name: 'Water',
      base: '#fde047',
      tint: '#fef08a',
      targetPct: 76,
      targetValue: '2.4',
      unit: 'L',
    },
  },
} as const;

export type ThemeType = typeof THEME;
