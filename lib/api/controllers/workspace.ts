/**
 * Version-agnostic business logic for the workspace resource (v1). Same DB
 * operations as the legacy handlers (pages/api/workspaces/[workspaceId]/index.ts
 * and .../settings/index.ts), but returns clean public DTOs
 * (lib/api/dto/workspace.ts). Legacy routes remain wrapped-but-untouched and keep
 * their raw Prisma shapes.
 */
import prisma from '../../../prisma/prisma';
import { isWorkspaceExternallyManaged } from '@lib/config/externalWorkspace';
import { ApiError } from '@lib/http/ApiError';
import { deleteDemoWorkspace } from '@lib/demo/cleanup';
import { runTx, type Db, type Tx } from '@lib/db/tx';
import { notifyWorkspaceEvent } from '@lib/events/notify';
import { isDeviceDefaultSetting } from '@lib/profiles/defaults';
import { loadDeviceDefaults } from '@lib/profiles/defaults.server';
import { applyDeviceDefaultsChange } from '@lib/profiles/lifecycle';
import { lockTemplates } from '@lib/templates/sync';
import { toWorkspaceDto, toWorkspaceSettingsDto } from '@lib/api/dto/workspace';
import type { User, Workspace } from '@generated/prisma/client';
import {
  isReservedPublicSlug,
  type WorkspaceDto,
  type WorkspaceSettingsDto,
  type WorkspaceSettingUpdateInput,
  type WorkspaceUpdateInput,
} from '@lib/schemas/workspace';

const memberSelect = {
  role: true,
  lastOpened: true,
  user: { select: { id: true, name: true, email: true, image: true } },
} as const;

async function loadWorkspaceDto(workspaceId: string): Promise<WorkspaceDto> {
  const [full, settings, members] = await Promise.all([
    prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, include: { template: { select: { key: true } } } }),
    prisma.workspaceSetting.findMany({ where: { workspaceId } }),
    prisma.workspaceUser.findMany({ where: { workspaceId }, select: memberSelect }),
  ]);
  return toWorkspaceDto(full, settings, members, isWorkspaceExternallyManaged(workspaceId), full.template != null);
}

/**
 * Faithful replica of the legacy GET: expired demo workspaces are deleted (→410),
 * the caller's `lastOpened` is refreshed, and the workspace is returned with its
 * settings and members.
 */
export async function getWorkspace(workspace: Workspace, user: User): Promise<WorkspaceDto> {
  if (workspace.isDemo && workspace.expiresAt && workspace.expiresAt < new Date()) {
    await deleteDemoWorkspace(workspace.id);
    throw new ApiError(410, 'WORKSPACE_EXPIRED', 'Demo workspace has expired and has been deleted');
  }

  // updateMany (not update) so callers without a membership row — API-key and
  // master-key auth inject a synthetic user whose id is the key id, not a real
  // WorkspaceUser — are a silent no-op instead of a P2025 "record not found".
  await prisma.workspaceUser.updateMany({
    where: { workspaceId: workspace.id, userId: user.id },
    data: { lastOpened: new Date() },
  });

  return loadWorkspaceDto(workspace.id);
}

export async function updateWorkspace(workspace: Workspace, input: WorkspaceUpdateInput): Promise<WorkspaceDto> {
  if (input.publicSlug != undefined) {
    if (isReservedPublicSlug(input.publicSlug)) {
      throw new ApiError(400, 'PUBLIC_SLUG_RESERVED', 'Public slugs must not look like an id (cuid/uuid)');
    }
    // `/m/{bar}` resolves ids first – a slug equal to any workspace id would be unreachable / shadow it.
    const taken = await prisma.workspace.findFirst({
      where: { OR: [{ publicSlug: input.publicSlug, id: { not: workspace.id } }, { id: input.publicSlug }] },
      select: { id: true },
    });
    if (taken) throw new ApiError(409, 'PUBLIC_SLUG_TAKEN', 'This public slug is already used by another workspace');
  }

  try {
    await prisma.workspace.update({
      where: { id: workspace.id },
      // undefined keeps the current value; publicSlug null removes it
      data: { name: input.name, publicSlug: input.publicSlug, image: input.image },
    });
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') {
      throw new ApiError(409, 'PUBLIC_SLUG_TAKEN', 'This public slug is already used by another workspace');
    }
    throw error;
  }

  return loadWorkspaceDto(workspace.id);
}

/** Template workspaces cannot be deleted while they are marked as template (409 `TEMPLATE_IN_USE`). */
export async function deleteWorkspaceInTx(tx: Tx, workspaceId: string): Promise<void> {
  // Same lock as marking a workspace as template.
  await lockTemplates(tx);
  if (await tx.workspaceTemplate.findUnique({ where: { workspaceId }, select: { key: true } })) {
    throw new ApiError(409, 'TEMPLATE_IN_USE', 'The workspace is a template and cannot be deleted');
  }
  await tx.workspace.delete({ where: { id: workspaceId } });
  // Open bar views get the (now empty) queue; the access re-check closes their streams.
  await notifyWorkspaceEvent(tx, workspaceId, 'queue');
}

export async function deleteWorkspace(workspace: Workspace): Promise<{ count: number }> {
  await runTx((tx) => deleteWorkspaceInTx(tx, workspace.id));
  return { count: 1 };
}

/** 403 unless the session user is an ADMIN or OWNER of the workspace (for settings that need more than the route's role). */
export async function assertAdminMember(workspace: Workspace, user: User): Promise<void> {
  const membership = await prisma.workspaceUser.findUnique({
    where: { workspaceId_userId: { workspaceId: workspace.id, userId: user.id } },
    select: { role: true },
  });
  if (membership?.role !== 'ADMIN' && membership?.role !== 'OWNER') throw new ApiError(403, 'FORBIDDEN', 'This setting needs the role ADMIN');
}

export async function getWorkspaceSettings(workspace: Workspace): Promise<WorkspaceSettingsDto> {
  const settings = await prisma.workspaceSetting.findMany({ where: { workspaceId: workspace.id } });
  return toWorkspaceSettingsDto(settings);
}

export async function updateWorkspaceSetting(workspace: Workspace, input: WorkspaceSettingUpdateInput): Promise<WorkspaceSettingsDto> {
  // Translations are a content resource — use GET/PUT /translations instead of
  // blindly overwriting the catalog via the scalar settings map.
  if (input.setting === 'translations') {
    throw new ApiError(400, 'INVALID_SETTING', 'Use GET/PUT /translations to manage the translation catalog');
  }

  const write = (db: Db) =>
    db.workspaceSetting.upsert({
      where: { workspaceId_setting: { workspaceId: workspace.id, setting: input.setting } },
      create: { workspaceId: workspace.id, setting: input.setting, value: input.value ?? null },
      update: { value: input.value ?? null },
    });
  if (isDeviceDefaultSetting(input.setting)) {
    // The bar's devices follow at once; switching the attribution off deletes the record of ended sign-ins.
    await runTx(async (tx) => {
      const before = await loadDeviceDefaults(workspace.id, tx);
      await write(tx);
      await applyDeviceDefaultsChange(tx, workspace.id, before, await loadDeviceDefaults(workspace.id, tx));
    });
  } else {
    await write(prisma);
  }

  const settings = await prisma.workspaceSetting.findMany({ where: { workspaceId: workspace.id } });
  return toWorkspaceSettingsDto(settings);
}
