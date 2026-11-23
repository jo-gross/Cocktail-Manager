import { useCallback, useEffect, useRef, useState } from 'react';
import { reportOperatorActivity } from '@lib/network/devices';
import { AUTO_LOCK_WARNING_SECONDS, OPERATOR_ACTIVITY_INTERVAL_MS } from '@lib/profiles/config';
import type { DeviceSessionDto } from '@lib/schemas/devices';
import { useTicker } from './countdown';

const INTERACTIONS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
/** Asked a second after the expected end, so the server already sees the session as due. */
const END_SLACK_MS = 1000;
/** While the device cannot be reached at the end (offline), it is asked again this often. */
const END_RETRY_MS = 15 * 1000;

/** How long the operator lasts as of one answer of the server; every answer is a new lease, also with equal seconds. */
type Lease = { seconds: number };

const leaseOf = (seconds: number | null): Lease | null => (seconds === null ? null : { seconds });

/**
 * Inactivity lock of the operator of a device (docs/DEVICES.md "Operators"). The server decides: it ends a session
 * after the device's lock time without activity. This hook keeps the client in step with it:
 * - interaction (touch, keys, scrolling) is reported at most every 30 seconds (`POST /api/device/operator/activity`),
 *   and every answer tells when the session locks;
 * - 30 seconds before, it warns; entering the warning re-checks the device once (another tab of the device may have
 *   been active meanwhile), answers within the warning keep it;
 * - at the end it reloads the device (`refresh`, `GET /api/device`), again every 15 seconds while that fails: the
 *   server ends the session and every tab returns to the profile picker, or it reports activity of another tab and the
 *   countdown starts over.
 * Resolves the seconds left while the warning shows, else null, and `keepWorking` to report activity at once.
 */
export function useOperatorAutoLock(session: DeviceSessionDto | undefined, refresh: () => Promise<boolean>) {
  const operator = session?.operator ?? null;
  const active = operator !== null;
  const [lease, setLease] = useState<Lease | null>(() => leaseOf(operator?.lockInSeconds ?? null));
  // The moment of the lock while the warning shows, else null.
  const [warningUntil, setWarningUntil] = useState<number | null>(null);
  const lastSignal = useRef(0);
  const trailing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const refreshRef = useRef(refresh);
  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  // Every answer of the server about the device (`GET /api/device`, sign-in) tells how long its operator lasts; the
  // warning ends when the operator lasts longer again or is gone.
  const [answered, setAnswered] = useState(session);
  if (session !== answered) {
    setAnswered(session);
    const seconds = operator?.lockInSeconds ?? null;
    setLease(leaseOf(seconds));
    if (seconds === null || seconds > AUTO_LOCK_WARNING_SECONDS) setWarningUntil(null);
  }

  const signal = useCallback(async () => {
    clearTimeout(trailing.current);
    trailing.current = undefined;
    lastSignal.current = Date.now();
    try {
      const { operator: current } = await reportOperatorActivity();
      if (!current) {
        void refreshRef.current();
        return;
      }
      setLease(leaseOf(current.lockInSeconds));
      if (current.lockInSeconds > AUTO_LOCK_WARNING_SECONDS) setWarningUntil(null);
    } catch (error) {
      // Offline or refused: the next interaction tries again; the server keeps its own time.
      console.debug('useOperatorAutoLock -> activity', error);
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    lastSignal.current = 0;
    const onInteraction = () => {
      const since = Date.now() - lastSignal.current;
      if (since >= OPERATOR_ACTIVITY_INTERVAL_MS) void signal();
      else trailing.current ??= setTimeout(() => void signal(), OPERATOR_ACTIVITY_INTERVAL_MS - since);
    };
    for (const type of INTERACTIONS) window.addEventListener(type, onInteraction, { capture: true, passive: true });
    return () => {
      for (const type of INTERACTIONS) window.removeEventListener(type, onInteraction, { capture: true });
      clearTimeout(trailing.current);
      trailing.current = undefined;
    };
  }, [active, signal]);

  useEffect(() => {
    if (!lease) return;
    const deadline = Date.now() + lease.seconds * 1000;
    // Only a lease from before the warning re-checks the device when the warning starts: the answer of that check is a
    // lease within the warning, so it does not ask again.
    const entering = lease.seconds > AUTO_LOCK_WARNING_SECONDS;
    let retry: ReturnType<typeof setInterval> | undefined;
    const timers = [
      setTimeout(
        () => {
          setWarningUntil(deadline);
          if (entering) void refreshRef.current();
        },
        Math.max(0, lease.seconds - AUTO_LOCK_WARNING_SECONDS) * 1000,
      ),
      setTimeout(
        () => {
          void refreshRef.current();
          retry = setInterval(() => void refreshRef.current(), END_RETRY_MS);
        },
        lease.seconds * 1000 + END_SLACK_MS,
      ),
    ];
    return () => {
      timers.forEach(clearTimeout);
      clearInterval(retry);
    };
  }, [lease]);

  const now = useTicker(warningUntil !== null);
  const secondsLeft = warningUntil === null ? null : Math.min(AUTO_LOCK_WARNING_SECONDS, Math.max(0, (warningUntil - now) / 1000));
  return { secondsLeft, keepWorking: signal };
}
