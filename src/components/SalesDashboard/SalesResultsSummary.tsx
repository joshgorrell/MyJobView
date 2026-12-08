import { ArrowRight } from 'lucide-react';
import { recordCount, recordTotal, SALES_LIST_LABELS, type SalesLists, type SalesListKey } from '../../lib/salesDashboardRecords';

export function SalesResultsSummary({ lists, onSelect, allSales = false }: { allSales?: boolean; lists: SalesLists; onSelect: (key: SalesListKey) => void }) {
  const cards: { key: SalesListKey; money?: boolean; scope?: string }[] = [
    { key: 'won', money: true }, { key: 'lost', money: true }, { key: 'created' }, { key: 'sent' },
    { key: 'contacts' }, { key: 'connections' }, { key: 'stale', money: true, scope: 'All unresolved expired proposals' },
    { key: 'followups', scope: 'Due today or overdue' }, { key: 'untouched', scope: 'All active leads never contacted' }, { key: 'feedback', scope: 'Selected reporting period' },
  ];
  return <section className="mb-4 space-y-2">
    <h2 className="text-sm font-semibold text-primary">{allSales ? 'Sales Results & Activity' : 'My Results & Activity'}</h2>
    <div className="grid gap-2 lg:grid-cols-[3fr_2fr]">
      {[{ title: 'Reporting period', items: cards.slice(0, 6) }, { title: 'Follow-up queues', items: cards.slice(6) }].map(({ title, items }) => (
        <section key={title} aria-label={title} className="rounded-xl border border-subtle bg-canvas p-2">
          <h3 className="px-2 pb-1 text-xs font-medium text-muted">{title}</h3>
          <div className={`grid grid-cols-2 gap-px ${items.length === 6 ? 'xl:grid-cols-3' : ''}`}>
            {items.map(({ key, money, scope }) => <button key={key} type="button" onClick={() => onSelect(key)} title={scope}
              className="flex min-h-12 min-w-0 items-center gap-2 rounded bg-surface/50 px-2 py-1.5 text-left text-sm text-primary hover:bg-elevated focus-visible:outline-blue-500">
              <span className="min-w-0 flex-1 break-words text-xs font-medium">{SALES_LIST_LABELS[key]}</span>
              <span className="shrink-0 text-right tabular-nums">
                <span className="block font-semibold">{recordCount(lists[key])}</span>
                {money && <span className="block text-[11px] text-muted">{recordTotal(lists[key]).toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })}</span>}
              </span>
              <ArrowRight aria-hidden className="hidden size-3 shrink-0 text-muted sm:block" />
            </button>)}
          </div>
        </section>
      ))}
    </div>
  </section>;
}
