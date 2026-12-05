-- "Neu koppeln": a pairing code can re-pair an existing device instead of creating one. Additive only; existing codes
-- keep NULL and create devices as before.
-- AlterTable
ALTER TABLE "DevicePairingCode" ADD COLUMN "deviceId" TEXT;

-- CreateIndex
CREATE INDEX "DevicePairingCode_deviceId_idx" ON "DevicePairingCode"("deviceId");

-- AddForeignKey
ALTER TABLE "DevicePairingCode" ADD CONSTRAINT "DevicePairingCode_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "WorkspaceDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
