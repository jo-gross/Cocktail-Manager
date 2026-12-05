import React, { useCallback, useContext, useEffect, useState } from 'react';
import Image from 'next/image';
import { useTranslation } from 'react-i18next';
import { FaGlassMartiniAlt, FaLock, FaSearch, FaTabletAlt, FaTimes } from 'react-icons/fa';
import { UserContext } from '@lib/context/UserContextProvider';
import { alertApiV1Error, ApiV1RequestError } from '@lib/network/apiV1';
import { fetchDeviceProfiles } from '@lib/network/devices';
import type { DeviceProfileDto, DeviceProfilesDto, DeviceSessionDto } from '@lib/schemas/devices';
import { Alert, Button, Input, Loading } from '@components/ui';
import { WorkspaceLogo } from '@components/workspaces/WorkspaceLogo';
import { tintedSurface } from '@lib/stations/palette';
import { formatCountdown, useTicker } from './countdown';
import { PinPad } from './PinPad';
import { MANAGER_MIN_PIN_LENGTH } from '@lib/profiles/pin';

interface ProfilePickerProps {
  session: DeviceSessionDto;
  onClose: () => void;
  /**
   * "Anonym weiter" is about to end the signed-in operator (`true`), or could not (`false`). The device shell opens the
   * picker whenever an operator ends; this end was asked for here and closes it instead.
   */
  onLeavingAnonymously?: (leaving: boolean) => void;
}

/** Name as the profile search compares it: case and accents ignored ("Müller" matches "muller"). */
function searchKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase()
    .trim();
}

/** A lock as the picker counts it down: until when, in this browser's clock. */
type Lock = { until: number; scope: 'profile' | 'device' };

const lockFrom = (seconds: number | null, scope: Lock['scope'], now: number): Lock | null => (seconds === null ? null : { until: now + seconds * 1000, scope });

function retryAfterSeconds(error: ApiV1RequestError): number {
  const value = (error.issues as { retryAfterSeconds?: unknown } | undefined)?.retryAfterSeconds;
  return typeof value === 'number' ? value : 60;
}

function isHardLock(error: ApiV1RequestError): boolean {
  return (error.issues as { hardLocked?: unknown } | undefined)?.hardLocked === true;
}

function requiredLength(error: ApiV1RequestError): number {
  const value = (error.issues as { minPinLength?: unknown } | undefined)?.minPinLength;
  return typeof value === 'number' ? value : MANAGER_MIN_PIN_LENGTH;
}

/**
 * Profile picker of a bar device (full screen, large touch targets): the profiles of the bar shown on this device as
 * tiles, then the PIN pad. Shows the PIN locks of profiles and of the device with a countdown (a profile locked until a
 * manager unlocks it without one), and a profile that needs a new PIN first. Without a required
 * operator the device can go on anonymously (read-only with `requireOperator`); a locked device requires PIN sign-in.
 */
