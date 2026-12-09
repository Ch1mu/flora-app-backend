require('ts-node/register/transpile-only');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  closurePrefill,
  withClosurePaymentMappings,
} = require('../src/platform/closure-prefill');
const { defaultSettings } = require('../src/platform/context');

test('precarga los códigos originales aunque las etiquetas se renombren', () => {
  const settings = structuredClone(defaultSettings);
  settings.closureItems.forEach((item) => {
    delete item.paymentMethodCodes;
    item.label = 'Renombrado';
  });
  assert.deepEqual(
    closurePrefill(settings, [
      { paymentMethod: 'Efectivo', total: 120, count: 1 },
      { paymentMethod: 'Debito', total: 80, count: 2 },
      { paymentMethod: 'Transferencia', total: 40, count: 1 },
    ]).items,
    { cash: 120, debit: 80, transfer: 40 },
  );
  assert.ok(
    settings.closureItems.every(
      (item) => item.paymentMethodCodes === undefined,
    ),
  );
});

test('suma varios medios en centavos y deja en cero los ítems sin ingresos', () => {
  const settings = {
    ...structuredClone(defaultSettings),
    closureItems: [
      {
        code: 'digital',
        label: 'Digital',
        enabled: true,
        paymentMethodCodes: ['TerminalUno', 'TerminalDos'],
      },
      {
        code: 'manual',
        label: 'Manual',
        enabled: true,
        paymentMethodCodes: [],
      },
      {
        code: 'old',
        label: 'Inactivo',
        enabled: false,
        paymentMethodCodes: ['Efectivo'],
      },
    ],
  };
  const result = closurePrefill(settings, [
    { paymentMethod: 'TerminalUno', total: 0.1, count: 1 },
    { paymentMethod: 'TerminalDos', total: 0.2, count: 1 },
    { paymentMethod: 'Efectivo', total: 30, count: 1 },
    { paymentMethod: 'Eliminado', total: 50, count: 1 },
  ]);
  assert.deepEqual(result.items, { digital: 0.3, manual: 0 });
  assert.deepEqual(
    result.unmappedPaymentMethods.map((item) => item.paymentMethod),
    ['Efectivo', 'Eliminado'],
  );
  assert.deepEqual(closurePrefill(settings, []).items, {
    digital: 0,
    manual: 0,
  });
});

test('respeta asociaciones explícitas y conserva códigos de medios eliminados', () => {
  const settings = {
    ...structuredClone(defaultSettings),
    closureItems: [
      { code: 'cash', label: 'Caja', enabled: true },
      {
        code: 'custom',
        label: 'Agrupado',
        enabled: true,
        paymentMethodCodes: ['Efectivo', 'Eliminado'],
      },
    ],
  };
  assert.deepEqual(
    withClosurePaymentMappings(settings).closureItems[0].paymentMethodCodes,
    [],
  );
  assert.deepEqual(
    closurePrefill(settings, [
      { paymentMethod: 'Efectivo', total: 100, count: 1 },
      { paymentMethod: 'Eliminado', total: 20, count: 1 },
    ]).items,
    { cash: 0, custom: 120 },
  );
});
