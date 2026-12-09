import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../common/decorators/public.decorator';
import { currentTenant } from './context';

const resources: Record<string, string> = {
  SalesController: 'sales',
  StockController: 'stock',
  CategoriesController: 'categories',
  OrdersController: 'orders',
  ReportsController: 'reports',
  ExpensesController: 'expenses',
  SuppliersController: 'suppliers',
  CashController: 'cash',
  BranchesController: 'branches',
  AdministrationController: 'administration',
  AuthController: 'auth',
  AuditController: 'audit',
};
export function canAccess(
  role: string,
  resource: string,
  method: string,
  handler: string,
) {
  if (resource === 'auth' && handler === 'logout') return method === 'POST';
  if (resource === 'auth' || resource === 'branches')
    return method === 'GET' || (role === 'ADMIN' && resource === 'branches');
  if (resource === 'administration' && handler === 'configuration')
    return method === 'GET';
  if (role === 'ADMIN') return true;
  if (role === 'USUARIO')
    return (
      (resource === 'sales' && ['GET', 'POST', 'PATCH'].includes(method)) ||
      (['stock', 'categories'].includes(resource) && method === 'GET')
    );
  if (role === 'GESTOR')
    return (
      (resource === 'reports' && method === 'GET') ||
      (resource === 'cash' &&
        (method === 'GET' ||
          (method === 'POST' && handler === 'createClosure')))
    );
  return false;
}
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(context: ExecutionContext) {
    if (
      this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
        context.getHandler(),
        context.getClass(),
      ])
    )
      return true;
    const { actor, tenant } = currentTenant();
    const resource = resources[context.getClass().name];
    const request = context.switchToHttp().getRequest();
    if (!actor || !resource)
      throw new ForbiddenException('Acceso no autorizado');
    const feature =
      resource === 'suppliers'
        ? 'expenses'
        : resource === 'categories'
          ? 'stock'
          : resource;
    if (
      ['sales', 'stock', 'orders', 'reports', 'expenses', 'cash'].includes(
        feature,
      ) &&
      !tenant.features.includes(feature)
    ) {
      throw new ForbiddenException('El plan contratado no incluye este módulo');
    }
    if (
      resource === 'reports' &&
      ((context.getHandler().name === 'expenses' &&
        !tenant.features.includes('expenses')) ||
        (context.getHandler().name === 'pendingOrders' &&
          !tenant.features.includes('orders')))
    ) {
      throw new ForbiddenException('El plan contratado no incluye gastos');
    }
    if (
      !canAccess(
        actor.role,
        resource,
        request.method,
        context.getHandler().name,
      )
    )
      throw new ForbiddenException('Tu rol no permite esta operación');
    // Prevent linking orders through sales in a plan without orders.
    if (
      resource === 'sales' &&
      request.body?.sourceOrderId &&
      (!tenant.features.includes('orders') || actor.role !== 'ADMIN')
    )
      throw new ForbiddenException('El plan no incluye pedidos');
    return true;
  }
}
