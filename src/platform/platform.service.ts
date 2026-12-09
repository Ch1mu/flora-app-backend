import {
  Injectable,
  OnModuleDestroy,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaClient as CatalogClient } from '../../generated/catalog';
import { PrismaClient } from '@prisma/client';
import { Actor, currentTenant, tenantContext } from './context';
import { scopeBranches } from './scope-branches';

@Injectable()
export class PlatformService implements OnModuleDestroy {
  readonly catalog: CatalogClient;
  private readonly clients = new Map<string, PrismaClient>();
  private readonly databaseUrl: string;

  constructor(config: ConfigService) {
    const databaseUrl = config.get<string>('DATABASE_URL');
    const catalogUrl = config.get<string>('CATALOG_DATABASE_URL');
    const secret = config.get<string>('JWT_SECRET');
    if (!databaseUrl || !catalogUrl || !secret || secret.length < 32) {
      throw new Error(
        'DATABASE_URL, CATALOG_DATABASE_URL y JWT_SECRET de al menos 32 caracteres son obligatorios',
      );
    }
    // Develop uses a dedicated database. Fail closed if someone supplies Flora's URL.
    const data = new URL(databaseUrl);
    const catalog = new URL(catalogUrl);
    if (
      config.get('APP_ENV') !== 'develop' ||
      data.pathname !== '/app_develop' ||
      catalog.pathname !== '/app_develop' ||
      data.hostname !== catalog.hostname ||
      catalog.searchParams.get('schema') !== 'platform'
    ) {
      throw new Error(
        'Develop requiere una base app_develop independiente y catálogo en schema platform',
      );
    }
    this.databaseUrl = databaseUrl;
    this.catalog = new CatalogClient({
      datasources: { db: { url: catalogUrl } },
    });
  }

  async resolve(slug: string) {
    if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(slug))
      throw new BadRequestException('Organización inválida');
    const tenant = await this.catalog.tenant.findUnique({
      where: { slug },
      include: { plan: true },
    });
    if (!tenant || !tenant.isActive || !tenant.plan.isActive)
      throw new NotFoundException('Organización no disponible');
    if (!/^tenant_[a-z0-9_]+$/.test(tenant.schema))
      throw new Error('Invalid tenant schema');
    return {
      id: tenant.id,
      slug: tenant.slug,
      name: tenant.name,
      schema: tenant.schema,
      features: tenant.plan.features,
      plan: tenant.plan.name,
    };
  }

  client() {
    const { tenant } = currentTenant();
    let client = this.clients.get(tenant.id);
    if (!client) {
      const url = new URL(this.databaseUrl);
      url.searchParams.set('schema', tenant.schema);
      url.searchParams.set('connection_limit', '2');
      client = new PrismaClient({
        datasources: { db: { url: url.toString() } },
      });
      client.$use((params, next) => {
        const actor: Actor | undefined = tenantContext.getStore()?.actor;
        return scopeBranches(params, actor, next);
      });
      this.clients.set(tenant.id, client);
    }
    return client;
  }

  async onModuleDestroy() {
    await Promise.all([
      this.catalog.$disconnect(),
      ...[...this.clients.values()].map((client) => client.$disconnect()),
    ]);
  }
}
