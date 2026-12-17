// Synchronized client hook for the shared Dates bundle (Memories, Upcoming, Ideas, Requests & Drive status).
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/apiClient';
import type { DatesBundle, Me } from '../types';

export function useDates(
  me: Me | null,
  workspaceVersion: number | undefined,
  enabled: boolean,
  onError: (msg: string) => void
) {
  const [bundle, setBundle] = useState<DatesBundle | null>(null);
  const [loading, setLoading] = useState(false);
  const userId = me?.user.id ?? null;
  const userIdRef = useRef<string | null>(null);
  userIdRef.current = userId;
  const hasWorkspace = Boolean(me?.workspace?.id);

  useEffect(() => {
    setBundle(null);
    setLoading(false);
  }, [userId]);

  const refresh = useCallback(async (quiet = false) => {
    if (!userIdRef.current || !hasWorkspace) return;
    if (!quiet) setLoading((prev) => prev || bundle === null);
    const forUser = userIdRef.current;
    try {
      const next = await api.dates.bundle();
      if (userIdRef.current !== forUser) return;
      setBundle(next);
    } catch (err) {
      if (userIdRef.current === forUser) {
        onError(err instanceof Error ? err.message : 'Could not load dates.');
      }
    } finally {
      if (userIdRef.current === forUser) setLoading(false);
    }
  }, [hasWorkspace, bundle, onError]);

  useEffect(() => {
    if (!enabled || !hasWorkspace) return;
    void refresh(bundle !== null);
    // Sync whenever the workspace version advances
  }, [enabled, hasWorkspace, workspaceVersion]);

  const applyBundle = useCallback((next: DatesBundle) => {
    setBundle(next);
  }, []);

  return { bundle, loading, refresh, applyBundle };
}
