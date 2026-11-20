-- Queue origin and "in progress by" (docs/plans/DEVICE-ACCESS-PLAN.md, section 8.1). Additive only: nullable columns,
-- removed users leave NULL behind. Existing items keep NULL (unknown origin).

-- AlterTable
ALTER TABLE "CocktailQueue" ADD COLUMN     "createdByUserId" TEXT,
ADD COLUMN     "inProgressAt" TIMESTAMP(3),
ADD COLUMN     "inProgressByUserId" TEXT;

-- AddForeignKey
ALTER TABLE "CocktailQueue" ADD CONSTRAINT "CocktailQueue_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CocktailQueue" ADD CONSTRAINT "CocktailQueue_inProgressByUserId_fkey" FOREIGN KEY ("inProgressByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
