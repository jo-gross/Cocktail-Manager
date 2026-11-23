import { useEffect, useRef } from 'react';

interface WakeLockSentinelLike {
  release: () => Promise<void>;
  addEventListener?: (type: 'release', listener: () => void) => void;
}

type WakeLockNavigator = Navigator & { wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> } };

/**
 * Keeps the screen on while `enabled` and the page is visible (`navigator.wakeLock`). The browser releases the lock
 * when the tab is hidden; it is requested again when the tab returns. Browsers without the API keep their own timeout.
 */
export function useWakeLock(enabled: boolean): void {
  useEffect(() => {
    const wakeLock = typeof navigator === 'undefined' ? undefined : (navigator as WakeLockNavigator).wakeLock;
    if (!enabled || !wakeLock) return;
    let sentinel: WakeLockSentinelLike | null = null;
    let cancelled = false;

    const request = () => {
      if (cancelled || document.visibilityState !== 'visible' || sentinel) return;
      wakeLock
        .request('screen')
        .then((lock) => {
          if (cancelled) {
            void lock.release().catch(() => undefined);
            return;
          }
          sentinel = lock;
          lock.addEventListener?.('release', () => {
            if (sentinel === lock) sentinel = null;
          });
        })
        // Refused (battery saver, no user activation yet): the next visibility change tries again.
        .catch(() => undefined);
    };

    request();
    const onVisibility = () => request();
    const onActivity = () => request();
    document.addEventListener('visibilitychange', onVisibility);
    // Some browsers grant the lock only after a user gesture.
    window.addEventListener('pointerdown', onActivity, { passive: true });
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pointerdown', onActivity);
      void sentinel?.release().catch(() => undefined);
      sentinel = null;
    };
  }, [enabled]);
}

export const KIOSK_IDLE_MS = 10 * 60 * 1000;

const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

/** Calls `onIdle` after `timeoutMs` without interaction (once per idle phase) while `enabled`. */
export function useIdleReturn(enabled: boolean, onIdle: () => void, timeoutMs = KIOSK_IDLE_MS): void {
  const onIdleRef = useRef(onIdle);
  useEffect(() => {
    onIdleRef.current = onIdle;
  }, [onIdle]);

  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => onIdleRef.current(), timeoutMs);
    };
    arm();
    for (const event of ACTIVITY_EVENTS) window.addEventListener(event, arm, { passive: true });
    return () => {
      clearTimeout(timer);
      for (const event of ACTIVITY_EVENTS) window.removeEventListener(event, arm);
    };
  }, [enabled, timeoutMs]);
}
