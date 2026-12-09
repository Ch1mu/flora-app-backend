import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Actor } from './context';

const scoped = new Set([
  'Sale',
  'Order',
  'Expense',
  'CashMovement',
  'CashClosure',
  'Branch',
  'BranchStock',
  'SaleItem',
  'OrderItem',
]);
export async function scopeBranches(
  params: Prisma.MiddlewareParams,
  actor: Actor | undefined,
  next: (params: Prisma.MiddlewareParams) => Promise<any>,
) {
  if (
    !actor ||
    actor.role === 'ADMIN' ||
    !params.model ||
    !scoped.has(params.model)
  )
    return next(params);
  const ids = actor.branchIds;
  const field = params.model === 'Branch' ? 'id' : 'branchId';
  const parent =
    params.model === 'SaleItem'
      ? 'sale'
      : params.model === 'OrderItem'
        ? 'order'
        : undefined;
  const args = params.args ?? (params.args = {});
  if (
    !parent &&
    ['create', 'createMany', 'upsert', 'update', 'updateMany'].includes(
      params.action,
    )
  ) {
    const writes = [args.data, args.create, args.update].filter(Boolean).flat();
    for (const data of writes) {
      if (data.branch || data.branches)
        throw new ForbiddenException(
          'No se permiten relaciones de sucursal anidadas',
        );
      if (
        data[field] !== undefined &&
        (typeof data[field] !== 'number' || !ids.includes(data[field]))
      ) {
        throw new ForbiddenException('Sucursal no autorizada');
      }
      if (
        ['create', 'createMany', 'upsert'].includes(params.action) &&
        field === 'branchId' &&
        data === (args.create ?? args.data) &&
        data.branchId === undefined
      ) {
        throw new ForbiddenException(
          'Debe seleccionar una sucursal autorizada',
        );
      }
    }
  }
  if (params.action !== 'create' && params.action !== 'createMany') {
    const original = args.where ?? {};
    // Keep a unique selector at the top level for findUnique/update/delete/upsert.
    args.where = {
      ...original,
      AND: [
        original.AND ?? {},
        parent
          ? { [parent]: { branchId: { in: ids } } }
          : { [field]: { in: ids } },
      ],
    };
  }
  return next(params);
}
