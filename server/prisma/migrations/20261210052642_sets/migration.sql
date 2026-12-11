-- Inventory rows become numbered SETS; emails + encrypted credentials move into SetItem.

CREATE TABLE "SetItem" (
    "id" TEXT NOT NULL,
    "inventoryId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "credentialEnc" TEXT,
    "credentialIv" TEXT,
    "credentialTag" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SetItem_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SetItem_email_idx" ON "SetItem"("email");
CREATE UNIQUE INDEX "SetItem_inventoryId_email_key" ON "SetItem"("inventoryId", "email");
ALTER TABLE "SetItem" ADD CONSTRAINT "SetItem_inventoryId_fkey" FOREIGN KEY ("inventoryId") REFERENCES "Inventory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Preserve existing data: each old single-email row becomes a set containing that one email.
INSERT INTO "SetItem" ("id","inventoryId","email","credentialEnc","credentialIv","credentialTag")
SELECT gen_random_uuid()::text, "id", "internalRef", "credentialEnc", "credentialIv", "credentialTag" FROM "Inventory";

UPDATE "Inventory" SET "inventoryCode" = 'SET-' || lpad(substring("inventoryCode" from 5)::int::text, 3, '0')
WHERE "inventoryCode" LIKE 'INV-%';

ALTER TABLE "Inventory" DROP CONSTRAINT IF EXISTS "Inventory_wiped_has_no_credential";
ALTER TABLE "Inventory" DROP COLUMN "credentialEnc", DROP COLUMN "credentialIv", DROP COLUMN "credentialTag";
