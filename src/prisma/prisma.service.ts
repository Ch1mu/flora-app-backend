import { tenantContext } from '../platform/context';
import { Injectable } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PlatformService } from '../platform/platform.service';

// All delegates and transactions resolve against the current tenant's client.
// There is deliberately no default client or public-schema fallback.
export interface PrismaService extends PrismaClient {}
@Injectable()
export class PrismaService {
  constructor(platform: PlatformService) {
    return new Proxy(this, {
      get(target, property) {
        if (property === 'then') return undefined;
        if (property in target) return Reflect.get(target, property);
        if (
          typeof property !== 'string' ||
          (!property.startsWith('$') && !/^[a-z]/.test(property))
        )
          return undefined;
        if (
          [
            'onModuleInit',
            'onModuleDestroy',
            'onApplicationBootstrap',
            'onApplicationShutdown',
            'beforeApplicationShutdown',
          ].includes(property)
        )
          return undefined;
        const transaction = tenantContext.getStore()?.transaction;
        if (transaction && property === '$transaction') {
          return (work: unknown) =>
            typeof work === 'function'
              ? work(transaction)
              : Promise.all(work as Promise<unknown>[]);
        }
        const client = transaction ?? platform.client();
        const value = Reflect.get(client, property);
        return typeof value === 'function' ? value.bind(client) : value;
      },
    });
  }
}
