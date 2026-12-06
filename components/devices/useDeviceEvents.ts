import { useEffect, useRef } from 'react';

/**
 * The event stream of a device on pages without the live queue (the manage pages of a MANAGER operator, every page
 * while the profile picker shows): `operator` (signed in, locked, timed out, profiles, device defaults or the PIN lock
 * changed) and `device` reload the device, `revoked` ends the stream and re-checks it. The bar view gets the same
 * events with its queue (components/queue/useLiveQueue.ts).
 */
export function useDeviceEvents(workspaceId: string | undefined, enabled: boolean, refresh: () => Promise<boolean>) {
  const refreshRef = useRef(refresh);
  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  useEffect(() => {
    if (!enabled || !workspaceId) return;
    const source = typeof EventSource === 'undefined' ? null : new EventSource(`/api/v1/workspaces/${workspaceId}/events`);
    const reload = () => void refreshRef.current();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') reload();
    }, 30_000);
    source?.addEventListener('operator', reload);
    source?.addEventListener('device', reload);
    source?.addEventListener('revoked', () => {
      source.close();
      reload();
    });
    return () => {
      source?.close();
      clearInterval(timer);
    };
  }, [workspaceId, enabled]);
}
