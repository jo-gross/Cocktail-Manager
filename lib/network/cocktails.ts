import { alertService } from '../alertService';
import type { CocktailDto, CocktailSummaryDto } from '@lib/schemas/cocktails';
import { apiV1Fetch } from './apiV1';
import { fetchListWithCache, fetchWithCache } from './fetchWithCache';
import { i18n } from '@lib/i18n/client';

export function fetchCocktail(
  workspaceId: string | string[] | undefined,
  cocktailId: string,
  setCocktail: (cocktail: CocktailDto) => void,
  setCocktailLoading: (loading: boolean) => void,
  onCacheFallback?: () => void,
) {
  // An unsaved cocktail (create form preview) has no id yet: `cocktails/` would hit the list endpoint.
  if (!workspaceId || !cocktailId) return;
  const wsId = Array.isArray(workspaceId) ? workspaceId[0] : workspaceId;

  setCocktailLoading(true);

  fetchWithCache<CocktailDto>({
    url: `/api/v1/workspaces/${wsId}/cocktails/${cocktailId}`,
    storeName: 'cocktails',
    workspaceId: wsId,
    // `-full` keeps the full detail entry from colliding with the slim summary the list caches under the bare id.
    resourceId: `${cocktailId}-full`,
    onCacheFallback: () => {
      onCacheFallback?.();
    },
    onNetworkError: (error) => {
      console.error('fetchCocktail network error:', error);
    },
  })
    .then(({ data, fromCache, error }) => {
      if (data) {
        setCocktail(data);
        if (fromCache) {
          // Optionally show a subtle indicator that data is from cache
          console.debug('Cocktail loaded from cache:', cocktailId);
        }
      } else if (error) {
        alertService.error(i18n.t('errors:loadCocktail'));
      }
    })
    .finally(() => {
      setCocktailLoading(false);
    });
}

/**
 * Loads the cocktail detail DTO for the edit form (network first, offline cache as fallback);
 * reports a failure and resolves to `undefined`. Image bytes live at `imageUrl` and are
 * hydrated by the form via `fetchImageAsBase64` — v1 no longer embeds base64.
 */
export async function loadCocktailDetail(workspaceId: string, cocktailId: string): Promise<CocktailDto | undefined> {
  const { data, error } = await fetchWithCache<CocktailDto>({
    url: `/api/v1/workspaces/${workspaceId}/cocktails/${cocktailId}`,
    storeName: 'cocktails',
    workspaceId,
    resourceId: `${cocktailId}-full`,
    onNetworkError: (networkError) => {
      console.error('loadCocktailDetail network error:', networkError);
    },
  });
  if (data) return data;
  if (error) alertService.error(i18n.t('errors:loadCocktail'));
  return undefined;
}

/**
 * Fetch all cocktails for a workspace (for search functionality)
 */
export async function fetchCocktails(
  workspaceId: string | string[] | undefined,
  search: string,
  setCocktails: (cocktails: CocktailSummaryDto[]) => void,
  setLoading: (loading: boolean) => void,
  signal?: AbortSignal,
  onCacheFallback?: () => void,
): Promise<void> {
  if (!workspaceId) return;
  const wsId = Array.isArray(workspaceId) ? workspaceId[0] : workspaceId;

  setLoading(true);

  try {
    const { data, fromCache, error } = await fetchListWithCache<CocktailSummaryDto>({
      url: `/api/v1/workspaces/${wsId}/cocktails?${new URLSearchParams({ search })}`,
      storeName: 'cocktails',
      workspaceId: wsId,
      listKey: `search:${search}`,
      fetchOptions: signal ? { signal } : undefined,
      onCacheFallback: () => {
        onCacheFallback?.();
      },
      onNetworkError: (error) => {
        if (error.name !== 'AbortError') {
          console.error('fetchCocktails network error:', error);
        }
      },
    });

    if (data) {
      setCocktails(data);
      if (fromCache) {
        console.debug('Cocktails loaded from cache for search:', search);
      }
    } else if (error && error.name !== 'AbortError') {
      alertService.error(i18n.t('cocktail:error.search'));
    }
  } catch (error) {
    if ((error as Error).name !== 'AbortError') {
      console.error('fetchCocktails error:', error);
      alertService.error(i18n.t('errors:generic'));
    }
  } finally {
    setLoading(false);
  }
}

/**
 * Prefetch all cocktails for offline search; `signal` stops it (see `prefetchCardData`).
 */
export async function prefetchAllCocktails(workspaceId: string, onProgress?: (loaded: number, total: number) => void, signal?: AbortSignal): Promise<void> {
  try {
    // First, fetch the list of all cocktails (slim summaries — enough for offline search)
    const cocktails = await apiV1Fetch<CocktailSummaryDto[]>(`/api/v1/workspaces/${workspaceId}/cocktails?search=`, { signal });

    if (!cocktails || cocktails.length === 0 || signal?.aborted) return;

    // Cache the full list for empty search
    const { cacheService } = await import('../offline/CacheService');
    await cacheService.set('cocktails', workspaceId, 'search:', cocktails);

    // Cache individual cocktails
    const items = cocktails.map((cocktail) => ({ id: cocktail.id, data: cocktail }));
    await cacheService.setMany('cocktails', workspaceId, items);

    onProgress?.(cocktails.length, cocktails.length);
  } catch (error) {
    if (signal?.aborted) return;
    console.error('Failed to prefetch cocktails:', error);
  }
}
