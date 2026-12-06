/**
 * Device and profile of audit entries written during a device request (server only, docs/DEVICES.md "Attribution").
 *
 * Content changes of an operator run as the member of the profile (`user.id` = `linkedUserId`), so the controllers keep
 * passing `user.id` to `createLog` and every foreign key to the user works. The device branch of the auth middleware
 * runs the handler inside this context; `createLog` adds the device and, while the bar attributes profiles, the
 * profile to entries whose author is given as a user id. Entries with an explicit `Actor` keep it.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

export interface AuditAttribution {
  deviceId: string;
  /** Only set while the bar attributes profiles (`attributeProfiles`). */
  profileId: string | null;
}

const storage = new AsyncLocalStorage<AuditAttribution>();

export function runWithAuditAttribution<T>(attribution: AuditAttribution, fn: () => T): T {
  return storage.run(attribution, fn);
}

/** The device (and profile) of the running device request, or undefined outside of one. */
export function currentAuditAttribution(): AuditAttribution | undefined {
  return storage.getStore();
}
