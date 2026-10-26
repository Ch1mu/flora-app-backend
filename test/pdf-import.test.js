require('ts-node/register/transpile-only');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { StockService } = require('../src/stock/stock.service');

function importer(existingItems) {
  const updated = [];
  const created = [];
  const prisma = {
    stockItem: {
      findMany: async () => existingItems,
      update: (args) => { updated.push(args); return Promise.resolve({ id: args.where.id }); },
      create: (args) => { created.push(args); return Promise.resolve({ id: 100 }); },
    },
    productCategory: { findMany: async () => [{ id: 1, name: 'MACETAS PLASTICAS' }] },
    $transaction: (operations) => Promise.all(operations),
  };
  return { service: new StockService(prisma), updated, created };
}

for (const existingItems of [
  [{ id: 2, name: 'MACETA CLASICA N27 T.A $', category: 'MACETAS PLASTICAS' }],
  [
    { id: 1, name: 'MACETA CLASICA N27 T.A', category: 'MACETAS PLASTICAS' },
    { id: 2, name: 'MACETA CLASICA N27 T.A $', category: 'MACETAS PLASTICAS' },
  ],
]) {
  test(`PDF import updates instead of creating when ${existingItems.length} matching variants exist`, async () => {
    const { service, updated, created } = importer(existingItems);
    const result = await service.importStockRows([
      { name: 'MACETA CLASICA N27 T.A', category: 'MACETAS PLASTICAS', sourcePrice: 5760 },
    ], (price) => price / 2 * 2.58, 'sourcePrice / 2 * 2.58', 'pdf');
    assert.equal(result.created, 0);
    assert.equal(result.updated, 1);
    assert.equal(created.length, 0);
    assert.equal(updated[0].where.id, existingItems[0].id);
    assert.equal(updated[0].data.name, 'MACETA CLASICA N27 T.A');
    assert.equal(updated[0].data.costPrice, 5760);
    assert.equal(updated[0].data.finalPrice, 7430.4);
  });
}

test('same name in a different category still creates a separate product', async () => {
  const { service, created } = importer([{ id: 1, name: 'MACETA', category: 'OTRA' }]);
  await service.importStockRows([{ name: 'MACETA', category: 'MACETAS PLASTICAS', sourcePrice: 100 }], (p) => p, 'sourcePrice', 'pdf');
  assert.equal(created.length, 1);
});
