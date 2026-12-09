require('ts-node/register/transpile-only');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { allocateSubtotals } = require('../src/platform/pricing');
test('distribuye descuentos sin crear líneas negativas ni perder centavos', () => {
  const values = allocateSubtotals(Array(100).fill(1), 0.5);
  assert.ok(values.every((v) => v >= 0));
  assert.equal(Math.round(values.reduce((a, b) => a + b, 0) * 100), 50);
  assert.deepEqual(allocateSubtotals([10, 20], 9), [3, 6]);
});
