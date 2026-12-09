import { auditState } from '../audit/audit-request';
import {
  Injectable,
  NestMiddleware,
  BadRequestException,
} from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';
import { PlatformService } from './platform.service';
import { TenantSettings, tenantContext } from './context';
import { withClosurePaymentMappings } from './closure-prefill';

@Injectable()
export class TenantMiddleware implements NestMiddleware {
  constructor(private readonly platform: PlatformService) {}
  async use(req: Request, _res: Response, next: NextFunction) {
    if (
      req.originalUrl.split('?')[0] === '/api/health' ||
      req.method === 'OPTIONS'
    )
      return next();
    const slug = req.header('X-Tenant-Slug');
    if (!slug) return next(new BadRequestException('Falta X-Tenant-Slug'));
    try {
      const tenant = await this.platform.resolve(slug);
      await tenantContext.run({ tenant, audit: auditState(req) }, async () => {
        const config = await this.platform
          .client()
          .tenantConfiguration.findUnique({ where: { id: 'default' } });
        if (!config) throw new Error('Tenant sin configuración');
        tenantContext.getStore()!.settings = withClosurePaymentMappings(
          config.settings as unknown as TenantSettings,
        );
        next();
      });
    } catch (error) {
      next(error);
    }
  }
}
