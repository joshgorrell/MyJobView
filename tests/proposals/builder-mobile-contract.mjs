import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../../src/components/Proposals/ProposalBuilderCompact.tsx', import.meta.url), 'utf8');
for (const token of ["data-mobile-expanded={expandedMobileItems.has(item.id)}","aria-expanded={expandedMobileItems.has(item.id)}","min-height: 44px","proposal-item-actions { flex-wrap: wrap; }","aria-controls=\"proposal-pricing-details\"","sm:hidden text-[10px] text-muted"]) assert.ok(source.includes(token), 'Missing mobile builder contract: '+token);
const css = source.slice(source.indexOf('.proposal-mobile-details {'), source.indexOf('</style>', source.indexOf('.proposal-mobile-details {')));
assert.ok(css.indexOf('@container (width < 960px)') < css.indexOf('@media (max-width: 767px)'), 'Phone overrides must follow generic grid');
assert.ok(css.includes('repeat(6, minmax(0, 1fr))'));
assert.ok(css.includes('tr[data-mobile-expanded="false"]'));
console.log('Proposal builder mobile source contracts passed');
