/**
 * The offline prefetch of the bar view stops with its signal: once the bar view is left (e.g. "Gerätemodus verlassen"
 * cleared the offline data), no further cocktail or image is loaded or stored.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CardDto } from '@lib/schemas/cards';

const mocks = vi.hoisted(() => ({
  apiV1Fetch: vi.fn(),
  cacheService: { set: vi.fn(async () => undefined), setMany: vi.fn(async () => undefined), cacheImage: vi.fn(async () => undefined) },
}));
vi.mock('@lib/network/apiV1', () => ({ apiV1Fetch: mocks.apiV1Fetch }));
vi.mock('@lib/offline/CacheService', () => ({ cacheService: mocks.cacheService }));
vi.mock('@lib/i18n/client', () => ({ i18n: { t: (key: string) => key } }));
vi.mock('@lib/alertService', () => ({ alertService: { error: vi.fn() } }));

import { prefetchCardData } from '@lib/network/cards';
import { prefetchAllCocktails } from '@lib/network/cocktails';

const card = {
  id: 'card',
  groups: [{ id: 'g', items: ['a', 'b', 'c'].map((id) => ({ cocktail: { id, name: id }, itemNumber: 0, specialPrice: null })) }],
} as unknown as CardDto;

const cocktail = (id: string) => ({ id, hasImage: true, imageUrl: `/api/v1/workspaces/ws/cocktails/${id}/image`, glass: null, garnishes: [] });

beforeEach(() => {
  vi.clearAllMocks();
});

describe('prefetchCardData', () => {
  it('loads every cocktail and image without a signal', async () => {
    mocks.apiV1Fetch.mockImplementation(async (path: string) => cocktail(path.split('/').pop()!));
    await prefetchCardData('ws', card);
    expect(mocks.apiV1Fetch).toHaveBeenCalledTimes(3);
    expect(mocks.cacheService.cacheImage).toHaveBeenCalledTimes(3);
  });

  it('stops when the signal aborts: no further cocktail, no image, nothing stored after it', async () => {
    const controller = new AbortController();
    mocks.apiV1Fetch.mockImplementation(async (path: string) => {
      // The bar view is left while the first cocktail loads.
      controller.abort();
      return cocktail(path.split('/').pop()!);
    });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await prefetchCardData('ws', card, undefined, controller.signal);
    expect(mocks.apiV1Fetch).toHaveBeenCalledTimes(1);
    expect(mocks.apiV1Fetch).toHaveBeenCalledWith('/api/v1/workspaces/ws/cocktails/a', { signal: controller.signal });
    expect(mocks.cacheService.set).not.toHaveBeenCalled();
    expect(mocks.cacheService.cacheImage).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});

describe('prefetchAllCocktails', () => {
  it('stores nothing once the signal aborted', async () => {
    const controller = new AbortController();
    mocks.apiV1Fetch.mockImplementation(async () => {
      controller.abort();
      return [cocktail('a')];
    });
    await prefetchAllCocktails('ws', undefined, controller.signal);
    expect(mocks.cacheService.set).not.toHaveBeenCalled();
    expect(mocks.cacheService.setMany).not.toHaveBeenCalled();
  });
});
