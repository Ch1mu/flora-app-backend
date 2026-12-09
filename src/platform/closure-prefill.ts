import { TenantSettings } from './context';

type PaymentTotal = {
  paymentMethod?: string | null;
  total: number;
  count: number;
};
const legacyPayments: Record<string, string> = {
  cash: 'Efectivo',
  debit: 'Debito',
  transfer: 'Transferencia',
};

// Upgrade the original configuration without changing codes or historical snapshots.
export function withClosurePaymentMappings(
  settings: TenantSettings,
): TenantSettings {
  const paymentCodes = new Set(
    settings.paymentMethods.map((item) => item.code),
  );
  const assigned = new Set(
    settings.closureItems
      .filter((item) => item.enabled)
      .flatMap((item) => item.paymentMethodCodes ?? []),
  );
  return {
    ...settings,
    closureItems: settings.closureItems.map((item) => {
      if (item.paymentMethodCodes !== undefined) return item;
      const candidate = paymentCodes.has(item.code)
        ? item.code
        : legacyPayments[item.code];
      const codes =
        candidate && paymentCodes.has(candidate) && !assigned.has(candidate)
          ? [candidate]
          : [];
      if (item.enabled) codes.forEach((code) => assigned.add(code));
      return { ...item, paymentMethodCodes: codes };
    }),
  };
}

export function closurePrefill(
  settings: TenantSettings,
  totals: PaymentTotal[],
) {
  const claimed = new Set<string>();
  const items = Object.fromEntries(
    withClosurePaymentMappings(settings)
      .closureItems.filter((item) => item.enabled)
      .map((item) => {
        const methods = (item.paymentMethodCodes ?? []).filter(
          (code) => !claimed.has(code),
        );
        methods.forEach((code) => claimed.add(code));
        const cents = totals
          .filter(
            (total) =>
              total.paymentMethod && methods.includes(total.paymentMethod),
          )
          .reduce((sum, total) => sum + Math.round(total.total * 100), 0);
        return [item.code, cents / 100];
      }),
  );
  return {
    items,
    unmappedPaymentMethods: totals.filter(
      (total) => !total.paymentMethod || !claimed.has(total.paymentMethod),
    ),
  };
}
