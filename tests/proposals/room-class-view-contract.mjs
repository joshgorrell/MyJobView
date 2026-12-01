import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const s=readFileSync(new URL('../../src/components/Proposals/ProposalBuilderCompact.tsx',import.meta.url),'utf8');
assert.ok(s.includes('[groupByRoom, setGroupByRoom] = useState(true)'));
assert.ok(s.includes('[groupByClass, setGroupByClass] = useState(false)'));
assert.ok(s.includes('if (!groupByRoom) return [{ ...unassignedVirtualRoom'));
assert.ok(s.includes('const groupClasses = groupByClass &&'));
assert.ok(s.includes('draggable={groupByRoom && !groupByClass}'));
assert.ok(s.includes('return (parent || item).class_id ||'));
