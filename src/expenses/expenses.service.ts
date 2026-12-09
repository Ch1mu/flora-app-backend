import { requireEnabledPayment } from '../common/payment-method';
import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { BranchesService } from '../branches/branches.service';
import {
  buildPaginatedResponse,
  getPagination,
} from '../common/utils/pagination';
import { PrismaService } from '../prisma/prisma.service';
import { CreateExpenseDto } from './dto/create-expense.dto';
import { QueryExpensesDto } from './dto/query-expenses.dto';
import { UpdateExpenseDto } from './dto/update-expense.dto';

@Injectable()
export class ExpensesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly branchesService: BranchesService,
  ) {}

  async create(dto: CreateExpenseDto, createdByUserId?: number) {
    if (dto.paymentMethod) requireEnabledPayment(dto.paymentMethod);
    if (dto.branchId) await this.branchesService.ensureExists(dto.branchId);
    if (dto.supplierId) await this.ensureSupplier(dto.supplierId);
    return this.prisma.expense.create({
      data: {
        ...dto,
        date: dto.date ? new Date(dto.date) : undefined,
        createdByUserId,
      },
      include: this.expenseInclude,
    });
  }

  async findAll(query: QueryExpensesDto) {
    const date = buildExpenseDateRange(query.from, query.to);
    const where: Prisma.ExpenseWhereInput = {
      ...(query.branchId ? { branchId: query.branchId } : {}),
      ...(query.supplierId ? { supplierId: query.supplierId } : {}),
      ...(query.search
        ? { name: { contains: query.search, mode: 'insensitive' } }
        : {}),
      ...(query.invoiceType?.trim()
        ? {
            invoiceType: {
              equals: query.invoiceType.trim(),
              mode: 'insensitive',
            },
          }
        : {}),
      ...(date ? { date } : {}),
    };
    const { page, limit, skip, take } = getPagination(query);
    const [data, total, aggregate] = await this.prisma.$transaction([
      this.prisma.expense.findMany({
        where,
        include: this.expenseInclude,
        orderBy: { date: 'desc' },
        skip,
        take,
      }),
      this.prisma.expense.count({ where }),
      this.prisma.expense.aggregate({ where, _sum: { amount: true } }),
    ]);
    return {
      ...buildPaginatedResponse(data, total, page, limit),
      summary: { totalAmount: aggregate._sum.amount ?? 0, count: total },
    };
  }

  async findOne(id: number) {
    const expense = await this.prisma.expense.findUnique({
      where: { id },
      include: this.expenseInclude,
    });
    if (!expense) throw new NotFoundException('Gasto no encontrado');
    return expense;
  }

  async update(id: number, dto: UpdateExpenseDto) {
    if (dto.paymentMethod) requireEnabledPayment(dto.paymentMethod);
    await this.findOne(id);
    if (dto.branchId) await this.branchesService.ensureExists(dto.branchId);
    if (dto.supplierId) await this.ensureSupplier(dto.supplierId);
    return this.prisma.expense.update({
      where: { id },
      data: {
        ...dto,
        date: dto.date ? new Date(dto.date) : undefined,
      },
      include: this.expenseInclude,
    });
  }

  async remove(id: number) {
    await this.findOne(id);
    return this.prisma.expense.delete({ where: { id } });
  }

  private readonly expenseInclude = {
    branch: true,
    supplier: true,
    createdBy: { select: { id: true, name: true, email: true } },
  };

  private async ensureSupplier(id: number) {
    const supplier = await this.prisma.supplier.findUnique({ where: { id } });
    if (!supplier) throw new NotFoundException('Proveedor no encontrado');
  }
}

function buildExpenseDateRange(from?: string, to?: string) {
  if (!from && !to) return undefined;

  return {
    ...(from ? { gte: parseExpenseDate(from, false) } : {}),
    ...(to ? { lte: parseExpenseDate(to, true) } : {}),
  };
}

function parseExpenseDate(value: string, endOfDay: boolean) {
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!dateOnly) return new Date(value);

  return new Date(
    Date.UTC(
      Number(dateOnly[1]),
      Number(dateOnly[2]) - 1,
      Number(dateOnly[3]),
      endOfDay ? 23 : 0,
      endOfDay ? 59 : 0,
      endOfDay ? 59 : 0,
      endOfDay ? 999 : 0,
    ),
  );
}
