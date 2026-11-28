import { alertService } from '../alertService';
import { apiV1Fetch } from './apiV1';
import { fetchListWithCache, fetchWithCache, prefetchImage } from './fetchWithCache';
import type { CardDto, CardSummaryDto } from '@lib/schemas/cards';
import type { CocktailDto } from '@lib/schemas/cocktails';
import { i18n } from '@lib/i18n/client';

/**
 * Fetch all cards for a workspace
 */
export async function fetchCards(
  workspaceId: string | string[] | undefined,
  setCards: (cards: CardSummaryDto[]) => void,
  setLoading: (loading: boolean) => void,
  onCacheFallback?: () => void,
): Promise<void> {
  if (!workspaceId) return;
  const wsId = Array.isArray(workspaceId) ? workspaceId[0] : workspaceId;

  setLoading(true);

  try {
    const { data, fromCache, error } = await fetchListWithCache<CardSummaryDto>({
      url: `/api/v1/workspaces/${wsId}/cards`,
      storeName: 'cards',
      workspaceId: wsId,
      listKey: 'all',
      onCacheFallback: () => {
        onCacheFallback?.();
      },
      onNetworkError: (error) => {
        console.error('fetchCards network error:', error);
      },
    });

    if (data) {
      setCards(data);
      if (fromCache) {
        console.debug('Cards loaded from cache');
      }
    } else if (error) {
      alertService.error(i18n.t('errors:loadCards'));
    }
  } catch (error) {
    console.error('fetchCards error:', error);
    alertService.error(i18n.t('errors:loadCards'));
  } finally {
    setLoading(false);
  }
}

/**
 * Fetch a single card with all its groups and items
 */
export async function fetchCard(
  workspaceId: string | string[] | undefined,
  cardId: string,
  setCard: (card: CardDto) => void,
  setLoading: (loading: boolean) => void,
  onCacheFallback?: () => void,
): Promise<void> {
  if (!workspaceId) return;
  const wsId = Array.isArray(workspaceId) ? workspaceId[0] : workspaceId;

  setLoading(true);

  try {
    const { data, fromCache, error } = await fetchWithCache<CardDto>({
      url: `/api/v1/workspaces/${wsId}/cards/${cardId}`,
      storeName: 'cards',
      workspaceId: wsId,
      resourceId: cardId,
      onCacheFallback: () => {
        onCacheFallback?.();
      },
      onNetworkError: (error) => {
        console.error('fetchCard network error:', error);
      },
    });

    if (data) {
      setCard(data);
      if (fromCache) {
        console.debug('Card loaded from cache:', cardId);
      }
    } else if (error) {
      alertService.error(i18n.t('errors:loadCard'));
    }
  } catch (error) {
    console.error('fetchCard error:', error);
    alertService.error(i18n.t('errors:loadCard'));
  } finally {
    setLoading(false);
  }
}

/**
 * Prefetch all data for a card (cocktails, images, etc.) for offline use. `signal` stops it: the bar view aborts it
 * when it is left, so nothing of the bar is stored after that (e.g. after leaving device mode cleared the offline data).
 */
export async function prefetchCardData(
  workspaceId: string,
  card: CardDto,
  onProgress?: (current: number, total: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  const { cacheService } = await import('../offline/CacheService');

  const cocktailIds: string[] = [];
  const imageUrls: string[] = [];

  card.groups?.forEach((group) => {
    group.items?.forEach((item) => {
      if (item.cocktail?.id) {
        cocktailIds.push(item.cocktail.id);
      }
    });
  });

  const total = cocktailIds.length;
  let current = 0;

  for (const cocktailId of cocktailIds) {
    if (signal?.aborted) return;
    try {
      const cocktail = await apiV1Fetch<CocktailDto>(`/api/v1/workspaces/${workspaceId}/cocktails/${cocktailId}`, { signal });
      if (signal?.aborted) return;
      await cacheService.set('cocktails', workspaceId, `${cocktailId}-full`, cocktail);

      if (cocktail.hasImage && cocktail.imageUrl) {
        imageUrls.push(cocktail.imageUrl);
      }

      if (cocktail.glass?.hasImage) {
        imageUrls.push(`/api/v1/workspaces/${workspaceId}/glasses/${cocktail.glass.id}/image`);
      }

      cocktail.garnishes?.forEach((g) => {
        if (g.garnish?.hasImage) {
          imageUrls.push(`/api/v1/workspaces/${workspaceId}/garnishes/${g.garnish.id}/image`);
        }
      });
    } catch (error) {
      if (signal?.aborted) return;
      console.error(`Failed to prefetch cocktail ${cocktailId}:`, error);
    }

    current++;
    onProgress?.(current, total);
  }

  if (signal?.aborted) return;
  await Promise.allSettled(imageUrls.map((url) => prefetchImage(workspaceId, url, signal)));
}
