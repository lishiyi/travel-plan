import { useEffect, useRef, useState } from 'react';

interface WakeLockSentinelLike extends EventTarget {
  readonly released?: boolean;
  release: () => Promise<void>;
}

interface WakeLockApiLike {
  request: (type: 'screen') => Promise<WakeLockSentinelLike>;
}

function getWakeLockApi(): WakeLockApiLike | null {
  if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return null;
  const api = (navigator as Navigator & { wakeLock?: WakeLockApiLike }).wakeLock;
  return api && typeof api.request === 'function' ? api : null;
}

export interface UseWakeLockResult {
  isSupported: boolean;
  isActive: boolean;
}

/**
 * Acquires a Screen Wake Lock while `enabled` is true and automatically
 * re-acquires it when returning to the foreground (`visibilitychange`).
 * Silently degrades on unsupported browsers or Low Power Mode.
 */
export function useWakeLock(enabled: boolean): UseWakeLockResult {
  const isSupported = getWakeLockApi() !== null;

  const [isActive, setIsActive] = useState(false);
  const sentinelRef = useRef<WakeLockSentinelLike | null>(null);

  useEffect(() => {
    if (!enabled || !isSupported) {
      const current = sentinelRef.current;
      sentinelRef.current = null;
      if (current) {
        void current.release().catch(() => {});
      }
      setIsActive(false);
      return;
    }

    let cancelled = false;
    let requestSeq = 0;
    let releaseHandler: (() => void) | null = null;

    const releaseSentinel = () => {
      const current = sentinelRef.current;
      sentinelRef.current = null;
      if (current) {
        if (releaseHandler) {
          current.removeEventListener('release', releaseHandler);
          releaseHandler = null;
        }
        void current.release().catch(() => {});
      }
      if (!cancelled) {
        setIsActive(false);
      }
    };

    const requestLock = async () => {
      if (cancelled || document.visibilityState !== 'visible') return;
      if (sentinelRef.current && !sentinelRef.current.released) return;

      const wakeLockApi = getWakeLockApi();
      if (!wakeLockApi) return;

      const seq = ++requestSeq;
      try {
        const sentinel = await wakeLockApi.request('screen');
        if (cancelled || seq !== requestSeq || document.visibilityState !== 'visible') {
          void sentinel.release().catch(() => {});
          return;
        }
        if (sentinelRef.current && sentinelRef.current !== sentinel) {
          if (releaseHandler) {
            sentinelRef.current.removeEventListener('release', releaseHandler);
            releaseHandler = null;
          }
          void sentinelRef.current.release().catch(() => {});
        }
        sentinelRef.current = sentinel;
        setIsActive(true);

        const onRelease = () => {
          if (sentinelRef.current === sentinel) {
            sentinelRef.current = null;
          }
          if (!cancelled) {
            setIsActive(false);
          }
        };
        releaseHandler = onRelease;
        sentinel.addEventListener('release', onRelease);
      } catch {
        // Low Power Mode, permission policy, or transient rejection — degrade silently
        if (!cancelled && seq === requestSeq) {
          setIsActive(false);
        }
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void requestLock();
      }
    };

    void requestLock();
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      cancelled = true;
      requestSeq += 1;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      releaseSentinel();
    };
  }, [enabled, isSupported]);

  return { isSupported, isActive };
}
