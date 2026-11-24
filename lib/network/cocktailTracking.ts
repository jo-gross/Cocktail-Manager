import { alertService } from '../alertService';
import { i18n } from '@lib/i18n/client';
import { ApiV1RequestError, apiV1Mutate, alertApiV1Error } from './apiV1';
import { addToQueue, removeFromQueue, updateQueueItem } from './queue';
import { tourEvents } from '@lib/tours/events';
import { loadQueueTargets } from '@lib/queue/targetStore';
import type { QueueTargetFields } from '@lib/queue/target';

/** Someone else finished or rejected the exact entry first. */
function isQueueItemGone(error: unknown): boolean {
  return error instanceof ApiV1RequestError && error.status === 404;
}

export async function addCocktailToStatistic({
  workspaceId,
  cocktailId,
  cardId,
  actionSource,
  notes,
  queueItemId,
  setSubmitting,
  ignoreQueue,
  onSuccess,
  onNotDecidableError,
}: {
  workspaceId: string;
  cocktailId: string;
  cardId?: string | string[] | undefined;
  actionSource: 'SEARCH_MODAL' | 'CARD' | 'DETAIL_MODAL' | 'QUEUE';
  notes?: string;
  /** Consume exactly this queue item (the queue panel); without it the oldest matching one. */
  queueItemId?: string;
  ignoreQueue?: boolean;
  setSubmitting: (submitting: boolean) => void;
  onSuccess?: () => void;
  onNotDecidableError?: (data: { _min: { id: string; createdAt: Date }; cocktailId: string; notes: string }[]) => void;
}) {
  try {
    setSubmitting(true);
    await apiV1Mutate(`/api/v1/workspaces/${workspaceId}/statistics/cocktails/add`, 'POST', {
      cocktailId,
      cocktailCardId: cardId,
      actionSource,
      notes,
      ignoreQueue,
      queueItemId,
    });
    onSuccess?.();
    tourEvents.emit('statistic.added');
    alertService.success(i18n.t('cocktail:tracking.markedAsMade'));
  } catch (error) {
    if (error instanceof ApiV1RequestError && error.code === 'STATISTIC_QUEUE_AMBIGUOUS') {
      onNotDecidableError?.(error.issues as { _min: { id: string; createdAt: Date }; cocktailId: string; notes: string }[]);
    } else if (queueItemId && isQueueItemGone(error)) {
      alertService.warn(i18n.t('errors:queueItemGone'));
    } else {
      alertApiV1Error(error, i18n.t('errors:addToStatistic'));
    }
  } finally {
    setSubmitting(false);
  }
}

export async function addCocktailToQueue({
  workspaceId,
  cocktailId,
  notes,
  amount,
  target = {},
  setSubmitting,
  onSuccess,
}: {
  workspaceId: string;
  cocktailId: string;
  notes?: string;
  amount?: number;
  /** Where the entries go ("Für", components/queue/useQueueTarget.ts); empty in bars without stations and devices. */
  target?: QueueTargetFields;
  setSubmitting: (submitting: boolean) => void;
  onSuccess?: () => void;
}) {
  try {
    setSubmitting(true);
    await addToQueue(workspaceId, { cocktailId, notes, amount, ...target });
    tourEvents.emit('queue.added');
    if (onSuccess) {
      onSuccess();
    } else {
      alertService.info(i18n.t('cocktail:tracking.addedToQueue'));
    }
  } catch (error) {
    // The chosen station or device is gone (deleted, revoked, expired): the choice falls back to the default.
    if (error instanceof ApiV1RequestError && (error.code === 'TARGET_DEVICE_INACTIVE' || error.code === 'INVALID_REFERENCE')) {
      void loadQueueTargets(workspaceId, 0);
    }
    alertApiV1Error(error, i18n.t('errors:addToQueue'));
  } finally {
    setSubmitting(false);
  }
}

export async function removeCocktailFromQueue({
  workspaceId,
  cocktailId,
  notes,
  queueItemId,
  setSubmitting,
  reload,
}: {
  workspaceId: string;
  cocktailId: string;
  notes?: string;
  /** Remove exactly this queue item; without it the oldest matching one. */
  queueItemId?: string;
  setSubmitting: (submitting: boolean) => void;
  reload?: () => void;
}) {
  try {
    setSubmitting(true);
    await removeFromQueue(workspaceId, { cocktailId, notes, queueItemId });
    reload?.();
  } catch (error) {
    if (queueItemId && isQueueItemGone(error)) alertService.warn(i18n.t('errors:queueItemGone'));
    else alertApiV1Error(error, i18n.t('errors:removeFromQueue'));
  } finally {
    setSubmitting(false);
  }
}

export async function changeQueueProcess({
  workspaceId,
  cocktailQueueItemId,
  inProgress,
  setSubmitting,
  onSuccess,
}: {
  workspaceId: string;
  cocktailQueueItemId: string;
  inProgress: boolean;
  setSubmitting: (submitting: boolean) => void;
  onSuccess?: () => void;
}) {
  try {
    setSubmitting(true);
    await updateQueueItem(workspaceId, cocktailQueueItemId, { inProgress });
    onSuccess?.();
  } catch (error) {
    alertApiV1Error(error, i18n.t('errors:updateQueueItem'));
  } finally {
    setSubmitting(false);
  }
}
