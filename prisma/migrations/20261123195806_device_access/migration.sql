-- Bar devices (docs/plans/DEVICE-ACCESS-PLAN.md §14, docs/DEVICES.md): stations and the stations of card groups, the
-- origin, "in progress by" and target (station or bar device, "Für") of queue entries, paired devices with their
-- stations, pairing codes and the failure budget of pairing, staff profiles with PIN (its length for the 6-digit rule of
-- MANAGER members, escalating and hard locks) and operator sessions. One migration for the whole feature (merged from
-- its stages before anything was deployed). Additive only: new enums and tables, nullable columns (`SET NULL` when a
-- user, device, profile or station is deleted; existing rows keep NULL, e.g. queue entries of unknown origin), columns
-- with defaults and new enum values. No statement uses a value added here: Postgres refuses a new enum value in the
-- transaction that adds it. Without devices, profiles and stations nothing changes.

-- CreateEnum
CREATE TYPE "DeviceAccess" AS ENUM ('VIEW', 'ORDER', 'BAR');

-- CreateEnum
CREATE TYPE "DeviceGroupMode" AS ENUM ('ALL', 'HIGHLIGHT', 'ONLY');

-- CreateEnum
CREATE TYPE "DeviceQueueFilter" AS ENUM ('ALL', 'MINE_FIRST', 'MINE_ONLY', 'STATION');

-- AlterEnum
ALTER TYPE "WorkspaceSettingKey" ADD VALUE 'attributeProfiles';
ALTER TYPE "WorkspaceSettingKey" ADD VALUE 'minPinLength';
ALTER TYPE "WorkspaceSettingKey" ADD VALUE 'deviceAutoLockSeconds';

-- AlterEnum
ALTER TYPE "Permission" ADD VALUE 'STATIONS_READ';
ALTER TYPE "Permission" ADD VALUE 'STATIONS_UPDATE';
ALTER TYPE "Permission" ADD VALUE 'DEVICES_READ';
ALTER TYPE "Permission" ADD VALUE 'DEVICES_UPDATE';
ALTER TYPE "Permission" ADD VALUE 'PROFILES_READ';
ALTER TYPE "Permission" ADD VALUE 'PROFILES_UPDATE';

-- AlterTable
ALTER TABLE "CocktailStatisticItem" ADD COLUMN     "deviceId" TEXT,
ADD COLUMN     "profileId" TEXT;

-- AlterTable
ALTER TABLE "CocktailQueue" ADD COLUMN     "createdByDeviceId" TEXT,
ADD COLUMN     "createdByProfileId" TEXT,
ADD COLUMN     "createdByUserId" TEXT,
ADD COLUMN     "inProgressAt" TIMESTAMP(3),
ADD COLUMN     "inProgressByDeviceId" TEXT,
ADD COLUMN     "inProgressByProfileId" TEXT,
ADD COLUMN     "inProgressByUserId" TEXT,
ADD COLUMN     "stationId" TEXT,
ADD COLUMN     "targetDeviceId" TEXT;

-- AlterTable
ALTER TABLE "AuditLog" ADD COLUMN     "deviceId" TEXT,
ADD COLUMN     "profileId" TEXT;

-- CreateTable
CREATE TABLE "BarStation" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "BarStation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CocktailCardGroupStation" (
    "groupId" TEXT NOT NULL,
    "stationId" TEXT NOT NULL,

    CONSTRAINT "CocktailCardGroupStation_pkey" PRIMARY KEY ("groupId","stationId")
);

