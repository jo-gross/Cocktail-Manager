import React from 'react';
import { useTranslation } from 'react-i18next';
import { FaArrowRight, FaTabletAlt } from 'react-icons/fa';
import { StationDot } from '@components/stations/StationChip';
import type { QueueTargetDeviceDto } from '@lib/schemas/queue';

interface StationLike {
  id: string;
  name: string;
  color: string | null;
}

/**
 * Where an entry goes ("Für"), after its origin: the station (its colour as a dot) or the bar device with the tablet
 * icon, as a calm outlined chip. Nothing for entries without a target, or a station the list does not know (yet).
 */
export function QueueTargetBadge({
  stationId,
  targetDevice,
  stations,
}: {
  stationId: string | undefined;
  targetDevice: QueueTargetDeviceDto | undefined;
  stations: readonly StationLike[];
}) {
  const { t } = useTranslation('manage');
  const station = !targetDevice && stationId ? stations.find((entry) => entry.id === stationId) : undefined;
  if (!targetDevice && !station) return null;

  const name = targetDevice ? targetDevice.name || t('overview.queueUnnamed') : station!.name;
  const label = t('overview.queueTarget', { name });
  return (
    <span className="inline-flex max-w-full items-center gap-1" title={label} data-queue-target={targetDevice ? 'device' : 'station'}>
      <span className="sr-only">{label}</span>
      <FaArrowRight aria-hidden className="shrink-0 text-xs opacity-60" />
      <span aria-hidden className="inline-flex h-5 max-w-full items-center gap-1 rounded-full border border-base-content/40 px-2 text-xs font-medium">
        {targetDevice ? <FaTabletAlt className="shrink-0" /> : <StationDot color={station!.color} />}
        <span className="truncate">{name}</span>
      </span>
    </span>
  );
}
