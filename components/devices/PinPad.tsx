import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FaArrowLeft, FaBackspace, FaCheck, FaLock } from 'react-icons/fa';
import { PIN_MAX_LENGTH, PIN_MIN_LENGTH } from '@lib/profiles/pin';
import { Alert, Button } from '@components/ui';
import { formatCountdown } from './countdown';

interface PinPadProps {
  /** Name and colour of the chosen profile. */
  profile: { name: string; color: string };
  /** "PIN falsch" after a wrong entry (until the next attempt). */
  wrong: boolean;
  /** Seconds until a lock (of the profile or the whole device) ends; the pad is disabled meanwhile. */
  lockedForSeconds: number | null;
  lockScope: 'profile' | 'device' | null;
  /** The profile is locked until a manager unlocks it (no countdown); the pad is disabled. */
  hardLocked?: boolean;
  /** The profile needs a new PIN of this many digits before it signs in on a device (MANAGER members). */
  pinUpdateLength?: number | null;
  busy: boolean;
  submitLabel?: string;
  onSubmit: (pin: string) => void;
  onBack: () => void;
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

/**
 * PIN entry with big digits for touch screens. The entered digits show as dots only; nothing tells how long the PIN
 * is. A hardware keyboard works as well (digits, Backspace, Enter).
 */
export function PinPad({
  profile,
  wrong,
  lockedForSeconds,
  lockScope,
  hardLocked = false,
  pinUpdateLength = null,
  busy,
  submitLabel,
  onSubmit,
  onBack,
}: PinPadProps) {
  const { t } = useTranslation(['devices', 'common']);
  const [pin, setPin] = useState('');
  const locked = lockedForSeconds !== null || hardLocked || pinUpdateLength !== null;
  const disabled = locked || busy;

  const press = (digit: string) => setPin((current) => (current.length < PIN_MAX_LENGTH ? current + digit : current));
  const erase = () => setPin((current) => current.slice(0, -1));
  const submit = () => {
    if (pin.length < PIN_MIN_LENGTH || disabled) return;
    // The entry is cleared for the next try; a wrong PIN shows "PIN falsch".
    onSubmit(pin);
    setPin('');
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (disabled) return;
      if (/^\d$/.test(event.key)) press(event.key);
      else if (event.key === 'Backspace') erase();
      else if (event.key === 'Enter') submit();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const keyClass = 'h-16 text-3xl font-semibold sm:h-20';
  return (
    <div className="flex w-full max-w-sm flex-col items-center gap-4" data-testid="pin-pad">
      <div className="flex w-full items-center gap-3">
        <Button type="button" variant="ghost" shape="square" className="min-h-12 min-w-12" aria-label={t('devices:operator.back')} onClick={onBack}>
          <FaArrowLeft aria-hidden />
        </Button>
        <span aria-hidden className="h-6 w-6 shrink-0 rounded-full" style={{ backgroundColor: profile.color }} />
        <span className="truncate text-2xl font-bold">{profile.name}</span>
      </div>

      <div className="flex h-8 items-center gap-3" aria-live="polite" aria-label={t('devices:operator.pinEntered', { count: pin.length })}>
        {pin.length === 0 ? (
          <span className="text-base-content/60">{t('devices:operator.enterPin')}</span>
        ) : (
          Array.from(pin).map((_, index) => <span key={index} className="h-4 w-4 rounded-full bg-base-content" />)
        )}
      </div>

      {lockedForSeconds !== null && lockScope === 'device' ? (
        <Alert variant="warning" className="w-full">
          <FaLock aria-hidden />
          <span>{t('devices:operator.deviceLocked', { time: formatCountdown(lockedForSeconds) })}</span>
        </Alert>
      ) : hardLocked ? (
        <Alert variant="warning" className="w-full" data-testid="pin-hard-locked">
          <FaLock aria-hidden />
          <span>{t('devices:operator.hardLockedHint')}</span>
        </Alert>
      ) : lockedForSeconds !== null ? (
        <Alert variant="warning" className="w-full">
          <FaLock aria-hidden />
          <span>{t('devices:operator.profileLocked', { time: formatCountdown(lockedForSeconds) })}</span>
        </Alert>
      ) : pinUpdateLength !== null ? (
        <Alert variant="info" className="w-full" data-testid="pin-update-required">
          <span>{t('devices:operator.pinUpdateRequired', { count: pinUpdateLength })}</span>
        </Alert>
      ) : wrong ? (
        <Alert variant="error" className="w-full">
          {t('devices:operator.wrongPin')}
        </Alert>
      ) : null}

      <div className="grid w-full grid-cols-3 gap-3">
        {KEYS.map((digit) => (
          <Button key={digit} type="button" variant="outline" className={keyClass} disabled={disabled} onClick={() => press(digit)}>
            {digit}
          </Button>
        ))}
        <Button
          type="button"
          variant="ghost"
          className={keyClass}
          disabled={disabled || pin.length === 0}
          aria-label={t('devices:operator.erase')}
          onClick={erase}
        >
          <FaBackspace aria-hidden />
        </Button>
        <Button type="button" variant="outline" className={keyClass} disabled={disabled} onClick={() => press('0')}>
          0
        </Button>
        <Button
          type="button"
          variant={submitLabel ? 'error' : 'primary'}
          className={submitLabel ? 'h-16 px-1 text-xs font-semibold sm:h-20 sm:text-sm' : keyClass}
          disabled={disabled || pin.length < PIN_MIN_LENGTH}
          loading={busy}
          aria-label={submitLabel ?? t('devices:operator.submitPin')}
          onClick={submit}
        >
          {submitLabel ?? <FaCheck aria-hidden />}
        </Button>
      </div>
    </div>
  );
}