-- CreateTable
CREATE TABLE "WorkspaceDevice" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "baseAccess" "DeviceAccess" NOT NULL DEFAULT 'BAR',
    "maxRole" "Role" NOT NULL DEFAULT 'MANAGER',
    "requireOperator" BOOLEAN NOT NULL DEFAULT false,
    "groupMode" "DeviceGroupMode" NOT NULL DEFAULT 'ALL',
    "allowShowAll" BOOLEAN NOT NULL DEFAULT true,
    "queueFilter" "DeviceQueueFilter" NOT NULL DEFAULT 'ALL',
    "autoLockSeconds" INTEGER,
    "language" TEXT,
    "theme" TEXT,
    "keepAwake" BOOLEAN NOT NULL DEFAULT true,
    "pairedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "pairedByUserId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "lastSeenAt" TIMESTAMP(3),
    "userAgent" TEXT,
    "revokedAt" TIMESTAMP(3),
    "failedPinAttempts" INTEGER NOT NULL DEFAULT 0,
    "pinFailureWindowStartAt" TIMESTAMP(3),
    "pinLockedUntil" TIMESTAMP(3),

    CONSTRAINT "WorkspaceDevice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkspaceDeviceStation" (
    "deviceId" TEXT NOT NULL,
    "stationId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "WorkspaceDeviceStation_pkey" PRIMARY KEY ("deviceId","stationId")
);

-- CreateTable
CREATE TABLE "DevicePairingCode" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "template" JSONB NOT NULL,
    "maxUses" INTEGER NOT NULL DEFAULT 1,
    "uses" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "DevicePairingCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DevicePairingFailure" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DevicePairingFailure_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkspaceProfile" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "color" TEXT NOT NULL,
    "pinHash" TEXT NOT NULL,
    "pinVersion" INTEGER NOT NULL DEFAULT 1,
    "pinLength" INTEGER,
    "isMemberProfile" BOOLEAN NOT NULL DEFAULT false,
    "linkedUserId" TEXT,
    "archivedAt" TIMESTAMP(3),
    "failedAttempts" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "pinLockLevel" INTEGER NOT NULL DEFAULT 0,
    "pinHardLockedAt" TIMESTAMP(3),
    "lastUsedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkspaceProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkspaceProfileStation" (
    "profileId" TEXT NOT NULL,
    "stationId" TEXT NOT NULL,

    CONSTRAINT "WorkspaceProfileStation_pkey" PRIMARY KEY ("profileId","stationId")
);

