export interface QuestionCardTheme {
  /** Matte pastel background matching DuoSync's Health / Cycle / Accent colors */
  cardHex: string;
  /** Subtle dark ambient tint behind the card stack */
  stageHex: string;
  /** Crisp readable ink for card title & copy */
  inkHex: string;
  badgeText: string;
}

/**
 * Pastel palette drawn directly from DuoSync's existing Health, Cycle & Accent colors:
 * - Blossom Pink (#f4a0c1), Sky Blue (#8ab4f8), Sleep Lilac (#d8b4fe),
 * - Steps Mint (#86efac), Water Pastel (#fde68a), Cycle Teal (#5eead4),
 * - Cycle Rose (#fda4af), Period Coral (#fb7185), Soft Peach (#fed7aa), Periwinkle (#a5b4fc)
 */
export function getQuestionCardTheme(
  collectionSlug: string,
  intimacy?: string | null
): QuestionCardTheme {
  if (collectionSlug === 'intimacy-desire') {
    const key = (intimacy || '').toLowerCase();
    if (key === 'spicy') {
      return { cardHex: '#fb7185', stageHex: '#16070a', inkHex: '#09090b', badgeText: 'Spicy' };
    }
    if (key === 'deep_intimacy' || key === 'deep intimacy' || key === 'deep') {
      return { cardHex: '#a5b4fc', stageHex: '#0b0c16', inkHex: '#09090b', badgeText: 'Deep Intimacy' };
    }
    if (key === 'romantic') {
      return { cardHex: '#fda4af', stageHex: '#15090b', inkHex: '#09090b', badgeText: 'Romantic' };
    }
    return { cardHex: '#fed7aa', stageHex: '#140e07', inkHex: '#09090b', badgeText: 'Soft' };
  }

  switch (collectionSlug) {
    case 'love-romance':
      return { cardHex: '#f4a0c1', stageHex: '#15090e', inkHex: '#09090b', badgeText: 'Love & Romance' };
    case 'deep-talks':
      return { cardHex: '#d8b4fe', stageHex: '#110a16', inkHex: '#09090b', badgeText: 'Deep Talks' };
    case 'fun-playful':
      return { cardHex: '#86efac', stageHex: '#07130c', inkHex: '#09090b', badgeText: 'Fun & Playful' };
    case 'our-memories':
      return { cardHex: '#8ab4f8', stageHex: '#080f18', inkHex: '#09090b', badgeText: 'Our Memories' };
    case 'future-together':
      return { cardHex: '#fde68a', stageHex: '#141106', inkHex: '#09090b', badgeText: 'Future Together' };
    default:
      return { cardHex: '#5eead4', stageHex: '#061210', inkHex: '#09090b', badgeText: 'Everyday Us' };
  }
}
