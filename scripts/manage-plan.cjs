const fs = require('node:fs');
const { PrismaClient } = require('../generated/catalog');
async function main() {
  const url = new URL(process.env.CATALOG_DATABASE_URL);
  if (
    process.env.APP_ENV !== 'develop' ||
    url.pathname !== '/app_develop' ||
    url.searchParams.get('schema') !== 'platform'
  )
    throw Error('Solo develop');
  const catalog = new PrismaClient({
    datasources: { db: { url: url.toString() } },
  });
  try {
    if (process.argv[2] === 'assign') {
      const [, , , slug, planId] = process.argv;
      if (!(await catalog.plan.findUnique({ where: { id: planId } })))
        throw Error('Plan inexistente');
      await catalog.tenant.update({ where: { slug }, data: { planId } });
      console.log('Plan actualizado para ' + slug);
    } else if (process.argv[2] === 'upsert') {
      const plan = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
      const allowed = [
        'sales',
        'stock',
        'cash',
        'orders',
        'reports',
        'expenses',
      ];
      if (
        !/^[A-Z_]{2,30}$/.test(plan.id) ||
        typeof plan.name !== 'string' ||
        !Array.isArray(plan.features) ||
        plan.features.some((x) => !allowed.includes(x))
      )
        throw Error('Plan inválido');
      await catalog.plan.upsert({
        where: { id: plan.id },
        update: { name: plan.name, features: plan.features },
        create: { id: plan.id, name: plan.name, features: plan.features },
      });
      console.log('Plan guardado: ' + plan.id);
    } else
      throw Error(
        'Uso: manage-plan.cjs assign SLUG PLAN | upsert archivo.json',
      );
  } finally {
    await catalog.$disconnect();
  }
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
