-- AlterTable
ALTER TABLE "SetItem" ADD COLUMN     "reportedByBuyerId" TEXT;

-- AddForeignKey
ALTER TABLE "SetItem" ADD CONSTRAINT "SetItem_reportedByBuyerId_fkey" FOREIGN KEY ("reportedByBuyerId") REFERENCES "BuyerProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;
