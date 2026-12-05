import { useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import { UserContext } from '@lib/context/UserContextProvider';
import type { QueueTargetsDto } from '@lib/schemas/queue';
import { hasQueueTargets, NO_QUEUE_TARGET, queueAddTargetFields, resolveQueueTarget, type QueueTarget, type QueueTargetFields } from '@lib/queue/target';
import {
  loadQueueTargets,
  QUEUE_TARGETS_MAX_AGE_MS,
  queueTargetsSnapshot,
  rememberedQueueTarget,
  rememberQueueTarget,
  subscribeQueueTargets,
} from '@lib/queue/targetStore';

export interface QueueTargetState {
  /** Stations and active bar devices of the bar; null while unknown. */
  targets: QueueTargetsDto | null;
  /** The chosen target: the remembered choice while it exists, else the default (the own station, else none). */
  target: QueueTarget;
  setTarget: (target: QueueTarget) => void;
  /** Target fields of `POST queue/add` (empty in bars without stations and active devices). */
  fields: QueueTargetFields;
  /** Target fields of the default (the own station, else none), ignoring a remembered choice. */
  defaultFields: QueueTargetFields;
  /** This bar device (marked in the "Für" select); null for persons. */
  ownDeviceId: string | null;
}

/**
 * Where new queue entries of this browser go ("Für", lib/queue/target.ts). The own station is the first station of a
 * device, or of a person's choice in the bar view (`queueStationId`). `reloadOnMount` loads the targets again when the
 * component appears (the select), so new devices and stations show up; quick add buttons use what is loaded.
 */
export function useQueueTarget(workspaceId: string | undefined, options: { enabled?: boolean; reloadOnMount?: boolean } = {}): QueueTargetState {
  const { enabled = true, reloadOnMount = false } = options;
  const { device, queueStationId } = useContext(UserContext);
  const ownStationId = device ? (device.device.stationIds[0] ?? null) : queueStationId;

  const targets = useSyncExternalStore(
    subscribeQueueTargets,
    () => (workspaceId ? queueTargetsSnapshot(workspaceId) : null),
    () => null,
  );
  const remembered = useSyncExternalStore(
    subscribeQueueTargets,
    () => (workspaceId ? rememberedQueueTarget(workspaceId) : null),
    () => null,
  );

  useEffect(() => {
    if (!workspaceId || !enabled) return;
    void loadQueueTargets(workspaceId, reloadOnMount ? 0 : QUEUE_TARGETS_MAX_AGE_MS);
  }, [workspaceId, enabled, reloadOnMount]);

  const target = useMemo(
    () => (hasQueueTargets(targets) ? resolveQueueTarget(remembered, ownStationId, targets) : NO_QUEUE_TARGET),
    [targets, remembered, ownStationId],
  );
  const fields = useMemo(
    () => queueAddTargetFields({ targets, remembered, ownStationId, isDevice: device !== undefined }),
    [targets, remembered, ownStationId, device],
  );
  const defaultFields = useMemo(
    () => queueAddTargetFields({ targets, remembered: null, ownStationId, isDevice: device !== undefined }),
    [targets, ownStationId, device],
  );
  const setTarget = useCallback(
    (next: QueueTarget) => {
      if (workspaceId) rememberQueueTarget(workspaceId, next);
    },
    [workspaceId],
  );

  return { targets, target, setTarget, fields, defaultFields, ownDeviceId: device?.device.id ?? null };
}
