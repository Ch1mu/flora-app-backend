import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { currentTenant, InventoryMode } from '../platform/context';
import { PrismaService } from '../prisma/prisma.service';
type InventoryDb = Pick<Prisma.TransactionClient, 'branch' | 'branchStock'>;
@Injectable()
export class InventoryService {
  constructor(private readonly prisma: PrismaService) {}
  mode(): InventoryMode {
    return currentTenant().settings?.inventory?.mode ?? 'SHARED';
  }
  async lock(tx: Prisma.TransactionClient): Promise<InventoryMode> {
    const rows = await tx.$queryRaw<
      Array<{ settings: Prisma.JsonValue }>
    >`SELECT "settings" FROM "TenantConfiguration" WHERE "id" = 'default' FOR SHARE`;
    if (!rows.length)
      throw new Error('Configuración de inventario no disponible');
    return (rows[0].settings as any).inventory?.mode ?? 'SHARED';
  }
  async branch(
    branchId?: number,
    mode = this.mode(),
    db: InventoryDb = this.prisma,
  ) {
    if (!branchId) {
      if (mode === 'PER_BRANCH')
        throw new BadRequestException(
          'Seleccione una sucursal para consultar o modificar sus existencias',
        );
      return undefined;
    }
    const actor = currentTenant().actor;
    if (
      !actor ||
      (actor.role !== 'ADMIN' && !actor.branchIds.includes(branchId))
    )
      throw new ForbiddenException('Sucursal no autorizada');
    if (!(await db.branch.findUnique({ where: { id: branchId } })))
      throw new NotFoundException('Sucursal no encontrada');
    return branchId;
  }
  async project<T extends { id: number; units: number }>(
    items: T[],
    branchId?: number,
    db: InventoryDb = this.prisma,
    mode = this.mode(),
  ): Promise<T[]> {
    if (mode === 'SHARED') return items;
    if (!branchId) throw new BadRequestException('Seleccione una sucursal');
    const balances = await db.branchStock.findMany({
      where: { branchId, stockItemId: { in: items.map((item) => item.id) } },
    });
    const byProduct = new Map(
      balances.map((balance) => [balance.stockItemId, balance.units]),
    );
    return items.map((item) => ({
      ...item,
      branchId,
      units: byProduct.get(item.id) ?? 0,
    }));
  }
  validateUnits(units: number) {
    if (!Number.isInteger(units) || units < 0 || units > 2147483647)
      throw new BadRequestException(
        'Las existencias deben ser enteros entre 0 y 2147483647',
      );
  }
  async set(
    tx: Prisma.TransactionClient,
    stockItemId: number,
    units: number,
    branchId: number | undefined,
    mode: InventoryMode,
  ) {
    this.validateUnits(units);
    if (mode === 'SHARED')
      return tx.stockItem.update({
        where: { id: stockItemId },
        data: { units },
      });
    if (!branchId) throw new BadRequestException('Seleccione una sucursal');
    return tx.branchStock.upsert({
      where: { stockItemId_branchId: { stockItemId, branchId } },
      create: { stockItemId, branchId, units },
      update: { units },
    });
  }
  async configure(
    tx: Prisma.TransactionClient,
    next: InventoryMode,
    targetBranchId?: number,
  ) {
    const rows = await tx.$queryRaw<
      Array<{ settings: Prisma.JsonValue }>
    >`SELECT "settings" FROM "TenantConfiguration" WHERE "id" = 'default' FOR UPDATE`;
    if (!rows.length)
      throw new Error('Configuración de inventario no disponible');
    const previous: InventoryMode =
      (rows[0].settings as any).inventory?.mode ?? 'SHARED';
    if (previous === next) return;
    if (next === 'PER_BRANCH') {
      if (!targetBranchId)
        throw new BadRequestException(
          'Seleccione la sucursal que recibirá las existencias compartidas actuales',
        );
      await this.branch(targetBranchId, 'PER_BRANCH', tx);
      await tx.branchStock.deleteMany();
      await tx.$executeRaw`INSERT INTO "BranchStock" ("stockItemId", "branchId", "units", "createdAt", "updatedAt") SELECT "id", ${targetBranchId}, "units", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP FROM "StockItem" WHERE "units" <> 0`;
      await tx.stockItem.updateMany({ data: { units: 0 } });
    } else {
      await tx.$executeRaw`UPDATE "StockItem" AS product SET "units" = COALESCE((SELECT SUM(balance."units") FROM "BranchStock" AS balance WHERE balance."stockItemId" = product."id"), 0)`;
      await tx.branchStock.deleteMany();
    }
  }
}
