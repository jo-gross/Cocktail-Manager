import React from 'react';
import { useTranslation } from 'react-i18next';
import { FaIdBadge, FaTabletAlt } from 'react-icons/fa';
import { Badge } from '@components/ui';
import { STATION_COLOR_TEXT } from '@lib/stations/palette';
import type { QueueActorDto } from '@lib/schemas/queue';

/**
 * Name and colour of who queued or makes an entry (bar devices with a tablet icon, operator profiles with a badge icon
 * in their own colour). A neutral "Unbekannt" badge heads the section of unknown origins when grouping by origin; rows
 * of unknown origin show no badge.
 */
export function QueueActorBadge({ actor, title }: { actor: QueueActorDto | null; title?: string }) {
  const { t } = useTranslation('manage');
  if (!actor) {
    return (
      <Badge size="sm" variant="ghost" title={title} className="max-w-full">
        <span className="truncate">{t('overview.queueUnknownOrigin')}</span>
      </Badge>
    );
  }
  return (
    // Inline colours: the actor palette is computed (all of it has at least 4.5:1 contrast to white); profiles use the
    // station palette, which keeps 4.5:1 with its text colour.
    <Badge
      size="sm"
      title={title}
      className="max-w-full"
      style={{ backgroundColor: actor.color, color: actor.kind === 'profile' ? STATION_COLOR_TEXT : '#ffffff' }}
      data-actor-kind={actor.kind}
    >
      {actor.kind === 'device' ? (
        <FaTabletAlt aria-hidden className="shrink-0" />
      ) : actor.kind === 'profile' ? (
        <FaIdBadge aria-hidden className="shrink-0" />
      ) : null}
      <span className="truncate">{actor.name || t('overview.queueUnnamed')}</span>
    </Badge>
  );
}
