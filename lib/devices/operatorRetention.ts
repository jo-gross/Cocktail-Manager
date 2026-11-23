/**
 * Retention of operator sessions (docs/DEVICES.md "Attribution and privacy"). Runs opportunistically after an operator
 * signs in, at most once per hour per process (like lib/instance/auditRetention.ts); bars without operators never run
 * it.
 * - A bar that attributes profiles keeps who was signed in on which device and when for 90 days.
 * - A bar that does not keeps only active sessions: they are deleted as soon as they end (lib/profiles/lifecycle.ts).
 *   The sweep removes what is left: sessions ended before the attribution was switched off, sessions that are over
 *   without a request that noticed it (12 hours after the PIN, or longer without activity than the longest lock time),
 *   and last sign-ins of profiles (`lastUsedAt`) written by a sign-in that raced the switch.
 */
import prisma from '../../prisma/prisma';
import { MAX_AUTO_LOCK_SECONDS } from '@lib/devices/config';
import { OPERATOR_MAX_SESSION_MS, OPERATOR_SESSION_RETENTION_DAYS } from '@lib/profiles/config';

const RUN_INTERVAL_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

let lastRunAt: number | null = null;

export async function pruneOperatorSessions(now: Date = new Date()): Promise<number> {
  const expired = await prisma.deviceOperatorSession.deleteMany({
    where: { startedAt: { lt: new Date(now.getTime() - OPERATOR_SESSION_RETENTION_DAYS * DAY_MS) } },
  });
  const withoutAttribution = { WorkspaceSetting: { none: { setting: 'attributeProfiles', value: 'true' } } } as const;
  const unattributed = await prisma.deviceOperatorSession.deleteMany({
    where: {
      device: { workspace: withoutAttribution },
      OR: [
        { endedAt: { not: null } },
        { startedAt: { lt: new Date(now.getTime() - OPERATOR_MAX_SESSION_MS) } },
        { lastActivityAt: { lt: new Date(now.getTime() - MAX_AUTO_LOCK_SECONDS * 1000) } },
      ],
    },
  });
  await prisma.workspaceProfile.updateMany({ where: { lastUsedAt: { not: null }, workspace: withoutAttribution }, data: { lastUsedAt: null } });
  return expired.count + unattributed.count;
}

/** Prunes when the last run of this process is at least an hour ago. Never throws: retention must not fail a sign-in. */
export async function pruneOperatorSessionsPeriodically(now: number = Date.now()): Promise<void> {
  if (lastRunAt !== null && now - lastRunAt < RUN_INTERVAL_MS) return;
  lastRunAt = now;
  try {
    const deleted = await pruneOperatorSessions(new Date(now));
    if (deleted > 0) console.info(`[DeviceOperatorSession] Retention: ${deleted} sessions deleted.`);
  } catch (error) {
    console.error('[DeviceOperatorSession] Retention failed; the next sign-in after an hour tries again.', error);
  }
}

/** Tests only: the next call of `pruneOperatorSessionsPeriodically` runs. */
export function resetOperatorRetentionForTests(): void {
  lastRunAt = null;
}
