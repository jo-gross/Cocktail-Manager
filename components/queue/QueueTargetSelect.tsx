import React, { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { cn, Label, LabelText, Select, type SelectSize } from '@components/ui';
import { encodeQueueTarget, hasQueueTargets, NO_QUEUE_TARGET, parseQueueTarget, type QueueTarget } from '@lib/queue/target';
import type { QueueTargetsDto } from '@lib/schemas/queue';

export interface QueueTargetSelectProps {
  targets: QueueTargetsDto | null;
  value: QueueTarget;
  onChange: (target: QueueTarget) => void;
  /** This bar device, marked as such in the list. */
  ownDeviceId?: string | null;
  disabled?: boolean;
  selectSize?: SelectSize;
  className?: string;
  labelClassName?: string;
}

/**
 * "Für": where new queue entries go — a station, one bar device, or "Alle" (no target). Renders nothing in a bar
 * without stations and active devices, so its order view and add dialog stay as they were.
 */
export function QueueTargetSelect({ targets, value, onChange, ownDeviceId, disabled, selectSize = 'md', className, labelClassName }: QueueTargetSelectProps) {
  const { t } = useTranslation('order');
  const id = useId();
  if (!hasQueueTargets(targets)) return null;

  return (
    // Not `FormControl`: callers size it (a row of its own in the order view, full width in the add dialog).
    <div className={cn('flex min-w-0 flex-col', className)} data-queue-target-select="">
      <Label htmlFor={id} className={labelClassName}>
        <LabelText>{t('queueTarget.label')}</LabelText>
      </Label>
      <Select
        id={id}
        selectSize={selectSize}
        value={encodeQueueTarget(value)}
        disabled={disabled}
        onChange={(event) => onChange(parseQueueTarget(event.target.value) ?? NO_QUEUE_TARGET)}
      >
        <option value={encodeQueueTarget(NO_QUEUE_TARGET)}>{t('queueTarget.none')}</option>
        {targets.stations.length > 0 && (
          <optgroup label={t('queueTarget.stations')}>
            {targets.stations.map((station) => (
              <option key={station.id} value={encodeQueueTarget({ kind: 'station', id: station.id })}>
                {station.name}
              </option>
            ))}
          </optgroup>
        )}
        {targets.devices.length > 0 && (
          <optgroup label={t('queueTarget.devices')}>
            {targets.devices.map((device) => (
              <option key={device.id} value={encodeQueueTarget({ kind: 'device', id: device.id })}>
                {device.id === ownDeviceId ? t('queueTarget.thisDevice', { name: device.name }) : device.name}
              </option>
            ))}
          </optgroup>
        )}
      </Select>
    </div>
  );
}
