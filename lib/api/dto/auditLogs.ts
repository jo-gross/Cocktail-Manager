/**
 * Prisma → public DTO mapping for audit logs. Keeps the /api/v1 contract clean:
 * ISO timestamps, no `workspaceId`/`userId` (implied by the path / embedded user),
 * and the user relation flattened to a small `{ id, name, image }` object.
 * Payload fields (`changes`/`snapshot`/`exportData`) stay as opaque JSON for history UI.
 * Entries made by a bar device carry `device` (names via lib/devices/names.ts).
 */
import type { AuditLog, User } from '@generated/prisma/client';
import type { AuditLogDto } from '@lib/schemas/auditLogs';
import { NO_DEVICE_NAMES, type DeviceNames } from '@lib/devices/names';

type AuditLogWithUser = Pick<AuditLog, 'id' | 'entityType' | 'entityId' | 'action' | 'createdAt' | 'changes' | 'snapshot' | 'exportData' | 'deviceId'> & {
  user: Pick<User, 'id' | 'name' | 'image'> | null;
};

export function toAuditLogDto(log: AuditLogWithUser, deviceNames: DeviceNames = NO_DEVICE_NAMES): AuditLogDto {
  return {
    id: log.id,
    entityType: log.entityType,
    entityId: log.entityId,
    action: log.action,
    createdAt: log.createdAt.toISOString(),
    user: log.user ? { id: log.user.id, name: log.user.name, image: log.user.image } : null,
    ...(log.deviceId ? { device: { id: log.deviceId, name: deviceNames.get(log.deviceId) ?? '' } } : {}),
    changes: log.changes ?? null,
    snapshot: log.snapshot ?? null,
    exportData: log.exportData ?? null,
  };
}
