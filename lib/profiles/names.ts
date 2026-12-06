/**
 * Profile names and colours for attribution in queue entries, bookings and audit entries (server only).
 *
 * The rows only carry the profile id, and only while the bar attributes profiles. Like device names
 * (lib/devices/names.ts) they are loaded with one query, and only when a row references a profile.
 */
import type { Db } from '@lib/db/tx';

export interface ProfileRef {
  name: string;
  color: string;
}

export type ProfileRefs = ReadonlyMap<string, ProfileRef>;

export const NO_PROFILES: ProfileRefs = new Map();

/** Names and colours of the given profiles of the workspace (archived profiles included: they stay the origin of their entries). */
export async function loadProfileRefs(db: Db, workspaceId: string, ids: Iterable<string | null | undefined>): Promise<ProfileRefs> {
  const unique = [...new Set([...ids].filter((id): id is string => typeof id === 'string' && id.length > 0))];
  if (unique.length === 0) return NO_PROFILES;
  const rows = await db.workspaceProfile.findMany({ where: { id: { in: unique }, workspaceId }, select: { id: true, displayName: true, color: true } });
  return new Map(rows.map((row) => [row.id, { name: row.displayName, color: row.color }]));
}
