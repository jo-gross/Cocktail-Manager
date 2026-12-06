import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { fetchQueueIfChanged, type QueueSnapshot } from '@lib/network/queue';
import type { QueueItemDto } from '@lib/schemas/queue';
import { startLiveQueue } from '@lib/queue/liveConnection';
import { UserContext } from '@lib/context/UserContextProvider';
import { ApiV1RequestError } from '@lib/network/apiV1';

const EMPTY_QUEUE: QueueItemDto[] = [];

function usePageVisible(): boolean {
  const [visible, setVisible] = useState(() => typeof document === 'undefined' || document.visibilityState !== 'hidden');
  useEffect(() => {
    const update = () => setVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  return visible;
}

/**
 * The queue of a workspace, kept current through the workspace event stream (one `EventSource` per tab) while
 * `enabled` and the tab is visible, with polling as fallback (see lib/queue/liveConnection.ts). A hidden tab closes the
 * stream and reloads at once when it becomes visible again. On a bar device the stream also carries its own changes:
 * a changed configuration or operator reloads it, a revocation ends device mode.
 */
export function useLiveQueue(workspaceId: string | undefined, enabled: boolean) {
  const { device, refreshDevice } = useContext(UserContext);
  const isDevice = device !== undefined;
  // Through a ref: a new callback identity must not reconnect the stream.
  const refreshDeviceRef = useRef(refreshDevice);
  useEffect(() => {
    refreshDeviceRef.current = refreshDevice;
  }, [refreshDevice]);
  // Tagged with the workspace, so switching workspaces never shows the previous queue.
  const [queue, setQueue] = useState<{ workspaceId: string | undefined; items: QueueItemDto[] }>({ workspaceId, items: [] });
  const etagRef = useRef<{ workspaceId: string | undefined; etag: string | null }>({ workspaceId, etag: null });
  const currentEtag = useCallback(() => (etagRef.current.workspaceId === workspaceId ? etagRef.current.etag : null), [workspaceId]);
  // Bumped by every applied snapshot, so a slower poll never overwrites a newer stream event.
  const versionRef = useRef(0);
  const visible = usePageVisible();

  const apply = useCallback(
    (snapshot: QueueSnapshot) => {
      versionRef.current++;
      if (snapshot.etag && snapshot.etag === currentEtag()) return;
      etagRef.current = { workspaceId, etag: snapshot.etag };
      setQueue({ workspaceId, items: snapshot.items });
    },
    [workspaceId, currentEtag],
  );

  const refresh = useCallback(async () => {
    if (!workspaceId) return;
    const version = versionRef.current;
    try {
      const snapshot = await fetchQueueIfChanged(workspaceId, currentEtag());
      if (snapshot && versionRef.current === version) apply(snapshot);
    } catch (error) {
      if (isDevice && error instanceof ApiV1RequestError && [401, 402, 403].includes(error.status)) {
        if (versionRef.current !== version) return;
        apply({ items: EMPTY_QUEUE, etag: null });
        void refreshDeviceRef.current();
        return;
      }
      // The next event or poll retries; no alert every few seconds while offline or signed out.
      console.debug('Queue refresh failed', error);
    }
  }, [workspaceId, apply, currentEtag, isDevice]);

  useEffect(() => {
    if (!workspaceId || !enabled || !visible) return;
    const recheckDevice = () => void refreshDeviceRef.current();
    const deviceEvents = isDevice ? { onRevoked: recheckDevice, onDeviceChanged: recheckDevice, onOperatorChanged: recheckDevice } : {};
    return startLiveQueue({ url: `/api/v1/workspaces/${workspaceId}/events`, refresh, apply, ...deviceEvents });
  }, [workspaceId, enabled, visible, refresh, apply, isDevice]);

  return { items: queue.workspaceId === workspaceId ? queue.items : EMPTY_QUEUE, refresh };
}
