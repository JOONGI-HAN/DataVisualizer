const ENDPOINT = '/api/chat';
const MODEL = 'gpt-5-mini';

export const SYSTEM_PROMPT = (
  '你是给学生写实验数据报告的分析助手。输入只有汇总统计，不含完整 CSV。' +
  '根据字段类型、分组均值、首末变化、相关系数、缺失和异常信息，从 bar、line、scatter、pie 中选择最合适的图表。' +
  '只有少量类别表示整体占比、数值非负时才选择 pie。' +
  '用通俗中文给出 2-3 条有统计依据的数据特征和 2-4 句结论。' +
  '不要编造数值、因果关系、显著性或实验背景。' +
  '只返回 JSON 对象：{"type":"bar","x":"准确字段名","y":"准确字段名","reason":"选图理由",' +
  '"features":["数据特征1","数据特征2"],"conclusion":"通俗结论"}。' +
  'x、y 必须来自 fields；信息不足时沿用 suggested。'
);

export function parseAIJSON(content) {
  if (typeof content !== 'string') throw new Error('AI 返回内容不是文本');
  let text = content.trim();
  if (text.startsWith('```')) text = text.split('\n').slice(1).join('\n').replace(/```\s*$/, '').trim();
  const start = text.indexOf('{'), end = text.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('AI 未返回 JSON 对象');
  return JSON.parse(text.slice(start, end + 1));
}

export function validAIChart(candidate, fields) {
  if (!candidate || typeof candidate !== 'object') return false;
  const types = new Map(fields.map(field => [field.name, field]));
  const x = types.get(candidate.x), y = types.get(candidate.y);
  if (!x || !y) return false;
  if (candidate.type === 'scatter') return x.type === 'number' && y.type === 'number' && x.name !== y.name;
  if (candidate.type === 'line') return y.type === 'number';
  if (candidate.type === 'pie') return x.type === 'text' && x.unique >= 2 && x.unique <= 10 &&
    ((y.type === 'number' && y.min >= 0) || x.name === y.name);
  if (candidate.type === 'bar') return y.type === 'number' || x.name === y.name;
  return false;
}

export function normalizeAIResult(candidate, context) {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) throw new Error('AI 返回格式无效');
  const result = {
    chartSource: 'rule',
    insightSource: 'template',
    aiStatus: 'invalid_response',
    type: context.suggested.type,
    x: context.suggested.x,
    y: context.suggested.y,
    reason: context.suggested.reason,
    features: [],
    interpretation: '',
  };
  if (validAIChart(candidate, context.fields)) {
    result.chartSource = 'ai';
    result.type = candidate.type;
    result.x = candidate.x;
    result.y = candidate.y;
    if (typeof candidate.reason === 'string' && candidate.reason.trim()) result.reason = candidate.reason.trim().slice(0, 300);
  }
  if (typeof candidate.conclusion === 'string' && candidate.conclusion.trim()) {
    result.insightSource = 'ai';
    result.interpretation = candidate.conclusion.trim().slice(0, 1200);
    if (Array.isArray(candidate.features)) {
      result.features = candidate.features.filter(item => typeof item === 'string' && item.trim()).slice(0, 3).map(item => item.trim().slice(0, 250));
    }
  }
  if (result.chartSource === 'ai' || result.insightSource === 'ai') result.aiStatus = 'used';
  return result;
}

export async function requestAI(context, signal, fetcher = fetch) {
  const response = await fetcher(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0.2,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: JSON.stringify(context) },
      ],
    }),
    signal,
  });
  if (!response.ok) throw new Error(response.status === 401 ? 'AI 密钥无效或未授权（HTTP 401）' : 'AI 请求失败（HTTP ' + response.status + '）');
  const body = await response.json();
  return normalizeAIResult(parseAIJSON(body?.choices?.[0]?.message?.content), context);
}
