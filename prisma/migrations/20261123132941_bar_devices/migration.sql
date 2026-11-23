-- Bar devices (docs/DEVICES.md, docs/plans/DEVICE-ACCESS-PLAN.md §4, §5, §14): paired devices, their stations,
-- pairing codes and the global failure budget of the pairing endpoint. Additive only: new tables, nullable columns
-- (`SET NULL` when a device or station is deleted) and new enum values. Without devices nothing changes.

-- CreateEnum
CREATE TYPE "DeviceAccess" AS ENUM ('VIEW', 'ORDER', 'BAR');

-- CreateEnum
CREATE TYPE "DeviceGroupMode" AS ENUM ('ALL', 'HIGHLIGHT', 'ONLY');

-- CreateEnum
CREATE TYPE "DeviceQueueFilter" AS ENUM ('ALL', 'MINE_FIRST', 'MINE_ONLY', 'STATION');

-- AlterEnum
ALTER TYPE "Permission" ADD VALUE 'DEVICES_READ';
ALTER TYPE "Permission" ADD VALUE 'DEVICES_UPDATE';

-- AlterTable
ALTER TABLE "AuditLog" ADD COLUMN     "deviceId" TEXT;

-- AlterTable
ALTER TABLE "CocktailQueue" ADD COLUMN     "createdByDeviceId" TEXT,
ADD COLUMN     "inProgressByDeviceId" TEXT,
ADD COLUMN     "stationId" TEXT;

-- AlterTable
ALTER TABLE "CocktailStatisticItem" ADD COLUMN     "deviceId" TEXT;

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

-- AddForeignKey
ALTER TABLE "CocktailStatisticItem" ADD CONSTRAINT "CocktailStatisticItem_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "WorkspaceDevice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CocktailQueue" ADD CONSTRAINT "CocktailQueue_createdByDeviceId_fkey" FOREIGN KEY ("createdByDeviceId") REFERENCES "WorkspaceDevice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CocktailQueue" ADD CONSTRAINT "CocktailQueue_inProgressByDeviceId_fkey" FOREIGN KEY ("inProgressByDeviceId") REFERENCES "WorkspaceDevice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CocktailQueue" ADD CONSTRAINT "CocktailQueue_stationId_fkey" FOREIGN KEY ("stationId") REFERENCES "BarStation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "WorkspaceDevice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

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
