import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Setting } from '@generated/prisma/client';
import { UserContext } from '@lib/context/UserContextProvider';
import type { QueueFilter, QueueGrouping, QueueSelf } from '@lib/queue/view';
import { DEFAULT_QUEUE_VIEW_PREFS, readQueueViewPrefs, writeQueueViewPrefs, type QueueViewPrefs } from '@lib/queue/viewPrefs';
import { deviceQueueFilter, deviceQueueSelf } from '@lib/devices/clientMode';

const browserStorage = () => (typeof window === 'undefined' ? null : window.localStorage);

export interface QueueViewState {
  filter: QueueFilter;
  /** Effective grouping of the waiting entries. */
  grouping: QueueGrouping;
  showFastQueueCheck: boolean;
  /** Who "own" refers to. */
  self: QueueSelf | null;
  /** Stations "Meine Station" refers to (the person's choice or the device's stations); empty hides the filter. */
  stationIds: readonly string[];
  setFilter: (filter: QueueFilter) => void;
  setGrouping: (grouping: QueueGrouping) => void;
  toggleFastQueueCheck: () => void;
}

/**
 * Settings of the queue panel. A–Z/chronological grouping and the fast "done" button are view settings (a person's
 * `UserSetting`, a device's in this browser); the filter and "group by origin" are kept per person and workspace in
 * this browser. A paired device starts with the filter of its configuration and returns to it when that changes.
 */
export function useQueueView(workspaceId: string | undefined, stationIds: readonly string[] = []): QueueViewState {
  const userContext = useContext(UserContext);
  const userId = userContext.user?.id;
  const device = userContext.device;
  const ownerKey = device ? `device:${device.device.id}` : userId;

  const [accountGrouping, setAccountGrouping] = useState<'ALPHABETIC' | 'NONE'>('NONE');
  const [showFastQueueCheck, setShowFastQueueCheck] = useState(false);
  const prefsOwner = ownerKey && workspaceId ? `${ownerKey}|${workspaceId}` : null;
  const [changedPrefs, setChangedPrefs] = useState<{ owner: string | null; prefs: QueueViewPrefs } | null>(null);
  const deviceDefaultFilter = device ? deviceQueueFilter(device) : null;
  const prefs = useMemo(() => {
    if (changedPrefs && changedPrefs.owner === prefsOwner) return changedPrefs.prefs;
    // A device starts with its configured filter; its changes last for this page (kiosk: the default returns).
    if (deviceDefaultFilter) return { ...DEFAULT_QUEUE_VIEW_PREFS, filter: deviceDefaultFilter };
    return userId && workspaceId ? readQueueViewPrefs(browserStorage(), userId, workspaceId) : DEFAULT_QUEUE_VIEW_PREFS;
  }, [changedPrefs, prefsOwner, userId, workspaceId, deviceDefaultFilter]);

  // A changed device configuration brings its filter back.
  const appliedDeviceFilter = useRef(deviceDefaultFilter);
  useEffect(() => {
    if (appliedDeviceFilter.current === deviceDefaultFilter) return;
    appliedDeviceFilter.current = deviceDefaultFilter;
    setChangedPrefs(null);
  }, [deviceDefaultFilter]);

  // View settings are taken over once per person or device, so local toggles are not reset by later refreshes.
  const syncedOwner = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!ownerKey || syncedOwner.current === ownerKey) return;
    syncedOwner.current = ownerKey;
    const settings = userContext.viewSettings;
    setAccountGrouping(settings.find((s) => s.setting == Setting.queueGrouping)?.value === 'ALPHABETIC' ? 'ALPHABETIC' : 'NONE');
    setShowFastQueueCheck(settings.find((s) => s.setting == Setting.showFastQueueCheck)?.value == 'true');
  }, [ownerKey, userContext.viewSettings]);

  const updatePrefs = useCallback(
    (change: Partial<QueueViewPrefs>) => {
      const next = { ...prefs, ...change };
      if (userId && workspaceId && !device) writeQueueViewPrefs(browserStorage(), userId, workspaceId, next);
      setChangedPrefs({ owner: prefsOwner, prefs: next });
    },
    [prefs, prefsOwner, userId, workspaceId, device],
  );

  const setGrouping = useCallback(
    (grouping: QueueGrouping) => {
      if (grouping === 'ORIGIN') {
        updatePrefs({ groupByOrigin: true });
        return;
      }
      updatePrefs({ groupByOrigin: false });
      setAccountGrouping(grouping);
      userContext.updateUserSetting(Setting.queueGrouping, grouping);
    },
    [updatePrefs, userContext],
  );

  const toggleFastQueueCheck = useCallback(() => {
    setShowFastQueueCheck((previous) => {
      userContext.updateUserSetting(Setting.showFastQueueCheck, previous ? 'false' : 'true');
      return !previous;
    });
  }, [userContext]);

  const self = useMemo<QueueSelf | null>(() => (device ? deviceQueueSelf(device) : userId ? { kind: 'user', id: userId } : null), [device, userId]);

  return {
    // "Meine Station" needs stations; a stored choice without them shows everything.
    filter: prefs.filter === 'STATION' && stationIds.length === 0 ? 'ALL' : prefs.filter,
    grouping: prefs.groupByOrigin ? 'ORIGIN' : accountGrouping,
    showFastQueueCheck,
    self,
    stationIds,
    setFilter: useCallback((filter: QueueFilter) => updatePrefs({ filter }), [updatePrefs]),
    setGrouping,
    toggleFastQueueCheck,
  };
}
