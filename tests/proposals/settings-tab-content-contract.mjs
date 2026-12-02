import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../../src/components/Proposals/ProposalSettings.tsx', import.meta.url), 'utf8');
for (const tab of ['details','scope','contract','billing','tax','fees','visibility','areas','coverpage','recordings','template','reports']) {
  assert.ok(source.includes("setActiveTab('" + tab + "')"));
  assert.ok(source.includes("activeTab === '" + tab + "' && (") || tab === 'details');
}
for (const [tab, heading] of [['contract','Proposal Approval &amp; Viewing Window'],['areas','Class Grouping'],['visibility','Column Visibility & Order']]) {
  const index = source.indexOf(heading);
  assert.ok(index > 0);
  assert.ok(source.slice(0,index).lastIndexOf("activeTab === '" + tab + "' && (") > source.slice(0,index).lastIndexOf("activeTab === 'visibility' && (") || tab === 'visibility');
}
console.log('Settings tab source contracts passed');
