import React, { useCallback, useContext, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FaCheck, FaEye, FaTimes } from 'react-icons/fa';
import { FaArrowTurnDown, FaArrowTurnUp } from 'react-icons/fa6';
import { ModalContext } from '@lib/context/ModalContextProvider';
import { CocktailDetailModal } from '@components/modals/CocktailDetailModal';
import { addCocktailToStatistic, changeQueueProcess, removeCocktailFromQueue } from '@lib/network/cocktailTracking';
import { formatTime } from '@lib/DateUtils';
import { tourTarget } from '@lib/tours/targets';
import { queueActorKey } from '@lib/queue/actors';
import { buildQueueView, QUEUE_FILTERS, type QueueFilter, type QueueRow, type QueueSection } from '@lib/queue/view';
import type { QueueItemDto } from '@lib/schemas/queue';
import { Button, ButtonGroup, Loading as UiLoading } from '@components/ui';
import { QueueActorBadge } from './QueueActorBadge';
import { QueueTargetBadge } from './QueueTargetBadge';
import type { QueueViewState } from './useQueueView';

type SubmitMode = 'ACCEPT' | 'REJECT' | 'IN_PROGRESS' | 'NOT_ANYMORE_IN_PROGRESS';

const FILTER_LABEL_KEYS = {
  ALL: 'manage:overview.queueFilter.all',
  MINE_FIRST: 'manage:overview.queueFilter.mineFirst',
  MINE_ONLY: 'manage:overview.queueFilter.mineOnly',
  STATION: 'manage:overview.queueFilter.station',
} as const satisfies Record<QueueFilter, string>;

const isStaging = process.env.NODE_ENV == 'development' || process.env.DEPLOYMENT == 'staging';

const NO_STATIONS: NonNullable<QueuePanelProps['stations']> = [];

export interface QueuePanelProps {
  workspaceId: string;
  items: QueueItemDto[];
  view: QueueViewState;
  /** Reloads the queue after an own change (the event stream follows anyway). */
  refresh: () => void;
  /** Shown above the queue (clock). */
  header?: React.ReactNode;
  /** On the search page a click selects the cocktail; elsewhere it opens the detail modal. */
  onSelectCocktail?: (cocktailId: string) => void;
  onRatingsChanged?: (cocktailId: string) => void;
  /** Whether the caller may work the queue ("in progress", done, reject); bar devices below `bar` only watch it. */
  canWorkQueue?: boolean;
  /** Stations of the bar, to name the station an entry goes to. */
  stations?: ReadonlyArray<{ id: string; name: string; color: string | null }>;
}

