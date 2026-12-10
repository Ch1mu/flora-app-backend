import { InventoryService } from './inventory.service';
import { priceFromCost } from '../platform/pricing';
import { readStockExcel, StockImportRow } from './stock-excel';
import { ImportStockExcelDto } from './dto/import-stock-excel.dto';
import { currentTenant, InventoryMode } from '../platform/context';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  buildPaginatedResponse,
  getPagination,
} from '../common/utils/pagination';
import { PrismaService } from '../prisma/prisma.service';
import { CreateStockItemDto } from './dto/create-stock-item.dto';
import { ImportStockPdfDto } from './dto/import-stock-pdf.dto';
import { QueryStockDto } from './dto/query-stock.dto';
import { UpdateStockItemDto } from './dto/update-stock-item.dto';
import { UpdateStockUnitsDto } from './dto/update-stock-units.dto';

@Injectable()
export class StockService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService = new InventoryService(prisma),
  ) {}

  async create(dto: CreateStockItemDto) {
    this.inventory.validateUnits(dto.units ?? 0);
    const category = await this.resolveCategory(dto.categoryId, dto.category);
    const finalPrice =
      dto.finalPrice ?? dto.price ?? priceFromCost(dto.costPrice ?? 0);
    return this.prisma.$transaction(async (tx) => {
      const mode = await this.inventory.lock(tx);
      const branchId = await this.inventory.branch(dto.branchId, mode, tx);
      const item = await tx.stockItem.create({
        data: {
          name: dto.name,
          category: category.name,
          categoryId: category.id,
          units: mode === 'SHARED' ? (dto.units ?? 0) : 0,
          priority: dto.priority,
          costPrice: dto.costPrice,
          finalPrice,
          price: finalPrice,
        },
        include: { categoryRef: true },
      });
      if (mode === 'PER_BRANCH')
        await this.inventory.set(tx, item.id, dto.units ?? 0, branchId, mode);
      return (await this.inventory.project([item], branchId, tx, mode))[0];
    });
  }
  async findAll(query: QueryStockDto) {
    const mode = this.inventory.mode();
    const branchId = await this.inventory.branch(query.branchId, mode);
    const where: Prisma.StockItemWhereInput = {
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
    };
    const { page, limit, skip, take } = getPagination(query);
    if (query.search) {
      const searchTokens = tokenizeSearch(query.search);
      const conditions = [Prisma.sql`TRUE`];
      if (query.categoryId)
        conditions.push(Prisma.sql`"categoryId" = ${query.categoryId}`);
      // Match the existing JS normalization in Postgres before transferring rows.
      const normalizedName = Prisma.sql`regexp_replace(
        lower(regexp_replace(normalize("name", NFD), U&'[\\0300-\\036f]', '', 'g')),
        '[^a-z0-9]+', ' ', 'g'
      )`;
      for (const token of searchTokens) {
        conditions.push(Prisma.sql`strpos(${normalizedName}, ${token}) > 0`);
      }
      const filter = Prisma.join(conditions, ' AND ');
      const [ids, counts] = await this.prisma.$transaction([
        this.prisma.$queryRaw<Array<{ id: number }>>(Prisma.sql`
          SELECT "id" FROM "StockItem" WHERE ${filter}
          ORDER BY "priority" ASC, "name" ASC, "id" ASC
          LIMIT ${take} OFFSET ${skip}
        `),
        this.prisma.$queryRaw<Array<{ total: bigint }>>(Prisma.sql`
          SELECT COUNT(*) AS total FROM "StockItem" WHERE ${filter}
        `),
      ]);
      const items = await this.prisma.stockItem.findMany({
        where: { id: { in: ids.map((item) => item.id) } },
        include: { categoryRef: true },
        orderBy: [{ priority: 'asc' }, { name: 'asc' }, { id: 'asc' }],
      });
      return buildPaginatedResponse(
        await this.inventory.project(items, branchId, this.prisma, mode),
        Number(counts[0].total),
        page,
        limit,
      );
    }

    const [data, total] = await this.prisma.$transaction([
      this.prisma.stockItem.findMany({
        where,
        include: { categoryRef: true },
        orderBy: [{ priority: 'asc' }, { name: 'asc' }, { id: 'asc' }],
        skip,
        take,
      }),
      this.prisma.stockItem.count({ where }),
    ]);
    return buildPaginatedResponse(
      await this.inventory.project(data, branchId, this.prisma, mode),
      total,
      page,
      limit,
    );
  }

  async findOne(id: number, requestedBranchId?: number) {
    const mode = this.inventory.mode();
    const branchId = await this.inventory.branch(requestedBranchId, mode);
    const item = await this.prisma.stockItem.findUnique({
      where: { id },
      include: { categoryRef: true },
    });
    if (!item) throw new NotFoundException('Producto de stock no encontrado');
    return (
      await this.inventory.project([item], branchId, this.prisma, mode)
    )[0];
  }
  async update(id: number, dto: UpdateStockItemDto) {
    if (dto.units !== undefined) this.inventory.validateUnits(dto.units);
    const category =
      dto.categoryId || dto.category
        ? await this.resolveCategory(dto.categoryId, dto.category)
        : undefined;
    const finalPrice =
      dto.finalPrice ??
      dto.price ??
      (dto.costPrice !== undefined ? priceFromCost(dto.costPrice) : undefined);
    return this.prisma.$transaction(async (tx) => {
      const mode = await this.inventory.lock(tx);
      const branchId = await this.inventory.branch(dto.branchId, mode, tx);
      if (!(await tx.stockItem.findUnique({ where: { id } })))
        throw new NotFoundException('Producto de stock no encontrado');
      const item = await tx.stockItem.update({
        where: { id },
        data: {
          name: dto.name,
          category: category?.name,
          categoryId: category?.id,
          units: mode === 'SHARED' ? dto.units : undefined,
          priority: dto.priority,
          costPrice: dto.costPrice,
          finalPrice,
          price: finalPrice,
        },
        include: { categoryRef: true },
      });
      if (mode === 'PER_BRANCH' && dto.units !== undefined)
        await this.inventory.set(tx, id, dto.units, branchId, mode);
      return (await this.inventory.project([item], branchId, tx, mode))[0];
    });
  }
  updateUnits(id: number, dto: UpdateStockUnitsDto) {
    return this.update(id, { units: dto.units, branchId: dto.branchId });
  }
  async remove(id: number) {
    return this.prisma.$transaction(async (tx) => {
      await this.inventory.lock(tx);
      if (!(await tx.stockItem.findUnique({ where: { id } })))
        throw new NotFoundException('Producto de stock no encontrado');
      if ((await tx.saleItem.count({ where: { stockItemId: id } })) > 0)
        throw new BadRequestException(
          'No se puede eliminar un producto que ya fue usado en ventas',
        );
      if ((await tx.orderItem.count({ where: { stockItemId: id } })) > 0)
        throw new BadRequestException(
          'No se puede eliminar un producto que esta usado en pedidos',
        );
      return tx.stockItem.delete({ where: { id } });
    });
  }
  async importPdf(
    file: Express.Multer.File | undefined,
    dto: ImportStockPdfDto,
  ) {
    if (!file)
      throw new BadRequestException(
        'Debe enviar un archivo PDF en el campo file',
      );
    if (file.mimetype !== 'application/pdf')
      throw new BadRequestException('El archivo debe ser PDF');

    const rows = await this.extractStockRowsFromPdf(file.buffer);
    if (rows.length === 0)
      throw new BadRequestException(
        'No se encontraron productos para importar',
      );

    return this.importStockRows(
      rows,
      (sourcePrice) => priceFromCost(sourcePrice, 'pdf'),
      'sourcePrice / ' +
        currentTenant().settings!.pricing.pdfDivisor +
        ' * ' +
        currentTenant().settings!.pricing.multiplier,
      'pdf',
    );
  }

  async importExcel(
    file: Express.Multer.File | undefined,
    dto: ImportStockExcelDto = {},
  ) {
    if (!file)
      throw new BadRequestException(
        'Debe enviar un archivo Excel en el campo file',
      );
    if (!isExcelFile(file))
      throw new BadRequestException('El archivo debe ser un Excel .xlsx');

    const rows = await this.extractStockRowsFromExcel(file.buffer);
    if (rows.length === 0)
      throw new BadRequestException(
        'No se encontraron productos para importar',
      );

    return this.prisma.$transaction(async (tx) => {
      const hasUnits = rows.some((row) => row.units !== undefined);
      const mode = hasUnits
        ? await this.inventory.lock(tx)
        : this.inventory.mode();
      const branchId = hasUnits
        ? await this.inventory.branch(dto.branchId, mode, tx)
        : undefined;
      return this.importStockRows(
        rows,
        (sourcePrice) => priceFromCost(sourcePrice, 'excel'),
        'Precio de venta indicado o costo × ' +
          currentTenant().settings!.pricing.multiplier,
        'excel',
        { db: tx, mode, branchId },
      );
    });
  }

  private async importStockRows(
    rows: StockImportRow[],
    calculateFinalPrice: (sourcePrice: number) => number,
    priceFormula: string,
    source: 'pdf' | 'excel',
    options?: {
      db: Prisma.TransactionClient;
      mode: InventoryMode;
      branchId?: number;
    },
  ) {
    const db = options?.db ?? this.prisma;
    const dedupedRows = dedupeImportRows(rows);
    const existingItems = await db.stockItem.findMany({
      select: { id: true, name: true, category: true },
    });
    const categories = await this.ensureImportCategories(
      dedupedRows.map((row) => row.category),
      db,
    );
    const existingByKey = new Map<string, (typeof existingItems)[number]>();
    for (const item of existingItems) {
      const key = buildImportKey(item.name, item.category);
      const existing = existingByKey.get(key);
      // Prefer the clean product when an earlier PDF import created a currency-suffixed duplicate.
      if (
        !existing ||
        (hasCurrencySuffix(existing.name) && !hasCurrencySuffix(item.name))
      ) {
        existingByKey.set(key, item);
      }
    }
    let created = 0;
    let updated = 0;

    const save = (row: StockImportRow) => {
      const costPrice = roundMoney(row.sourcePrice);
      const finalPrice = roundMoney(
        row.finalPrice ?? calculateFinalPrice(row.sourcePrice),
      );
      if (!Number.isFinite(costPrice) || !Number.isFinite(finalPrice))
        throw new BadRequestException('Precio de costo o venta fuera de rango');
      const existing = existingByKey.get(
        buildImportKey(row.name, row.category),
      );
      const category = categories.get(row.category)!;
      const data = {
        name: row.name,
        category: category.name,
        categoryId: category.id,
        costPrice,
        finalPrice,
        price: finalPrice,
        priority: row.priority,
      };
      if (existing) {
        updated++;
        return db.stockItem.update({
          where: { id: existing.id },
          select: { id: true },
          data: {
            ...data,
            units: options?.mode === 'SHARED' ? row.units : undefined,
          },
        });
      }
      created++;
      return db.stockItem.create({
        select: { id: true },
        data: {
          ...data,
          units: options?.mode === 'PER_BRANCH' ? 0 : (row.units ?? 0),
        },
      });
    };
    for (let index = 0; index < dedupedRows.length; index += 100) {
      const batch = dedupedRows.slice(index, index + 100);
      if (options) {
        for (const row of batch) {
          const item = await save(row);
          if (row.units !== undefined && options.mode === 'PER_BRANCH')
            await this.inventory.set(
              options.db,
              item.id,
              row.units,
              options.branchId,
              options.mode,
            );
        }
      } else {
        await this.prisma.$transaction(batch.map(save));
      }
    }

    return {
      imported: dedupedRows.length,
      created,
      updated,
      source,
      priceFormula,
    };
  }

  private extractStockRowsFromExcel(buffer: Uint8Array) {
    return readStockExcel(buffer);
  }

  private async resolveCategory(categoryId?: number, categoryName?: string) {
    if (categoryId) {
      const category = await this.prisma.productCategory.findUnique({
        where: { id: categoryId },
      });
      if (!category) throw new NotFoundException('Categoria no encontrada');
      return category;
    }
    if (!categoryName?.trim())
      throw new BadRequestException('Debe indicar una categoria');
    const existing = await this.prisma.productCategory.findUnique({
      where: { name: categoryName.trim() },
    });
    if (existing) return existing;
    return this.prisma.productCategory.create({
      data: { name: categoryName.trim() },
    });
  }

  private async ensureImportCategories(
    categoryNames: string[],
    db: Pick<Prisma.TransactionClient, 'productCategory'> = this.prisma,
  ) {
    const uniqueNames = [
      ...new Set(categoryNames.map((name) => name.trim()).filter(Boolean)),
    ];
    const existing = await db.productCategory.findMany({
      where: { name: { in: uniqueNames } },
    });
    const byName = new Map(
      existing.map((category) => [category.name, category]),
    );
    for (const name of uniqueNames) {
      if (!byName.has(name)) {
        byName.set(name, await db.productCategory.create({ data: { name } }));
      }
    }
    return byName;
  }

  private async extractStockRowsFromPdf(buffer: Buffer) {
    const importPdfjs = new Function(
      'specifier',
      'return import(specifier)',
    ) as (specifier: string) => Promise<any>;
    const pdfjs = await importPdfjs('pdfjs-dist/legacy/build/pdf.mjs');
    const pdf = await pdfjs.getDocument({
      data: new Uint8Array(buffer),
      disableFontFace: true,
    }).promise;
    const rows: Array<{ category: string; name: string; sourcePrice: number }> =
      [];

    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      const lines = groupPdfItemsByLine(content.items);

      for (const line of lines) {
        const category = line
          .filter((item) => item.x < 180)
          .map((item) => item.text)
          .join(' ')
          .trim();
        const name = line
          .filter((item) => item.x >= 180 && item.x < 450 && item.text !== '$')
          .map((item) => item.text)
          .join(' ')
          .trim();
        const priceText = line
          .filter((item) => item.x >= 450)
          .map((item) => item.text)
          .join('')
          .replace('$', '')
          .trim();
        const sourcePrice = parseArgentinePrice(priceText);

        if (!category || !name || sourcePrice === null) continue;
        if (name === 'DESCRIP') continue;
        rows.push({ category, name, sourcePrice });
      }
    }

    return rows;
  }
}

