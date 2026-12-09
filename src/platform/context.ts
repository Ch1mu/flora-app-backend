import type { Prisma } from '@prisma/client';
import type { AuditRequestState } from '../audit/audit-request';
import { AsyncLocalStorage } from 'node:async_hooks';

export type InventoryMode = 'SHARED' | 'PER_BRANCH';
export type Role = 'ADMIN' | 'USUARIO' | 'GESTOR';
export type Actor = {
  id: number;
  name: string;
  email: string;
  isActive: boolean;
  role: Role;
  branchIds: number[];
};
export type TenantContext = {
  tenant: {
    id: string;
    slug: string;
    name: string;
    schema: string;
    features: string[];
    plan: string;
  };
  actor?: Actor;
  audit?: AuditRequestState;
  transaction?: Prisma.TransactionClient;
  settings?: TenantSettings;
};
export type TenantSettings = {
  inventory: { mode: InventoryMode };
  pricing: { multiplier: number; pdfDivisor: number; roundingStep: number };
  discounts: { maxPercentage: number; percentages: number[] };
  paymentMethods: { code: string; label: string; enabled: boolean }[];
  closureItems: {
    code: string;
    label: string;
    enabled: boolean;
    paymentMethodCodes?: string[];
  }[];
};
export const tenantContext = new AsyncLocalStorage<TenantContext>();
export function currentTenant() {
  const value = tenantContext.getStore();
  if (!value) throw new Error('Tenant context required');
  return value;
}
export const defaultSettings: TenantSettings = {
  inventory: { mode: 'SHARED' },
  pricing: { multiplier: 2.58, pdfDivisor: 2, roundingStep: 10 },
  discounts: { maxPercentage: 20, percentages: [0, 5, 10, 15, 20] },
  paymentMethods: [
    { code: 'Efectivo', label: 'Efectivo', enabled: true },
    { code: 'Debito', label: 'Tarjeta de débito', enabled: true },
    { code: 'Transferencia', label: 'Transferencia', enabled: true },
  ],
  closureItems: [
    {
      code: 'cash',
      label: 'Efectivo',
      enabled: true,
      paymentMethodCodes: ['Efectivo'],
    },
    {
      code: 'debit',
      label: 'Débito',
      enabled: true,
      paymentMethodCodes: ['Debito'],
    },
    {
      code: 'transfer',
      label: 'Transferencias',
      enabled: true,
      paymentMethodCodes: ['Transferencia'],
    },
  ],
};
export function roundAmount(value: number, step: number) {
  return (
    Math.round((step > 0 ? Math.round(value / step) * step : value) * 100) / 100
  );
}