-- CreateTable
CREATE TABLE "DeviceOperatorSession" (
    "id" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "profileId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "pinVersion" INTEGER NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastActivityAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "endReason" TEXT,

    CONSTRAINT "DeviceOperatorSession_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BarStation_workspaceId_idx" ON "BarStation"("workspaceId");

-- CreateIndex
CREATE INDEX "CocktailCardGroupStation_stationId_idx" ON "CocktailCardGroupStation"("stationId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceDevice_tokenHash_key" ON "WorkspaceDevice"("tokenHash");

-- CreateIndex
CREATE INDEX "WorkspaceDevice_workspaceId_idx" ON "WorkspaceDevice"("workspaceId");

-- CreateIndex
CREATE INDEX "WorkspaceDeviceStation_stationId_idx" ON "WorkspaceDeviceStation"("stationId");

-- CreateIndex
CREATE UNIQUE INDEX "DevicePairingCode_codeHash_key" ON "DevicePairingCode"("codeHash");

-- CreateIndex
CREATE INDEX "DevicePairingCode_workspaceId_idx" ON "DevicePairingCode"("workspaceId");

-- CreateIndex
CREATE INDEX "DevicePairingFailure_createdAt_idx" ON "DevicePairingFailure"("createdAt");

-- CreateIndex
CREATE INDEX "WorkspaceProfile_workspaceId_idx" ON "WorkspaceProfile"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceProfile_workspaceId_linkedUserId_key" ON "WorkspaceProfile"("workspaceId", "linkedUserId");

-- CreateIndex
CREATE INDEX "WorkspaceProfileStation_stationId_idx" ON "WorkspaceProfileStation"("stationId");

-- CreateIndex
CREATE UNIQUE INDEX "DeviceOperatorSession_tokenHash_key" ON "DeviceOperatorSession"("tokenHash");

-- CreateIndex
CREATE INDEX "DeviceOperatorSession_deviceId_idx" ON "DeviceOperatorSession"("deviceId");

-- CreateIndex
CREATE INDEX "DeviceOperatorSession_profileId_idx" ON "DeviceOperatorSession"("profileId");

-- CreateIndex
CREATE INDEX "DeviceOperatorSession_startedAt_idx" ON "DeviceOperatorSession"("startedAt");

-- CreateIndex
CREATE INDEX "CocktailQueue_targetDeviceId_idx" ON "CocktailQueue"("targetDeviceId");

-- AddForeignKey
ALTER TABLE "BarStation" ADD CONSTRAINT "BarStation_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CocktailCardGroupStation" ADD CONSTRAINT "CocktailCardGroupStation_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "CocktailCardGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CocktailCardGroupStation" ADD CONSTRAINT "CocktailCardGroupStation_stationId_fkey" FOREIGN KEY ("stationId") REFERENCES "BarStation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CocktailStatisticItem" ADD CONSTRAINT "CocktailStatisticItem_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "WorkspaceDevice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CocktailStatisticItem" ADD CONSTRAINT "CocktailStatisticItem_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "WorkspaceProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CocktailQueue" ADD CONSTRAINT "CocktailQueue_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CocktailQueue" ADD CONSTRAINT "CocktailQueue_inProgressByUserId_fkey" FOREIGN KEY ("inProgressByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CocktailQueue" ADD CONSTRAINT "CocktailQueue_createdByDeviceId_fkey" FOREIGN KEY ("createdByDeviceId") REFERENCES "WorkspaceDevice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CocktailQueue" ADD CONSTRAINT "CocktailQueue_inProgressByDeviceId_fkey" FOREIGN KEY ("inProgressByDeviceId") REFERENCES "WorkspaceDevice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CocktailQueue" ADD CONSTRAINT "CocktailQueue_stationId_fkey" FOREIGN KEY ("stationId") REFERENCES "BarStation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CocktailQueue" ADD CONSTRAINT "CocktailQueue_targetDeviceId_fkey" FOREIGN KEY ("targetDeviceId") REFERENCES "WorkspaceDevice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CocktailQueue" ADD CONSTRAINT "CocktailQueue_createdByProfileId_fkey" FOREIGN KEY ("createdByProfileId") REFERENCES "WorkspaceProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CocktailQueue" ADD CONSTRAINT "CocktailQueue_inProgressByProfileId_fkey" FOREIGN KEY ("inProgressByProfileId") REFERENCES "WorkspaceProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "WorkspaceDevice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "WorkspaceProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceDevice" ADD CONSTRAINT "WorkspaceDevice_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceDevice" ADD CONSTRAINT "WorkspaceDevice_pairedByUserId_fkey" FOREIGN KEY ("pairedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceDeviceStation" ADD CONSTRAINT "WorkspaceDeviceStation_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "WorkspaceDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceDeviceStation" ADD CONSTRAINT "WorkspaceDeviceStation_stationId_fkey" FOREIGN KEY ("stationId") REFERENCES "BarStation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DevicePairingCode" ADD CONSTRAINT "DevicePairingCode_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DevicePairingCode" ADD CONSTRAINT "DevicePairingCode_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceProfile" ADD CONSTRAINT "WorkspaceProfile_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceProfile" ADD CONSTRAINT "WorkspaceProfile_linkedUserId_fkey" FOREIGN KEY ("linkedUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceProfileStation" ADD CONSTRAINT "WorkspaceProfileStation_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "WorkspaceProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceProfileStation" ADD CONSTRAINT "WorkspaceProfileStation_stationId_fkey" FOREIGN KEY ("stationId") REFERENCES "BarStation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeviceOperatorSession" ADD CONSTRAINT "DeviceOperatorSession_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "WorkspaceDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeviceOperatorSession" ADD CONSTRAINT "DeviceOperatorSession_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "WorkspaceProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

