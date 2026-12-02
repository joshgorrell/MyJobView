import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const s=readFileSync(new URL('../../src/components/Proposals/ProposalSettings.tsx',import.meta.url),'utf8');
assert.ok(s.includes('scopeValue === hydratedScope.current.value'));
assert.ok(s.includes('hydratedScope.current?.id !== settings.id'));
assert.ok(s.includes('hydratedScope.current = { id: settingsRes.data.id'));
assert.ok(s.includes('hydratedScope.current = { id: newSettings.id'));
assert.ok(s.includes('.update({ scope_of_work: scopeValue })'));
assert.ok(s.includes('prev?.id === settingsId && (prev.scope_of_work ?? null) === scopeValue'));