export function ProfilePicker({ session, onClose, onLeavingAnonymously }: ProfilePickerProps) {
  const { t } = useTranslation(['devices', 'common']);
  const userContext = useContext(UserContext);
  const [list, setList] = useState<DeviceProfilesDto | null>(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<DeviceProfileDto | null>(null);
  const [query, setQuery] = useState('');
  const [unpairing, setUnpairing] = useState(false);
  const [managerRequired, setManagerRequired] = useState(false);
  const [wrong, setWrong] = useState(false);
  const [busy, setBusy] = useState(false);
  const [profileLocks, setProfileLocks] = useState<Record<string, Lock>>({});
  const [deviceLock, setDeviceLock] = useState<Lock | null>(null);
  /** Profiles locked until a manager unlocks them. */
  const [hardLocks, setHardLocks] = useState<Record<string, true>>({});
  /** Profiles that need a new PIN of this many digits first (MANAGER members with a shorter one). */
  const [pinUpdates, setPinUpdates] = useState<Record<string, number>>({});
  const now = useTicker(deviceLock !== null || Object.keys(profileLocks).length > 0);

  const load = useCallback(async () => {
    try {
      const result = await fetchDeviceProfiles();
      const loadedAt = Date.now();
      setList(result);
      setFailed(false);
      setDeviceLock(lockFrom(result.deviceLockedForSeconds, 'device', loadedAt));
      setProfileLocks(
        Object.fromEntries(
          result.profiles.flatMap((profile) =>
            profile.lockedForSeconds === null ? [] : [[profile.id, lockFrom(profile.lockedForSeconds, 'profile', loadedAt)!]],
          ),
        ),
      );
      setHardLocks(Object.fromEntries(result.profiles.flatMap((profile) => (profile.hardLocked ? [[profile.id, true] as const] : []))));
      // A profile may have a new PIN by now (its member set one under "Mein Bar-Profil"); if not, the next attempt is
      // refused with the same hint again, without counting.
      setPinUpdates({});
    } catch (error) {
      console.error('ProfilePicker -> fetchDeviceProfiles', error);
      setFailed(true);
    }
  }, []);

  // Again for every new answer of the device (profiles changed, another tab signed in).
  useEffect(() => {
    void load();
  }, [load, session]);

  const secondsLeft = (lock: Lock | null | undefined) => (lock && lock.until > now ? (lock.until - now) / 1000 : null);
  const activeLock = selected ? (secondsLeft(deviceLock) !== null ? deviceLock : profileLocks[selected.id]) : null;

  const unpair = async () => {
    try {
      await userContext.unpairDevice();
    } catch (error) {
      alertApiV1Error(error, t('devices:mode.unpairFailed'));
    }
  };

  const confirmUnpair = async () => {
    setBusy(true);
    try {
      await unpair();
    } finally {
      setBusy(false);
    }
  };

  const submit = async (pin: string) => {
    if (!selected) return;
    setBusy(true);
    setWrong(false);
    setManagerRequired(false);
    try {
      if (unpairing) {
        await userContext.signInOperator(selected.id, pin, true);
        await unpair();
      } else {
        await userContext.signInOperator(selected.id, pin);
      }
      onClose();
    } catch (error) {
      if (error instanceof ApiV1RequestError && error.code === 'PROFILE_LOCKED' && isHardLock(error)) {
        setHardLocks((locks) => ({ ...locks, [selected.id]: true }));
      } else if (error instanceof ApiV1RequestError && error.code === 'PROFILE_LOCKED') {
        setProfileLocks((locks) => ({ ...locks, [selected.id]: lockFrom(retryAfterSeconds(error), 'profile', Date.now())! }));
      } else if (error instanceof ApiV1RequestError && error.code === 'PIN_UPDATE_REQUIRED') {
        setPinUpdates((updates) => ({ ...updates, [selected.id]: requiredLength(error) }));
      } else if (error instanceof ApiV1RequestError && error.code === 'DEVICE_PIN_LOCKED') {
        setDeviceLock(lockFrom(retryAfterSeconds(error), 'device', Date.now()));
      } else if (error instanceof ApiV1RequestError && error.code === 'PIN_INVALID') {
        setWrong(true);
      } else if (error instanceof ApiV1RequestError && error.code === 'OPERATOR_REQUIRED' && unpairing) {
        setManagerRequired(true);
      } else {
        console.error('ProfilePicker -> signInOperator', error);
        setFailed(true);
      }
    } finally {
      setBusy(false);
    }
  };

  // "Anonym weiter" / "Nur ansehen" ends a signed-in operator (like the lock button), then closes the picker.
  const [leaving, setLeaving] = useState(false);
  const leaveAnonymously = async () => {
    if (!session.operator) return onClose();
    setLeaving(true);
    onLeavingAnonymously?.(true);
    try {
      await userContext.lockOperator();
      onClose();
    } catch (error) {
      console.error('ProfilePicker -> lockOperator', error);
      onLeavingAnonymously?.(false);
      setFailed(true);
    } finally {
      setLeaving(false);
    }
  };

  const deviceLockSeconds = secondsLeft(deviceLock);
  const needle = searchKey(query);
  const shownProfiles = list ? list.profiles.filter((profile) => searchKey(profile.name).includes(needle)) : [];
  const choose = (profile: DeviceProfileDto) => {
    setSelected(profile);
    setWrong(false);
    setManagerRequired(false);
    setQuery('');
  };
  const confirmWithoutPin = unpairing && session.operator?.role === 'MANAGER';
  return (
    <div
      className="fixed inset-0 z-[80] flex flex-col items-center overflow-y-auto bg-base-100 px-4 py-6 sm:py-10 print:hidden"
      role="dialog"
      aria-modal="true"
      aria-label={t(unpairing ? 'devices:mode.unpairTitle' : 'devices:operator.pickerTitle')}
      data-testid="profile-picker"
    >
      <header className="flex w-full max-w-3xl shrink-0 flex-col items-center gap-5 rounded-3xl border border-base-300 bg-base-200 p-5 text-center sm:px-8 sm:py-7">
        <div className="flex w-full flex-col items-center gap-3 sm:flex-row sm:justify-center sm:gap-4 sm:text-left">
          <div className="grid size-16 shrink-0 place-items-center rounded-2xl border border-base-300 bg-base-100 p-2 text-base-content/70 shadow-xs sm:size-20">
            {session.workspace.image ? (
              <WorkspaceLogo image={session.workspace.image} name={session.workspace.name} className="size-full" />
            ) : (
              <FaGlassMartiniAlt aria-hidden className="size-7" />
            )}
          </div>
          <div className="min-w-0">
            <p className="text-xl font-semibold wrap-break-word sm:text-2xl">{session.workspace.name}</p>
            <p className="mt-1 flex items-center justify-center gap-2 text-sm text-base-content/70 sm:justify-start">
              <FaTabletAlt aria-hidden className="shrink-0" />
              <span className="min-w-0 wrap-break-word">{session.device.name}</span>
            </p>
          </div>
        </div>
        <div>
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
            {t(unpairing ? 'devices:mode.unpairTitle' : selected ? 'devices:operator.enterPin' : 'devices:operator.pickerTitle')}
          </h1>
          {unpairing ? (
            <p className="mt-2 text-sm text-base-content/75 sm:text-base">{t('devices:mode.unpairText', { workspace: session.workspace.name })}</p>
          ) : (
            !selected && <p className="mt-2 text-sm text-base-content/75 sm:text-base">{t('devices:operator.pickerIntro')}</p>
          )}
        </div>
      </header>

      <div className="mt-8 flex w-full max-w-3xl flex-col items-center gap-4">
        {failed ? <Alert variant="error">{t('devices:operator.loadError')}</Alert> : null}
        {unpairing && !confirmWithoutPin && <Alert variant={managerRequired ? 'error' : 'info'}>{t('devices:operator.unpairManagerHint')}</Alert>}
        {confirmWithoutPin ? (
          <Button type="button" variant="error" loading={busy} onClick={() => void confirmUnpair()}>
            {t('devices:mode.unpairConfirm')}
          </Button>
        ) : selected ? (
          <PinPad
            profile={selected}
            wrong={wrong}
            lockedForSeconds={secondsLeft(activeLock)}
            lockScope={secondsLeft(activeLock) === null ? null : activeLock!.scope}
            hardLocked={hardLocks[selected.id] === true}
            pinUpdateLength={pinUpdates[selected.id] ?? null}
            busy={busy}
            submitLabel={unpairing ? t('devices:mode.unpairConfirm') : undefined}
            onSubmit={(pin) => void submit(pin)}
            onBack={() => {
              setSelected(null);
              setWrong(false);
              setManagerRequired(false);
            }}
          />
        ) : list === null ? (
          failed ? null : (
            <Loading />
          )
        ) : list.profiles.length === 0 ? (
          <p className="text-lg text-base-content/70">{t('devices:operator.noProfiles')}</p>
        ) : (
          <>
            {deviceLockSeconds !== null ? (
              <Alert variant="warning" className="w-full">
                <FaLock aria-hidden />
                <span>{t('devices:operator.deviceLocked', { time: formatCountdown(deviceLockSeconds) })}</span>
              </Alert>
            ) : null}
            <label className="relative w-full max-w-md">
              <span className="sr-only">{t('devices:operator.searchProfile')}</span>
              <FaSearch aria-hidden className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-base-content/50" />
              <Input
                type="search"
                value={query}
                placeholder={t('devices:operator.searchProfile')}
                autoComplete="off"
                className="min-h-12 w-full rounded-full pl-11 text-base"
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && shownProfiles.length === 1) choose(shownProfiles[0]!);
                }}
              />
            </label>
            {shownProfiles.length === 0 ? (
              <p className="text-base-content/70" role="status">
                {t('devices:operator.noProfileMatch', { query: query.trim() })}
              </p>
            ) : null}
            <ul className="flex w-full flex-wrap justify-center gap-3 sm:gap-4">
              {shownProfiles.map((profile) => {
                const locked = secondsLeft(profileLocks[profile.id]);
                const hardLocked = hardLocks[profile.id] === true;
                const initials = profile.name
                  .trim()
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((part) => Array.from(part)[0])
                  .join('')
                  .toLocaleUpperCase();
                return (
                  <li key={profile.id} className="w-[calc(50%-0.375rem)] sm:w-[calc((100%-2rem)/3)] md:w-[calc(25%-0.75rem)]">
                    <button
                      type="button"
                      className="flex h-full min-h-32 w-full flex-col items-center justify-center gap-2 rounded-2xl border border-base-300 bg-base-200 p-3 text-center shadow-xs transition-colors hover:border-primary focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none"
                      style={{ backgroundColor: tintedSurface(profile.color) }}
                      onClick={() => choose(profile)}
                    >
                      <span aria-hidden className="relative grid size-11 place-items-center rounded-full bg-base-100 text-sm font-bold">
                        {initials}
                        <span className="absolute right-0 bottom-0 size-3 rounded-full ring-2 ring-base-100" style={{ backgroundColor: profile.color }} />
                      </span>
                      <span className="line-clamp-2 text-lg font-semibold wrap-break-word">{profile.name}</span>
                      {hardLocked ? (
                        <span className="flex items-center gap-1 text-sm text-warning" data-testid="profile-hard-locked">
                          <FaLock aria-hidden />
                          {t('devices:operator.hardLocked')}
                        </span>
                      ) : locked !== null ? (
                        <span className="flex items-center gap-1 text-sm text-warning">
                          <FaLock aria-hidden />
                          {t('devices:operator.lockedShort', { time: formatCountdown(locked) })}
                        </span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>

      {!unpairing && (session.operator || session.device.baseAccess !== 'LOCKED') && (
        <div className="mt-6 flex w-full max-w-3xl shrink-0 flex-wrap justify-center gap-2">
          {session.operator && (
            <Button type="button" variant="outline" className="min-h-12" onClick={onClose} data-testid="operator-keep">
              {t('devices:operator.keepProfile', { name: session.operator.name })}
            </Button>
          )}
          {session.device.baseAccess !== 'LOCKED' && (
            <Button type="button" variant="ghost" className="min-h-12" loading={leaving} onClick={() => void leaveAnonymously()}>
              <FaTimes aria-hidden />
              {session.device.requireOperator ? t('devices:operator.viewOnly') : t('devices:operator.continueAnonymous')}
            </Button>
          )}
        </div>
      )}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="mt-6 shrink-0 text-base-content/75 underline underline-offset-4"
        disabled={busy}
        onClick={() => {
          setSelected(null);
          setWrong(false);
          setManagerRequired(false);
          setUnpairing(!unpairing);
        }}
      >
        {t(unpairing ? 'common:cancel' : 'devices:mode.unpair')}
      </Button>
      {session.showPoweredBy && (
        <footer className="mt-auto flex shrink-0 items-center gap-2 pt-8 text-sm text-base-content/70">
          <Image src="/images/Logo.svg" alt="" width={24} height={24} className="invert dark:invert-0" />
          {t('devices:operator.poweredBy')}
        </footer>
      )}
    </div>
  );
}
