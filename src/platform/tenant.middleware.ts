import {
  Injectable,
  NestMiddleware,
  BadRequestException,
} from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';
import { PlatformService } from './platform.service';
import { tenantContext } from './context';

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
      await tenantContext.run({ tenant }, async () => {
        const config = await this.platform
          .client()
          .tenantConfiguration.findUnique({ where: { id: 'default' } });
        if (!config) throw new Error('Tenant sin configuración');
        tenantContext.getStore()!.settings = config.settings as any;
        next();
      });
    } catch (error) {
      next(error);
    }
  }
}
