import React, { useContext, useState } from 'react';
import { useRouter } from 'next/router';
import { useTranslation } from 'react-i18next';
import { FaArrowRight, FaTabletAlt } from 'react-icons/fa';
import { UserContext } from '@lib/context/UserContextProvider';
import { alertService } from '@lib/alertService';
import { alertApiV1Error } from '@lib/network/apiV1';
import { tintedSurface } from '@lib/stations/palette';
import { Button } from '@components/ui';

/**
 * "Als Bar-Gerät „Tresen“ fortfahren": shown while the paired device of this browser is paused ("Gerätemodus
 * verlassen") and no person is signed in. Continues the device without a code; a device revoked or expired meanwhile
 * is not offered (the check of the device clears the pause).
 */
export function DeviceResumeCard() {
  const { t } = useTranslation(['devices']);
  const router = useRouter();
  const userContext = useContext(UserContext);
  const [resuming, setResuming] = useState(false);
  const paused = userContext.pausedDevice;
  if (!paused) return null;

  const resume = async () => {
    setResuming(true);
    try {
      if (!(await userContext.resumeDevice())) {
        alertService.warn(t('devices:resume.gone'));
        return;
      }
      // The start page leads a device to its bar by itself (DeviceBoundary); the pairing page and the sign-in do not.
      if (router.pathname !== '/' || router.query.login !== undefined) await router.push(`/workspaces/${paused.workspace.id}`);
    } catch (error) {
      alertApiV1Error(error, t('devices:resume.failed'));
    } finally {
      setResuming(false);
    }
  };

  return (
    <div className="flex w-full flex-col gap-3 rounded-xl p-4" style={{ backgroundColor: tintedSurface(null) }} data-testid="device-resume">
      <div className="flex items-center gap-2 font-semibold">
        <FaTabletAlt aria-hidden className="shrink-0 text-base-content/60" />
        <span className="truncate">{paused.device.name}</span>
      </div>
      <p className="text-sm text-base-content/80">{t('devices:resume.text', { workspace: paused.workspace.name })}</p>
      <Button type="button" className="min-h-14 w-full text-base" loading={resuming} onClick={() => void resume()}>
        {t('devices:resume.button', { name: paused.device.name })}
        <FaArrowRight aria-hidden />
      </Button>
    </div>
  );
}
