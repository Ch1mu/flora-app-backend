const { spawnSync } = require('node:child_process');
const fs = require('node:fs'),
  path = require('node:path');
const crypto = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const { PrismaClient: Catalog } = require('../generated/catalog');
const { defaultSettings } = require('../dist-develop/platform/context');
function safeUrl(raw, schema) {
  const url = new URL(raw);
  if (process.env.APP_ENV !== 'develop' || url.pathname !== '/app_develop')
    throw Error('Solo se permite la base app_develop');
  url.searchParams.set('schema', schema);
  return url.toString();
}
async function main() {
  const catalogUrl = safeUrl(process.env.CATALOG_DATABASE_URL, 'platform');
  const catalog = new Catalog({ datasources: { db: { url: catalogUrl } } });
  const migrate = (schema, url) => {
    const result = spawnSync(
      process.execPath,
      [
        'node_modules/prisma/build/index.js',
        'migrate',
        'deploy',
        '--schema',
        schema,
      ],
      {
        stdio: 'inherit',
        env: {
          ...process.env,
          DATABASE_URL: url,
          CATALOG_DATABASE_URL: catalogUrl,
        },
      },
    );
    if (result.status !== 0) throw Error('Falló la migración de develop');
  };
  const tenantSchema = 'generated/develop-schema/schema.prisma';
  fs.mkdirSync(path.dirname(tenantSchema), { recursive: true });
  fs.copyFileSync('prisma/schema.prisma', tenantSchema);
  for (const dir of fs
    .readdirSync('prisma/migrations', { withFileTypes: true })
    .filter((item) => item.isDirectory())) {
    const source = path.join('prisma/migrations', dir.name, 'migration.sql');
    if (!fs.existsSync(source)) continue;
    const target = path.join('generated/develop-schema/migrations', dir.name);
    fs.mkdirSync(target, { recursive: true });
    fs.copyFileSync(source, path.join(target, 'migration.sql'));
  }
  fs.writeFileSync(
    'generated/develop-schema/migrations/migration_lock.toml',
    'provider = "postgresql"\n',
  );
  migrate('prisma/catalog/schema.prisma', catalogUrl);
  try {
    for (const plan of [
      { id: 'BASE', name: 'Base', features: ['sales', 'stock', 'cash'] },
      {
        id: 'COMPLETO',
        name: 'Completo',
        features: ['sales', 'stock', 'cash', 'orders', 'reports', 'expenses'],
      },
    ])
      await catalog.plan.upsert({
        where: { id: plan.id },
        update: {},
        create: plan,
      });
    const slug = process.argv[2];
    const tenants = slug
      ? [
          {
            slug,
            name: process.argv[3] || slug,
            planId: process.argv[4] || 'BASE',
          },
        ]
      : [
          { slug: 'demo', name: 'Comercio Demo', planId: 'COMPLETO' },
          { slug: 'base', name: 'Comercio Base', planId: 'BASE' },
          { slug: 'otro', name: 'Otro Comercio', planId: 'COMPLETO' },
        ];
    const password = process.env.DEVELOP_SEED_PASSWORD;
    if (!password || password.length < 12)
      throw Error('Defina DEVELOP_SEED_PASSWORD (12+ caracteres)');
    const bcrypt = require('bcrypt');
    for (const input of tenants) {
      if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(input.slug))
        throw Error('Slug inválido');
      if (!(await catalog.plan.findUnique({ where: { id: input.planId } })))
        throw Error('Plan inexistente');
      const tenant = await catalog.tenant.upsert({
        where: { slug: input.slug },
        update: {},
        create: {
          ...input,
          schema: 'tenant_' + crypto.randomBytes(12).toString('hex'),
        },
      });
      const url = safeUrl(process.env.DATABASE_URL, tenant.schema);
      migrate(tenantSchema, url);
      const client = new PrismaClient({ datasources: { db: { url } } });
      try {
        const branches = [];
        for (const name of ['Central', 'Norte'])
          branches.push(
            await client.branch.upsert({
              where: { name },
              update: {},
              create: { name },
            }),
          );
        await client.tenantConfiguration.upsert({
          where: { id: 'default' },
          update: {},
          create: { settings: defaultSettings },
        });
        for (const role of ['ADMIN', 'USUARIO', 'GESTOR']) {
          const email = role.toLowerCase() + '@' + tenant.slug + '.local';
          const user = await client.user.upsert({
            where: { email },
            update: {},
            create: {
              name: role,
              email,
              role,
              passwordHash: await bcrypt.hash(password, 12),
            },
          });
          await client.userBranch.upsert({
            where: {
              userId_branchId: { userId: user.id, branchId: branches[0].id },
            },
            update: {},
            create: { userId: user.id, branchId: branches[0].id },
          });
        }
        if ((await client.stockItem.count()) === 0) {
          const category = await client.productCategory.upsert({
            where: { name: 'General' },
            update: {},
            create: { name: 'General' },
          });
          await client.stockItem.create({
            data: {
              name: 'Producto de prueba ' + tenant.slug,
              category: 'General',
              categoryId: category.id,
              units: 100,
              costPrice: 100,
              finalPrice: 258,
              price: 258,
            },
          });
        }
        console.log(
          'Organización lista: ' + tenant.slug + ' (' + tenant.planId + ')',
        );
      } finally {
        await client.$disconnect();
      }
    }
  } finally {
    await catalog.$disconnect();
  }
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
