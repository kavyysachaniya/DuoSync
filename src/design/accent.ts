// The accent follows whose dashboard is on screen: soft blue for his, soft pink for hers.
// The shades themselves live in index.css; keep the two 500 values here in step with it.
import { useEffect } from 'react';

export const accentHex = (gender: string | null | undefined) => (gender === 'female' ? '#f4a0c1' : '#8ab4f8');

/** Pass nothing to leave the accent to whoever else is setting it. */
export function useAccent(gender: string | null | undefined) {
  useEffect(() => {
    if (!gender) return;
    document.documentElement.dataset.accent = gender === 'female' ? 'female' : 'male';
  }, [gender]);

  useEffect(() => {
    return () => {
      delete document.documentElement.dataset.accent;
    };
  }, []);
}
