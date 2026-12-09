import { InventoryService } from '../stock/inventory.service';
import { Injectable } from '@nestjs/common';
import { OrderStatus, Prisma } from '@prisma/client';
import {
  fromPrismaPaymentMethod,
  toPrismaPaymentMethod,
} from '../common/payment-method';
import { buildDateRange } from '../common/utils/date-range';
import { PrismaService } from '../prisma/prisma.service';
import { QueryLowStockDto } from './dto/query-low-stock.dto';
import { QueryReportsDto } from './dto/query-reports.dto';

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService = new InventoryService(prisma),
  ) {}

  async salesTotal(query: QueryReportsDto) {
    const where = this.buildSaleWhere(query);
    const result = await this.prisma.sale.aggregate({
      where,
      _sum: { amount: true },
      _count: true,
    });
    return { total: result._sum.amount ?? 0, salesCount: result._count };
  }

  async paymentMethods(query: QueryReportsDto) {
    const rows = await this.prisma.sale.groupBy({
      by: ['paymentMethod'],
      where: this.buildSaleWhere(query),
      _sum: { amount: true },
      _count: true,
    });
    return rows.map((row) => ({
      paymentMethod: fromPrismaPaymentMethod(row.paymentMethod),
      total: row._sum.amount ?? 0,
      salesCount: row._count,
    }));
  }

  async lowStock(query: QueryLowStockDto) {
    const mode = this.inventory.mode();
    const branchId = await this.inventory.branch(query.branchId, mode);
    const threshold = query.threshold ?? 5;
    const where: Prisma.StockItemWhereInput =
      mode === 'SHARED'
        ? { units: { lte: threshold } }
        : {
            NOT: {
              branchStocks: {
                some: { branchId: branchId!, units: { gt: threshold } },
              },
            },
          };
    const items = await this.prisma.stockItem.findMany({
      where,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return (
      await this.inventory.project(items, branchId, this.prisma, mode)
    ).sort((a, b) => a.units - b.units || a.name.localeCompare(b.name));
  }

  pendingOrders(query: QueryReportsDto) {
    return this.prisma.order.findMany({
      where: {
        status: OrderStatus.PENDING,
        ...(query.branchId ? { branchId: query.branchId } : {}),
      },
      include: { branch: true },
      orderBy: { dueDate: 'asc' },
    });
  }

  async salesByCategory(query: QueryReportsDto) {
    const saleWhere = this.buildSaleWhere(query);
    const items = await this.prisma.saleItem.groupBy({
      by: ['stockItemId'],
      where: { sale: saleWhere },
      _sum: { subtotal: true, units: true },
    });
    const products = await this.prisma.stockItem.findMany({
      where: {
        id: {
          in: items.flatMap((item) =>
            item.stockItemId === null ? [] : [item.stockItemId],
          ),
        },
      },
      select: {
        id: true,
        categoryId: true,
        category: true,
        categoryRef: { select: { name: true } },
      },
    });
    const productById = new Map(
      products.map((product) => [product.id, product]),
    );

    const byCategory = new Map<
      string,
      {
        categoryId: number | null;
        category: string;
        total: number;
        units: number;
      }
    >();

    for (const item of items) {
      const stockItem =
        item.stockItemId === null
          ? undefined
          : productById.get(item.stockItemId);
      const categoryId = stockItem?.categoryId ?? null;
      const category =
        stockItem?.categoryRef?.name ?? stockItem?.category ?? 'Sin categoria';
      const key = categoryId ? `id:${categoryId}` : `name:${category}`;
      const current = byCategory.get(key) ?? {
        categoryId,
        category,
        total: 0,
        units: 0,
      };
      current.total += item._sum.subtotal ?? 0;
      current.units += item._sum.units ?? 0;
      byCategory.set(key, current);
    }

    const grandTotal = [...byCategory.values()].reduce(
      (sum, row) => sum + row.total,
      0,
    );
    return [...byCategory.values()]
      .map((row) => ({
        ...row,
        percentage:
          grandTotal > 0
            ? Math.round((row.total / grandTotal) * 10000) / 100
            : 0,
      }))
      .sort((a, b) => b.total - a.total);
  }

  private buildSaleWhere(query: QueryReportsDto): Prisma.SaleWhereInput {
    return {
      ...(query.branchId ? { branchId: query.branchId } : {}),
      ...(query.paymentMethod
        ? { paymentMethod: toPrismaPaymentMethod(query.paymentMethod) }
        : {}),
      ...(buildDateRange(query.from, query.to)
        ? { date: buildDateRange(query.from, query.to) }
        : {}),
    };
  }
}
