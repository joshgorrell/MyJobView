export const recurringBatchLimit = 2;

export async function dispatchDueRecurring({ rpc, organizationId, startDate, preview, execute, now = Date.now }) {
  const scope = { p_org: organizationId, p_start_date: startDate };
  const candidates = await rpc('find_mjv_pay_due_recurring', { ...scope, p_limit: recurringBatchLimit });
  if (preview) {
    return { preview: true, eligibleInBatch: candidates.length };
  }

  const began = now();
  const results = { preview: false, eligibleInBatch: candidates.length, submitted: 0, skipped: 0, review: 0, deferred: 0 };
  for (const candidate of candidates) {
    if (now() - began >= 30000) {
      results.deferred++;
      continue;
    }
    try {
      const args = { ...scope, p_invoice: candidate.invoice_id, p_authorization: candidate.authorization_id };
      const attemptId = await rpc('claim_mjv_pay_due_recurring', args);
      if (!attemptId) {
        results.skipped++;
        continue;
      }
      const stillDue = async () => {
        const eligible = await rpc('find_mjv_pay_due_recurring', {
          ...scope, p_limit: 1, p_invoice: candidate.invoice_id, p_attempt: attemptId,
        });
        return eligible.some(row => row.authorization_id === candidate.authorization_id
          && row.amount_cents === candidate.amount_cents);
      };
      const status = await execute(attemptId, stillDue, candidate.amount_cents);
      if (status === 'succeeded' || status === 'processing') results.submitted++;
      else results.review++;
    } catch {
      // An uncertain attempt remains claimed. Later scans will never resubmit it.
      results.review++;
    }
  }
  return results;
}
