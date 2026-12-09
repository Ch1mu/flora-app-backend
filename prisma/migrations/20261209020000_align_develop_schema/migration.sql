ALTER TABLE "UserBranch" DROP CONSTRAINT "UserBranch_branchId_fkey";
ALTER TABLE "UserBranch" DROP CONSTRAINT "UserBranch_userId_fkey";
ALTER TABLE "TenantConfiguration" ALTER COLUMN "updatedAt" DROP DEFAULT;
DROP TYPE "PaymentMethod";
ALTER TABLE "UserBranch" ADD CONSTRAINT "UserBranch_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UserBranch" ADD CONSTRAINT "UserBranch_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
