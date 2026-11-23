-- Profiles with PIN and operator sessions on bar devices (docs/DEVICES.md "Operators", docs/plans/DEVICE-ACCESS-PLAN.md
-- §4.3, §6, §9, §14). Additive only: new tables, nullable columns (`SET NULL` when a profile is deleted), new columns
-- with defaults and new enum values. Without profiles nothing changes.

-- AlterEnum
ALTER TYPE "Permission" ADD VALUE 'PROFILES_READ';
ALTER TYPE "Permission" ADD VALUE 'PROFILES_UPDATE';

-- AlterEnum
ALTER TYPE "WorkspaceSettingKey" ADD VALUE 'attributeProfiles';
ALTER TYPE "WorkspaceSettingKey" ADD VALUE 'minPinLength';
ALTER TYPE "WorkspaceSettingKey" ADD VALUE 'deviceAutoLockSeconds';

-- AlterTable
ALTER TABLE "AuditLog" ADD COLUMN     "profileId" TEXT;

-- AlterTable
ALTER TABLE "CocktailQueue" ADD COLUMN     "createdByProfileId" TEXT,
ADD COLUMN     "inProgressByProfileId" TEXT;

-- AlterTable
ALTER TABLE "CocktailStatisticItem" ADD COLUMN     "profileId" TEXT;

-- AlterTable
ALTER TABLE "WorkspaceDevice" ADD COLUMN     "failedPinAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "pinFailureWindowStartAt" TIMESTAMP(3),
ADD COLUMN     "pinLockedUntil" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "WorkspaceProfile" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "color" TEXT NOT NULL,
    "pinHash" TEXT NOT NULL,
    "pinVersion" INTEGER NOT NULL DEFAULT 1,
    "isMemberProfile" BOOLEAN NOT NULL DEFAULT false,
    "linkedUserId" TEXT,
    "archivedAt" TIMESTAMP(3),
    "failedAttempts" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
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

-- AddForeignKey
ALTER TABLE "CocktailStatisticItem" ADD CONSTRAINT "CocktailStatisticItem_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "WorkspaceProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CocktailQueue" ADD CONSTRAINT "CocktailQueue_createdByProfileId_fkey" FOREIGN KEY ("createdByProfileId") REFERENCES "WorkspaceProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CocktailQueue" ADD CONSTRAINT "CocktailQueue_inProgressByProfileId_fkey" FOREIGN KEY ("inProgressByProfileId") REFERENCES "WorkspaceProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "WorkspaceProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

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
