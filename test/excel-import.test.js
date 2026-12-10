require('ts-node/register/transpile-only');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { readStockExcel } = require('../src/stock/stock-excel');

async function excel(rows) {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Productos');
  for (const row of rows) sheet.addRow(row);
  return book.xlsx.writeBuffer();
}
test('lee encabezados claros, tildes, orden libre, fórmulas calculadas y columnas opcionales', async () => {
  const rows = await readStockExcel(
    await excel([
      [
        'Producto',
        'Precio de venta',
        'Categoría',
        'Existencias',
        'Precio de costo',
        'Prioridad',
      ],
      ['Cuaderno', { formula: 'E2*2', result: 250 }, 'Librería', 8, 125, 2],
    ]),
  );
  assert.deepEqual(rows, [
    {
      category: 'Librería',
      name: 'Cuaderno',
      sourcePrice: 125,
      finalPrice: 250,
      units: 8,
      priority: 2,
    },
  ]);
});
test('conserva compatibilidad con Excel de tres columnas y no inventa valores opcionales', async () => {
  const rows = await readStockExcel(
    await excel([
      ['NOM_FAM', 'DESCRIP', 'PRECIO'],
      ['General', 'Ejemplo', 0],
    ]),
  );
  assert.deepEqual(rows, [
    { category: 'General', name: 'Ejemplo', sourcePrice: 0 },
  ]);
});
test('distingue ceros explícitos de opcionales vacíos', async () => {
  const rows = await readStockExcel(
    await excel([
      [
        'Categoría',
        'Producto',
        'Precio de costo',
        'Precio de venta',
        'Existencias',
        'Prioridad',
      ],
      ['General', 'Cero', 0, 0, 0, 1],
      ['General', 'Vacío', '1.500,50', null, null, null],
      [],
    ]),
  );
  assert.deepEqual(rows, [
    {
      category: 'General',
      name: 'Cero',
      sourcePrice: 0,
      finalPrice: 0,
      units: 0,
      priority: 1,
    },
    { category: 'General', name: 'Vacío', sourcePrice: 1500.5 },
  ]);
});
for (const [field, value] of [
  ['Precio de costo', -1],
  ['Precio de venta', 'inválido'],
  ['Existencias', 1.5],
  ['Existencias', 2147483648],
  ['Prioridad', 0],
  ['Prioridad', 2.5],
  ['Precio de venta', { error: '#VALUE!' }],
]) {
  test(`rechaza ${field} inválido y señala la fila`, async () => {
    const labels = [
      'Categoría',
      'Producto',
      'Precio de costo',
      'Precio de venta',
      'Existencias',
      'Prioridad',
    ];
    const row = ['General', 'Inválido', 100, null, null, null];
    row[labels.indexOf(field)] = value;
    await assert.rejects(
      readStockExcel(await excel([labels, ['General', 'Válido', 10], row])),
      (error) => {
        assert.equal(error.getStatus(), 400);
        assert.match(JSON.stringify(error.getResponse()), /Productos, fila 3/);
        return true;
      },
    );
  });
}
test('rechaza encabezados incompletos o ambiguos', async () => {
  await assert.rejects(
    readStockExcel(
      await excel([
        ['Categoría', 'Producto'],
        ['General', 'A'],
      ]),
    ),
    /Faltan las columnas/,
  );
  await assert.rejects(
    readStockExcel(
      await excel([
        ['Categoría', 'Producto', 'Costo', 'Precio'],
        ['General', 'A', 1, 2],
      ]),
    ),
    (error) => {
      assert.match(JSON.stringify(error.getResponse()), /repetida/);
      return true;
    },
  );
});
