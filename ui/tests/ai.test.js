import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAIResult, parseAIJSON, requestAI } from '../ai.js';

const context = {
  rowCount: 4,
  fields: [
    { name: '类别', type: 'text', unique: 3 },
    { name: '金额', type: 'number', unique: 4, min: 0 },
  ],
  suggested: { type: 'bar', x: '类别', y: '金额', reason: '类别比较' },
};

test('browser request sends summary to the same-origin proxy', async () => {
  let called = false;
  const fetcher = async (url, options) => {
    called = true;
    assert.equal(url, '/api/chat');
    assert.equal(options.headers.Authorization, undefined);
    const sent = JSON.parse(options.body);
    assert.equal(sent.messages[1].content, JSON.stringify(context));
    return { ok: true, json: async () => ({ choices: [{ message: { content: '{"type":"pie","x":"类别","y":"金额","reason":"查看占比","features":["甲类占比最高"],"conclusion":"甲类贡献最多。"}' } }] }) };
  };
  const result = await requestAI(context, undefined, fetcher);
  assert.equal(called, true);
  assert.equal(result.type, 'pie');
  assert.equal(result.chartSource, 'ai');
  assert.equal(result.insightSource, 'ai');
  assert.equal(result.interpretation, '甲类贡献最多。');
});

test('invalid chart selection cannot replace the local chart', () => {
  const result = normalizeAIResult({ type: 'scatter', x: '不存在', y: '金额', conclusion: '金额有所变化。' }, context);
  assert.equal(result.chartSource, 'rule');
  assert.equal(result.type, 'bar');
  assert.equal(result.insightSource, 'ai');
});

test('model JSON can be wrapped in a markdown fence', () => {
  assert.equal(parseAIJSON('```json\n{"type":"bar"}\n```').type, 'bar');
});
