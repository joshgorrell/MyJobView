import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
const source = readFileSync(new URL('../../supabase/functions/_shared/tell-us-assessment.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { assessTellUs } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
const valid = { category: 'bug', summary: 'Save fails', nextAction: 'Inspect save handler' };
const reply = (value, reason = 'stop') => Response.json({ choices: [{ finish_reason: reason, message: { content: JSON.stringify(value) } }] });
test('bounded assessment sends only supplied redacted report and validates result', async () => {
  const result = await assessTellUs('test-key', 'Save fails', async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/chat/completions');
    const body = JSON.parse(init.body);
    assert.equal(body.messages[1].content, 'Save fails');
    assert.match(body.messages[0].content, /untrusted data/);
    assert.equal(body.tools, undefined);
    return reply(valid);
  });
  assert.deepEqual(result, valid);
});
test('invalid, truncated and failed responses reject', async () => {
  await assert.rejects(assessTellUs('key', 'report', async () => reply({...valid, category:'fixed'})));
  await assert.rejects(assessTellUs('key', 'report', async () => reply(valid, 'length')));
  await assert.rejects(assessTellUs('key', 'report', async () => new Response('secret', {status:429})), /HTTP 429/);
});
