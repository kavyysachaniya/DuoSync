// Synchronized client hook for the shared Dates bundle (Memories, Upcoming, Ideas, Requests & Drive status).
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/apiClient';
import type { DatesBundle, Me } from '../types';

const SELF_APPLY_QUIET_MS = 8000;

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
  const bundleRef = useRef<DatesBundle | null>(null);
  bundleRef.current = bundle;
  const lastSelfApplyAtRef = useRef<number>(0);
  const hasWorkspace = Boolean(me?.workspace?.id);

  useEffect(() => {
    setBundle(null);
    setLoading(false);
    lastSelfApplyAtRef.current = 0;
  }, [userId]);

  const refresh = useCallback(async (quiet = false) => {
    if (!userIdRef.current || !hasWorkspace) return;
    if (!quiet) setLoading((prev) => prev || bundleRef.current === null);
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
  }, [hasWorkspace, onError]);

  useEffect(() => {
    if (!enabled || !hasWorkspace) return;
    // Skip redundant re-fetch when we just applied an authoritative bundle returned by a mutation.
    if (bundleRef.current !== null && Date.now() - lastSelfApplyAtRef.current < SELF_APPLY_QUIET_MS) {
      return;
    }
    void refresh(bundleRef.current !== null);
    // Sync whenever the workspace version advances
  }, [enabled, hasWorkspace, workspaceVersion, refresh]);

  const applyBundle = useCallback((next: DatesBundle) => {
    lastSelfApplyAtRef.current = Date.now();
    setBundle(next);
  }, []);

  return { bundle, loading, refresh, applyBundle };
}
