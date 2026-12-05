import React, { useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { FaTabletAlt } from 'react-icons/fa';
import { PiCards } from 'react-icons/pi';
import { cn, Label, LabelText } from '@components/ui';
import { StationDot } from '@components/stations/StationChip';
import { encodeQueueTarget, hasQueueTargets, NO_QUEUE_TARGET, type QueueTarget } from '@lib/queue/target';
import { STATION_COLOR_TEXT } from '@lib/stations/palette';
import type { QueueTargetsDto } from '@lib/schemas/queue';

export interface QueueTargetSelectProps {
  targets: QueueTargetsDto | null;
  value: QueueTarget;
  onChange: (target: QueueTarget) => void;
  /** This bar device, marked as such in the list. */
  ownDeviceId?: string | null;
  disabled?: boolean;
  /** `sm` in the order view's footer, `md` in the add dialog. */
  size?: 'sm' | 'md';
  className?: string;
  labelClassName?: string;
  /**
   * "Wie Karte" (order view): a chip before "Alle" that sends every cocktail to the station of its card group. While
   * it is checked, no other chip is.
   */
  cardChoice?: { checked: boolean; onChoose: () => void };
}

interface Choice {
  key: string;
  /** Null for "Wie Karte". */
  target: QueueTarget | null;
  label: string;
  /** Station colour (filled when chosen) or null. */
  color?: string | null;
  kind: 'card' | 'none' | 'station' | 'device';
}

/**
 * "Für": where new queue entries go — "Alle" (no target), a station, or one bar device; in the order view also "Wie
 * Karte" — as chips with radio behaviour (exactly one is chosen; arrow keys move the choice like native radio
 * buttons). Renders nothing in a bar without stations and active devices, so its order view and add dialog stay as
 * they were.
 */
export function QueueTargetSelect({
  targets,
  value,
  onChange,
  ownDeviceId,
  disabled,
  size = 'md',
  className,
  labelClassName,
  cardChoice,
}: QueueTargetSelectProps) {
  const { t } = useTranslation('order');
  const labelId = useId();
  const chipRefs = useRef<Array<HTMLButtonElement | null>>([]);
  if (!hasQueueTargets(targets)) return null;

  const choices: Choice[] = [
    ...(cardChoice ? [{ key: 'card', target: null, label: t('queueTarget.card'), kind: 'card' as const }] : []),
    { key: encodeQueueTarget(NO_QUEUE_TARGET), target: NO_QUEUE_TARGET, label: t('queueTarget.none'), kind: 'none' },
    ...targets.stations.map((station) => {
      const target: QueueTarget = { kind: 'station', id: station.id };
      return { key: encodeQueueTarget(target), target, label: station.name, color: station.color, kind: 'station' as const };
    }),
    ...targets.devices.map((device) => {
      const target: QueueTarget = { kind: 'device', id: device.id };
      const label = device.id === ownDeviceId ? t('queueTarget.thisDevice', { name: device.name }) : device.name;
      return { key: encodeQueueTarget(target), target, label, kind: 'device' as const };
    }),
  ];
  const selectedKey = cardChoice?.checked ? 'card' : encodeQueueTarget(value);
  // A remembered target that is gone selects nothing visibly; keyboard focus then starts on the first chip.
  const selectedIndex = Math.max(
    0,
    choices.findIndex((choice) => choice.key === selectedKey),
  );

  const select = (choice: Choice) => (choice.target ? onChange(choice.target) : cardChoice?.onChoose());

  const choose = (index: number) => {
    const next = (index + choices.length) % choices.length;
    select(choices[next]!);
    chipRefs.current[next]?.focus();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    const moves: Record<string, number> = {
      ArrowRight: index + 1,
      ArrowDown: index + 1,
      ArrowLeft: index - 1,
      ArrowUp: index - 1,
      Home: 0,
      End: choices.length - 1,
    };
    if (!(event.key in moves)) return;
    event.preventDefault();
    choose(moves[event.key]!);
  };

  return (
    <div className={cn('flex min-w-0 flex-col gap-1', className)} data-queue-target-select="">
      <Label id={labelId} className={labelClassName}>
        <LabelText>{t('queueTarget.label')}</LabelText>
      </Label>
      <div role="radiogroup" aria-labelledby={labelId} className="flex flex-wrap gap-2">
        {choices.map((choice, index) => {
          const checked = choice.key === selectedKey;
          const filledWithColour = checked && choice.kind === 'station' && !!choice.color;
          return (
            <button
              key={choice.key}
              ref={(element) => {
                chipRefs.current[index] = element;
              }}
              type="button"
              role="radio"
              aria-checked={checked}
              tabIndex={index === selectedIndex ? 0 : -1}
              disabled={disabled}
              data-queue-target={choice.key}
              className={cn(
                'inline-flex max-w-full items-center gap-2 rounded-full border px-3 font-medium transition-colors motion-reduce:transition-none',
                size === 'sm' ? 'h-8 text-sm' : 'h-10 text-base',
                'focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-base-100 focus-visible:outline-none',
                'disabled:cursor-not-allowed disabled:opacity-60',
                checked
                  ? filledWithColour
                    ? 'border-transparent'
                    : 'border-base-content bg-base-content text-base-100'
                  : 'border-base-300 bg-base-100 text-base-content hover:bg-base-200',
              )}
              style={filledWithColour ? { backgroundColor: choice.color!, color: STATION_COLOR_TEXT } : undefined}
              onClick={() => select(choice)}
              onKeyDown={(event) => onKeyDown(event, index)}
            >
              {choice.kind === 'station' && !filledWithColour ? <StationDot color={choice.color ?? null} /> : null}
              {choice.kind === 'card' ? <PiCards aria-hidden className="shrink-0" /> : null}
              {choice.kind === 'device' ? <FaTabletAlt aria-hidden className="shrink-0" /> : null}
              <span className="truncate">{choice.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
