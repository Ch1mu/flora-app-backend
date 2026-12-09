import { BadRequestException } from '@nestjs/common';
import { currentTenant, roundAmount } from './context';
export function priceFromCost(
  cost: number,
  source: 'manual' | 'pdf' | 'excel' = 'manual',
) {
  const { pricing } = currentTenant().settings!;
  const result =
    (cost / (source === 'pdf' ? pricing.pdfDivisor : 1)) * pricing.multiplier;
  if (!Number.isFinite(result) || result < 0)
    throw new BadRequestException('Precio calculado inválido');
  return Math.round(result * 100) / 100;
}
export function saleTotal(amount: number, discount: number) {
  const { discounts, pricing } = currentTenant().settings!;
  if (
    !Number.isFinite(amount) ||
    amount < 0 ||
    !Number.isFinite(discount) ||
    discount < 0 ||
    discount > discounts.maxPercentage ||
    !discounts.percentages.includes(discount)
  ) {
    throw new BadRequestException('Importe o descuento no permitido');
  }
  return roundAmount(amount * (1 - discount / 100), pricing.roundingStep);
}

export function allocateSubtotals(gross: number[], total: number): number[] {
  const sum = gross.reduce((a, b) => a + b, 0),
    cents = Math.round(total * 100);
  if (
    !Number.isSafeInteger(cents) ||
    cents < 0 ||
    !Number.isFinite(sum) ||
    gross.some((v) => !Number.isFinite(v) || v < 0)
  )
    throw new BadRequestException('Importes fuera de rango');
  if (!gross.length) return [];
  const quotas = gross.map((v) =>
    sum > 0 ? (v / sum) * cents : cents / gross.length,
  );
  const allocations = quotas.map(Math.floor);
  let remaining = cents - allocations.reduce((a, b) => a + b, 0);
  const order = quotas
    .map((value, index) => ({ index, remainder: value - allocations[index] }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (let i = 0; i < remaining; i++)
    allocations[order[i % order.length].index]++;
  return allocations.map((value) => value / 100);
}
