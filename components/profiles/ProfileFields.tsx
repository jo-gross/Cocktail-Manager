import React from 'react';
import { useTranslation } from 'react-i18next';
import { FaRandom } from 'react-icons/fa';
import { isStationColor, STATION_COLORS, STATION_COLOR_NAMES, type StationColor } from '@lib/stations/palette';
import { isValidPin, PIN_MAX_LENGTH } from '@lib/profiles/pin';
import { StationDot } from '@components/stations/StationChip';
import { cn, FormControl, Input, Label, LabelText } from '@components/ui';

/**
 * Radio group of the station palette: the colour of a profile in the picker and on queue entries. With `allowRandom`
 * the first choice is "Zufällig" (`null`): the server then picks a colour no active profile uses yet.
 */
export function ProfileColorPicker({
  name,
  label,
  value,
  onChange,
  allowRandom = false,
}: {
  name: string;
  label: string;
  value: StationColor | null;
  onChange: (color: StationColor | null) => void;
  allowRandom?: boolean;
}) {
  const { t } = useTranslation(['manage', 'profiles']);
  const choiceClass = (checked: boolean) =>
    cn(
      'relative flex h-9 w-9 cursor-pointer items-center justify-center rounded-full',
      'has-focus-visible:ring-2 has-focus-visible:ring-primary has-focus-visible:ring-offset-1 has-focus-visible:ring-offset-base-100',
      checked ? 'ring-2 ring-base-content ring-offset-1 ring-offset-base-100' : '',
    );
  return (
    <div className="flex flex-col gap-1">
      <div role="radiogroup" aria-label={label} className="flex flex-wrap items-center gap-1.5">
        {allowRandom ? (
          <label title={t('profiles:form.colorRandom')} className={choiceClass(value === null)}>
            <input
              type="radio"
              className="sr-only"
              name={name}
              checked={value === null}
              aria-label={t('profiles:form.colorRandom')}
              onChange={() => onChange(null)}
            />
            <span aria-hidden className="flex h-6 w-6 items-center justify-center rounded-full border border-dashed border-base-content/50 text-xs">
              <FaRandom />
            </span>
          </label>
        ) : null}
        {STATION_COLOR_NAMES.map((colorName) => {
          const color = STATION_COLORS[colorName];
          const checked = value === color;
          const colorLabel = t(`manage:stations.colors.${colorName}`);
          return (
            <label key={colorName} title={colorLabel} className={choiceClass(checked)}>
              <input type="radio" className="sr-only" name={name} checked={checked} aria-label={colorLabel} onChange={() => onChange(color)} />
              <StationDot color={color} className="h-6 w-6" />
            </label>
          );
        })}
      </div>
      {allowRandom && value === null ? <p className="text-xs text-base-content/60">{t('profiles:form.colorRandomHint')}</p> : null}
    </div>
  );
}

export interface PinValue {
  pin: string;
  confirm: string;
}

export const EMPTY_PIN: PinValue = { pin: '', confirm: '' };

/** Why a PIN entry cannot be saved yet (null: fine; `optional` allows leaving both fields empty). */
export function pinProblem(value: PinValue, minLength: number, optional = false): 'length' | 'mismatch' | null {
  if (optional && value.pin === '' && value.confirm === '') return null;
  if (!isValidPin(value.pin, minLength)) return 'length';
  return value.pin === value.confirm ? null : 'mismatch';
}

/** PIN and its confirmation: digits only, never shown again after saving. */
export function PinFields({
  idPrefix,
  value,
  minLength,
  optional = false,
  onChange,
}: {
  idPrefix: string;
  value: PinValue;
  minLength: number;
  optional?: boolean;
  onChange: (value: PinValue) => void;
}) {
  const { t } = useTranslation(['profiles']);
  const problem = value.pin || value.confirm ? pinProblem(value, minLength, optional) : null;
  const digits = (input: string) => input.replace(/\D/g, '').slice(0, PIN_MAX_LENGTH);
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <FormControl>
        <Label htmlFor={`${idPrefix}-pin`}>
          <LabelText>{optional ? t('profiles:form.newPinOptional') : t('profiles:form.pin')}</LabelText>
        </Label>
        <Input
          id={`${idPrefix}-pin`}
          type="password"
          inputMode="numeric"
          autoComplete="new-password"
          maxLength={PIN_MAX_LENGTH}
          value={value.pin}
          onChange={(event) => onChange({ ...value, pin: digits(event.target.value) })}
        />
      </FormControl>
      <FormControl>
        <Label htmlFor={`${idPrefix}-confirm`}>
          <LabelText>{t('profiles:form.pinConfirm')}</LabelText>
        </Label>
        <Input
          id={`${idPrefix}-confirm`}
          type="password"
          inputMode="numeric"
          autoComplete="new-password"
          maxLength={PIN_MAX_LENGTH}
          value={value.confirm}
          onChange={(event) => onChange({ ...value, confirm: digits(event.target.value) })}
        />
      </FormControl>
      <p className={cn('text-xs sm:col-span-2', problem ? 'text-error' : 'text-base-content/60')}>
        {problem === 'mismatch' ? t('profiles:form.pinMismatch') : t('profiles:form.pinRule', { min: minLength, max: PIN_MAX_LENGTH })}
      </p>
    </div>
  );
}

/** The palette colour of a stored profile (the API only stores palette colours), else the default. */
export function profileColor(value: string | null | undefined): StationColor {
  return isStationColor(value) ? value : STATION_COLORS.blue;
}
