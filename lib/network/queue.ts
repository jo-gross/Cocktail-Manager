import { ApiV1RequestError, apiV1Fetch, apiV1FetchSafe, apiV1Mutate } from './apiV1';
import { reportOperatorEnded } from '@lib/devices/accessEvents';
import { i18n } from '@lib/i18n/client';
import type { QueueItemDto, QueueAddInput, QueueRemoveInput, QueueTargetsDto, QueueUpdateInput } from '@lib/schemas/queue';

export function listQueue(workspaceId: string | string[], timestamp?: string): Promise<QueueItemDto[]> {
  const params = timestamp ? `?timestamp=${encodeURIComponent(timestamp)}` : '';
  return apiV1Fetch<QueueItemDto[]>(`/api/v1/workspaces/${workspaceId}/queue${params}`);
}

export function fetchQueueSafe(
  workspaceId: string | string[] | undefined,
  setQueue: (items: QueueItemDto[]) => void,
  setLoading?: (loading: boolean) => void,
  timestamp?: string,
) {
  if (workspaceId == undefined) return;
  setLoading?.(true);
  const params = timestamp ? `?timestamp=${encodeURIComponent(timestamp)}` : '';
  apiV1FetchSafe<QueueItemDto[]>(`/api/v1/workspaces/${workspaceId}/queue${params}`, undefined, i18n.t('errors:loadQueue'))
    .then((items) => {
      if (items) setQueue(items);
    })
    .finally(() => setLoading?.(false));
}

/** Result of a conditional queue load: `null` when the list is unchanged since `etag` (304). */
export type QueueSnapshot = { items: QueueItemDto[]; etag: string | null };

/**
 * Loads the queue unless it is unchanged since `etag` (then `null`, the server answers 304 without a body).
 * Throws {@link ApiV1RequestError} on errors without alerting; the live queue retries on its own.
 */
export async function fetchQueueIfChanged(workspaceId: string, etag: string | null, signal?: AbortSignal): Promise<QueueSnapshot | null> {
  const response = await fetch(`/api/v1/workspaces/${workspaceId}/queue`, {
    cache: 'no-store',
    headers: etag ? { 'If-None-Match': etag } : undefined,
    signal,
  });
  reportOperatorEnded(response.headers);
  if (response.status === 304) return null;
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiV1RequestError(response.status, body?.error?.code ?? 'ERROR', body?.error?.message ?? response.statusText);
  }
  return { items: (body?.data ?? []) as QueueItemDto[], etag: response.headers.get('ETag') };
}

export function addToQueue(workspaceId: string | string[], body: QueueAddInput): Promise<QueueItemDto | QueueItemDto[]> {
  return apiV1Mutate(`/api/v1/workspaces/${workspaceId}/queue/add`, 'POST', body);
}

/** Stations and active bar devices new entries can go to ("Für"). Throws {@link ApiV1RequestError} without alerting. */
export function getQueueTargets(workspaceId: string): Promise<QueueTargetsDto> {
  return apiV1Fetch<QueueTargetsDto>(`/api/v1/workspaces/${workspaceId}/queue/targets`, { cache: 'no-store' });
}

export function removeFromQueue(workspaceId: string | string[], body: QueueRemoveInput): Promise<{ count: number } | { ok: boolean }> {
  return apiV1Mutate(`/api/v1/workspaces/${workspaceId}/queue/remove`, 'POST', body);
}

export function updateQueueItem(workspaceId: string | string[], queueItemId: string, body: QueueUpdateInput): Promise<QueueItemDto> {
  return apiV1Mutate<QueueItemDto>(`/api/v1/workspaces/${workspaceId}/queue/${queueItemId}`, 'PUT', body);
}
