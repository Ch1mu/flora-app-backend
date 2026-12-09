CREATE TABLE "BranchStock" (
  "stockItemId" INTEGER NOT NULL,
  "branchId" INTEGER NOT NULL,
  "units" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BranchStock_pkey" PRIMARY KEY ("stockItemId", "branchId"),
  CONSTRAINT "BranchStock_stockItemId_fkey" FOREIGN KEY ("stockItemId") REFERENCES "StockItem"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "BranchStock_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "BranchStock_units_check" CHECK ("units" >= 0)
);
CREATE INDEX "BranchStock_branchId_units_idx" ON "BranchStock"("branchId", "units");
UPDATE "TenantConfiguration" SET "settings" = jsonb_set("settings", '{inventory}', '{"mode":"SHARED"}'::jsonb)
WHERE NOT ("settings" ? 'inventory');
