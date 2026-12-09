import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../../supabase/functions/ai-assistant/record-scope.ts', import.meta.url), 'utf8');
const { answerRecordQuestion } = await import('data:text/javascript;base64,' + Buffer.from(
  ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText,
).toString('base64'));

const proposalId = '10000000-0000-0000-0000-000000000001';
const orderId = '10000000-0000-0000-0000-000000000002';
const room = (id, name) => ({ id, name });
const line = (id, room_id, quantity, unit, fields = {}) => ({
  id, room_id, quantity, unit, description: id, item_type: 'material', ...fields,
});
const fixtures = {
  proposals: [{ id: proposalId }],
  sales_orders: [{ id: orderId, proposal_id: proposalId }],
  proposal_rooms: [room('kitchen', 'Kitchen'), room('patio', 'Patio')],
  labor_phases: [{ id: 'install', name: 'Install' }, { id: 'program', name: 'Programming' }],
  proposal_settings: [{ scope_of_work: 'Drywall patching is customer-supplied.' }],
  products: [
    { id: 'catalog-pair', name: 'Ceiling speaker', unit: 'pair', our_price: 120 },
    { id: 'catalog-each', name: 'Ceiling speaker', unit: 'ea', our_price: 65 },
  ],
  proposal_line_items: [
    line('kit', 'kitchen', 2, 'ea'),
    line('speaker-pair', 'kitchen', 4, 'pair', { parent_item_id: 'kit' }),
    line('speaker-each', 'patio', 2, 'ea'),
    line('outspeaker-pair', 'patio', 7, 'pairs'),
    line('removed-speaker', 'patio', 1, 'ea', { is_hidden: true }),
    line('pending-speaker', 'patio', 2, 'ea'),
    line('remote', 'kitchen', 2, 'ea', { labor_phase_id: 'install', labor_hours: 1, programming_labor_hours: 3 }),
    line('additional-labor', 'patio', 1, 'ea', {
      item_type: 'labor', labor_hours: 8, phases: [{ labor_phase_id: 'program', hours: 2 }],
    }),
  ],
  change_orders: [
    { id: 'approved', status: 'approved', change_order_number: 'CO-1', title: 'Patio' },
    { id: 'pending', status: 'pending_approval', change_order_number: 'CO-2', title: 'Draft' },
  ],
  change_order_line_items: [
    { id: '1', change_order_id: 'approved', proposal_line_item_id: 'removed-speaker', action_type: 'remove', created_at: '2026-12-01' },
    { id: '2', change_order_id: 'pending', proposal_line_item_id: 'outspeaker-pair', action_type: 'modify_quantity', original_quantity: 2, new_quantity: 7, created_at: '2026-12-02' },
    { id: '3', change_order_id: 'pending', proposal_line_item_id: 'pending-speaker', action_type: 'add', created_at: '2026-12-02' },
  ],
};

function database() {
  return {
    from(table) {
      let rows = fixtures[table];
      let tenantChecked = false;
      const result = () => {
        assert.ok(tenantChecked, `Missing tenant filter for ${table}`);
        return { error: null, data: rows };
      };
      const query = {
        select: columns => {
          if (table === 'products') assert.doesNotMatch(columns, /retail_price/, 'The production catalog has no retail_price column');
          return query;
        },
        order: () => query,
        or: filter => {
          assert.equal(table, 'products');
          if (filter.includes('Missing amplifier')) rows = [];
          return query;
        },
        limit: async limit => ({ ...result(), data: rows.slice(0, limit) }),
        eq: (key, value) => {
          if (key === 'organization_id') {
            assert.equal(value, 'org-1');
            tenantChecked = true;
          } else if (key === 'is_active') assert.equal(value, true);
          else if (key === 'id') rows = rows.filter(row => row.id === value);
          else if (key === 'proposal_id') assert.equal(value, proposalId);
          else if (key === 'sales_order_id') assert.equal(value, orderId);
          else assert.fail(`Unexpected filter ${key}`);
          return query;
        },
        in: (key, values) => { rows = rows.filter(row => values.includes(row[key])); return query; },
        range: async (start, end) => { rows = rows.slice(start, end + 1); return result(); },
        maybeSingle: async () => ({ ...result(), data: rows[0] ?? null }),
      };
      return query;
    },
  };
}

