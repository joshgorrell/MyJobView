const contextKey = 'mjv-pay-checkout-return';

export type MjvPayReturnContext = { invoiceId: string; attemptId: string; remainingInvoiceIds?: string[] };

export function storeMjvPayReturn(context: MjvPayReturnContext) {
  try {
    const serialized = JSON.stringify(context);
    sessionStorage.setItem(contextKey, serialized);
    return sessionStorage.getItem(contextKey) === serialized;
  } catch {
    return false;
  }
}

export function readMjvPayReturn(): MjvPayReturnContext | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(contextKey) ?? 'null');
    const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
    const remainingInvoiceIds = Array.isArray(value?.remainingInvoiceIds)
      ? [...new Set<string>(value.remainingInvoiceIds.filter((id: unknown) => typeof id === 'string' && uuid.test(id) && id !== value.invoiceId))]
      : [];
    return typeof value?.invoiceId === 'string' && uuid.test(value.invoiceId)
      && typeof value?.attemptId === 'string' && uuid.test(value.attemptId) ? { invoiceId: value.invoiceId, attemptId: value.attemptId, remainingInvoiceIds } : null;
  } catch {
    return null;
  }
}

export function clearMjvPayReturn() {
  try {
    sessionStorage.removeItem(contextKey);
  } catch {
    // Browser storage is optional.
  }
}
