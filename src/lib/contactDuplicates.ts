export type DuplicateSource = 'contacts' | 'leads';

export interface ContactIdentity {
  contact_name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  company_name?: string | null;
  email?: string | null;
  phone?: string | null;
  business_phone?: string | null;
  mobile_phone?: string | null;
}

export interface DuplicateRecord extends ContactIdentity {
  id: string;
  contact_type?: string | null;
  contact_id?: string | null;
  converted_from_contact_id?: string | null;
  organization_id?: string | null;
  title?: string | null;
  street_address?: string | null;
  city?: string | null;
  state?: string | null;
  zip_code?: string | null;
  notes?: string | null;
  opportunity_description?: string | null;
  assigned_to?: string | null;
}

export interface DuplicateMatch {
  source: DuplicateSource;
  record: DuplicateRecord;
  reasons: string[];
  relatedBusiness: boolean;
}

const normalizeName = (value?: string | null) =>
  (value ?? '').trim().toLowerCase().replace(/[\u2018\u2019']/g, '').replace(/\s+/g, ' ');

export const individualName = (record: ContactIdentity) =>
  [record.first_name?.trim(), record.last_name?.trim()].filter(Boolean).join(' ') ||
  (normalizeName(record.contact_name) !== normalizeName(record.company_name) ? record.contact_name?.trim() || '' : '');

const emailKey = (value?: string | null) => value?.trim().toLowerCase() || '';
const phoneKey = (value?: string | null) => {
  const digits = (value ?? '').split(/(?:\bext\.?|x|#)/i)[0].replace(/\D/g, '');
  if (digits.length < 7) return '';
  return digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
};

const phones = (record: ContactIdentity) => [record.phone, record.mobile_phone, record.business_phone].map(phoneKey).filter(Boolean);

export function classifyDuplicate(input: ContactIdentity, record: DuplicateRecord, source: DuplicateSource): DuplicateMatch | null {
  const name = normalizeName(individualName(input));
  const sameName = Boolean(name && name === normalizeName(individualName(record)));
  const company = normalizeName(input.company_name);
  const sameCompany = Boolean(company && company === normalizeName(record.company_name));
  const email = emailKey(input.email);
  const sameEmail = Boolean(email && email === emailKey(record.email));
  const otherPhones = phones(record);
  const samePhone = phones(input).some(phone => otherPhones.includes(phone));
  const reasons = [
    sameEmail && 'Matching email',
    samePhone && 'Matching phone',
    sameName && 'Matching individual name',
    sameCompany && 'Matching company name',
  ].filter((reason): reason is string => Boolean(reason));

  if (!reasons.length) return null;
  // Shared office numbers and inboxes are common across employees.
  const differentEmployee = Boolean(name && individualName(record) && !sameName);
  const relatedBusiness = sameCompany && Boolean(name) && !sameName &&
    (differentEmployee || (!sameEmail && !samePhone));
  return { source, record, reasons, relatedBusiness };
}

const escapeLike = (value: string) => value.replace(/[\\%_]/g, '\\$&');
const spacedPattern = (value: string) => '%' + value.trim().split(/\s+|[\u2018\u2019']/).map(escapeLike).join('%') + '%';

export function duplicateFilters(input: ContactIdentity, source: DuplicateSource): string[] {
  const filters: string[] = [];
  const add = (field: string, pattern: string) => filters.push(field + '.ilike.' + JSON.stringify(pattern));
  const name = individualName(input);
  if (name.length >= 2) {
    add('contact_name', spacedPattern(name));
    if (source === 'contacts') {
      const parts = name.split(/\s+/);
      const last = parts.pop()!;
      if (parts.length) {
        filters.push('and(first_name.ilike.' + JSON.stringify(spacedPattern(parts.join(' '))) +
          ',last_name.ilike.' + JSON.stringify(spacedPattern(last)) + ')');
      }
    }
  }
  if (input.company_name?.trim()) add('company_name', spacedPattern(input.company_name));
  if (emailKey(input.email).includes('@')) add('email', '%' + escapeLike(emailKey(input.email)) + '%');
  for (const phone of new Set(phones(input))) {
    const pattern = '%' + [...phone].join('%') + '%';
    for (const field of source === 'contacts' ? ['phone', 'business_phone', 'mobile_phone'] : ['phone']) add(field, pattern);
  }
  return filters;
}
