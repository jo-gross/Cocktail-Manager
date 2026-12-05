import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { authClient } from '@lib/auth-client';
import { Role, User, UserSetting } from '@generated/prisma/client';
import { PageCenter } from '../PageCenter';
import { Loading } from '../../Loading';
import { Button } from '@components/ui';
import { UserContext } from '@lib/context/UserContextProvider';
import { alertService } from '@lib/alertService';
import { useRouter } from 'next/router';
import type { WorkspaceDto } from '@lib/schemas/workspace';
import type { TranslationsDto } from '@lib/schemas/translations';
import type { DeviceSessionDto } from '@lib/schemas/devices';
import { getTranslations, getWorkspace } from '@lib/network/workspaces';
import { upsertUserSettingRequest } from '@lib/network/userSettings';
import { ApiV1RequestError, alertApiV1Error } from '@lib/network/apiV1';
import { fetchDeviceSession, lockOperator, signInOperator, unpairThisDevice } from '@lib/network/devices';
import { getActiveLocale, i18n } from '@lib/i18n/client';
import { normalizeLocale, type AppLocale } from '@lib/i18n/locales';
import { resolveLabelOrNull } from '@lib/i18n/labelFallback';
import { getWorkspaceContentLocales, type ContentLocales } from '@lib/workspace/workspaceLocaleSettings';
import { CONTENT_LOCALES_CHANGED_EVENT } from '@components/settings/useContentLocales';
import type { UserSettingUpdateInput } from '@lib/schemas/userSettings';
import { clearOfflineData, clearOperatorCache } from '@lib/offline/invalidation';
import { classifyRequestError } from '@lib/network/requestErrors';
import { waitForPageToStay } from '@lib/pageLifecycle';
import { onOperatorEnded, onUnauthorized } from '@lib/devices/accessEvents';
import { readDeviceHint, readPausedDeviceId, subscribeDeviceHint, writeDeviceHint, writePausedDeviceId } from '@lib/devices/deviceHint';
import { announceOperatorChange, onOperatorChangeElsewhere } from '@lib/devices/operatorSignal';
import {
  devicePrincipalOf,
  deviceWorkspaceDto,
  readDeviceSettings,
  roleAllows,
  writeDeviceSetting,
  type ClientPrincipal,
  type ViewSetting,
} from '@lib/devices/clientMode';

interface AlertBoundaryProps {
  children: React.ReactNode;
}

/** `unknown`: `GET /api/device` has not answered yet; `none`: not paired. */
type DeviceState = 'unknown' | 'none' | 'device';

const browserStorage = () => (typeof window === 'undefined' ? null : window.localStorage);

/** A 401 re-checks the device at most this often. */
const DEVICE_RECHECK_THROTTLE_MS = 5_000;

