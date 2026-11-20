-- Bar stations (docs/plans/DEVICE-ACCESS-PLAN.md §7): work areas of a bar and their card groups. Additive only;
-- without stations nothing changes.

-- AlterEnum
ALTER TYPE "Permission" ADD VALUE 'STATIONS_READ';
ALTER TYPE "Permission" ADD VALUE 'STATIONS_UPDATE';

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

-- CreateIndex
CREATE INDEX "BarStation_workspaceId_idx" ON "BarStation"("workspaceId");

-- CreateIndex
CREATE INDEX "CocktailCardGroupStation_stationId_idx" ON "CocktailCardGroupStation"("stationId");

-- AddForeignKey
ALTER TABLE "BarStation" ADD CONSTRAINT "BarStation_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CocktailCardGroupStation" ADD CONSTRAINT "CocktailCardGroupStation_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "CocktailCardGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CocktailCardGroupStation" ADD CONSTRAINT "CocktailCardGroupStation_stationId_fkey" FOREIGN KEY ("stationId") REFERENCES "BarStation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
