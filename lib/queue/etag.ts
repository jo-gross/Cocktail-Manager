/**
 * Weak ETag of a workspace queue (server only). Covers what the list shows: ids and `updatedAt` (every write of an
 * item bumps it), plus the cocktail and actor names, which change without touching the queue row.
 */
import { createHash } from 'node:crypto';

export interface QueueEtagEntry {
  id: string;
  updatedAt: Date | string;
  /** Names shown for the entry (cocktail, origin, in progress by). */
  names?: ReadonlyArray<string | null | undefined>;
}

export function computeQueueEtag(entries: readonly QueueEtagEntry[]): string {
  const digest = createHash('sha1');
  for (const entry of entries) {
    const updatedAt = entry.updatedAt instanceof Date ? entry.updatedAt.toISOString() : entry.updatedAt;
    digest.update(JSON.stringify([entry.id, updatedAt, ...(entry.names ?? [])]));
    digest.update('\n');
  }
  return `W/"q-${entries.length}-${digest.digest('base64url').slice(0, 27)}"`;
}

/** Whether an `If-None-Match` header matches `etag` (weak comparison, list and `*` aware). */
export function etagMatches(ifNoneMatch: string | string[] | undefined, etag: string): boolean {
  if (!ifNoneMatch) return false;
  const header = Array.isArray(ifNoneMatch) ? ifNoneMatch.join(',') : ifNoneMatch;
  const opaque = (value: string) => value.trim().replace(/^W\//, '');
  return header.split(',').some((candidate) => candidate.trim() === '*' || opaque(candidate) === opaque(etag));
}
