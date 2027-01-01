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
  const workspaceId = me?.workspace?.id ?? null;
  const userIdRef = useRef<string | null>(null);
  userIdRef.current = userId;
  const workspaceIdRef = useRef<string | null>(null);
  workspaceIdRef.current = workspaceId;
  const bundleRef = useRef<DatesBundle | null>(null);
  bundleRef.current = bundle;
  const lastSelfApplyAtRef = useRef<number>(0);
  const seqRef = useRef<number>(0);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const trailingTimerRef = useRef<number | null>(null);
  const hasWorkspace = Boolean(workspaceId);

  useEffect(() => {
    seqRef.current += 1;
    setBundle(null);
    setLoading(false);
    lastSelfApplyAtRef.current = 0;
    if (trailingTimerRef.current != null) {
      window.clearTimeout(trailingTimerRef.current);
      trailingTimerRef.current = null;
    }
  }, [userId, workspaceId]);

  const refresh = useCallback(async (quiet = false) => {
    if (!userIdRef.current || !workspaceIdRef.current) return;
    if (!quiet) setLoading((prev) => prev || bundleRef.current === null);
    const forUser = userIdRef.current;
    const forWorkspace = workspaceIdRef.current;
    const seq = ++seqRef.current;
    try {
      const next = await api.dates.bundle();
      if (userIdRef.current !== forUser || workspaceIdRef.current !== forWorkspace || seq !== seqRef.current) return;
      setBundle(next);
    } catch (err) {
      if (userIdRef.current === forUser && workspaceIdRef.current === forWorkspace && seq === seqRef.current) {
        onErrorRef.current(err instanceof Error ? err.message : 'Could not load dates.');
      }
    } finally {
      if (userIdRef.current === forUser && workspaceIdRef.current === forWorkspace) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!enabled || !hasWorkspace) return;
    const elapsed = Date.now() - lastSelfApplyAtRef.current;
    // Skip immediate re-fetch right after an authoritative mutation response, but schedule one trailing sync
    // after the quiet window expires so partner updates arriving mid-window are never dropped.
    if (bundleRef.current !== null && elapsed < SELF_APPLY_QUIET_MS) {
      if (trailingTimerRef.current != null) window.clearTimeout(trailingTimerRef.current);
      trailingTimerRef.current = window.setTimeout(() => {
        trailingTimerRef.current = null;
        void refresh(true);
      }, Math.max(250, SELF_APPLY_QUIET_MS - elapsed));
      return () => {
        if (trailingTimerRef.current != null) {
          window.clearTimeout(trailingTimerRef.current);
          trailingTimerRef.current = null;
        }
      };
    }
    void refresh(bundleRef.current !== null);
    // Sync whenever the workspace version advances
  }, [enabled, hasWorkspace, workspaceVersion, refresh]);

  const applyBundle = useCallback((next: DatesBundle) => {
    seqRef.current += 1;
    lastSelfApplyAtRef.current = Date.now();
    if (trailingTimerRef.current != null) {
      window.clearTimeout(trailingTimerRef.current);
      trailingTimerRef.current = null;
    }
    setBundle(next);
    setLoading(false);
  }, []);

  return { bundle, loading, refresh, applyBundle };
}
