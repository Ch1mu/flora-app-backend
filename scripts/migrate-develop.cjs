const { spawnSync } = require('node:child_process');
const fs = require('node:fs'),
  path = require('node:path');
const { PrismaClient: Catalog } = require('../generated/catalog');
async function main() {
  const base = new URL(process.env.DATABASE_URL),
    catalogUrl = new URL(process.env.CATALOG_DATABASE_URL);
  if (
    process.env.APP_ENV !== 'develop' ||
    base.pathname !== '/app_develop' ||
    catalogUrl.pathname !== '/app_develop' ||
    base.host !== catalogUrl.host ||
    catalogUrl.searchParams.get('schema') !== 'platform'
  )
    throw Error('Solo se permite la base independiente app_develop');
  const catalog = new Catalog({
    datasources: { db: { url: catalogUrl.toString() } },
  });
  const schema = 'generated/develop-schema/schema.prisma';
  fs.mkdirSync(path.dirname(schema), { recursive: true });
  fs.copyFileSync('prisma/schema.prisma', schema);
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
  try {
    for (const tenant of await catalog.tenant.findMany({
      select: { slug: true, schema: true },
    })) {
      if (!/^tenant_[a-z0-9_]+$/.test(tenant.schema))
        throw Error('Esquema inválido');
      const url = new URL(base);
      url.searchParams.set('schema', tenant.schema);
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
          env: { ...process.env, DATABASE_URL: url.toString() },
        },
      );
      if (result.status !== 0)
        throw Error('Falló la migración de ' + tenant.slug);
      console.log('Migraciones aplicadas: ' + tenant.slug);
    }
  } finally {
    await catalog.$disconnect();
  }
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
