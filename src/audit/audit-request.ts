import { randomUUID } from 'node:crypto';
import { HttpException, Logger } from '@nestjs/common';
import { Request } from 'express';
import { PrismaClient } from '@prisma/client';
import { TenantContext } from '../platform/context';

export interface AuditRequestState {
  id: string;
  startedAt: Date;
  handled: boolean;
  method: string;
  path: string;
  resource: string;
  action: string;
  sourceIp?: string;
  userAgent?: string;
  subject?: string;
  branchId?: number;
}
export function auditState(req: Request): AuditRequestState {
  const path = req.originalUrl.split('?')[0].slice(0, 500);
  const resource = path.replace(/^\/api\//, '').split('/')[0];
  const branch = req.body?.branchId ?? req.query?.branchId;
  const branchId = Number(branch);
  return {
    id: randomUUID(),
    startedAt: new Date(),
    handled: false,
    method: req.method,
    path,
    resource,
    action:
      resource === 'auth' && path.endsWith('/login')
        ? 'LOGIN'
        : resource === 'auth' && path.endsWith('/logout')
          ? 'LOGOUT'
          : /\/import(?:-|\/)/.test(path)
            ? 'IMPORT'
            : /\/convert/.test(path)
              ? 'CONVERT'
              : req.method === 'GET'
                ? 'READ'
                : req.method === 'DELETE'
                  ? 'DELETE'
                  : req.method === 'POST'
                    ? 'CREATE'
                    : 'UPDATE',
    sourceIp: req.ip?.slice(0, 64),
    userAgent: req.get('user-agent')?.slice(0, 300),
    subject:
      resource === 'auth' && typeof req.body?.email === 'string'
        ? req.body.email.slice(0, 254)
        : undefined,
    branchId:
      Number.isSafeInteger(branchId) && branchId > 0 ? branchId : undefined,
  };
}
export function shouldAudit(state: AuditRequestState, failure = false) {
  if (
    !['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(state.method) ||
    state.resource === 'health'
  )
    return false;
  return (
    failure ||
    !(
      state.method === 'GET' &&
      (state.resource === 'audit' || state.path === '/api/auth/me')
    )
  );
}
export function auditData(
  ctx: TenantContext,
  statusCode: number,
  outcome: 'SUCCESS' | 'FAILURE',
) {
  const state = ctx.audit!;
  return {
    id: state.id,
    tenantSlug: ctx.tenant.slug,
    actorId: ctx.actor?.id,
    actorName: ctx.actor?.name ?? 'Sin autenticar',
    actorEmail: ctx.actor?.email,
    actorRole: ctx.actor?.role,
    action: state.action,
    resource: state.resource,
    method: state.method,
    path: state.path,
    outcome,
    statusCode,
    sourceIp: state.sourceIp,
    userAgent: state.userAgent,
    subject: state.subject,
    branchId: state.branchId,
    occurredAt: state.startedAt,
    durationMs: Math.min(Date.now() - state.startedAt.getTime(), 2147483647),
  };
}
export function auditConflict(error: unknown): boolean {
  const failure = error as { code?: string; meta?: { code?: string } };
  return (
    failure?.code === 'P2034' ||
    (failure?.code === 'P2010' &&
      ['40001', '40P01'].includes(failure.meta?.code ?? ''))
  );
}
export function auditErrorStatus(error: unknown) {
  if (auditConflict(error)) return 409;
  if (error instanceof HttpException) return error.getStatus();
  const code = (error as { code?: string })?.code;
  return ['P2002', 'P2034'].includes(code ?? '')
    ? 409
    : code === 'P2025'
      ? 404
      : 500;
}
export async function recordAuditFailure(
  client: PrismaClient,
  ctx: TenantContext,
  status: number,
) {
  if (!ctx.audit || ctx.audit.handled || !shouldAudit(ctx.audit, true)) return;
  try {
    await client.auditOperation.create({
      data: auditData(ctx, status, 'FAILURE'),
    });
    ctx.audit.handled = true;
  } catch {
    Logger.error(
      'No se pudo registrar una operación rechazada en auditoría',
      'Audit',
    );
  }
}
