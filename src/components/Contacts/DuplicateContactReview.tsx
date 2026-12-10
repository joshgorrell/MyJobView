import { ArrowLeft, AlertCircle } from 'lucide-react';
import type { useDuplicateContactReview } from '../../hooks/useDuplicateContactReview';
import { individualName } from '../../lib/contactDuplicates';
import type { DuplicateMatch, DuplicateRecord } from '../../lib/contactDuplicates';

const unavailable = "This record is unavailable. It may have been deleted or you may no longer have access.";
const buttonClass = "min-h-11 rounded-lg border border-subtle px-3 py-2 text-sm font-medium text-primary hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-blue-500";
function recordType(match: DuplicateMatch) {
  if (match.source === 'leads') return 'Lead';
  switch (match.record.contact_type) {
    case 'business': return 'Business';
    case 'prospect': return 'Prospect';
    case 'lead': return 'Lead contact';
    default: return 'Individual contact';
  }
}

type Review = ReturnType<typeof useDuplicateContactReview>;

export function DuplicateContactWarning({ review, disabled = false, continueLabel = 'Continue creating contact' }: {
  review: Review;
  disabled?: boolean;
  continueLabel?: string;
}) {
  if (!review.matches.length) return null;
  return (
    <section aria-label="Similar existing records" className="rounded-xl border border-amber-500/50 bg-amber-500/10 p-3 sm:p-4">
      <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-primary">
        <AlertCircle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
        Similar existing records
      </div>
      <ul className="space-y-2">
        {review.matches.map(match => {
          const { record, source, reasons, relatedBusiness } = match;
          const name = individualName(record);
          return (
            <li key={source + record.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-subtle bg-surface px-3 py-2">
              <div className="min-w-0 break-words">
                <p className="text-sm font-semibold text-primary">{name || record.company_name || record.contact_name}</p>
                <p className="text-xs text-secondary">{[recordType(match), name && record.company_name, record.email || record.phone || record.business_phone].filter(Boolean).join(' · ')}</p>
                <p className="text-xs text-secondary">{relatedBusiness ? 'Related business · ' : ''}{reasons.join(' · ')}</p>
              </div>
              <button type="button" disabled={disabled} className={buttonClass} onClick={event => review.open(match, event.currentTarget)}>
                View existing record
              </button>
            </li>
          );
        })}
      </ul>
      <button type="button" disabled={disabled} onClick={review.dismiss} className="mt-2 min-h-11 px-2 text-sm font-medium text-primary underline underline-offset-4">
        {continueLabel}
      </button>
    </section>
  );
}

export function RecordContactInformation({ record, contactFieldsOnly = false, hideAddress = false, compact = false }: {
  record: DuplicateRecord;
  contactFieldsOnly?: boolean;
  hideAddress?: boolean;
  compact?: boolean;
}) {
  const address = [record.street_address, record.city, record.state, record.zip_code].filter(Boolean).join(', ');
  const fields = [
    ...(!contactFieldsOnly ? [
      { label: 'Company', value: record.company_name },
      { label: 'Individual', value: individualName(record) },
      { label: 'Title', value: record.title },
    ] : []),
    { label: 'Email', value: record.email, href: record.email && `mailto:${record.email}` },
    { label: 'Phone', value: record.phone, href: record.phone && `tel:${record.phone}` },
    { label: 'Mobile phone', value: record.mobile_phone, href: record.mobile_phone && `tel:${record.mobile_phone}` },
    { label: 'Business phone', value: record.business_phone, href: record.business_phone && `tel:${record.business_phone}` },
    ...(!hideAddress ? [{ label: 'Address', value: address, href: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`, external: true }] : []),
    ...(!contactFieldsOnly ? [{
      label: record.opportunity_description ? 'Opportunity' : 'Notes',
      value: record.opportunity_description || record.notes,
    }] : []),
  ].filter(({ value }) => value?.trim());

  if (!fields.length) return <p className="text-xs text-secondary">No contact information available</p>;
  return (
    <dl className={compact ? "divide-y divide-subtle" : contactFieldsOnly ? "grid gap-2" : "grid gap-x-6 gap-y-3 sm:grid-cols-2"}>
      {fields.map(({ label, value, href, external }) => (
        <div key={label} className={compact ? "grid min-w-0 grid-cols-[6.5rem_minmax(0,1fr)] items-baseline gap-x-2 py-1.5 first:pt-0" : "min-w-0"}>
          <dt className="text-xs font-medium text-secondary">{label}</dt>
          <dd className="min-w-0 whitespace-pre-wrap break-words text-sm text-primary">
            {href ? <a href={href} target={external ? '_blank' : undefined} rel={external ? 'noopener noreferrer' : undefined} className="text-info hover:underline">{value}</a> : value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function DuplicateContactDetails({ review, onUse, onAddToBusiness }: {
  review: Review;
  onUse?: (record: DuplicateRecord) => void;
  onAddToBusiness?: (record: DuplicateRecord) => void;
}) {
  const { selected, record } = review;
  if (!selected) return null;
  return (
    <section className="min-w-0 space-y-4 p-4 sm:p-6">
      <button ref={review.backButton} type="button" onClick={review.close} className={buttonClass + ' inline-flex items-center gap-2'}>
        <ArrowLeft aria-hidden className="h-4 w-4" /> Return to form
      </button>
      {review.loading ? <p role="status" className="text-secondary">Loading record…</p> : record ? (
        <div className="space-y-4 rounded-xl border border-subtle bg-surface p-4">
          <div className="break-words">
            <h3 className="text-lg font-semibold text-primary">{record.company_name && record.contact_type === 'business' ? record.company_name : record.contact_name || individualName(record)}</h3>
            <p className="text-sm text-secondary">{recordType({ ...selected, record })} · {selected.reasons.join(' · ')}</p>
          </div>
          <RecordContactInformation record={record} />
          {selected.source === 'contacts' && (
            <div className="flex flex-wrap gap-2">
              {onUse && !selected.relatedBusiness && <button type="button" className={buttonClass} onClick={() => onUse(record)}>Use existing record</button>}
              {onAddToBusiness && record.contact_type === 'business' && record.company_name && (
                <button type="button" className={buttonClass} onClick={() => onAddToBusiness(record)}>Add contact to existing business</button>
              )}
            </div>
          )}
        </div>
      ) : <p role="alert" className="text-secondary">{unavailable}</p>}
    </section>
  );
}
