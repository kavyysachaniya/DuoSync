/**
 * Colours are typed freely, while the filter offers named presets. A typed "Navy" or "Cream" therefore has to match
 * "Navy Blue" or "Beige / Cream", and a longer "Off-White" still has to match "White".
 */
export function matchesColour(typed: string, preset: string): boolean {
  const own = typed.trim().toLowerCase();
  if (own.length < 3) return false;
  return preset
    .toLowerCase()
    .split('/')
    .map((name) => name.trim())
    .some((name) => own.includes(name) || name.includes(own));
}
