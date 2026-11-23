import React from 'react';
import { useTranslation } from 'react-i18next';
import { FaTabletAlt } from 'react-icons/fa';
import { Badge } from '@components/ui';
import type { QueueActorDto } from '@lib/schemas/queue';

/** Name and colour of who queued or makes an entry (bar devices with a tablet icon); a neutral badge for unknown origins. */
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
    // Inline colours: the palette is computed (all of it has at least 4.5:1 contrast to white).
    <Badge size="sm" title={title} className="max-w-full" style={{ backgroundColor: actor.color, color: '#ffffff' }} data-actor-kind={actor.kind}>
      {actor.kind === 'device' ? <FaTabletAlt aria-hidden className="shrink-0" /> : null}
      <span className="truncate">{actor.name || t('overview.queueUnnamed')}</span>
    </Badge>
  );
}
