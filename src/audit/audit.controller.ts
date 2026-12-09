import {
  Controller,
  Get,
  NotFoundException,
  Param,
  Query,
  BadRequestException,
  ParseUUIDPipe,
} from "@nestjs/common";
import { Type } from "class-transformer";
import {
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Min,
} from "class-validator";
import { Prisma } from "@prisma/client";
import { PaginationQueryDto } from "../common/dto/pagination-query.dto";
import { buildDateRange } from "../common/utils/date-range";
import {
  buildPaginatedResponse,
  getPagination,
} from "../common/utils/pagination";
import { PrismaService } from "../prisma/prisma.service";

class AuditQueryDto extends PaginationQueryDto {
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
  @IsOptional() @IsString() @Length(1, 120) search?: string;
  @IsOptional()
  @IsIn([
    "CREATE",
    "UPDATE",
    "DELETE",
    "IMPORT",
    "CONVERT",
    "LOGIN",
    "LOGOUT",
    "READ",
    "DATABASE",
  ])
  action?: string;
  @IsOptional() @IsIn(["SUCCESS", "FAILURE"]) outcome?: string;
  @IsOptional() @IsString() @Length(1, 60) resource?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) actorId?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) branchId?: number;
}
const resourceModels: Record<string, string[]> = {
  sales: ["Sale", "SaleItem"],
  orders: ["Order", "OrderItem"],
  stock: ["StockItem", "BranchStock"],
  cash: ["CashMovement", "CashClosure"],
  expenses: ["Expense"],
  categories: ["ProductCategory"],
  suppliers: ["Supplier"],
  administration: ["User", "UserBranch", "TenantConfiguration"],
  branches: ["Branch"],
};
@Controller("audit")
export class AuditController {
  constructor(private readonly prisma: PrismaService) {}
  @Get()
  async list(@Query() query: AuditQueryDto) {
    if (query.from && query.to && query.from > query.to)
      throw new BadRequestException(
        "La fecha inicial debe ser anterior a la final",
      );
    const { page, limit, skip, take } = getPagination(query);
    const where: Prisma.AuditOperationWhereInput = {
      ...(query.action
        ? { action: query.action }
        : { OR: [{ action: { not: "READ" } }, { outcome: "FAILURE" }] }),
      ...(query.outcome ? { outcome: query.outcome } : {}),
      ...(query.actorId ? { actorId: query.actorId } : {}),
      ...(query.from || query.to
        ? { occurredAt: buildDateRange(query.from, query.to) }
        : {}),
      AND: [
        ...(query.resource
          ? [
              {
                OR: [
                  { resource: query.resource },
                  {
                    changes: {
                      some: {
                        resource: {
                          in: resourceModels[query.resource] ?? [
                            query.resource,
                          ],
                        },
                      },
                    },
                  },
                ],
              },
            ]
          : []),
        ...(query.branchId
          ? [
              {
                OR: [
                  { branchId: query.branchId },
                  { changes: { some: { branchId: query.branchId } } },
                ],
              },
            ]
          : []),
        ...(query.search
          ? [
              {
                OR: [
                  {
                    actorName: {
                      contains: query.search,
                      mode: "insensitive" as const,
                    },
                  },
                  {
                    actorEmail: {
                      contains: query.search,
                      mode: "insensitive" as const,
                    },
                  },
                  {
                    subject: {
                      contains: query.search,
                      mode: "insensitive" as const,
                    },
                  },
                  {
                    changes: {
                      some: {
                        OR: [
                          {
                            entityLabel: {
                              contains: query.search,
                              mode: "insensitive" as const,
                            },
                          },
                          { recordId: { contains: query.search } },
                        ],
                      },
                    },
                  },
                ],
              },
            ]
          : []),
      ],
    };
    const [data, total] = await this.prisma.$transaction([
      this.prisma.auditOperation.findMany({
        where,
        skip,
        take,
        orderBy: [{ occurredAt: "desc" }, { id: "desc" }],
        include: { _count: { select: { changes: true } } },
      }),
      this.prisma.auditOperation.count({ where }),
    ]);
    return buildPaginatedResponse(data, total, page, limit);
  }
  @Get(":id")
  async detail(
    @Param("id", new ParseUUIDPipe()) id: string,
    @Query() query: PaginationQueryDto,
  ) {
    const operation = await this.prisma.auditOperation.findUnique({
      where: { id },
    });
    if (!operation) throw new NotFoundException("Operación no encontrada");
    const { page, limit, skip, take } = getPagination(query);
    const [changes, total] = await this.prisma.$transaction([
      this.prisma.auditChange.findMany({
        where: { operationId: id },
        skip,
        take,
        orderBy: { id: "asc" },
      }),
      this.prisma.auditChange.count({ where: { operationId: id } }),
    ]);
    return {
      operation,
      changes: buildPaginatedResponse(
        changes.map((change) => ({ ...change, id: change.id.toString() })),
        total,
        page,
        limit,
      ),
    };
  }
}
