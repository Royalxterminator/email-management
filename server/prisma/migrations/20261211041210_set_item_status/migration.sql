-- CreateEnum
CREATE TYPE "SetItemStatus" AS ENUM ('ACTIVE', 'HOLD', 'WIPED', 'ISSUE', 'REMOVED');

-- AlterTable
ALTER TABLE "SetItem" ADD COLUMN     "status" "SetItemStatus" NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN     "statusReason" TEXT,
ADD COLUMN     "statusUpdatedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "SetItem_status_idx" ON "SetItem"("status");
