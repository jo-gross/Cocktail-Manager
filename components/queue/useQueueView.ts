import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Setting } from '@generated/prisma/client';
import { UserContext } from '@lib/context/UserContextProvider';
import type { QueueFilter, QueueGrouping, QueueSelf } from '@lib/queue/view';
import { DEFAULT_QUEUE_VIEW_PREFS, readQueueViewPrefs, writeQueueViewPrefs, type QueueViewPrefs } from '@lib/queue/viewPrefs';

const browserStorage = () => (typeof window === 'undefined' ? null : window.localStorage);

export interface QueueViewState {
  filter: QueueFilter;
  /** Effective grouping of the waiting entries. */
  grouping: QueueGrouping;
  showFastQueueCheck: boolean;
  /** Who "own" refers to. */
  self: QueueSelf | null;
  setFilter: (filter: QueueFilter) => void;
  setGrouping: (grouping: QueueGrouping) => void;
  toggleFastQueueCheck: () => void;
}

/**
 * Settings of the queue panel. A–Z/chronological grouping and the fast "done" button are account settings
 * (`UserSetting`); the filter and "group by origin" are kept per person and workspace in this browser.
 */
export function useQueueView(workspaceId: string | undefined): QueueViewState {
  const userContext = useContext(UserContext);
  const userId = userContext.user?.id;

  const [accountGrouping, setAccountGrouping] = useState<'ALPHABETIC' | 'NONE'>('NONE');
  const [showFastQueueCheck, setShowFastQueueCheck] = useState(false);
  const prefsOwner = userId && workspaceId ? `${userId}|${workspaceId}` : null;
  const [changedPrefs, setChangedPrefs] = useState<{ owner: string | null; prefs: QueueViewPrefs } | null>(null);
  const prefs = useMemo(() => {
    if (changedPrefs && changedPrefs.owner === prefsOwner) return changedPrefs.prefs;
    return userId && workspaceId ? readQueueViewPrefs(browserStorage(), userId, workspaceId) : DEFAULT_QUEUE_VIEW_PREFS;
  }, [changedPrefs, prefsOwner, userId, workspaceId]);

  // Account settings are taken over once per signed-in person, so local toggles are not reset by later refreshes.
  const syncedUserId = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!userContext.user || syncedUserId.current === userContext.user.id) return;
    syncedUserId.current = userContext.user.id;
    const settings = userContext.user.settings;
    setAccountGrouping(settings?.find((s) => s.setting == Setting.queueGrouping)?.value === 'ALPHABETIC' ? 'ALPHABETIC' : 'NONE');
    setShowFastQueueCheck(settings?.find((s) => s.setting == Setting.showFastQueueCheck)?.value == 'true');
  }, [userContext.user]);

  const updatePrefs = useCallback(
    (change: Partial<QueueViewPrefs>) => {
      const next = { ...prefs, ...change };
      if (userId && workspaceId) writeQueueViewPrefs(browserStorage(), userId, workspaceId, next);
      setChangedPrefs({ owner: prefsOwner, prefs: next });
    },
    [prefs, prefsOwner, userId, workspaceId],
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

  return {
    filter: prefs.filter,
    grouping: prefs.groupByOrigin ? 'ORIGIN' : accountGrouping,
    showFastQueueCheck,
    self: userId ? { kind: 'user', id: userId } : null,
    setFilter: useCallback((filter: QueueFilter) => updatePrefs({ filter }), [updatePrefs]),
    setGrouping,
    toggleFastQueueCheck,
  };
}
