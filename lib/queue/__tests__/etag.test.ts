import { describe, expect, it } from 'vitest';
import { computeQueueEtag, etagMatches } from '../etag';

const entry = (id: string, updatedAt = '2026-11-20T10:00:00.000Z', names: string[] = ['Mojito']) => ({ id, updatedAt, names });

describe('computeQueueEtag', () => {
  it('is a stable weak ETag of the list', () => {
    const etag = computeQueueEtag([entry('a'), entry('b')]);
    expect(etag).toMatch(/^W\/"q-2-[\w-]+"$/);
    expect(computeQueueEtag([entry('a'), entry('b')])).toBe(etag);
    expect(computeQueueEtag([{ id: 'a', updatedAt: new Date('2026-11-20T10:00:00.000Z'), names: ['Mojito'] }, entry('b')])).toBe(etag);
  });

  it('changes with ids, order, updatedAt and shown names', () => {
    const base = computeQueueEtag([entry('a'), entry('b')]);
    expect(computeQueueEtag([entry('a')])).not.toBe(base);
    expect(computeQueueEtag([entry('b'), entry('a')])).not.toBe(base);
    expect(computeQueueEtag([entry('a', '2026-11-20T10:00:01.000Z'), entry('b')])).not.toBe(base);
    expect(computeQueueEtag([entry('a', undefined, ['Daiquiri']), entry('b')])).not.toBe(base);
    expect(computeQueueEtag([])).toMatch(/^W\/"q-0-/);
  });
});

describe('etagMatches', () => {
  const etag = 'W/"q-1-abc"';
  it('compares weakly and understands lists and *', () => {
    expect(etagMatches(etag, etag)).toBe(true);
    expect(etagMatches('"q-1-abc"', etag)).toBe(true);
    expect(etagMatches('W/"other", W/"q-1-abc"', etag)).toBe(true);
    expect(etagMatches(['W/"other"', etag], etag)).toBe(true);
    expect(etagMatches('*', etag)).toBe(true);
    expect(etagMatches('W/"q-1-abd"', etag)).toBe(false);
    expect(etagMatches(undefined, etag)).toBe(false);
    expect(etagMatches('', etag)).toBe(false);
  });
});
