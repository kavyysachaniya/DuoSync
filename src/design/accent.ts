// The accent follows whose dashboard is on screen: soft blue for his, soft pink for hers.
// The shades themselves live in index.css; keep the two 500 values here in step with it.
import { useEffect } from 'react';

export const accentHex = (gender: string | null | undefined) => (gender === 'female' ? '#f4a0c1' : '#8ab4f8');

let activeAccentConsumers = 0;

/** Pass nothing to leave the accent to whoever else is setting it. */
export function useAccent(gender: string | null | undefined) {
  useEffect(() => {
    if (!gender) return;
    activeAccentConsumers += 1;
    document.documentElement.dataset.accent = gender === 'female' ? 'female' : 'male';
    return () => {
      activeAccentConsumers = Math.max(0, activeAccentConsumers - 1);
      if (activeAccentConsumers === 0) {
        delete document.documentElement.dataset.accent;
      }
    };
  }, [gender]);
}
