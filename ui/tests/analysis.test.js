import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCSV, summarize, recommend, detectOutliers, makeInsight, chartData, buildAIContext } from '../analysis.js';

test('CSV parser preserves quoted commas, newlines, escaped quotes, and final row', () => {
  const data = parseCSV('日期,说明,值\r\n2026-01-01,"实验, ""甲""\n重复",2\r\n2026-01-02,,3');
  assert.equal(data.rows.length, 2);
  assert.equal(data.rows[0].cells[1], '实验, "甲"\n重复');
  assert.equal(data.rows[1].cells[1], '');
});

test('field detection and time chart recommendation', () => {
  const parsed = parseCSV('日期,组别,测量值\n2026-01-01,A,2\n2026-01-02,,3');
  const summary = summarize(parsed);
  assert.deepEqual(summary.fields.map(f => f.type), ['date', 'text', 'number']);
  assert.equal(summary.missing, 1);
  assert.equal(recommend(summary).type, 'line');
});

test('outlier detection and fallback interpretation use actual values', () => {
  const parsed = parseCSV('组别,测量值\na,10\nb,11\nc,12\nd,13\ne,14\nf,100');
  const summary = summarize(parsed);
  const spec = recommend(summary), outliers = detectOutliers(parsed, '测量值');
  assert.deepEqual(outliers.points.map(p => p.row), [6]);
  assert.match(makeInsight(parsed, summary, spec, outliers).text, /异常点/);
  assert.equal(chartData(parsed, spec, outliers, true).datasets[0].data.length, 6);
});

test('invalid row widths produce a clear error', () => {
  assert.throws(() => parseCSV('a,b\n1,2,3'), /列数/);
});

test('AI context contains data features without full raw rows', () => {
  const parsed = parseCSV('日期,测量值\n2026-01-01,10\n2026-01-02,20\n2026-01-03,30\n2026-01-04,40');
  const summary = summarize(parsed), spec = recommend(summary);
  const context = buildAIContext(parsed, summary, spec, detectOutliers(parsed, spec.y));
  assert.equal(context.fields[1].mean, 25);
  assert.equal(context.selected.change, 30);
  assert.equal(context.rows, undefined);
});

test('pie chart sums nonnegative values by category and reports the largest share', () => {
  const parsed = parseCSV('类别,金额\n甲,10\n乙,30\n甲,20\n丙,40');
  const spec = { type: 'pie', x: '类别', y: '金额' };
  const outliers = detectOutliers(parsed, '金额');
  const chart = chartData(parsed, spec, outliers, true);
  assert.deepEqual(chart.labels, ['丙', '甲', '乙']);
  assert.deepEqual(chart.datasets[0].data, [40, 30, 30]);
  assert.equal(chart.meta.mode, 'sum');
  assert.match(makeInsight(parsed, summarize(parsed), spec, outliers).text, /占比最高/);
});

test('pie chart uses counts when values contain negatives or are absent', () => {
  const negative = parseCSV('类别,金额\n甲,-5\n乙,10\n甲,8');
  const spec = { type: 'pie', x: '类别', y: '金额' };
  const chart = chartData(negative, spec, detectOutliers(negative, '金额'), false);
  assert.equal(chart.meta.mode, 'count');
  assert.deepEqual(chart.datasets[0].data, [2, 1]);
  const text = parseCSV('类别\n甲\n乙\n甲');
  const counts = chartData(text, { type: 'pie', x: '类别', y: '类别' }, detectOutliers(text, '类别'), false);
  assert.deepEqual(counts.datasets[0].data, [2, 1]);
});
