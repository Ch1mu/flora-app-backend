import { BadRequestException } from '@nestjs/common';
import * as ExcelJS from 'exceljs';

export interface StockImportRow {
  category: string;
  name: string;
  sourcePrice: number;
  finalPrice?: number;
  units?: number;
  priority?: number;
}
type Column = keyof StockImportRow;
const headers: Record<string, Column> = {
  CATEGORIA: 'category',
  NOMFAM: 'category',
  PRODUCTO: 'name',
  NOMBRE: 'name',
  NOMBREDELPRODUCTO: 'name',
  DESCRIP: 'name',
  PRECIODECOSTO: 'sourcePrice',
  COSTO: 'sourcePrice',
  COSTOUNITARIO: 'sourcePrice',
  PRECIO: 'sourcePrice',
  PRECIODEVENTA: 'finalPrice',
  PRECIOFINAL: 'finalPrice',
  EXISTENCIAS: 'units',
  STOCK: 'units',
  CANTIDAD: 'units',
  PRIORIDAD: 'priority',
};
const labels: Record<Column, string> = {
  category: 'Categoría',
  name: 'Producto',
  sourcePrice: 'Precio de costo',
  finalPrice: 'Precio de venta',
  units: 'Existencias',
  priority: 'Prioridad',
};
function text(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    if ('result' in value) return text(value.result as ExcelJS.CellValue);
    if ('richText' in value)
      return value.richText
        .map((part) => part.text)
        .join('')
        .trim();
    if ('text' in value) return String(value.text).trim();
    return '';
  }
  return String(value).trim();
}
function header(value: ExcelJS.CellValue) {
  return text(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[\s_-]+/g, '');
}
function blank(value: ExcelJS.CellValue) {
  return (
    value === null ||
    value === undefined ||
    (typeof value === 'string' && value.trim() === '') ||
    (typeof value === 'object' && 'result' in value && value.result === '')
  );
}
function numeric(value: ExcelJS.CellValue): number | null {
  if (typeof value === 'number')
    return Number.isFinite(value) && value >= 0 ? value : null;
  const raw = text(value).replace(/\s|\$/g, '');
  if (!raw) return null;
  const normalized = raw.includes(',')
    ? raw.replace(/\./g, '').replace(',', '.')
    : raw;
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) return null;
  const result = Number(normalized);
  return Number.isFinite(result) && result >= 0 ? result : null;
}

export async function readStockExcel(
  buffer: Uint8Array,
): Promise<StockImportRow[]> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as any);
  } catch {
    throw new BadRequestException(
      'No se pudo leer el Excel. Usá un archivo .xlsx válido.',
    );
  }
  const rows: StockImportRow[] = [];
  const errors: string[] = [];
  let foundHeaders = false;
  workbook.eachSheet((sheet) => {
    let columns: Map<Column, number> | undefined;
    sheet.eachRow((row, rowNumber) => {
      if (!columns) {
        const candidate = new Map<Column, number>();
        const duplicate = new Set<Column>();
        row.eachCell((cell, index) => {
          const key = headers[header(cell.value)];
          if (key) {
            if (candidate.has(key)) duplicate.add(key);
            candidate.set(key, index);
          }
        });
        if (
          !['category', 'name', 'sourcePrice'].every((key) =>
            candidate.has(key as Column),
          )
        )
          return;
        foundHeaders = true;
        columns = candidate;
        for (const key of duplicate)
          errors.push(
            `${sheet.name}, fila ${rowNumber}: la columna ${labels[key]} está repetida.`,
          );
        return;
      }
      const values = new Map(
        [...columns].map(([key, index]) => [key, row.getCell(index).value]),
      );
      if ([...values.values()].every(blank)) return;
      const location = `${sheet.name}, fila ${rowNumber}`;
      const category = text(values.get('category'));
      const name = text(values.get('name'));
      const sourcePrice = numeric(values.get('sourcePrice'));
      let valid = true;
      if (!category || !name) {
        errors.push(`${location}: completá Categoría y Producto.`);
        valid = false;
      }
      if (sourcePrice === null) {
        errors.push(
          `${location}: Precio de costo debe ser un número mayor o igual a cero.`,
        );
        valid = false;
      }
      const optional: Pick<
        StockImportRow,
        'finalPrice' | 'units' | 'priority'
      > = {};
      for (const key of ['finalPrice', 'units', 'priority'] as const) {
        const value = values.get(key);
        if (blank(value)) continue;
        const parsed = numeric(value);
        const integer = key !== 'finalPrice';
        if (
          parsed === null ||
          (integer &&
            (!Number.isInteger(parsed) ||
              parsed > 2147483647 ||
              (key === 'priority' && parsed < 1)))
        ) {
          errors.push(
            `${location}: ${labels[key]} debe ser ${integer ? `un entero entre ${key === 'priority' ? 1 : 0} y 2147483647` : 'un número mayor o igual a cero'}.`,
          );
          valid = false;
        } else optional[key] = parsed;
      }
      if (valid)
        rows.push({ category, name, sourcePrice: sourcePrice!, ...optional });
    });
  });
  if (!foundHeaders)
    throw new BadRequestException(
      'Faltan las columnas Categoría, Producto y Precio de costo. Descargá la plantilla Excel de Orbenda.',
    );
  if (errors.length)
    throw new BadRequestException(
      errors.length > 20
        ? [
            ...errors.slice(0, 20),
            `Hay ${errors.length - 20} errores más. Corregí el archivo antes de importar.`,
          ]
        : errors,
    );
  return rows;
}