/** The bar queue: filter chips, "in progress" and waiting entries with origin and target, and the per-entry actions. */
export function QueuePanel({
  workspaceId,
  items,
  view,
  refresh,
  header,
  onSelectCocktail,
  onRatingsChanged,
  canWorkQueue = true,
  stations = NO_STATIONS,
}: QueuePanelProps) {
  const { t } = useTranslation(['manage', 'nav', 'common', 'entity']);
  const modalContext = useContext(ModalContext);
  // Keyed by row (its oldest entry), so two rows of the same cocktail stay independent.
  const [submitting, setSubmitting] = useState<Record<string, SubmitMode>>({});

  const queueView = useMemo(
    () => buildQueueView(items, { filter: view.filter, grouping: view.grouping, self: view.self, stationIds: view.stationIds }),
    [items, view.filter, view.grouping, view.self, view.stationIds],
  );
  // "Meine Station" only where stations are chosen (a person's choice or the device's stations).
  const filters = QUEUE_FILTERS.filter((filter) => filter !== 'STATION' || view.stationIds.length > 0);

  const setRowSubmitting = useCallback((rowKey: string, mode: SubmitMode, active: boolean) => {
    setSubmitting((previous) => {
      const next = { ...previous };
      if (active) next[rowKey] = mode;
      else delete next[rowKey];
      return next;
    });
  }, []);

  const openDetails = (row: QueueRow) =>
    modalContext.openModal(
      <CocktailDetailModal
        cocktailId={row.cocktailId}
        onRefreshRatings={() => onRatingsChanged?.(row.cocktailId)}
        queueNotes={row.notes}
        queueAmount={row.count}
        openReferer={'QUEUE'}
      />,
      true,
    );

  function renderRow(row: QueueRow) {
    const busy = submitting[row.key];
    const inProgressNames = row.inProgressBy.map((actor) => actor.name || t('manage:overview.queueUnnamed')).join(', ');
    return (
      <div key={row.key} className={'flex w-full flex-row flex-wrap justify-between gap-2 pt-1 pb-1 lg:flex-col'} data-queue-row={row.queueItemId}>
        <div className={'cursor-pointer'} onClick={() => (onSelectCocktail ? onSelectCocktail(row.cocktailId) : openDetails(row))}>
          <div className={'mt-1 flex flex-row flex-wrap items-center justify-between gap-1'}>
            <div className={'font-bold'}>
              <strong>{t('manage:overview.countTimes', { count: row.count })}</strong> {row.cocktailName}{' '}
            </div>
            <span className={'flex flex-wrap gap-1'}>{row.notes && <span className={'italic'}>{t('entity:withNote')}</span>}</span>
          </div>
          <div className={'flex flex-row flex-wrap items-center justify-between gap-1'}>
            {row.total != undefined && row.total > 1 ? <span className={'font-thin'}>{t('manage:overview.sameTotal', { count: row.total })}</span> : <></>}
            <span>{t('manage:overview.since', { time: formatTime(new Date(row.oldestTimestamp)) })}</span>
          </div>
          <div className={'flex flex-row flex-wrap items-center gap-1 pt-0.5'}>
            {row.origins.map((origin) => (
              <QueueActorBadge key={queueActorKey(origin)} actor={origin} title={t('manage:overview.queueOrigin')} />
            ))}
            <QueueTargetBadge stationId={row.stationId} targetDevice={row.targetDevice} stations={stations} />
          </div>
          {row.inProgress && row.inProgressBy.length > 0 && (
            <div className={'text-sm'} title={t('manage:overview.queueInProgressBy', { names: inProgressNames })}>
              {t('manage:overview.queueInProgressBy', { names: inProgressNames })}
            </div>
          )}
          {row.notes && <span className={'long-text-format italic lg:pb-1'}>{t('manage:overview.note', { note: row.notes })}</span>}
        </div>
        <div className={'flex w-full flex-row gap-2 pb-1'}>
          <Button type="button" variant="outline" shape="square" size="sm" onClick={() => openDetails(row)}>
            <FaEye />
          </Button>
          {canWorkQueue ? (
            <ButtonGroup className="grid w-full grid-cols-3">
              {(row.inProgress || view.showFastQueueCheck) && (
                <Button
                  type="button"
                  variant="success"
                  joinItem
                  size="sm"
                  className={view.showFastQueueCheck && !row.inProgress ? '' : 'col-span-2'}
                  disabled={!!busy}
                  aria-label={t('manage:overview.queueDone')}
                  onClick={() =>
                    addCocktailToStatistic({
                      workspaceId,
                      cocktailId: row.cocktailId,
                      actionSource: 'QUEUE',
                      notes: row.notes ?? '-',
                      queueItemId: row.queueItemId,
                      setSubmitting: (active) => setRowSubmitting(row.key, 'ACCEPT', active),
                      onSuccess: refresh,
                    })
                  }
                >
                  {busy === 'ACCEPT' && <UiLoading size="sm" />}
                  <FaCheck />
                </Button>
              )}
              {!row.inProgress && (
                <Button
                  type="button"
                  variant="info"
                  joinItem
                  size="sm"
                  className={view.showFastQueueCheck ? '' : 'col-span-2'}
                  disabled={!!busy}
                  aria-label={t('manage:overview.queueStart')}
                  onClick={() =>
                    changeQueueProcess({
                      workspaceId,
                      cocktailQueueItemId: row.queueItemId,
                      inProgress: true,
                      setSubmitting: (active) => setRowSubmitting(row.key, 'IN_PROGRESS', active),
                      onSuccess: refresh,
                    })
                  }
                >
                  {busy === 'IN_PROGRESS' && <UiLoading size="sm" />}
                  <FaArrowTurnUp />
                </Button>
              )}
              {row.inProgress ? (
                <Button
                  type="button"
                  variant="error"
                  joinItem
                  size="sm"
                  disabled={!!busy}
                  aria-label={t('manage:overview.queueStop')}
                  onClick={() =>
                    changeQueueProcess({
                      workspaceId,
                      cocktailQueueItemId: row.queueItemId,
                      inProgress: false,
                      setSubmitting: (active) => setRowSubmitting(row.key, 'NOT_ANYMORE_IN_PROGRESS', active),
                      onSuccess: refresh,
                    })
                  }
                >
                  {busy === 'NOT_ANYMORE_IN_PROGRESS' && <UiLoading size="sm" />}
                  <FaArrowTurnDown />
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="error"
                  joinItem
                  size="sm"
                  disabled={!!busy}
                  aria-label={t('manage:overview.queueReject')}
                  onClick={() =>
                    removeCocktailFromQueue({
                      workspaceId,
                      cocktailId: row.cocktailId,
                      notes: row.notes,
                      queueItemId: row.queueItemId,
                      setSubmitting: (active) => setRowSubmitting(row.key, 'REJECT', active),
                      reload: refresh,
                    })
                  }
                >
                  {busy === 'REJECT' && <UiLoading size="sm" />}
                  <FaTimes />
                </Button>
              )}
            </ButtonGroup>
          ) : null}
        </div>
      </div>
    );
  }

  function sectionHeading(section: QueueSection) {
    if (section.kind === 'mine') return <div className="pt-1 text-xs font-semibold uppercase opacity-70">{t('manage:overview.queueMine')}</div>;
    if (section.kind === 'others') return <div className="pt-1 text-xs font-semibold uppercase opacity-70">{t('manage:overview.queueOthers')}</div>;
    if (section.kind === 'origin')
      return (
        <div className="pt-1">
          <QueueActorBadge actor={section.origin ?? null} title={t('manage:overview.queueOrigin')} />
        </div>
      );
    return null;
  }

  function renderSections(sections: QueueSection[], empty: React.ReactNode) {
    if (sections.every((section) => section.rows.length === 0)) return empty;
    return sections.map((section) => (
      <div key={section.key} className={'flex flex-col divide-y'} data-queue-section={section.kind}>
        {sectionHeading(section)}
        {section.rows.map((row) => renderRow(row))}
      </div>
    ));
  }

  const filteredEmpty =
    view.filter === 'MINE_ONLY' ? t('manage:overview.queueNoOwnEntries') : view.filter === 'STATION' ? t('manage:overview.queueNoStationEntries') : undefined;

  return (
    <aside
      {...tourTarget('bar.queue')}
      className={`sticky order-first col-span-5 flex w-full flex-col rounded-xl bg-base-300 p-2 pb-0 lg:order-last lg:col-span-2 xl:col-span-1 print:hidden ${isStaging ? 'md:top-12' : 'md:top-2'} h-fit ${isStaging ? 'max-h-[calc(100vh-3.5rem)]' : 'max-h-[calc(100vh-1rem)]'}`}
    >
      {header ? <div className={'pb-2'}>{header}</div> : <></>}
      <div className="flex flex-row flex-wrap justify-center gap-1 pb-2" role="group" aria-label={t('manage:overview.queueFilter.label')}>
        {filters.map((filter) => (
          <Button
            key={filter}
            type="button"
            size="xs"
            variant={view.filter === filter ? 'primary' : 'outline'}
            aria-pressed={view.filter === filter}
            onClick={() => view.setFilter(filter)}
          >
            {t(FILTER_LABEL_KEYS[filter])}
          </Button>
        ))}
      </div>
      <div className="flex w-full flex-row flex-wrap items-center justify-center border-b border-base-content pb-1 text-center">
        <span className="truncate">{t('nav:inProgress')}</span>
        <span className="ml-1">{t('manage:overview.az')}</span>
      </div>

      <div className={'flex max-h-1/3 flex-col divide-y overflow-y-auto border-b border-base-content'}>
        {renderSections(queueView.inProgress, <div className={'w-full text-center font-thin italic'}>{t('common:emptyEntries')}</div>)}
      </div>
      <div className={'h-2'}></div>
      <div className="flex w-full flex-row flex-wrap items-center justify-center border-b border-base-content pb-1 text-center">
        <span className="truncate">{t('nav:queue')}</span>
        <span className="ml-1">
          {view.grouping == 'ALPHABETIC' ? t('manage:overview.az') : view.grouping == 'ORIGIN' ? t('manage:overview.byOrigin') : t('manage:overview.time')}
        </span>
      </div>
      <div className={'flex flex-col divide-y overflow-y-auto'}>{renderSections(queueView.waiting, <div>{filteredEmpty ?? t('entity:queueEmpty')}</div>)}</div>
    </aside>
  );
}
