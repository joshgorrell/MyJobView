import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { transform } from 'esbuild';

const { code } = await transform(await readFile('src/lib/contactDuplicates.ts', 'utf8'), { loader: 'ts', format: 'esm' });
const { classifyDuplicate, duplicateFilters } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
const company = 'Kansas Children’s Discovery Center';
const draft = { first_name: 'Dene’', last_name: 'Mosier', company_name: company };

test('business and individual matches remain distinct, including shared phone and email', () => {
  const record = { id: 'business', contact_type: 'business', contact_name: company, company_name: company };
  const match = classifyDuplicate(draft, record, 'contacts');
  assert.deepEqual(match.reasons, ['Matching company name']);
  assert.equal(match.relatedBusiness, true);
  const colleague = { ...record, first_name: 'Jane', last_name: 'Wong', business_phone: '+1 (785) 555-0100', email: 'office@example.com' };
  const shared = classifyDuplicate({ ...draft, phone: '7855550100', email: 'Office@Example.com' }, colleague, 'contacts');
  assert.equal(shared.relatedBusiness, true);
  assert.equal(shared.reasons.length, 3);
  assert.equal(classifyDuplicate({ company_name: company }, record, 'contacts').relatedBusiness, false);
});

test('normalizes name, company, email, phone, and legacy mobile phone values', () => {
  const record = {
    id: 'person', contact_name: "DENE'   MOSIER", company_name: "Kansas Children's  Discovery Center",
    email: ' DENE@example.com ', mobile_phone: '(785) 555-0110 ext. 2',
  };
  const match = classifyDuplicate({ ...draft, email: 'dene@example.com', phone: '+1 785 555 0110' }, record, 'contacts');
  assert.deepEqual(match.reasons, ['Matching email', 'Matching phone', 'Matching individual name', 'Matching company name']);
  assert.equal(match.relatedBusiness, false);
  assert.match(duplicateFilters({ phone: '+1 (785) 555-0110' }, 'contacts').join(','), /mobile_phone\.ilike\."%7%8%5%5%5%5%0%1%1%0%"/);
});

test('a same-name person is advisory, and blank or partial contact fields do not match', () => {
  const person = { id: 'lead', contact_name: "Dene' Mosier", phone: '7855551234', email: 'different@example.com' };
  const match = classifyDuplicate({ ...draft, phone: '785555', email: 'other@example.com' }, person, 'leads');
  assert.deepEqual(match.reasons, ['Matching individual name']);
  assert.equal(classifyDuplicate({ email: '', phone: '55512' }, person, 'leads'), null);
  assert.deepEqual(duplicateFilters({ phone: '(785)' }, 'contacts'), []);
});

test('candidate filters quote PostgREST delimiters and escape literal LIKE wildcards', () => {
  const [filter] = duplicateFilters({ company_name: 'A&B, Inc. (100%_West)' }, 'contacts');
  assert.equal(filter, 'company_name.ilike.' + JSON.stringify('%A&B,%Inc.%(100\\%\\_West)%'));
});
