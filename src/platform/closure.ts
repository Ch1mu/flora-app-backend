import { BadRequestException } from '@nestjs/common';
import { currentTenant } from './context';
export function closureValues(
  items: Record<string, number>,
  snapshot?: Array<{ code: string; label: string }>,
) {
  const configured = snapshot
    ? snapshot.map((item) => ({ ...item, enabled: true }))
    : currentTenant().settings!.closureItems;
  const active = configured.filter((item) => item.enabled);
  if (
    !items ||
    Object.keys(items).some(
      (code) => !active.some((item) => item.code === code),
    ) ||
    active.some(
      (item) =>
        typeof items[item.code] !== 'number' ||
        !Number.isFinite(items[item.code]) ||
        items[item.code] < 0,
    )
  ) {
    throw new BadRequestException(
      'Importes del cierre inválidos; use los ítems habilitados',
    );
  }
  const entries = active.map((item) => ({
    code: item.code,
    label: item.label,
    amount: items[item.code],
  }));
  const amount =
    Math.round(entries.reduce((sum, entry) => sum + entry.amount, 0) * 100) /
    100;
  if (!Number.isFinite(amount) || amount > 1000000000000)
    throw new BadRequestException('Total de cierre inválido');
  // Labels are snapshotted so later configuration changes never rewrite historical closures.
  return { entries, amount };
}
