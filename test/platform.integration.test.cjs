const ExcelJS = require('exceljs');
const { developFixture } = require('./develop-fixture.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { PrismaClient: Catalog } = require('../generated/catalog');
const { PrismaClient } = require('@prisma/client');

test(
  'API: aislamiento de clientes, sucursales, roles, planes y configuración',
  { timeout: 240000 },
  async (t) => {
    const url = new URL(process.env.DATABASE_URL);
    assert.equal(url.pathname, '/app_develop');
    assert.ok(
      ['localhost', '127.0.0.1'].includes(url.hostname),
      'Las pruebas solo escriben en localhost',
    );
    const fixture = await developFixture();
    const server = spawn(process.execPath, ['dist-develop/main.js'], {
      env: { ...process.env, PORT: '3101', NODE_ENV: 'test' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    server.stdout.on('data', (d) => (output += d));
    server.stderr.on('data', (d) => (output += d));
    let cleanup = async () => {};
    t.after(async () => {
      try {
        await cleanup();
      } finally {
        server.kill();
        await fixture.dispose();
      }
    });
    const base = 'http://127.0.0.1:3101/api';
    let ready = false;
    for (let i = 0; i < 300; i++) {
      try {
        if ((await fetch(base + '/health')).ok) {
          ready = true;
          break;
        }
      } catch {}
      if (server.exitCode !== null) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(ready, 'El backend no inició: ' + output);
    async function api(slug, token, route, method = 'GET', body) {
      const response = await fetch(base + route, {
        method,
        headers: {
          ...(slug ? { 'X-Tenant-Slug': fixture.slug(slug) } : {}),
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await response.json();
      return { status: response.status, data };
    }
    async function login(slug, role = 'admin') {
      const result = await api(slug, null, '/auth/login', 'POST', {
        email: role + '@' + fixture.slug(slug) + '.local',
        password: process.env.DEVELOP_SEED_PASSWORD,
      });
      assert.equal(result.status, 201, JSON.stringify(result.data));
      return result.data;
    }
    const admin = await login('demo'),
      user = await login('demo', 'usuario'),
      manager = await login('demo', 'gestor'),
      other = await login('otro'),
      basic = await login('base');
    const branches = (await api('demo', admin.accessToken, '/branches')).data;
    const branch = branches[0].id,
      second = branches[1].id;
    const category = (await api('demo', admin.accessToken, '/categories'))
      .data[0];
    const stock = (await api('demo', admin.accessToken, '/stock')).data.data[0];
    const draft = {
      branchId: branch,
      customer: 'Fixture ' + Date.now(),
      amount: 100,
      paymentMethod: 'Efectivo',
      discountPercentage: 0,
      items: [{ stockItemId: stock.id, units: 1, unitPrice: 100 }],
    };
    const sale = (await api('demo', admin.accessToken, '/sales', 'POST', draft))
      .data;
    const foreignSale = (
      await api('demo', admin.accessToken, '/sales', 'POST', {
        ...draft,
        branchId: second,
        customer: 'Sucursal restringida',
      })
    ).data;
    const closureIds = [];
    const saleIds = [sale.id, foreignSale.id];
    cleanup = async () => {
      for (const id of closureIds)
        await api('demo', admin.accessToken, '/cash/closures/' + id, 'DELETE');
      for (const id of saleIds)
        if (id) await api('demo', admin.accessToken, '/sales/' + id, 'DELETE');
    };
    await t.test(
      'no expone el alta de sucursales en la API del comercio',
      async () => {
        const result = await api(
          'demo',
          admin.accessToken,
          '/administration/branches',
          'POST',
          {},
        );
        assert.equal(result.status, 404);
        const remaining = await api('demo', admin.accessToken, '/branches');
        assert.deepEqual(remaining.data, branches);
      },
    );
    await t.test(
      'exige organización y vincula el token al cliente',
      async () => {
        assert.equal((await api(null, null, '/sales')).status, 400);
        assert.equal(
          (await api('otro', admin.accessToken, '/auth/me')).status,
          401,
        );
        const mixed = await Promise.all(
          Array.from({ length: 12 }, (_, i) =>
            api(
              i % 2 ? 'demo' : 'otro',
              i % 2 ? admin.accessToken : other.accessToken,
              '/stock?search=demo',
            ),
          ),
        );
        for (let i = 0; i < mixed.length; i++) {
          assert.equal(mixed[i].status, 200, JSON.stringify(mixed[i].data));
          if (i % 2 === 0)
            assert.equal(
              mixed[i].data.data.length,
              0,
              'La búsqueda SQL no debe mezclar esquemas',
            );
          else
            assert.ok(
              mixed[i].data.data.some((item) => item.name.includes('demo')),
            );
        }
      },
    );
    await t.test(
      'USUARIO crea y edita ventas; no elimina ni administra',
      async () => {
        const created = await api('demo', user.accessToken, '/sales', 'POST', {
          ...draft,
          customer: 'Venta del usuario',
        });
        assert.equal(created.status, 201, JSON.stringify(created.data));
        saleIds.push(created.data.id);
        assert.equal(
          (
            await api(
              'demo',
              user.accessToken,
              '/sales/' + created.data.id,
              'PATCH',
              { customer: 'Editada' },
            )
          ).status,
          200,
        );
        assert.equal(
          (
            await api(
              'demo',
              user.accessToken,
              '/sales/' + created.data.id,
              'DELETE',
            )
          ).status,
          403,
        );
        assert.equal(
          (await api('demo', user.accessToken, '/administration/users')).status,
          403,
        );
        assert.equal(
          (await api('demo', user.accessToken, '/reports/sales-total')).status,
          403,
        );
      },
    );
    await t.test(
      'filtra sucursales en listados, IDs, agregados y escrituras',
      async () => {
        assert.deepEqual(
          (await api('demo', user.accessToken, '/branches')).data.map(
            (b) => b.id,
          ),
          [branch],
        );
        assert.equal(
          (await api('demo', user.accessToken, '/sales/' + foreignSale.id))
            .status,
          404,
        );
        const list = await api(
          'demo',
          user.accessToken,
          '/sales?branchId=' + second,
        );
        assert.equal(list.status, 200);
        assert.equal(list.data.data.length, 0);
        const write = await api('demo', user.accessToken, '/sales', 'POST', {
          ...draft,
          branchId: second,
        });
        assert.ok(
          [403, 404].includes(write.status),
          JSON.stringify(write.data),
        );
        assert.equal(
          (
            await api(
              'demo',
              user.accessToken,
              '/sales/' + foreignSale.id,
              'PATCH',
              { amount: 2 },
            )
          ).status,
          404,
        );
      },
    );
    await t.test(
      'GESTOR solo reportes y cierre; no modifica ni elimina cierres',
      async () => {
        assert.equal(
          (await api('demo', manager.accessToken, '/reports/sales-total'))
            .status,
          200,
        );
        assert.equal(
          (
            await api(
              'demo',
              manager.accessToken,
              '/reports/sales-total?branchId=' + second,
            )
          ).data.total,
          0,
        );
        assert.deepEqual(
          (
            await api(
              'demo',
              manager.accessToken,
              '/reports/sales-by-category?branchId=' + second,
            )
          ).data,
          [],
        );
        assert.equal(
          (
            await api(
              'demo',
              manager.accessToken,
              '/reports/sales?branchId=' + branch,
            )
          ).status,
          200,
        );
        assert.equal(
          (await api('demo', manager.accessToken, '/sales')).status,
          403,
        );
        assert.equal(
          (await api('demo', manager.accessToken, '/sales', 'POST', draft))
            .status,
          403,
        );
        const closed = await api(
          'demo',
          manager.accessToken,
          '/cash/closures',
          'POST',
          {
            branchId: branch,
            date: '2090-01-01',
            items: { cash: 100, debit: 30, transfer: 20 },
          },
        );
        assert.equal(closed.status, 201, JSON.stringify(closed.data));
        closureIds.push(closed.data.id);
        assert.equal(closed.data.amount, 150);
        assert.equal(
          (
            await api(
              'demo',
              manager.accessToken,
              '/cash/closures/' + closed.data.id,
              'PATCH',
              { notes: 'No' },
            )
          ).status,
          403,
        );
        assert.equal(
          (
            await api(
              'demo',
              manager.accessToken,
              '/cash/closures/' + closed.data.id,
              'DELETE',
            )
          ).status,
          403,
        );
        assert.equal(
          (
            await api('demo', manager.accessToken, '/cash/closures', 'POST', {
              branchId: branch,
              date: '2090-01-01',
              items: { cash: 1, debit: 0, transfer: 0 },
            })
          ).status,
          409,
        );
      },
    );
    await t.test(
      'BASE deniega módulos incluso al ADMIN y no admite autoascenso de plan',
      async () => {
        for (const route of [
          '/reports/sales-total',
          '/orders',
          '/expenses',
          '/suppliers',
        ])
          assert.equal(
            (await api('base', basic.accessToken, route)).status,
            403,
            route,
          );
        const config = (
          await api('base', basic.accessToken, '/administration/configuration')
        ).data;
        assert.equal(
          (
            await api(
              'base',
              basic.accessToken,
              '/administration/configuration',
              'PUT',
              { ...config.settings, plan: 'COMPLETO' },
            )
          ).status,
          400,
        );
        assert.equal(
          (await api('base', basic.accessToken, '/sales?branchId=' + branch))
            .status,
          200,
        );
      },
    );
    await t.test(
      'configuración persiste por cliente y la API calcula precios y descuentos',
      async () => {
        const initial = (
          await api('demo', admin.accessToken, '/administration/configuration')
        ).data.settings;
        const otherInitial = (
          await api('otro', other.accessToken, '/administration/configuration')
        ).data.settings;
        try {
          const settings = structuredClone(initial);
          settings.pricing.multiplier = 3;
          settings.pricing.roundingStep = 0;
          settings.discounts = { maxPercentage: 10, percentages: [0, 10] };
          settings.paymentMethods.push({
            code: 'Terminal',
            label: 'Terminal de prueba',
            enabled: true,
          });
          assert.equal(
            (
              await api(
                'demo',
                admin.accessToken,
                '/administration/configuration',
                'PUT',
                settings,
              )
            ).status,
            200,
          );
          assert.deepEqual(
            (
              await api(
                'otro',
                other.accessToken,
                '/administration/configuration',
              )
            ).data.settings,
            otherInitial,
          );
          const product = await api(
            'demo',
            admin.accessToken,
            '/stock',
            'POST',
            {
              name: 'Precio configurable',
              categoryId: category.id,
              costPrice: 100,
              priority: 999,
            },
          );
          assert.equal(product.status, 201, JSON.stringify(product.data));
          assert.equal(product.data.finalPrice, 300);
          await api(
            'demo',
            admin.accessToken,
            '/stock/' + product.data.id,
            'DELETE',
          );
          const discounted = await api(
            'demo',
            user.accessToken,
            '/sales',
            'POST',
            {
              ...draft,
              amount: 100,
              discountPercentage: 10,
              paymentMethod: 'Terminal',
            },
          );
          assert.equal(discounted.status, 201, JSON.stringify(discounted.data));
          saleIds.push(discounted.data.id);
          assert.equal(discounted.data.amount, 90);
          assert.equal(discounted.data.baseAmount, 100);
          assert.equal(
            discounted.data.items.reduce((sum, item) => sum + item.subtotal, 0),
            90,
          );
          assert.equal(
            (
              await api('demo', user.accessToken, '/sales', 'POST', {
                ...draft,
                discountPercentage: 20,
              })
            ).status,
            400,
          );
          assert.equal(
            (
              await api('demo', user.accessToken, '/sales', 'POST', {
                ...draft,
                paymentMethod: 'NoExiste',
              })
            ).status,
            400,
          );
          settings.closureItems[0].label = 'Nueva etiqueta';
          await api(
            'demo',
            admin.accessToken,
            '/administration/configuration',
            'PUT',
            settings,
          );
          const old = (
            await api('demo', admin.accessToken, '/cash/closures')
          ).data.data.find((c) => closureIds.includes(c.id));
          assert.equal(
            old.entries.find((entry) => entry.code === 'cash').label,
            'Efectivo',
          );
          assert.equal(
            (
              await api(
                'demo',
                admin.accessToken,
                '/administration/configuration',
                'PUT',
                {},
              )
            ).status,
            400,
          );
        } finally {
          await api(
            'demo',
            admin.accessToken,
            '/administration/configuration',
            'PUT',
            initial,
          );
        }
      },
    );
    await t.test(
      'precarga cierres por fecha, sucursal y medios configurados sin cruzar clientes',
      async () => {
        const initial = (
          await api('demo', admin.accessToken, '/administration/configuration')
        ).data.settings;
        const date = '2031-01-15';
        const route =
          '/cash/summary?from=' + date + '&to=' + date + '&branchId=' + branch;
        try {
          for (const [paymentMethod, amount, branchId, saleDate] of [
            ['Efectivo', 40, branch, date],
            ['Debito', 60, branch, date],
            ['Transferencia', 20, branch, date],
            ['Efectivo', 990, second, date],
            ['Efectivo', 880, branch, '2031-01-16'],
          ]) {
            const created = await api(
              'demo',
              admin.accessToken,
              '/sales',
              'POST',
              {
                ...draft,
                date: saleDate,
                branchId,
                paymentMethod,
                amount,
                items: [{ stockItemId: stock.id, units: 1, unitPrice: amount }],
              },
            );
            assert.equal(created.status, 201, JSON.stringify(created.data));
            saleIds.push(created.data.id);
          }
          const summary = await api('demo', admin.accessToken, route);
          assert.equal(summary.status, 200);
          assert.equal(summary.data.total, 120);
          assert.deepEqual(summary.data.closurePrefill.items, {
            cash: 40,
            debit: 60,
            transfer: 20,
          });
          assert.deepEqual(
            summary.data.closurePrefill.unmappedPaymentMethods,
            [],
          );
          const otherSummary = await api('otro', other.accessToken, route);
          assert.equal(otherSummary.data.total, 0);
          assert.deepEqual(otherSummary.data.closurePrefill.items, {
            cash: 0,
            debit: 0,
            transfer: 0,
          });
          const settings = structuredClone(initial);
          settings.closureItems = [
            {
              code: 'manual',
              label: 'Manual',
              enabled: true,
              paymentMethodCodes: [],
            },
            {
              code: 'digital',
              label: 'Digital',
              enabled: true,
              paymentMethodCodes: ['Debito', 'Transferencia'],
            },
          ];
          const saved = await api(
            'demo',
            admin.accessToken,
            '/administration/configuration',
            'PUT',
            settings,
          );
          assert.equal(saved.status, 200, JSON.stringify(saved.data));
          const grouped = (await api('demo', manager.accessToken, route)).data
            .closurePrefill;
          assert.deepEqual(grouped.items, { manual: 0, digital: 80 });
          assert.deepEqual(
            grouped.unmappedPaymentMethods.map((item) => item.paymentMethod),
            ['Efectivo'],
          );
          settings.closureItems[0].paymentMethodCodes = ['Debito'];
          assert.equal(
            (
              await api(
                'demo',
                admin.accessToken,
                '/administration/configuration',
                'PUT',
                settings,
              )
            ).status,
            400,
          );
        } finally {
          await api(
            'demo',
            admin.accessToken,
            '/administration/configuration',
            'PUT',
            initial,
          );
        }
      },
    );
    await t.test(
      'inventario configurable: cantidades por sucursal, catálogo común y conservación',
      async () => {
        const initial = (
          await api('demo', admin.accessToken, '/administration/configuration')
        ).data.settings;
        const otherInitial = (
          await api('otro', other.accessToken, '/administration/configuration')
        ).data.settings;
        const ids = [];
        const config = {
          ...structuredClone(initial),
          inventory: { mode: 'PER_BRANCH' },
        };
        const get = async (id, branchId) =>
          api(
            'demo',
            admin.accessToken,
            '/stock/' + id + '?branchId=' + branchId,
          );
        try {
          const created = await api(
            'demo',
            admin.accessToken,
            '/stock',
            'POST',
            {
              name: 'Inventario configurable ' + Date.now(),
              categoryId: category.id,
              units: 8,
              costPrice: 10,
              finalPrice: 25,
              branchId: branch,
            },
          );
          assert.equal(created.status, 201, JSON.stringify(created.data));
          const id = created.data.id;
          ids.push(id);
          assert.equal((await get(id, second)).data.units, 8);
          assert.equal(
            (
              await api(
                'demo',
                admin.accessToken,
                '/administration/configuration',
                'PUT',
                config,
              )
            ).status,
            400,
          );
          assert.equal((await get(id, branch)).data.units, 8);
          assert.equal(
            (
              await api(
                'demo',
                admin.accessToken,
                '/administration/configuration',
                'PUT',
                { ...config, inventoryMigrationBranchId: 999999 },
              )
            ).status,
            404,
          );
          const saved = await api(
            'demo',
            admin.accessToken,
            '/administration/configuration',
            'PUT',
            { ...config, inventoryMigrationBranchId: branch },
          );
          assert.equal(saved.status, 200, JSON.stringify(saved.data));
          assert.equal(saved.data.inventoryMigrationBranchId, undefined);
          assert.equal((await get(id, branch)).data.units, 8);
          assert.equal((await get(id, second)).data.units, 0);
          assert.equal(
            (
              await api(
                'demo',
                admin.accessToken,
                '/administration/configuration',
                'PUT',
                config,
              )
            ).status,
            200,
          );
          assert.equal((await get(id, branch)).data.units, 8);
          assert.equal(
            (await api('demo', admin.accessToken, '/stock')).status,
            400,
          );
          assert.equal(
            (
              await api(
                'demo',
                user.accessToken,
                '/stock/' + id + '?branchId=' + second,
              )
            ).status,
            403,
          );
          assert.equal(
            (
              await api(
                'demo',
                user.accessToken,
                '/stock/' + id + '?branchId=' + branch,
              )
            ).status,
            200,
          );
          assert.equal(
            (
              await api(
                'demo',
                user.accessToken,
                '/stock/' + id + '/units',
                'PATCH',
                { units: 30, branchId: branch },
              )
            ).status,
            403,
          );
          assert.equal(
            (
              await api(
                'demo',
                user.accessToken,
                '/administration/configuration',
                'PUT',
                initial,
              )
            ).status,
            403,
          );
          for (const [branchId, units] of [
            [branch, 5],
            [second, 9],
          ]) {
            const edited = await api(
              'demo',
              admin.accessToken,
              '/stock/' + id + '/units',
              'PATCH',
              { branchId, units },
            );
            assert.equal(edited.status, 200, JSON.stringify(edited.data));
            assert.equal(edited.data.units, units);
          }
          const edited = await api(
            'demo',
            admin.accessToken,
            '/stock/' + id,
            'PATCH',
            { branchId: second, finalPrice: 99 },
          );
          assert.equal(edited.status, 200);
          assert.equal((await get(id, branch)).data.finalPrice, 99);
          assert.equal((await get(id, branch)).data.units, 5);
          assert.equal((await get(id, second)).data.units, 9);
          const search = await api(
            'demo',
            admin.accessToken,
            '/stock?branchId=' +
              second +
              '&search=' +
              encodeURIComponent(created.data.name),
          );
          assert.equal(search.status, 200, JSON.stringify(search.data));
          assert.equal(
            search.data.data.find((item) => item.id === id).units,
            9,
          );
          const lowA = await api(
            'demo',
            manager.accessToken,
            '/reports/low-stock?threshold=6&branchId=' + branch,
          );
          assert.equal(lowA.status, 200, JSON.stringify(lowA.data));
          assert.ok(
            lowA.data.some((item) => item.id === id && item.units === 5),
          );
          const lowB = await api(
            'demo',
            admin.accessToken,
            '/reports/low-stock?threshold=6&branchId=' + second,
          );
          assert.equal(lowB.status, 200);
          assert.ok(!lowB.data.some((item) => item.id === id));
          const newItem = await api(
            'demo',
            admin.accessToken,
            '/stock',
            'POST',
            {
              name: 'Nuevo stock por sucursal',
              categoryId: category.id,
              branchId: second,
              units: 4,
              costPrice: 1,
              finalPrice: 3,
            },
          );
          assert.equal(newItem.status, 201, JSON.stringify(newItem.data));
          ids.push(newItem.data.id);
          assert.equal((await get(newItem.data.id, branch)).data.units, 0);
          assert.equal((await get(newItem.data.id, second)).data.units, 4);
          assert.deepEqual(
            (
              await api(
                'otro',
                other.accessToken,
                '/administration/configuration',
              )
            ).data.settings,
            otherInitial,
          );
          assert.equal(
            (
              await api(
                'demo',
                admin.accessToken,
                '/administration/configuration',
                'PUT',
                initial,
              )
            ).status,
            200,
          );
          assert.equal((await get(id, branch)).data.units, 14);
          assert.equal((await get(id, second)).data.units, 14);
          assert.equal((await get(newItem.data.id, branch)).data.units, 4);
          const race = await Promise.all([
            api(
              'demo',
              admin.accessToken,
              '/administration/configuration',
              'PUT',
              { ...config, inventoryMigrationBranchId: branch },
            ),
            api('demo', admin.accessToken, '/stock/' + id + '/units', 'PATCH', {
              branchId: second,
              units: 11,
            }),
          ]);
          for (const response of race)
            assert.equal(response.status, 200, JSON.stringify(response.data));
          const quantities = [
            (await get(id, branch)).data.units,
            (await get(id, second)).data.units,
          ];
          assert.ok(
            JSON.stringify(quantities) === '[11,0]' ||
              JSON.stringify(quantities) === '[14,11]',
            JSON.stringify(quantities),
          );
          assert.equal(
            (
              await api(
                'demo',
                admin.accessToken,
                '/administration/configuration',
                'PUT',
                initial,
              )
            ).status,
            200,
          );
          assert.equal(
            (await get(id, branch)).data.units,
            quantities[0] + quantities[1],
          );
        } finally {
          await api(
            'demo',
            admin.accessToken,
            '/administration/configuration',
            'PUT',
            initial,
          );
          for (const id of ids)
            await api('demo', admin.accessToken, '/stock/' + id, 'DELETE');
        }
      },
    );

    await t.test(
      'Excel de Orbenda importa precios, prioridades y existencias sin cruzar sucursales',
      async () => {
        const initial = (
          await api('demo', admin.accessToken, '/administration/configuration')
        ).data.settings;
        const name = 'Excel Orbenda ' + Date.now();
        const headers = [
          'Categoría',
          'Producto',
          'Precio de costo',
          'Precio de venta',
          'Existencias',
          'Prioridad',
        ];
        async function upload(
          rows,
          branchId = branch,
          token = admin.accessToken,
        ) {
          const workbook = new ExcelJS.Workbook();
          const sheet = workbook.addWorksheet('Productos');
          for (const row of rows) sheet.addRow(row);
          const data = new FormData();
          data.append(
            'file',
            new Blob([await workbook.xlsx.writeBuffer()]),
            'productos.xlsx',
          );
          if (branchId !== null) data.append('branchId', String(branchId));
          const response = await fetch(base + '/stock/import-excel', {
            method: 'POST',
            headers: {
              'X-Tenant-Slug': fixture.slug('demo'),
              Authorization: 'Bearer ' + token,
            },
            body: data,
          });
          return {
            status: response.status,
            data: await response.json(),
            auditId: response.headers.get('x-audit-id'),
          };
        }
        const find = async (slug) =>
          (
            await api(
              slug,
              slug === 'demo' ? admin.accessToken : other.accessToken,
              '/stock?branchId=' +
                branch +
                '&search=' +
                encodeURIComponent(name),
            )
          ).data.data;
        const get = async (id, b) =>
          (
            await api(
              'demo',
              admin.accessToken,
              '/stock/' + id + '?branchId=' + b,
            )
          ).data;
        const ids = [];
        try {
          const result = await upload([
            headers,
            ['General', name, 100, 175, 10, 2],
          ]);
          assert.equal(result.status, 201, JSON.stringify(result.data));
          assert.equal(result.data.created, 1);
          const item = (await find('demo'))[0];
          ids.push(item.id);
          assert.equal(item.costPrice, 100);
          assert.equal(item.finalPrice, 175);
          assert.equal(item.units, 10);
          assert.equal(item.priority, 2);
          assert.equal((await find('otro')).length, 0);
          const audit = (
            await api('demo', admin.accessToken, '/audit/' + result.auditId)
          ).data;
          assert.equal(audit.operation.action, 'IMPORT');
          assert.ok(
            audit.changes.data.some(
              (row) => row.resource === 'StockItem' && row.after.units === 10,
            ),
          );
          const update = await upload([
            headers,
            ['General', name, 200, null, null, null],
          ]);
          assert.equal(update.status, 201, JSON.stringify(update.data));
          let current = await get(item.id, branch);
          assert.equal(current.units, 10);
          assert.equal(current.priority, 2);
          assert.equal(
            current.finalPrice,
            Math.round(200 * initial.pricing.multiplier * 100) / 100,
          );
          const invalid = await upload([
            headers,
            ['General', name, 999, 999, 20, 3],
            ['General', 'Fila inválida', 20, null, -1, null],
          ]);
          assert.equal(invalid.status, 400);
          assert.match(JSON.stringify(invalid.data), /fila 3/);
          assert.equal((await get(item.id, branch)).costPrice, 200);
          assert.equal(
            (
              await upload(
                [headers, ['General', name, 300, 400, 5, 1]],
                branch,
                user.accessToken,
              )
            ).status,
            403,
          );
          assert.equal(
            (
              await api(
                'demo',
                admin.accessToken,
                '/administration/configuration',
                'PUT',
                {
                  ...initial,
                  inventory: { mode: 'PER_BRANCH' },
                  inventoryMigrationBranchId: branch,
                },
              )
            ).status,
            200,
          );
          const perBranch = await upload(
            [headers, ['General', name, 100, 0, 7, 1]],
            second,
          );
          assert.equal(perBranch.status, 201, JSON.stringify(perBranch.data));
          assert.equal((await get(item.id, branch)).units, 10);
          assert.equal((await get(item.id, second)).units, 7);
          assert.equal((await get(item.id, second)).finalPrice, 0);
          assert.equal(
            (await upload([headers, ['General', name, 100, null, 4]], null))
              .status,
            400,
          );
          assert.equal(
            (
              await upload(
                [headers, ['General', name, 100, null, 4]],
                2147483647,
              )
            ).status,
            404,
          );
          assert.equal((await get(item.id, second)).units, 7);
          const blank = await upload(
            [headers, ['General', name, 100, null, null, null]],
            null,
          );
          assert.equal(blank.status, 201, JSON.stringify(blank.data));
          assert.equal((await get(item.id, second)).units, 7);
          const zero = await upload(
            [headers, ['General', name, 100, 0, 0, 1]],
            second,
          );
          assert.equal(zero.status, 201, JSON.stringify(zero.data));
          assert.equal((await get(item.id, second)).units, 0);
          const legacy = await upload(
            [
              ['NOM_FAM', 'DESCRIP', 'PRECIO'],
              ['General', name, 50],
            ],
            null,
          );
          assert.equal(legacy.status, 201, JSON.stringify(legacy.data));
          assert.equal((await get(item.id, branch)).units, 10);
        } finally {
          await api(
            'demo',
            admin.accessToken,
            '/administration/configuration',
            'PUT',
            initial,
          );
          for (const id of ids)
            await api('demo', admin.accessToken, '/stock/' + id, 'DELETE');
        }
      },
    );

    await t.test(
      'cambiar el plan revoca módulos sin renovar el token',
      async () => {
        const catalog = new Catalog({
          datasources: { db: { url: process.env.CATALOG_DATABASE_URL } },
        });
        const tenant = await catalog.tenant.findUnique({
          where: { slug: fixture.slug('demo') },
        });
        try {
          await catalog.tenant.update({
            where: { id: tenant.id },
            data: { planId: 'BASE' },
          });
          assert.equal(
            (await api('demo', manager.accessToken, '/reports/sales-total'))
              .status,
            403,
          );
        } finally {
          await catalog.tenant.update({
            where: { id: tenant.id },
            data: { planId: tenant.planId },
          });
          await catalog.$disconnect();
        }
      },
    );
    await t.test(
      'revocar un rol afecta al token existente y preserva el último ADMIN',
      async () => {
        const users = (
          await api('demo', admin.accessToken, '/administration/users')
        ).data;
        const target = users.find((u) => u.role === 'USUARIO');
        const payload = {
          name: target.name,
          email: target.email,
          role: target.role,
          isActive: target.isActive,
          branchIds: target.branchIds,
        };
        try {
          assert.equal(
            (
              await api(
                'demo',
                admin.accessToken,
                '/administration/users/' + target.id,
                'PUT',
                { ...payload, isActive: false },
              )
            ).status,
            200,
          );
          assert.equal(
            (await api('demo', user.accessToken, '/sales')).status,
            401,
          );
        } finally {
          await api(
            'demo',
            admin.accessToken,
            '/administration/users/' + target.id,
            'PUT',
            payload,
          );
        }
        const me = users.find((u) => u.id === admin.user.id);
        assert.equal(
          (
            await api(
              'demo',
              admin.accessToken,
              '/administration/users/' + me.id,
              'PUT',
              {
                name: me.name,
                email: me.email,
                role: 'USUARIO',
                isActive: true,
                branchIds: [branch],
              },
            )
          ).status,
          409,
        );
      },
    );
  },
);
