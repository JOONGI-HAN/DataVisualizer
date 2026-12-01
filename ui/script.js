import Chart from 'chart.js/auto';
import { parseCSV, summarize, recommend, detectOutliers, makeInsight, chartData, buildAIContext } from './analysis.js';
import { requestAI } from './ai.js';

const el = id => document.getElementById(id);
const state = { parsed: null, summary: null, spec: null, fileName: '', rawText: '', outliers: null, insight: null, chart: null, page: 0, source: '统计模板', requestId: 0, aiAbort: null, saved: false };
let currentUser = null;
let authMode = 'login';
async function api(path, options = {}) {
  const response = await fetch(path, { credentials: 'same-origin', headers: options.body ? { 'Content-Type': 'application/json' } : {}, ...options });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '请求失败，请重试。');
  return data;
}
function showAuth(mode = 'login') {
  authMode = mode;
  el('auth-title').textContent = mode === 'register' ? '创建析数台账号' : '欢迎使用析数台';
  el('auth-hint').textContent = mode === 'register' ? '首位注册者将成为管理员。' : '登录后开始分析并管理记录。';
  el('name-label').hidden = mode !== 'register';
  el('auth-name').required = mode === 'register';
  el('auth-password').autocomplete = mode === 'register' ? 'new-password' : 'current-password';
  el('auth-submit').textContent = mode === 'register' ? '创建账号' : '登录';
  el('auth-switch').textContent = mode === 'register' ? '已有账号？登录' : '创建账号';
  el('auth-error').hidden = true;
  el('auth-panel').hidden = false; el('workspace').hidden = true; el('management').hidden = true;
  el('analysis-tab').hidden = true; el('manage-tab').hidden = true; el('logout-button').hidden = true; el('account-name').textContent = '';
}
function setActiveTab(tab) {
  for (const [name, id] of [['analysis', 'analysis-tab'], ['manage', 'manage-tab']]) {
    const button = el(id), active = name === tab;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
}
function enterApp(user) {
  currentUser = user;
  el('auth-panel').hidden = true; el('workspace').hidden = false; el('management').hidden = true;
  el('analysis-tab').hidden = false; el('manage-tab').hidden = false; el('logout-button').hidden = false;
  el('account-name').textContent = user.name + (user.role === 'admin' ? ' · 管理员' : '');
  setActiveTab('analysis');
}
async function showManagement() {
  el('workspace').hidden = true; el('management').hidden = false;
  setActiveTab('manage');
  el('dataset-list').replaceChildren(node('div', '正在加载…', 'record-empty'));
  try {
    const { datasets } = await api('/api/datasets');
    el('dataset-list').replaceChildren(...datasets.map(item => {
      const row = node('div', null, 'record'), main = node('div', null, 'record-main'), actions = node('div', null, 'record-actions');
      main.append(node('strong', item.name), node('small', `${item.rows} 行 · ${item.fields.length} 字段 · ${item.missing} 个缺失 · ${new Date(item.createdAt).toLocaleString('zh-CN')}`));
      const open = node('button', '打开'); open.type = 'button';
      open.addEventListener('click', async () => { try { const saved = await api('/api/datasets/' + item.id); el('analysis-tab').click(); loadText(saved.csv, saved.dataset.name); } catch (error) { alert(error.message); } });
      const remove = node('button', '删除'); remove.type = 'button';
      remove.addEventListener('click', async () => { if (!confirm('删除这条分析记录？')) return; try { await api('/api/datasets/' + item.id, { method: 'DELETE' }); showManagement(); } catch (error) { alert(error.message); } });
      actions.append(open, remove); row.append(main, actions); return row;
    }));
    if (!datasets.length) el('dataset-list').append(node('div', '暂无记录。先分析一个 CSV，再点击“保存当前分析”。', 'record-empty'));
    el('users-panel').hidden = currentUser.role !== 'admin'; el('admin-stats').hidden = currentUser.role !== 'admin';
    if (currentUser.role === 'admin') {
      const { users, stats } = await api('/api/admin');
      el('admin-stats').replaceChildren(...[['用户', stats.users], ['记录', stats.datasets], ['已分析行数', stats.rows]].map(([label, value]) => { const item = node('span', label); item.prepend(node('strong', String(value))); return item; }));
      el('user-list').replaceChildren(...users.map(user => {
        const row = node('div', null, 'record'), main = node('div', null, 'record-main'), actions = node('div', null, 'record-actions');
        main.append(node('strong', user.name + (user.id === currentUser.id ? '（我）' : '')), node('small', user.email + ' · ' + (user.disabled ? '已停用' : '正常')));
        const role = node('select'); role.setAttribute('aria-label', '调整 ' + user.name + ' 的角色');
        for (const [value, label] of [['student','学生'],['admin','管理员']]) { const option = node('option', label); option.value = value; role.append(option); }
        role.value = user.role; role.disabled = user.id === currentUser.id;
        role.addEventListener('change', async () => { try { await api('/api/admin/users/' + user.id, { method:'PATCH', body: JSON.stringify({ role: role.value }) }); showManagement(); } catch (error) { alert(error.message); role.value = user.role; } });
        const toggle = node('button', user.disabled ? '启用' : '停用'); toggle.type = 'button'; toggle.disabled = user.id === currentUser.id;
        toggle.addEventListener('click', async () => { try { await api('/api/admin/users/' + user.id, { method:'PATCH', body: JSON.stringify({ disabled: !user.disabled }) }); showManagement(); } catch (error) { alert(error.message); } });
        actions.append(role, toggle); row.append(main, actions); return row;
      }));
    }
  } catch (error) { el('dataset-list').replaceChildren(node('div', error.message, 'record-empty')); }
}
const demo = '实验日期,实验组,测量值\n2026-10-01,A组,18\n2026-10-02,A组,21\n2026-10-03,A组,20\n2026-10-04,A组,23\n2026-10-05,A组,24\n2026-10-06,A组,25\n2026-10-07,A组,27\n2026-10-08,A组,58\n2026-10-09,A组,29\n2026-10-10,A组,31';

function node(tag, text, className) { const item = document.createElement(tag); if (text != null) item.textContent = text; if (className) item.className = className; return item; }
function message(text, success = false) { const box = el('message'); box.textContent = text; box.className = 'message' + (success ? ' success' : ''); box.hidden = !text; }
function formatNumber(n) { return new Intl.NumberFormat('zh-CN').format(n); }
function filename(name) { return name.replace(/\.csv$/i, '').replace(/[^\w\u4e00-\u9fa5-]+/g, '_').slice(0, 60) || '数据分析'; }
function safeHtml(value) { return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]); }
function showFeatures(items) { el('insight-features').replaceChildren(...items.map(item => node('li', item))); }
function localFeatures() {
  const field = state.summary.fields.find(item => item.name === state.spec.y);
  const features = ['本表共 ' + state.summary.rowCount + ' 行、' + state.summary.fields.length + ' 个字段。'];
  if (field?.type === 'number') {
    const stats = buildAIContext(state.parsed, state.summary, state.spec, state.outliers).fields.find(item => item.name === field.name);
    features.push(state.spec.y + ' 的平均值约为 ' + stats.mean + '，范围为 ' + stats.min + ' 至 ' + stats.max + '。');
  }
  features.push(state.outliers.points.length ? '有 ' + state.outliers.points.length + ' 个值被标为异常，建议核对原始记录。' : '当前数值字段未发现明显异常点。');
  return features;
}

