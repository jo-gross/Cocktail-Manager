import React from 'react';
import { useTranslation } from 'react-i18next';
import { FaLock } from 'react-icons/fa';
import { Button } from '@components/ui';
import { formatCountdown } from './countdown';

/** Shown 30 seconds before the operator of the device locks for inactivity; any touch keeps working. */
export function AutoLockWarning({ secondsLeft, onKeepWorking }: { secondsLeft: number; onKeepWorking: () => void }) {
  const { t } = useTranslation(['devices']);
  return (
    <div
      role="status"
      className="fixed inset-x-0 bottom-0 z-[70] flex items-center justify-center gap-3 border-t border-warning bg-warning px-4 py-3 text-warning-content shadow-lg print:hidden"
      data-testid="auto-lock-warning"
    >
      <FaLock aria-hidden />
      <span className="font-semibold">{t('devices:operator.autoLockWarning', { time: formatCountdown(secondsLeft) })}</span>
      <Button type="button" variant="neutral" className="min-h-11" onClick={onKeepWorking}>
        {t('devices:operator.keepWorking')}
      </Button>
    </div>
  );
}
