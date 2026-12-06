/**
 * How far guessing PINs gets on one tablet over 30 and 90 simulated days (security review A, PoC 8; docs/DEVICES.md
 * "Why these limits"). One guess every two seconds, the next profile whenever one is locked, waiting out device locks.
 * Every profile is locked for good after 15 wrong PINs, so without a manager's unlock the guesses stop there.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import prisma from '../../../../prisma/prisma';
import { deviceOperatorHandler } from '@lib/devices/operatorHandlers';
import { PROFILE_HARD_LOCK_FAILURES } from '@lib/profiles/lockout';
import { invokeHandler } from '@test/helpers/invokeHandler';
import { seedWorkspace } from '@test/helpers/dbFixtures';
import { deviceCookie, seedDevice } from '@test/helpers/devices';
import { seedProfile } from '@test/helpers/profiles';

const SAME_ORIGIN = { 'sec-fetch-site': 'same-origin', origin: 'http://localhost:3000', host: 'localhost:3000' };
const DAY_MS = 24 * 60 * 60 * 1000;

afterEach(() => vi.useRealTimers());

interface Issues {
  retryAfterSeconds?: number | null;
  hardLocked?: boolean;
}

async function simulate(profileCount: number, days: number) {
  const { workspace } = await seedWorkspace({ users: [] });
  const device = await seedDevice(workspace.id);
  const profiles = [];
  for (let index = 0; index < profileCount; index++) profiles.push(await seedProfile(workspace.id, { name: `P${index}`, pin: '99999999' }));
  const start = Date.now();
  let now = start;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
  const lockedUntil = new Map<string, number>();
  const hardLocked = new Set<string>();
  let guess = 0;
  while (now - start < days * DAY_MS && hardLocked.size < profiles.length) {
    const open = profiles.filter((profile) => !hardLocked.has(profile.id) && (lockedUntil.get(profile.id) ?? 0) <= now);
    if (open.length === 0) {
      now = Math.min(...profiles.filter((profile) => !hardLocked.has(profile.id)).map((profile) => lockedUntil.get(profile.id)!)) + 1000;
      vi.setSystemTime(now);
      continue;
    }
    const target = open[guess % open.length]!;
    const result = await invokeHandler(deviceOperatorHandler, {
      method: 'POST',
      headers: { ...SAME_ORIGIN, ...deviceCookie(device.token) },
      body: { profileId: target.id, pin: String(1000 + (guess++ % 9000)) },
    });
    const error = (result.json as { error?: { code?: string; issues?: Issues } }).error;
    if (error?.code === 'PROFILE_LOCKED' && error.issues?.hardLocked) hardLocked.add(target.id);
    else if (error?.code === 'PROFILE_LOCKED') lockedUntil.set(target.id, now + (error.issues?.retryAfterSeconds ?? 0) * 1000);
    else if (error?.code === 'DEVICE_PIN_LOCKED') now += (error.issues?.retryAfterSeconds ?? 0) * 1000 + 1000;
    else expect(result.status).toBe(400);
    now += 2000;
    vi.setSystemTime(now);
  }
  vi.useRealTimers();
  const compared = await prisma.workspaceProfile.aggregate({ where: { workspaceId: workspace.id }, _sum: { failedAttempts: true } });
  const total = compared._sum.failedAttempts ?? 0;
  return {
    profiles: profileCount,
    days,
    compared: total,
    perProfile: total / profileCount,
    hardLocked: hardLocked.size,
    simulatedHours: Math.round((now - start) / 3_600_000),
  };
}

/** Chance that `guesses` distinct guesses find one PIN of `digits` digits (uniformly random PINs), in percent. */
const chance = (guesses: number, digits: number, profiles = 1) => 100 * (1 - Math.pow(1 - guesses / 10 ** digits, profiles));

describe('PIN guessing on one tablet', () => {
  it.each([
    [1, 30],
    [1, 90],
    [10, 30],
    [10, 90],
  ])(
    '%i profile(s) over %i days: at most 15 guesses per profile, then locked until a manager unlocks it',
    async (profileCount, days) => {
      const result = await simulate(profileCount, days);
      console.info(
        `[PIN guessing] ${JSON.stringify(result)} | any profile found: 4 digits ${chance(result.perProfile, 4, profileCount).toFixed(2)} %, ` +
          `6 digits ${chance(result.perProfile, 6, profileCount).toFixed(4)} %`,
      );
      expect(result.perProfile).toBe(PROFILE_HARD_LOCK_FAILURES);
      expect(result.hardLocked).toBe(profileCount);
    },
    120_000,
  );
});
