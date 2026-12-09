import {
  CallHandler,
  ConflictException,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Response } from 'express';
import { from, lastValueFrom } from 'rxjs';
import { currentTenant, tenantContext } from '../platform/context';
import { PlatformService } from '../platform/platform.service';
import {
  auditConflict,
  auditData,
  auditErrorStatus,
  recordAuditFailure,
  shouldAudit,
} from './audit-request';

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(private readonly platform: PlatformService) {}
  intercept(context: ExecutionContext, next: CallHandler) {
    const ctx = tenantContext.getStore();
    if (!ctx?.audit || !shouldAudit(ctx.audit)) return next.handle();
    const response = context.switchToHttp().getResponse<Response>();
    response.setHeader('X-Audit-Id', ctx.audit.id);
    return from(this.execute(ctx, response, next));
  }
  private async execute(
    ctx: ReturnType<typeof currentTenant>,
    response: Response,
    next: CallHandler,
  ) {
    const client = this.platform.client();
    try {
      let result: unknown;
      if (ctx.audit!.method === 'GET') {
        result = await lastValueFrom(next.handle());
        await client.auditOperation.create({
          data: auditData(ctx, response.statusCode, 'SUCCESS'),
        });
      } else {
        result = await client.$transaction(
          async (tx) => {
            await tx.$queryRaw`SELECT set_config('app.audit_operation', ${ctx.audit!.id}, true)`;
            // Nest binds downstream observables to the original request async resource.
            ctx.transaction = tx;
            try {
              const value = await lastValueFrom(next.handle());
              await tx.auditOperation.create({
                data: auditData(ctx, response.statusCode, 'SUCCESS'),
              });
              return value;
            } finally {
              ctx.transaction = undefined;
            }
          },
          {
            // Preserve the isolation level of the existing business transactions.
            // User administration requires SERIALIZABLE to protect the last active ADMIN.
            isolationLevel:
              ctx.audit!.resource === 'administration' &&
              /^\/api\/administration\/users(?:\/|$)/.test(ctx.audit!.path)
                ? Prisma.TransactionIsolationLevel.Serializable
                : Prisma.TransactionIsolationLevel.ReadCommitted,
            maxWait: 10000,
            timeout: 120000,
          },
        );
      }
      ctx.audit!.handled = true;
      return result;
    } catch (error) {
      await recordAuditFailure(client, ctx, auditErrorStatus(error));
      if (auditConflict(error))
        throw new ConflictException(
          'Otra operación modificó estos datos. Reintentá.',
        );
      throw error;
    }
  }
}
