import React, { useCallback, useContext, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FaLock, FaTimes } from 'react-icons/fa';
import { UserContext } from '@lib/context/UserContextProvider';
import { ApiV1RequestError } from '@lib/network/apiV1';
import { fetchDeviceProfiles } from '@lib/network/devices';
import type { DeviceProfileDto, DeviceProfilesDto, DeviceSessionDto } from '@lib/schemas/devices';
import { Alert, Button, Loading } from '@components/ui';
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
 * operator the device can go on anonymously; with one it can still be looked at ("Nur ansehen").
 */
export function ProfilePicker({ session, onClose, onLeavingAnonymously }: ProfilePickerProps) {
  const { t } = useTranslation(['devices']);
  const userContext = useContext(UserContext);
  const [list, setList] = useState<DeviceProfilesDto | null>(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<DeviceProfileDto | null>(null);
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

  const submit = async (pin: string) => {
    if (!selected) return;
    setBusy(true);
    setWrong(false);
    try {
      await userContext.signInOperator(selected.id, pin);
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
  return (
    <div
      className="fixed inset-0 z-[80] flex flex-col items-center overflow-y-auto bg-base-100 px-4 pt-6 pb-10 print:hidden"
      role="dialog"
      aria-modal="true"
      aria-label={t('devices:operator.pickerTitle')}
      data-testid="profile-picker"
    >
      <div className="flex w-full max-w-3xl items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-3xl font-bold">{t('devices:operator.pickerTitle')}</h1>
          <p className="truncate text-base-content/70">{session.device.name}</p>
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-2">
          {session.operator ? (
            <Button type="button" variant="outline" className="min-h-12" onClick={onClose} data-testid="operator-keep">
              {t('devices:operator.keepProfile', { name: session.operator.name })}
            </Button>
          ) : null}
          <Button type="button" variant="outline" className="min-h-12" loading={leaving} onClick={() => void leaveAnonymously()}>
            <FaTimes aria-hidden />
            {session.device.requireOperator ? t('devices:operator.viewOnly') : t('devices:operator.continueAnonymous')}
          </Button>
        </div>
      </div>

      <div className="mt-8 flex w-full max-w-3xl flex-col items-center gap-4">
        {failed ? <Alert variant="error">{t('devices:operator.loadError')}</Alert> : null}
        {selected ? (
          <PinPad
            profile={selected}
            wrong={wrong}
            lockedForSeconds={secondsLeft(activeLock)}
            lockScope={secondsLeft(activeLock) === null ? null : activeLock!.scope}
            hardLocked={hardLocks[selected.id] === true}
            pinUpdateLength={pinUpdates[selected.id] ?? null}
            busy={busy}
            onSubmit={(pin) => void submit(pin)}
            onBack={() => {
              setSelected(null);
              setWrong(false);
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
            <ul className="grid w-full grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
              {list.profiles.map((profile) => {
                const locked = secondsLeft(profileLocks[profile.id]);
                const hardLocked = hardLocks[profile.id] === true;
                return (
                  <li key={profile.id}>
                    <button
                      type="button"
                      className="flex min-h-28 w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-base-300 bg-base-200 p-3 text-center transition-colors hover:border-primary focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none"
                      style={{ backgroundColor: tintedSurface(profile.color) }}
                      onClick={() => {
                        setSelected(profile);
                        setWrong(false);
                      }}
                    >
                      <span className="line-clamp-2 text-xl font-semibold break-words">{profile.name}</span>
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
    </div>
  );
}