export function AuthBoundary(props: AlertBoundaryProps) {
  const { t } = useTranslation(['auth', 'common', 'errors', 'devices']);
  // Use BetterAuth's useSession hook
  const { data: session, isPending: sessionLoading } = authClient.useSession();
  const [user, setUser] = useState<(User & { settings: UserSetting[] }) | undefined>();
  const [userLoading, setUserLoading] = useState<boolean>(false);

  // Device mode (docs/DEVICES.md): only while no person is signed in; the person always wins.
  const [deviceState, setDeviceState] = useState<DeviceState>('unknown');
  const [device, setDevice] = useState<DeviceSessionDto | undefined>();
  const [deviceSettings, setDeviceSettings] = useState<ViewSetting[]>([]);
  const deviceRef = useRef<DeviceSessionDto | undefined>(undefined);
  /** `GET /api/device` was asked for the current absence of a session. */
  const deviceCheckRequested = useRef(false);
  /** The running `GET /api/device`: a refused workspace request waits for it instead of asking again. */
  const deviceCheck = useRef<Promise<boolean> | null>(null);
  /** Device mode ended and the start page is loading: the bar of the device is not loaded (for nobody) meanwhile. */
  const leavingDeviceMode = useRef(false);
  /**
   * The same for rendering: the page of the device stays covered until the start page is there. Rendered without the
   * device, it would load its bar as nobody and fail with error alerts.
   */
  const [leavingDevice, setLeavingDevice] = useState(false);
  /** This browser unpairs itself: its own stream reports the revocation as well, which must read as the unpairing. */
  const unpairing = useRef(false);
  /** The device answer the workspace copy was made from. */
  const appliedDevice = useRef<DeviceSessionDto | undefined>(undefined);
  const lastDeviceCheck = useRef(0);
  /**
   * Sign-ins and locks of an operator applied in this tab. A `GET /api/device` asked before one of them may answer from
   * before its cookie (the `operator` event of a sign-in can arrive before the sign-in's own answer), so it is asked again
   * instead of applied.
   */
  const operatorChanges = useRef(0);
  /** This tab left device mode: the start page confirms it once it is there. */
  const announceLeft = useRef(false);
  /** A paused device was put aside (bar data dropped) for the current pause. */
  const pauseApplied = useRef(false);
  const pauseNavigation = useRef(false);
  const [queueStationId, setQueueStationId] = useState<string | null>(null);

  const [workspace, setWorkspace] = useState<WorkspaceDto | undefined>();
  const [translations, setTranslations] = useState<TranslationsDto>({});
  // Workspace content languages drive the label fallback; `null` without workspace (legacy chain UI locale → de).
  const [contentLocales, setContentLocales] = useState<ContentLocales | null>(null);
  const [uiLocale, setUiLocale] = useState<AppLocale>(() => getActiveLocale());
  const [workspaceLoading, setWorkspaceLoading] = useState<boolean>(false);

  const router = useRouter();

  const sessionUserId = (session?.user as { id?: string } | undefined)?.id;
  const noSession = !sessionLoading && !sessionUserId;
  // "Gerätemodus verlassen" pauses the device in this browser (every tab follows the marker): it stays paired, but
  // nothing of device mode runs (no bar, no stream) until the start page continues it.
  const pausedDeviceId = useSyncExternalStore(subscribeDeviceHint, readPausedDeviceId, () => null);
  const deviceActive = noSession && deviceState === 'device' && device !== undefined;
  const devicePaused = deviceActive && pausedDeviceId !== null && pausedDeviceId === device?.device.id;
  const deviceMode = deviceActive && !devicePaused;
  // Only a browser believed to be a device (lib/devices/deviceHint.ts) waits for the session, and without one for the
  // device, before it loads a workspace. Every other browser loads at once, exactly as before bar devices existed.
  const deviceHint = useSyncExternalStore(subscribeDeviceHint, readDeviceHint, () => false);
  const devicePending = deviceHint && (sessionLoading || (noSession && deviceState === 'unknown'));

  const cancelLogin = useCallback(async () => {
    await authClient.signOut();
    setUserLoading(false);
  }, []);

  const fetchUser = useCallback(() => {
    fetch(`/api/users`)
      .then(async (response) => {
        const body = await response.json();
        if (response.ok) {
          setUser(body.data);
        } else {
          console.error('AuthBoundary -> fetchUser', response);
          alertService.error(body.error?.message ?? body.message ?? t('auth:error.loadUser'), response.status, response.statusText);
          await authClient.signOut();
        }
      })
      .catch(async (error) => {
        console.error('AuthBoundary -> fetchUser', error);
        // A reload/redirect during login cancels the request: no reason to end the fresh session
        const kind = classifyRequestError(error);
        if ((kind === 'aborted' || kind === 'network') && !(await waitForPageToStay())) return;
        alertService.error(t('auth:error.loadUser'));
        await authClient.signOut();
      })
      .finally(async () => {
        setUserLoading(false);
      });
  }, [t]);

  useEffect(() => {
    const sessionUser = session?.user as { id?: string } | undefined;
    if (sessionUser?.id != undefined && sessionUser?.id != user?.id && !userLoading && !sessionLoading) {
      setUserLoading(true);
      fetchUser();
    }
    // Clear user state when session is gone (after signOut)
    if (!sessionUser?.id && !sessionLoading && user) {
      setUser(undefined);
      setWorkspace(undefined);
      setTranslations({});
      setContentLocales(null);
      // Shared devices: no workspace data may outlive the session
      clearOfflineData().catch(console.error);
    }
  }, [fetchUser, session?.user, user, userLoading, sessionLoading]);

  /** Applies the answer of `GET /api/device`; a device that is gone ends device mode (cache cleared, back to the start page). */
  const applyDeviceSession = useCallback(
    (next: DeviceSessionDto | null) => {
      const previous = deviceRef.current;
      const pausedId = readPausedDeviceId();
      deviceRef.current = next ?? undefined;
      // An operator session ended (lock, timeout, switch, another tab): nothing read for it stays offline.
      if (next?.device.access === 'locked' && previous?.device.access !== 'locked') void clearOfflineData();
      else if (previous?.operator && previous.operator.profileId !== next?.operator?.profileId) void clearOperatorCache(previous.workspace.id);
      setDevice(next ?? undefined);
      setDeviceState(next ? 'device' : 'none');
      writeDeviceHint(next !== null);
      // The pause belongs to one device: one that is gone (revoked, expired) or replaced by a new pairing is not paused.
      if (pausedId !== null && pausedId !== next?.device.id) writePausedDeviceId(null);
      if (next) {
        setDeviceSettings(readDeviceSettings(browserStorage(), next.device.id, next.device.access));
        // Device mode starts: a page that loaded as nobody first (its hint was missing) must not report the refusals.
        if (!previous) alertService.discardPendingErrors();
        return;
      }
      setDeviceSettings([]);
      // A paused device showed nothing of its bar: it disappears quietly (the start page drops its "continue" card).
      if (previous && previous.device.id !== pausedId) {
        // Revoked, expired or unpaired: no bar data may stay on the tablet.
        setWorkspace(undefined);
        setTranslations({});
        setContentLocales(null);
        clearOfflineData().catch(console.error);
        leavingDeviceMode.current = true;
        setLeavingDevice(true);
        // After the navigation: a route change clears the alerts.
        void router
          .replace('/')
          .catch(() => false)
          .then(() => {
            leavingDeviceMode.current = false;
            setLeavingDevice(false);
            if (unpairing.current) alertService.success(t('devices:mode.unpaired'));
            else alertService.warn(t('devices:mode.revoked'));
            unpairing.current = false;
          });
      }
    },
    [router, t],
  );

  /** Asks `GET /api/device` and applies the answer; resolves whether this browser is an active device. */
  const refreshDevice = useCallback(async (): Promise<boolean> => {
    lastDeviceCheck.current = Date.now();
    deviceCheckRequested.current = true;
    const check = (async () => {
      try {
        let asked: number;
        let next: DeviceSessionDto | null;
        do {
          asked = operatorChanges.current;
          next = await fetchDeviceSession();
        } while (asked !== operatorChanges.current);
        applyDeviceSession(next);
        return next !== null;
      } catch (error) {
        // Offline or a server error: a known device keeps working (offline bar view); otherwise nobody is signed in.
        console.debug('AuthBoundary -> fetchDeviceSession', error);
        if (!deviceRef.current) setDeviceState('none');
        return deviceRef.current !== undefined;
      }
    })();
    deviceCheck.current = check;
    try {
      return await check;
    } finally {
      if (deviceCheck.current === check) deviceCheck.current = null;
    }
  }, [applyDeviceSession]);

  /** Signs a profile in on this device; refusals (`PIN_INVALID`, locks) are thrown for the PIN pad. */
  const signInDeviceOperator = useCallback(
    async (profileId: string, pin: string, managerOnly?: boolean) => {
      applyDeviceSession(await signInOperator(profileId, pin, managerOnly));
      operatorChanges.current += 1;
      announceOperatorChange();
    },
    [applyDeviceSession],
  );

  /** Locks: the operator of this device signs out (every tab follows). */
  const lockDeviceOperator = useCallback(async () => {
    try {
      applyDeviceSession(await lockOperator());
      operatorChanges.current += 1;
      // The lock's own answer is no read: asked once more, the stored device session is the current one without operator.
      void refreshDevice();
    } catch (error) {
      // Offline: the server ends the session by itself; the device shows the picker after its next check.
      console.debug('AuthBoundary -> lockOperator', error);
      await refreshDevice();
    }
    announceOperatorChange();
  }, [applyDeviceSession, refreshDevice]);

  const unpairDevice = useCallback(async () => {
    // Before the request: the device's own stream reports the revocation as soon as it happens.
    unpairing.current = true;
    try {
      await unpairThisDevice();
      await refreshDevice();
    } finally {
      // Device mode ended (the flag is read after the navigation) or the device is still there (offline, failed).
      if (deviceRef.current) unpairing.current = false;
    }
  }, [refreshDevice]);

  /**
   * "Gerätemodus verlassen": the operator signs out first (like "Sperren", so nobody continues as that person), then the
   * device is paused in this browser and the start page shows. It stays paired: the cookie stays, nothing is revoked.
   * Throws when the operator could not be signed out (offline) or the pause could not be stored; device mode goes on then.
   */
  const leaveDeviceMode = useCallback(async () => {
    const current = deviceRef.current;
    if (!current) return;
    const next = current.operator ? await lockOperator() : current;
    if (next) {
      // Before the lock is applied: the page goes straight to its cover, the profile picker never opens.
      writePausedDeviceId(next.device.id);
      if (readPausedDeviceId() !== next.device.id) {
        if (current.operator) applyDeviceSession(next);
        throw new Error('The pause of the device could not be stored');
      }
      announceLeft.current = true;
    }
    if (current.operator) {
      // Without a device (revoked meanwhile) device mode ends as a revocation.
      applyDeviceSession(next);
      operatorChanges.current += 1;
      announceOperatorChange();
    }
  }, [applyDeviceSession]);

  /**
   * Continues the paused device: asks `GET /api/device` first. Resolves `false` when the device is gone (revoked,
   * expired; the pause is cleared with it). The page leads to the bar view by itself on the start page (DeviceBoundary).
   */
  const resumeDevice = useCallback(async (): Promise<boolean> => {
    if (!(await refreshDevice()) || !deviceRef.current) return false;
    if (deviceRef.current.operator) {
      // An operator from before leaving (its lock did not reach the server): nobody continues as that person.
      applyDeviceSession(await lockOperator());
      operatorChanges.current += 1;
      announceOperatorChange();
      if (!deviceRef.current) return false;
    }
    writePausedDeviceId(null);
    return true;
  }, [applyDeviceSession, refreshDevice]);

  // Paused (in this tab or another one): the bar's data goes, and workspace pages leave for the start page. They stay
  // covered meanwhile (`devicePending`), so a paused device never loads its bar.
  useEffect(() => {
    if (!devicePaused) {
      pauseApplied.current = false;
      return;
    }
    if (pauseApplied.current) return;
    pauseApplied.current = true;
    appliedDevice.current = undefined;
    setWorkspace(undefined);
    setTranslations({});
    setContentLocales(null);
    clearOfflineData().catch(console.error);
  }, [devicePaused]);

  useEffect(() => {
    if (!devicePaused) return;
    const confirm = () => {
      if (announceLeft.current) alertService.success(t('devices:mode.left'));
      announceLeft.current = false;
    };
    if (!router.pathname.startsWith('/workspaces')) return confirm();
    if (pauseNavigation.current) return;
    pauseNavigation.current = true;
    // After the navigation: a route change clears the alerts.
    void router
      .replace('/')
      .catch(() => false)
      .then(() => {
        pauseNavigation.current = false;
        confirm();
      });
  }, [devicePaused, router, t]);

  // Without a personal session the browser may be a paired device. A person signing in on a paired tablet puts the
  // device aside (device mode needs the absence of a session); after the sign-out it is asked again.
  useEffect(() => {
    if (sessionUserId) {
      deviceCheckRequested.current = false;
      return;
    }
    if (!noSession || deviceCheckRequested.current) return;
    void refreshDevice();
  }, [noSession, sessionUserId, refreshDevice]);

  // A refused request in device mode: the device may have been revoked.
  useEffect(() => {
    if (!deviceMode) return;
    return onUnauthorized(() => {
      if (Date.now() - lastDeviceCheck.current < DEVICE_RECHECK_THROTTLE_MS) return;
      void refreshDevice();
    });
  }, [deviceMode, refreshDevice]);

  // The operator ended (an answer said so) or another tab of this device changed it: reload the device.
  useEffect(() => {
    if (!deviceMode) return;
    const recheck = () => {
      if (!deviceCheck.current) void refreshDevice();
    };
    const stopEnded = onOperatorEnded(recheck);
    const stopElsewhere = onOperatorChangeElsewhere(recheck);
    return () => {
      stopEnded();
      stopElsewhere();
    };
  }, [deviceMode, refreshDevice]);

  useEffect(() => {
    const onLanguageChanged = (lng: string) => {
      setUiLocale(normalizeLocale(lng));
    };
    i18n.on('languageChanged', onLanguageChanged);
    setUiLocale(getActiveLocale());
    return () => {
      i18n.off('languageChanged', onLanguageChanged);
    };
  }, []);

  const fetchWorkspace = useCallback(
    async (force = false) => {
      const workspaceId = router.query.workspaceId;
      if (!workspaceId) return;
      // A browser believed to be a device waits until the session (and without one the device) is known.
      if (devicePending) return;
      // A device that just ended leaves for the start page; loading its bar now would fail and navigate a second time.
      if (leavingDeviceMode.current) return;
      // A paused device loads no bar: it leaves for the start page (its requests would still pass as the device).
      if (devicePaused) return;

      if (deviceMode && device) {
        // A device reads its own bar from `GET /api/device` (never the members); a foreign bar is refused by DeviceBoundary.
        const previous = appliedDevice.current;
        const otherWorkspace = workspace?.id !== device.workspace.id;
        if (!force && !otherWorkspace && previous === device) return;
        // A new device answer (`event: device`) may carry changed settings.
        appliedDevice.current = device;
        if (device.device.access === 'locked') {
          if (previous?.device.access !== 'locked') {
            setWorkspace(undefined);
            setContentLocales(null);
            setTranslations({});
          }
          return;
        }
        setWorkspace(deviceWorkspaceDto(device));
        setContentLocales(getWorkspaceContentLocales(device.workspace.settings));
        if (!force && !otherWorkspace && previous?.device.access !== 'locked') return;
        try {
          const translationsData = await getTranslations(device.workspace.id);
          if (deviceRef.current?.workspace.id === device.workspace.id && deviceRef.current.device.access !== 'locked') {
            setTranslations(translationsData ?? {});
          }
        } catch (error) {
          if (deviceRef.current?.device.access !== 'locked') console.error('AuthBoundary -> fetchTranslations (device)', error);
        }
        return;
      }

      if (!force && workspaceId == workspace?.id) return;

      const wsId = Array.isArray(workspaceId) ? workspaceId[0] : workspaceId;
      setWorkspaceLoading(true);

      try {
        const workspaceData = await getWorkspace(wsId);
        setWorkspace(workspaceData);
        // The workspace DTO carries the settings map (same data as GET /workspaces/{id}/settings).
        setContentLocales(getWorkspaceContentLocales(workspaceData.settings ?? {}));
      } catch (error) {
        console.error('AuthBoundary -> fetchWorkspace', error);
        // Not signed in as a person (401): this may be a bar device without its loading hint (e.g. cleared storage).
        // Ask the device before leaving; device mode then loads its bar.
        if (error instanceof ApiV1RequestError && error.status === 401 && (await (deviceCheck.current ?? refreshDevice()))) {
          setWorkspaceLoading(false);
          return;
        }
        await router.replace('/');
        alertApiV1Error(error, t('auth:error.loadWorkspace'));
        setWorkspaceLoading(false);
        return;
      }

      try {
        const translationsData = await getTranslations(wsId);
        setTranslations(translationsData ?? {});
      } catch (error) {
        // Keep existing catalog if the translation refetch fails (e.g. after a successful local patch).
        console.error('AuthBoundary -> fetchTranslations', error);
      } finally {
        setWorkspaceLoading(false);
      }
    },
    [router, workspace?.id, t, devicePending, devicePaused, deviceMode, device, refreshDevice],
  );

  useEffect(() => {
    void fetchWorkspace();
  }, [fetchWorkspace]);

  useEffect(() => {
    const onContentLocalesChanged = (event: Event) => setContentLocales((event as CustomEvent<ContentLocales>).detail);
    window.addEventListener(CONTENT_LOCALES_CHANGED_EVENT, onContentLocalesChanged);
    return () => window.removeEventListener(CONTENT_LOCALES_CHANGED_EVENT, onContentLocalesChanged);
  }, []);

  const refreshWorkspace = useCallback(async () => {
    await fetchWorkspace(true);
  }, [fetchWorkspace]);

  const patchTranslations = useCallback((key: string, labels: Record<string, string>) => {
    setTranslations((previous) => {
      const next: TranslationsDto = { ...previous };
      for (const [locale, value] of Object.entries(labels)) {
        next[locale] = { ...(next[locale] ?? {}), [key]: value };
      }
      return next;
    });
  }, []);

  const getTranslationOrNull = useCallback(
    (key: string, language?: AppLocale) => {
      return resolveLabelOrNull(translations, key, language ?? uiLocale, contentLocales);
    },
    [translations, uiLocale, contentLocales],
  );

  const getTranslation = useCallback(
    (key: string, language?: AppLocale) => {
      return getTranslationOrNull(key, language) ?? key;
    },
    [getTranslationOrNull],
  );

  const principal: ClientPrincipal | null | undefined = useMemo(() => {
    if (sessionLoading) return undefined;
    if (sessionUserId) return user ? { kind: 'user', userId: user.id } : undefined;
    if (deviceMode && device) return devicePrincipalOf(device);
    return deviceState === 'none' || devicePaused ? null : undefined;
  }, [sessionLoading, sessionUserId, user, deviceMode, devicePaused, device, deviceState]);

  const viewSettings = useMemo<ViewSetting[]>(() => (deviceMode ? deviceSettings : (user?.settings ?? [])), [deviceMode, deviceSettings, user?.settings]);

  return (
    <>
      <UserContext.Provider
        value={{
          user: user,
          principal,
          device: deviceMode ? device : undefined,
          pausedDevice: devicePaused ? device : undefined,
          // Leaving device mode, or paused: workspace pages keep waiting (DeviceBoundary covers them) until the start
          // page shows.
          devicePending: devicePending || leavingDevice || devicePaused,
          refreshDevice,
          unpairDevice,
          leaveDeviceMode,
          resumeDevice,
          signInOperator: signInDeviceOperator,
          lockOperator: lockDeviceOperator,
          viewSettings,
          queueStationId,
          setQueueStationId,
          workspace: workspace,
          translations: translations,
          contentLocales,
          uiLocale,
          refreshWorkspace: refreshWorkspace,
          refreshUser: fetchUser,
          workspaceRefreshing: workspaceLoading,
          patchTranslations,

          isUserPermitted: (role: Role) => {
            // A device: the role of its operator (never above MANAGER); without an operator none.
            if (deviceMode && device) return roleAllows(device.operator?.role, role);
            return roleAllows(workspace?.members.find((m) => m.userId == user?.id)?.role, role);
          },
          updateUserSetting: (setting: string, value: string | null) => {
            if (deviceMode && device) {
              // A device keeps its view settings in this browser; it has no account to store them in.
              writeDeviceSetting(browserStorage(), device.device.id, setting, value);
              setDeviceSettings(readDeviceSettings(browserStorage(), device.device.id, device.device.access));
              return;
            }
            void (async () => {
              try {
                await upsertUserSettingRequest({ setting: setting as UserSettingUpdateInput['setting'], value });
                fetchUser();
              } catch (error) {
                console.error('AuthBoundary -> updateUserSetting', error);
                alertApiV1Error(error, t('auth:error.updateUserSettings'));
              }
            })();
          },
          getTranslation: getTranslation,
          getTranslationOrNull: getTranslationOrNull,
        }}
      >
        {userLoading ? (
          <PageCenter>
            <div className={'flex flex-col items-center justify-center gap-4'}>
              <Loading name={t('auth:loadingUser')} />
              <Button variant="outline" size="xs" className="border-error text-error hover:bg-error/10" onClick={cancelLogin}>
                {t('common:cancel')}
              </Button>
            </div>
          </PageCenter>
        ) : (
          <>{props.children}</>
        )}
      </UserContext.Provider>
    </>
  );
}