test('sales order matches use sold component counts and link only to verified lines and approved changes', async t => {
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const providerRequest = JSON.parse(init.body);
    const { record } = JSON.parse(providerRequest.messages[1].content);
    const ref = name => record.lines.find(row => row.description === name)?.ref;
    assert.equal(ref('removed-speaker'), undefined);
    assert.equal(ref('pending-speaker'), undefined);
    assert.equal(record.approved_changes.length, 1);
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
      message: 'The speaker counts are below.',
      measure: 'quantity', refs: [ref('speaker-pair'), ref('speaker-each'), ref('outspeaker-pair'),
        ref('speaker-pair'), 'C1', 'forged'],
    }) } }] });
  });
  const response = await answerRecordQuestion(database(), 'org-1', { kind: 'sales_order', id: orderId },
    ['How many speaker pairs?'], 'test-key', module => module === 'sales_orders', {});
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result.totals, [{ unit: 'pair', amount: 6 }, { unit: 'each', amount: 2 }]);
  assert.deepEqual(result.groups, [
    { room: 'Kitchen', unit: 'pair', amount: 4 },
    { room: 'Patio', unit: 'each', amount: 2 },
    { room: 'Patio', unit: 'pair', amount: 2 },
  ]);
  assert.deepEqual(result.references.map(ref => ref.id), ['speaker-pair', 'speaker-each', 'outspeaker-pair', 'approved']);
});

test('proposal draft overlays and legacy labor phases produce calculated hours', async t => {
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const { record, questions } = JSON.parse(JSON.parse(init.body).messages[1].content);
    assert.deepEqual(questions, ['Where are the remotes?', 'How much programming?']);
    assert.equal(record.approved_changes.length, 0);
    const remote = record.lines.find(line => line.description === 'Draft remote');
    const additional = record.lines.find(line => line.type === 'labor');
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
      message: 'Here are the programming hours.', measure: 'labor', phases: ['Programming'],
      refs: [remote.ref, additional.ref],
    }) } }] });
  });
  const response = await answerRecordQuestion(database(), 'org-1', {
    kind: 'proposal', id: proposalId, draft: { id: 'remote', description: 'Draft remote', quantity: 3 },
  }, ['Where are the remotes?', 'How much programming?'], 'test-key', module => module === 'proposals', {});
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result.totals, [{ unit: 'Programming', amount: 11 }]);
});

test('unavailable records and denied modules never reach the AI provider', async t => {
  const provider = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected provider request'));
  const request = { kind: 'proposal', id: proposalId };
  assert.equal((await answerRecordQuestion(database(), 'org-1', request, ['Test'], 'key', () => false, {})).status, 403);
  assert.equal((await answerRecordQuestion(database(), 'org-1', { ...request, id: orderId }, ['Test'], 'key', () => true, {})).status, 403);
  assert.equal(provider.mock.callCount(), 0);
});


test('written scope is cited and addition requests use only current catalog matches in the requested unit', async t => {
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const { record } = JSON.parse(JSON.parse(init.body).messages[1].content);
    assert.equal(record.written_scope[0].text, 'Drywall patching is customer-supplied.');
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
      message: 'Review the catalog suggestions.', refs: ['S1', 'S99'],
      additions: [
        { product: 'Ceiling speaker', quantity: 2, unit: 'pairs', room_id: 'kitchen' },
        { product: 'Missing amplifier', quantity: 1, room_id: 'patio', product_id: 'forged-id' },
        { product: 'Ceiling speaker', quantity: 2, room_id: 'foreign-room' },
        { product: 'Ceiling speaker', quantity: -2, room_id: 'patio' },
      ],
    }) } }] });
  });
  const result = await (await answerRecordQuestion(database(), 'org-1', { kind: 'proposal', id: proposalId },
    ['Add two pairs of ceiling speakers to Kitchen and an amplifier to Patio.'], 'test-key', () => true, {})).json();
  assert.deepEqual(result.references, [{ kind: 'scope', id: proposalId, label: 'Scope of Work', text: 'Drywall patching is customer-supplied.' }]);
  assert.deepEqual(result.additions.map(item => [item.requested, item.room, item.quantity, item.candidates.map(candidate => candidate.id)]), [
    ['Ceiling speaker', 'Kitchen', 2, ['catalog-pair']],
    ['Missing amplifier', 'Patio', 1, []],
  ]);
});
