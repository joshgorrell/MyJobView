import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../../src/components/Proposals/ProposalBuilderCompact.tsx', import.meta.url), 'utf8');
const areas = source.slice(source.indexOf('Mobile areas use the main page flow'), source.indexOf('{/* Line Items Area */}'));
assert.match(areas, /isMobile && !sidebarCollapsed/);
assert.match(areas, /aria-label="Proposal areas"/);
assert.doesNotMatch(areas, /overflow-y-auto|fixed inset-0|maxHeight/);
assert.match(source, /flex flex-col md:flex-row relative items-start min-w-0/);
console.log('Mobile area page-flow source contracts passed');
