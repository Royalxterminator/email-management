-- DropIndex
DROP INDEX "Inventory_inventoryCode_key";

-- CreateIndex
CREATE INDEX "Inventory_inventoryCode_idx" ON "Inventory"("inventoryCode");
