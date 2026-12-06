import React from 'react';
import { cn } from '@components/ui';
import { STATION_COLOR_TEXT } from '@lib/stations/palette';

interface StationLike {
  name: string;
  color: string | null;
}

/** Small colour marker of a station; stations without a colour get a neutral ring. */
export function StationDot({ color, className }: { color: string | null; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn('inline-block h-3 w-3 shrink-0 rounded-full', color ? '' : 'border border-base-content/50', className)}
      style={color ? { backgroundColor: color } : undefined}
    />
  );
}

interface StationChipProps extends React.HTMLAttributes<HTMLSpanElement> {
  station: StationLike;
  size?: 'sm' | 'md';
}

/** Station name on its colour (palette colours keep 4.5:1 with `STATION_COLOR_TEXT`), or a neutral chip without colour. */
export function StationChip({ station, size = 'sm', className, ...props }: StationChipProps) {
  return (
    <span
      className={cn(
        'inline-flex max-w-full items-center rounded-full font-medium',
        size === 'sm' ? 'h-5 px-2 text-xs' : 'h-7 px-3 text-sm',
        station.color ? '' : 'border border-base-content/40 text-base-content',
        className,
      )}
      style={station.color ? { backgroundColor: station.color, color: STATION_COLOR_TEXT } : undefined}
      {...props}
    >
      <span className="truncate">{station.name}</span>
    </span>
  );
}

interface StationToggleChipsProps {
  stations: Array<StationLike & { id: string }>;
  selectedIds: readonly string[];
  onChange: (stationIds: string[]) => void;
  disabled?: boolean;
  /** Accessible name of the group of chips. */
  label: string;
}

/** Multi-select as chips: every station is a toggle button, selected ones are filled with their colour. */
export function StationToggleChips({ stations, selectedIds, onChange, disabled = false, label }: StationToggleChipsProps) {
  const selected = new Set(selectedIds);
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {stations.map((station) => {
        const active = selected.has(station.id);
        return (
          <button
            key={station.id}
            type="button"
            aria-pressed={active}
            disabled={disabled}
            className={cn(
              'inline-flex h-8 max-w-full items-center gap-2 rounded-full border px-3 text-sm font-medium transition-colors motion-reduce:transition-none',
              'focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-base-100 focus-visible:outline-none',
              'disabled:cursor-not-allowed disabled:opacity-60',
              active
                ? station.color
                  ? 'border-transparent'
                  : 'border-base-content bg-base-content text-base-100'
                : 'border-base-300 bg-base-100 text-base-content hover:bg-base-200',
            )}
            style={active && station.color ? { backgroundColor: station.color, color: STATION_COLOR_TEXT } : undefined}
            onClick={() => onChange(stations.filter((entry) => (entry.id === station.id ? !active : selected.has(entry.id))).map((entry) => entry.id))}
          >
            {!active && <StationDot color={station.color} />}
            <span className="truncate">{station.name}</span>
          </button>
        );
      })}
    </div>
  );
}
