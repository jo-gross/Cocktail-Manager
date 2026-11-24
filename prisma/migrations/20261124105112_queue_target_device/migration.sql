-- Order routing ("Für", docs/DEVICES.md): a queue entry may be queued for one bar device instead of a station. Additive
-- only: existing entries keep no target device.
-- AlterTable
ALTER TABLE "CocktailQueue" ADD COLUMN     "targetDeviceId" TEXT;

-- CreateIndex
CREATE INDEX "CocktailQueue_targetDeviceId_idx" ON "CocktailQueue"("targetDeviceId");

-- AddForeignKey
ALTER TABLE "CocktailQueue" ADD CONSTRAINT "CocktailQueue_targetDeviceId_fkey" FOREIGN KEY ("targetDeviceId") REFERENCES "WorkspaceDevice"("id") ON DELETE SET NULL ON UPDATE CASCADE;
