import { HelpCircle, Pencil } from 'lucide-react';
import type { Ref } from 'react';

export function SalesTaxLabel({ rate, onDetails, onEdit, detailsExpanded, detailsRef }: {
  rate?: number | null;
  onDetails?: () => void;
  onEdit?: () => void;
  detailsExpanded?: boolean;
  detailsRef?: Ref<HTMLButtonElement>;
}) {
  const buttonClass = 'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded text-info hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-current';
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-x-1">
      <span>Sales Tax{rate != null && ` (${(rate * 100).toLocaleString('en-US', { maximumFractionDigits: 4 })}%)`}</span>
      {onDetails && (
        <button type="button" ref={detailsRef} className={buttonClass} onClick={onDetails} aria-expanded={detailsExpanded} aria-label="How sales tax is calculated" title="Sales tax breakdown">
          <HelpCircle size={16} aria-hidden="true" />
        </button>
      )}
      {onEdit && (
        <button type="button" className={buttonClass} onClick={onEdit} aria-label="Edit sales tax settings" title="Edit sales tax settings">
          <Pencil size={14} aria-hidden="true" />
        </button>
      )}
    </span>
  );
}
