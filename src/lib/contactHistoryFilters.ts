const contactHistoryFilters = ['proposal', 'sales_order', 'invoice', 'work_order', 'job_note'] as const;

export type ContactHistoryFilter = typeof contactHistoryFilters[number];

export function readContactHistoryFilter(params: URLSearchParams): ContactHistoryFilter | undefined {
  const value = params.get('contactHistory');
  return contactHistoryFilters.find(filter => filter === value);
}
