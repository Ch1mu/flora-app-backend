const { spawnSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { PrismaClient: Catalog } = require('../generated/catalog');

async function developFixture() {
  const url = new URL(process.env.DATABASE_URL),
    catalogUrl = new URL(process.env.CATALOG_DATABASE_URL);
  if (
    process.env.APP_ENV !== 'develop' ||
    url.pathname !== '/app_develop' ||
    !['localhost', '127.0.0.1'].includes(url.hostname) ||
    catalogUrl.host !== url.host ||
    catalogUrl.pathname !== url.pathname
  )
    throw Error('Las pruebas solo usan app_develop local');
  const prefix = 'test-' + randomBytes(5).toString('hex') + '-';
  const owned = [];
  const catalog = new Catalog({
    datasources: { db: { url: catalogUrl.toString() } },
  });
  const slug = (value) => prefix + value;
  async function dispose() {
    try {
      for (const name of owned) {
        const tenant = await catalog.tenant.findUnique({
          where: { slug: name },
        });
        if (!tenant) continue;
        if (
          !tenant.slug.startsWith(prefix) ||
          !/^tenant_[a-f0-9]{24}$/.test(tenant.schema)
        )
          throw Error('No se eliminará un esquema ajeno a esta prueba');
        // The organization was created by this invocation after checking the slug did not exist.
        await catalog.$executeRawUnsafe(
          'DROP SCHEMA IF EXISTS "' + tenant.schema + '" CASCADE',
        );
        await catalog.tenant.delete({ where: { id: tenant.id } });
      }
    } finally {
      await catalog.$disconnect();
    }
  }
  try {
    for (const name of ['demo', 'otro', 'base']) {
      const actual = slug(name);
      if (await catalog.tenant.findUnique({ where: { slug: actual } }))
        throw Error('Ya existe el cliente de prueba');
      owned.push(actual);
      const result = spawnSync(
        process.execPath,
        [
          'scripts/provision-develop.cjs',
          actual,
          'Prueba ' + name,
          name === 'base' ? 'BASE' : 'COMPLETO',
        ],
        { env: process.env, encoding: 'utf8', timeout: 60000 },
      );
      if (result.status !== 0)
        throw Error(
          'No se pudo preparar el cliente temporal: ' +
            name +
            ' ' +
            (result.stderr || ''),
        );
    }
    return { slug, dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}
module.exports = { developFixture };
