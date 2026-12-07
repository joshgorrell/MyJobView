const contextKey = 'mjv-pay-checkout-return';

export type MjvPayReturnContext = { invoiceId: string; attemptId: string };

export function storeMjvPayReturn(context: MjvPayReturnContext) {
  try {
    sessionStorage.setItem(contextKey, JSON.stringify(context));
  } catch {
    // Checkout remains available when browser storage is disabled.
  }
}

export function readMjvPayReturn(): MjvPayReturnContext | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(contextKey) ?? 'null');
    const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
    return typeof value?.invoiceId === 'string' && uuid.test(value.invoiceId)
      && typeof value?.attemptId === 'string' && uuid.test(value.attemptId) ? value : null;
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
