import { BadRequestException } from '@nestjs/common';
import { currentTenant } from '../platform/context';
export function toPrismaPaymentMethod(value: string): string {
  if (typeof value !== 'string' || !value.trim())
    throw new BadRequestException('Medio de pago inválido');
  return value;
}
export function requireEnabledPayment(value: string) {
  if (
    !currentTenant().settings!.paymentMethods.some(
      (method) => method.enabled && method.code === value,
    )
  ) {
    throw new BadRequestException('Medio de pago no habilitado');
  }
  return value;
}
export function fromPrismaPaymentMethod(value: string) {
  return value;
}