function renderFields() {
  const cards = state.summary.fields.map(field => {
    const card = node('div', null, 'field-card'), top = node('div', null, 'field-top');
    top.append(node('span', field.name, 'field-name'), node('span', ({number:'数值',date:'日期',text:'文本'})[field.type], 'type-tag ' + field.type));
    const small = node('small', '缺失 ' + field.missing + ' / ' + state.summary.rowCount + ' · ' + field.unique + ' 个不同值');
    const bar = node('div', null, 'missing-bar'), progress = node('span');
    progress.style.width = (field.missing / state.summary.rowCount * 100) + '%';
    bar.append(progress); card.append(top, small, bar); return card;
  });
  el('fields').replaceChildren(...cards);
}
function renderTable() {
  const { parsed, page } = state, start = page * 8, end = Math.min(start + 8, parsed.rows.length);
  const table = el('preview-table'), head = node('thead'), row = node('tr');
  row.append(node('th', '#')); parsed.headers.forEach(header => row.append(node('th', header))); head.append(row);
  const body = node('tbody');
  parsed.rows.slice(start, end).forEach(record => {
    const tr = node('tr'); tr.append(node('td', String(record.index)));
    record.cells.forEach(value => tr.append(node('td', value || '缺失', value ? '' : 'empty'))); body.append(tr);
  });
  table.replaceChildren(head, body);
  el('preview-meta').textContent = '共 ' + parsed.rows.length + ' 行 · 显示前后分页';
  el('page-status').textContent = (start + 1) + '–' + end + ' / ' + parsed.rows.length;
  el('prev-page').disabled = page === 0; el('next-page').disabled = end >= parsed.rows.length;
}
function setFieldOptions() {
  const names = state.parsed.headers;
  for (const id of ['x-field', 'y-field']) {
    const select = el(id); select.replaceChildren(...names.map(name => {
      const option = node('option', name); option.value = name; return option;
    }));
  }
}
function renderAnalysis() {
  const spec = state.spec, valid = state.parsed.headers;
  state.source = '统计模板';
  if (!valid.includes(spec.x)) spec.x = valid[0];
  if (!valid.includes(spec.y)) spec.y = valid[0];
  state.outliers = detectOutliers(state.parsed, spec.y);
  state.insight = makeInsight(state.parsed, state.summary, spec, state.outliers);
  el('chart-type').value = spec.type; el('x-field').value = spec.x; el('y-field').value = spec.y;
  el('outlier-count').textContent = formatNumber(state.outliers.points.length);
  el('anomaly-count').textContent = state.outliers.points.length + ' 个';
  el('anomaly-method').textContent = '检测方法：' + state.outliers.method + '；仅对 ' + spec.y + ' 计算。';
  el('anomaly-list').replaceChildren(...(state.outliers.points.slice(0, 12).map(point => {
    const item = node('div', null, 'anomaly-item'); item.append(node('span', '第 ' + point.row + ' 行 · ' + spec.y), node('strong', String(point.value))); return item;
  })));
  if (!state.outliers.points.length) el('anomaly-list').append(node('div', '当前字段未发现明显异常点。', 'empty-anomaly'));
  el('insight-title').textContent = state.insight.title;
  el('insight-text').textContent = state.insight.text;
  showFeatures(localFeatures());
  el('insight-source').textContent = state.source;
  el('chart-reason').textContent = spec.reason;
  el('recommend-badge').textContent = spec.manual ? '手动选择' : spec.ai ? 'AI 推荐' : '规则推荐';
  const data = chartData(state.parsed, spec, state.outliers, el('show-outliers').checked);
  const pieMeta = data.meta;
  if (pieMeta) delete data.meta;
  el('chart-caption').textContent = spec.type === 'pie'
    ? '按 ' + spec.x + ' 展示占比；' + (pieMeta.mode === 'sum' ? spec.y + ' 按类别求和' : '数值不适合求占比，按记录数计数') + '。最多显示 9 类，其余合并为“其他”。'
    : spec.type === 'bar' ? '按 ' + spec.x + ' 分组展示；数值取组内平均，橙色表示含异常记录。'
    : '横轴：' + spec.x + ' · 纵轴：' + spec.y + ' · 橙色点为异常值';
  state.chart?.destroy();
  state.chart = new Chart(el('chart'), { type: spec.type, data, options: {
    responsive: true, maintainAspectRatio: false,
    plugins: { legend: { display: true, position: 'bottom', labels: { usePointStyle: true, color: '#7b879b', boxWidth: 8 } }, tooltip: { callbacks: {
      title: items => spec.type === 'scatter' ? spec.x + ': ' + items[0].parsed.x : items[0]?.label || '',
      label: item => spec.type === 'pie'
        ? item.label + '：' + item.formattedValue + '（' + (item.parsed / item.dataset.data.reduce((sum, value) => sum + value, 0) * 100).toFixed(1) + '%）'
        : item.dataset.label + '：' + item.formattedValue,
    } } },
    scales: spec.type === 'pie' ? {} : { x: { type: spec.type === 'scatter' ? 'linear' : 'category', grid: { display: false }, ticks: { color: '#9aa4b5', maxRotation: 0, autoSkip: true, maxTicksLimit: 10 } }, y: { grid: { color: '#f0f2f7' }, ticks: { color: '#9aa4b5' } } }
  } });
}
async function enhanceWithAI(id) {
  el('ai-status').textContent = 'AI 正在分析图表与数据特征…';
  el('retry-ai').disabled = true;
  state.aiAbort?.abort();
  const controller = new AbortController(), timeout = setTimeout(() => controller.abort(), 35000);
  state.aiAbort = controller;
  try {
    const context = buildAIContext(state.parsed, state.summary, state.spec, state.outliers);
    const result = await requestAI(context, controller.signal);
    if (id !== state.requestId || !state.parsed) return;
    if (result.chartSource === 'ai') {
      if (!state.spec.manual && ['bar','line','scatter','pie'].includes(result.type) && state.parsed.headers.includes(result.x) && state.parsed.headers.includes(result.y)) {
        state.spec = { type: result.type, x: result.x, y: result.y, reason: result.reason || state.spec.reason, ai: true };
        renderAnalysis();
      }
    }
    if (result.insightSource === 'ai' && typeof result.interpretation === 'string' && result.interpretation.trim()) {
      el('insight-text').textContent = result.interpretation.trim().slice(0, 1200);
      if (Array.isArray(result.features) && result.features.length) showFeatures(result.features.filter(item => typeof item === 'string').slice(0, 3));
      state.source = 'AI 解读'; el('insight-source').textContent = state.source;
    }
    el('ai-status').textContent = result.aiStatus === 'invalid_response' ? 'AI 返回格式不符合要求；当前显示本地结果。'
      : 'AI 分析完成：' + (state.spec.manual ? '手动选图' : result.chartSource === 'ai' ? 'AI 选图' : '规则选图') + ' · ' + (result.insightSource === 'ai' ? 'AI 解读' : '模板解读');
  } catch (error) {
    if (id === state.requestId) el('ai-status').textContent = error.name === 'AbortError' ? 'AI 请求超时；当前使用本地分析。' : error.message.startsWith('AI 请求失败') || error.message.startsWith('AI 密钥无效') ? error.message : 'AI 请求未完成；请通过“启动演示.cmd”打开页面并检查网络。';
  } finally { clearTimeout(timeout); if (state.aiAbort === controller) state.aiAbort = null; if (id === state.requestId) el('retry-ai').disabled = false; }
}
function loadText(text, name) {
  try {
    const parsed = parseCSV(text);
    if (parsed.headers.length > 100 || parsed.rows.length > 50000) throw new Error('数据量过大，请使用不超过 50,000 行、100 列的 CSV。');
    const summary = summarize(parsed);
    state.requestId++; state.parsed = parsed; state.summary = summary; state.spec = recommend(summary); state.fileName = name; state.rawText = text; state.page = 0; state.source = '统计模板'; state.saved = false;
    el('save-record').disabled = false;
    el('save-current').disabled = false; el('save-current').textContent = '保存到我的记录';
    el('results').hidden = false; el('file-name').textContent = name; el('file-meta').textContent = '已完成解析 · ' + new Date().toLocaleString('zh-CN');
    el('row-count').textContent = formatNumber(summary.rowCount); el('field-count').textContent = summary.fields.length;
    el('missing-count').textContent = formatNumber(summary.missing);
    el('missing-rate').textContent = '完整率 ' + ((1 - summary.missing / (summary.rowCount * summary.fields.length)) * 100).toFixed(1) + '%';
    el('quality-badge').textContent = summary.missing ? '存在缺失值' : '数据完整';
    setFieldOptions(); renderFields(); renderTable(); renderAnalysis(); message('已解析 ' + name + '，可查看数据质量与图表。', true);
    enhanceWithAI(state.requestId);
    el('results').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) { message(error.message || '解析失败，请检查 CSV 文件。'); }
}
async function loadFile(file) {
  if (!file) return;
  if (!/\.csv$/i.test(file.name)) return message('仅支持 .csv 文件，请重新选择。');
  if (file.size > 10 * 1024 * 1024) return message('文件超过 10 MB，请选择较小的 CSV。');
  try { loadText(await file.text(), file.name); } catch (_) { message('无法读取文件，请重新选择。'); }
}
function exportReport() {
  if (!state.parsed || !state.chart) return;
  const { parsed, summary, spec, outliers } = state;
  const image = state.chart.toBase64Image('image/png', 1);
  const fieldRows = summary.fields.map(f => '<tr><td>' + safeHtml(f.name) + '</td><td>' + ({number:'数值',date:'日期',text:'文本'})[f.type] + '</td><td>' + f.missing + '</td></tr>').join('');
  const featureRows = [...el('insight-features').children].map(item => '<li>' + safeHtml(item.textContent) + '</li>').join('');
  const anomalyRows = outliers.points.length ? outliers.points.map(p => '<li>第 ' + p.row + ' 行：' + safeHtml(spec.y) + ' = ' + p.value + '</li>').join('') : '<li>当前字段未发现明显异常点。</li>';
  const html = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>' + safeHtml(filename(state.fileName)) + ' · 分析报告</title><style>body{font-family:Arial,"Microsoft YaHei",sans-serif;color:#193447;max-width:900px;margin:50px auto;padding:0 30px;line-height:1.75}header{border-bottom:4px solid #087f83;padding-bottom:24px}small{color:#607786;letter-spacing:.08em}h1{font-size:30px;margin:8px 0}h2{font-size:19px;margin-top:35px;color:#08676b}p{color:#456171}.stats{display:flex;gap:16px;margin:30px 0}.stats div{flex:1;background:#eaf7f6;padding:14px;border-radius:8px}.stats strong{display:block;font-size:22px;color:#087f83}img{width:100%;max-height:450px;object-fit:contain;border:1px solid #dce8eb;border-radius:10px}table{border-collapse:collapse;width:100%}td,th{padding:9px 12px;text-align:left;border-bottom:1px solid #dce8eb}th{background:#f0f6f7}footer{border-top:1px solid #dce8eb;margin-top:45px;padding-top:15px;color:#999;font-size:12px}@media print{body{margin:10mm auto}h2{break-after:avoid}img{break-inside:avoid}}</style><header><small>析数台 · 实验数据洞察助手</small><h1>' + safeHtml(filename(state.fileName)) + ' · 分析报告</h1><p>生成时间：' + new Date().toLocaleString('zh-CN') + '　|　图表：' + ({bar:'柱状图',line:'折线图',scatter:'散点图',pie:'饼图'})[spec.type] + '</p></header><div class="stats"><div>数据行数<strong>' + summary.rowCount + '</strong></div><div>字段数量<strong>' + summary.fields.length + '</strong></div><div>缺失单元格<strong>' + summary.missing + '</strong></div><div>异常点<strong>' + outliers.points.length + '</strong></div></div><h2>01 / 图表与说明</h2><img alt="分析图表" src="' + image + '"><p>' + safeHtml(spec.reason) + ' ' + safeHtml(el('chart-caption').textContent) + '</p><h2>02 / 数据特征与结论</h2><p>解读来源：' + safeHtml(state.source) + '</p><ul>' + featureRows + '</ul><p>' + safeHtml(el('insight-text').textContent) + '</p><h2>03 / 异常点</h2><p>检测方法：' + safeHtml(outliers.method) + '</p><ul>' + anomalyRows + '</ul><h2>04 / 数据质量</h2><table><thead><tr><th>字段</th><th>识别类型</th><th>缺失值</th></tr></thead><tbody>' + fieldRows + '</tbody></table><footer>本报告由析数台在本地生成。统计与 AI 解读应结合实验背景复核。</footer></html>';
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
  const link = node('a'); link.href = url; link.download = filename(state.fileName) + '_分析报告.html'; document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

el('browse-button').addEventListener('click', event => { event.stopPropagation(); el('file-input').click(); });
el('upload-zone').addEventListener('click', event => { if (event.target.id !== 'browse-button') el('file-input').click(); });
el('upload-zone').addEventListener('keydown', event => { if (event.target === el('upload-zone') && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); el('file-input').click(); } });
el('file-input').addEventListener('change', event => { loadFile(event.target.files[0]); event.target.value = ''; });
el('demo-button').addEventListener('click', () => loadText(demo, '实验示例.csv'));
for (const eventName of ['dragenter','dragover']) el('upload-zone').addEventListener(eventName, event => { event.preventDefault(); el('upload-zone').classList.add('dragover'); });
for (const eventName of ['dragleave','drop']) el('upload-zone').addEventListener(eventName, event => { event.preventDefault(); el('upload-zone').classList.remove('dragover'); if (eventName === 'drop') loadFile(event.dataTransfer.files[0]); });
el('prev-page').addEventListener('click', () => { state.page--; renderTable(); });
el('next-page').addEventListener('click', () => { state.page++; renderTable(); });
el('chart-type').addEventListener('change', event => { state.requestId++; state.spec.type = event.target.value; state.spec.manual = true; state.spec.reason = '已按手动选择的图表类型展示数据。'; renderAnalysis(); el('ai-status').textContent = '图表已手动调整；可重新生成 AI 解读。'; el('retry-ai').disabled = false; });
for (const [id, key] of [['x-field','x'],['y-field','y']]) el(id).addEventListener('change', event => { state.requestId++; state.spec[key] = event.target.value; state.spec.manual = true; renderAnalysis(); el('ai-status').textContent = '字段已手动调整；可重新生成 AI 解读。'; el('retry-ai').disabled = false; });
el('show-outliers').addEventListener('change', () => {
  const aiText = state.source === 'AI 解读' ? el('insight-text').textContent : null;
  const aiFeatures = aiText ? [...el('insight-features').children].map(item => item.textContent) : null;
  renderAnalysis();
  if (aiText) { el('insight-text').textContent = aiText; showFeatures(aiFeatures); state.source = 'AI 解读'; el('insight-source').textContent = state.source; }
});
el('export-button').addEventListener('click', exportReport);
el('retry-ai').addEventListener('click', () => { if (state.parsed) enhanceWithAI(++state.requestId); });
el('auth-switch').addEventListener('click', () => showAuth(authMode === 'login' ? 'register' : 'login'));
el('auth-form').addEventListener('submit', async event => {
  event.preventDefault(); el('auth-error').hidden = true; el('auth-submit').disabled = true;
  try {
    const email = el('auth-email').value, password = el('auth-password').value;
    if (authMode === 'register') await api('/api/register', { method:'POST', body: JSON.stringify({ name: el('auth-name').value, email, password }) });
    const { user } = await api('/api/login', { method:'POST', body: JSON.stringify({ email, password }) });
    el('auth-password').value = ''; enterApp(user);
  } catch (error) { el('auth-error').textContent = error.message; el('auth-error').hidden = false; }
  finally { el('auth-submit').disabled = false; }
});
el('analysis-tab').addEventListener('click', () => { if (!currentUser) return; el('workspace').hidden = false; el('management').hidden = true; setActiveTab('analysis'); });
el('manage-tab').addEventListener('click', showManagement);
el('refresh-management').addEventListener('click', showManagement);
async function saveCurrentAnalysis(openRecords = false) {
  if (!state.summary || state.saved) return;
  el('save-current').disabled = true; el('save-record').disabled = true;
  try {
    await api('/api/datasets', { method:'POST', body: JSON.stringify({ name: state.fileName, csv: state.rawText, rows: state.summary.rowCount, missing: state.summary.missing, fields: state.summary.fields.map(f => f.name), chartType: state.spec.type }) });
    state.saved = true; el('save-current').textContent = '已保存到我的记录';
    message('已保存到我的记录，可在“我的记录”中重新打开。', true);
    if (openRecords) await showManagement();
  } catch (error) {
    message(error.message || '保存失败，请重试。');
    el('save-current').disabled = false; el('save-record').disabled = false;
  }
}
el('save-current').addEventListener('click', () => saveCurrentAnalysis());
el('save-record').addEventListener('click', () => saveCurrentAnalysis(true));
el('logout-button').addEventListener('click', async () => { try { await api('/api/logout', { method:'POST', body:'{}' }); } finally { currentUser = null; state.aiAbort?.abort(); state.chart?.destroy(); Object.assign(state, { parsed:null, summary:null, spec:null, fileName:'', rawText:'', outliers:null, insight:null, chart:null, page:0, saved:false }); el('results').hidden = true; el('save-record').disabled = true; showAuth(); } });
api('/api/bootstrap').then(result => result.user ? enterApp(result.user) : showAuth(result.needsSetup ? 'register' : 'login')).catch(() => showAuth());
