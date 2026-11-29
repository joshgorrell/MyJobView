import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../../src/components/Proposals/ProposalBuilderCompact.tsx', import.meta.url), 'utf8');
assert.match(source, /if \(proposalId\) \{\s*loadData\(false\);\s*loadColumnPreferences/);
assert.match(source, /async function loadData\(recalculate = true\)/);
assert.match(source, /if \(!recalculate\) return roomsWithItems;\s*\/\/ Recalculate totals[^\n]*\s*const \{ error: calcError \} = await supabase\.rpc\('calculate_proposal_totals'/);
assert.match(source, /await loadData\(\);/);
console.log('Proposal builder hydration source contracts passed');
