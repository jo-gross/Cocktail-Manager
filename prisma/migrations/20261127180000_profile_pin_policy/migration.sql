-- PIN guessing (docs/DEVICES.md "PIN"): escalating and hard locks of profiles, and the length of the current PIN for
-- the 6-digit rule of MANAGER members. Additive only.
ALTER TABLE "WorkspaceProfile" ADD COLUMN "pinLength" INTEGER;
ALTER TABLE "WorkspaceProfile" ADD COLUMN "pinLockLevel" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "WorkspaceProfile" ADD COLUMN "pinHardLockedAt" TIMESTAMP(3);