type PdfLineItem = { x: number; y: number; text: string };

function groupPdfItemsByLine(items: any[]) {
  const grouped = new Map<number, PdfLineItem[]>();
  for (const item of items) {
    const text = String(item.str ?? '').trim();
    if (!text) continue;
    const y = Math.round(Number(item.transform?.[5] ?? 0) / 2) * 2;
    const line = grouped.get(y) ?? [];
    line.push({ x: Number(item.transform?.[4] ?? 0), y, text });
    grouped.set(y, line);
  }
  return [...grouped.values()].map((line) => line.sort((a, b) => a.x - b.x));
}

function parseArgentinePrice(value: string) {
  const normalized = value
    .replace(/\s/g, '')
    .replace(/\./g, '')
    .replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(normalized)) return null;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function isExcelFile(file: Express.Multer.File) {
  return (
    file.mimetype ===
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    file.mimetype === 'application/octet-stream' ||
    /\.xlsx$/i.test(file.originalname ?? '')
  );
}

function roundMoney(value: number) {
  return Math.round(value * 100) / 100;
}

function dedupeImportRows(rows: StockImportRow[]) {
  const deduped = new Map<string, StockImportRow>();
  for (const row of rows) {
    deduped.set(buildImportKey(row.name, row.category), row);
  }
  return [...deduped.values()];
}

function buildImportKey(name: string, category: string) {
  return `${normalizeImportValue(category)}::${normalizeImportValue(name.replace(/\s+\$\s*$/, ''))}`;
}

function hasCurrencySuffix(value: string) {
  return /\s+\$$/.test(value.trim());
}

function normalizeImportValue(value: string) {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function tokenizeSearch(value: string) {
  return normalizeSearchValue(value)
    .split(' ')
    .map((token) => token.trim())
    .filter(Boolean);
}

function normalizeSearchValue(value: string) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
