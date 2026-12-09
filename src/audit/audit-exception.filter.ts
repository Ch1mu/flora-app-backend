import { ArgumentsHost, Catch, HttpException } from '@nestjs/common';
import { BaseExceptionFilter, HttpAdapterHost } from '@nestjs/core';
import { tenantContext } from '../platform/context';
import { PlatformService } from '../platform/platform.service';
import { recordAuditFailure } from './audit-request';

@Catch(HttpException)
export class AuditExceptionFilter extends BaseExceptionFilter {
  constructor(
    adapter: HttpAdapterHost,
    private readonly platform: PlatformService,
  ) {
    super(adapter.httpAdapter);
  }
  async catch(error: HttpException, host: ArgumentsHost) {
    const ctx = tenantContext.getStore();
    if (ctx?.audit) {
      await recordAuditFailure(this.platform.client(), ctx, error.getStatus());
      if (ctx.audit.handled)
        host.switchToHttp().getResponse().setHeader('X-Audit-Id', ctx.audit.id);
    }
    super.catch(error, host);
  }
}
