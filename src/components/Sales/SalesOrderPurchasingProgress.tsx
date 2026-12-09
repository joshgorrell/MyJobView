import { useState } from 'react';
import { PurchasingDocumentModal } from '../Inventory/PurchasingDocumentModal';

export interface PurchasingProgress {
  line_id: string;
  requested: number;
  ordered: number;
  draft: number;
  awaiting_staging: number;
  needs_sourcing: number;
  events: Array<{
    kind: string;
    at: string | null;
    quantity: number;
    employee: string | null;
    vendor?: string | null;
    po_id?: string | null;
    po_number?: string | null;
    location?: string | null;
  }>;
}

export function PurchasingCounts({ progress, sold, onHistory }: {
  progress: PurchasingProgress;
  sold: number;
  onHistory: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs" onClick={(event) => event.stopPropagation()}>
      <span className="text-gray-300">Sold {sold}</span>
      {progress.requested > 0 && <button type="button" className="text-cyan-300 underline" onClick={onHistory}>Requested {progress.requested}</button>}
      {progress.ordered > 0 && <button type="button" className="text-cyan-300 underline" onClick={onHistory}>Ordered {progress.ordered}</button>}
      {progress.draft > 0 && <button type="button" className="text-cyan-300 underline" onClick={onHistory}>Draft PO {progress.draft}</button>}
      {progress.needs_sourcing > 0 && <span className="text-amber-300">Needs Sourcing {progress.needs_sourcing}</span>}
      {progress.awaiting_staging > 0 && <span className="text-gray-400">Awaiting Staging {progress.awaiting_staging}</span>}
    </div>
  );
}

export function PurchasingHistory({ progress, product, onClose }: {
  progress: PurchasingProgress;
  product: string;
  onClose: () => void;
}) {
  const [poId, setPoId] = useState<string | null>(null);
  if (poId) return <PurchasingDocumentModal documentId={poId} onClose={() => setPoId(null)} onSuccess={() => {}} />;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3" onClick={onClose}>
      <section role="dialog" aria-modal="true" aria-labelledby="fulfillment-history-title"
        className="max-h-[90vh] w-full max-w-xl overflow-auto rounded-xl bg-white p-5 text-gray-900"
        onClick={(event) => event.stopPropagation()}>
        <header className="flex items-start justify-between gap-4">
          <div>
            <h2 id="fulfillment-history-title" className="text-lg font-semibold">Fulfillment History</h2>
            <p className="text-sm text-gray-600">{product}</p>
          </div>
          <button type="button" className="rounded border px-3 py-1 text-sm" onClick={onClose}>Close</button>
        </header>
        <ul className="mt-4 divide-y">
          {progress.events.map((event, index) => (
            <li key={index} className="py-3">
              <p className="font-medium">{event.kind} · {event.quantity}</p>
              <p className="text-sm text-gray-600">
                {event.at ? new Date(event.at).toLocaleString() : 'Time unavailable'} · {event.employee || 'Employee unavailable'}
              </p>
              {(event.vendor || event.location) && <p className="text-sm">{event.vendor || event.location}</p>}
              {event.po_id
                ? <button type="button" className="text-sm text-blue-700 underline" onClick={() => setPoId(event.po_id ?? null)}>{event.po_number || 'View PO'}</button>
                : event.po_number && <p className="text-sm">{event.po_number}</p>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
