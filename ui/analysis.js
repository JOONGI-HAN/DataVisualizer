export function parseCSV(source) {
  const text = String(source).replace(/^\uFEFF/, '');
  const records = [];
  let row = [], value = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { value += '"'; i++; }
      else if (char === '"') quoted = false;
      else value += char;
    } else if (char === '"') {
      if (value.trim()) throw new Error('CSV 引号位置无效，请检查文件格式。');
      quoted = true;
    } else if (char === ',') { row.push(value.trim()); value = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      row.push(value.trim()); value = '';
      if (row.some(cell => cell !== '')) records.push(row);
      row = [];
    } else value += char;
  }
  if (quoted) throw new Error('CSV 存在未闭合的引号。');
  row.push(value.trim());
  if (row.some(cell => cell !== '')) records.push(row);
  if (records.length < 2) throw new Error('CSV 至少需要表头和一行数据。');
  const headers = records.shift().map((name, i) => name || '字段 ' + (i + 1));
  if (new Set(headers).size !== headers.length) throw new Error('CSV 表头有重复字段，请先修改字段名。');
  if (records.some(cells => cells.length !== headers.length)) throw new Error('CSV 某些行的列数与表头不一致，请检查分隔符或引号。');
  return { headers, rows: records.map((cells, i) => ({ index: i + 1, cells })) };
}

export function numeric(value) {
  if (value === '' || value == null) return null;
  const cleaned = String(value).replace(/,/g, '');
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(cleaned)) return null;
  const result = Number(cleaned);
  return Number.isFinite(result) ? result : null;
}

function dateValue(value) {
  if (!value || !/^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(value)) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

export function summarize(parsed) {
  const rowCount = parsed.rows.length;
  const fields = parsed.headers.map((name, column) => {
    const values = parsed.rows.map(row => row.cells[column]);
    const present = values.filter(value => value !== '');
    const numCount = present.filter(value => numeric(value) !== null).length;
    const dateCount = present.filter(value => dateValue(value) !== null).length;
    const type = present.length && numCount / present.length >= .9 ? 'number' : present.length && dateCount / present.length >= .9 ? 'date' : 'text';
    const numbers = present.map(numeric).filter(value => value !== null);
    return { name, column, type, missing: rowCount - present.length, unique: new Set(present).size, min: numbers.length ? Math.min(...numbers) : null, max: numbers.length ? Math.max(...numbers) : null };
  });
  return { fields, rowCount, missing: fields.reduce((sum, field) => sum + field.missing, 0) };
}

export function recommend(summary) {
  const fields = summary.fields, nums = fields.filter(f => f.type === 'number'), dates = fields.filter(f => f.type === 'date');
  const categories = fields.filter(f => f.type === 'text');
  if (dates.length && nums.length) return { type: 'line', x: dates[0].name, y: nums[0].name, reason: '日期字段适合按时间顺序观察数值变化。' };
  if (categories.length && nums.length) return { type: 'bar', x: categories[0].name, y: nums[0].name, reason: '分类字段适合比较不同组别的数值。' };
  if (nums.length >= 2) return { type: 'scatter', x: nums[0].name, y: nums[1].name, reason: '两个数值字段适合观察分布和关联。' };
  if (nums.length) return { type: 'bar', x: fields.find(f => f !== nums[0])?.name || nums[0].name, y: nums[0].name, reason: '用柱状图对比各记录的数值。' };
  return { type: 'bar', x: fields[0].name, y: fields[0].name, reason: '没有数值字段，按类别计数展示。' };
}

function percentile(sorted, p) {
  const pos = (sorted.length - 1) * p, lower = Math.floor(pos), upper = Math.ceil(pos);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (pos - lower);
}

export function detectOutliers(parsed, fieldName) {
  const column = parsed.headers.indexOf(fieldName);
  if (column < 0) return { points: [], method: '无数值字段' };
  const observations = parsed.rows.map(row => ({ row: row.index, value: numeric(row.cells[column]) })).filter(item => item.value !== null);
  const sorted = observations.map(item => item.value).sort((a, b) => a - b);
  if (sorted.length < 4) return { points: [], method: '样本少于 4 个，暂不判断' };
  let low, high, method;
  const q1 = percentile(sorted, .25), q3 = percentile(sorted, .75), iqr = q3 - q1;
  if (iqr > 0) { low = q1 - 1.5 * iqr; high = q3 + 1.5 * iqr; method = 'IQR（1.5 倍四分位距）'; }
  else {
    const mean = sorted.reduce((a, b) => a + b, 0) / sorted.length;
    const sd = Math.sqrt(sorted.reduce((a, b) => a + (b - mean) ** 2, 0) / sorted.length);
    low = mean - 3 * sd; high = mean + 3 * sd; method = '3σ（四分位距为 0）';
  }
  return { points: observations.filter(item => item.value < low || item.value > high), method };
}

export function makeInsight(parsed, summary, spec, outliers) {
  const xIndex = parsed.headers.indexOf(spec.x), yIndex = parsed.headers.indexOf(spec.y);
  const numbers = parsed.rows.map(row => numeric(row.cells[yIndex])).filter(v => v !== null);
  const missing = summary.missing ? '另有 ' + summary.missing + ' 个缺失单元格，解读时应留意。' : '数据没有空白单元格。';
  if (!numbers.length) {
    const pie = spec.type === 'pie' ? chartData(parsed, spec, outliers, false) : null;
    const total = pie?.datasets[0].data.reduce((sum, value) => sum + value, 0);
    const share = total ? '其中 ' + pie.labels[0] + ' 占 ' + (pie.datasets[0].data[0] / total * 100).toFixed(1) + '%。' : '';
    return { title: '先看各类别的出现次数', text: '这份数据共有 ' + summary.rowCount + ' 条记录。当前没有可用的数值字段，图表展示的是类别频次。' + share + missing };
  }
  const min = Math.min(...numbers), max = Math.max(...numbers), mean = numbers.reduce((a, b) => a + b, 0) / numbers.length;
  let trend = '';
  if (spec.type === 'line' && xIndex >= 0) {
    const ordered = parsed.rows.map(row => ({ x: dateValue(row.cells[xIndex]) ?? row.cells[xIndex], y: numeric(row.cells[yIndex]) })).filter(p => p.y !== null).sort((a, b) => String(a.x).localeCompare(String(b.x), undefined, { numeric: true }));
    if (ordered.length > 1) trend = ordered.at(-1).y > ordered[0].y ? '从首条到末条记录总体上升。' : ordered.at(-1).y < ordered[0].y ? '从首条到末条记录总体下降。' : '首末记录数值相同。';
  }
  if (spec.type === 'scatter') trend = '散点图可用于观察两个变量是否一起变化，但单凭图形不能证明因果关系。';
  if (spec.type === 'pie') {
    const pie = chartData(parsed, spec, outliers, false);
    const total = pie.datasets[0].data.reduce((sum, value) => sum + value, 0);
    if (total) trend = '饼图中 ' + pie.labels[0] + ' 占比最高，约为 ' + (pie.datasets[0].data[0] / total * 100).toFixed(1) + '%。';
  }
  const anomaly = outliers.points.length ? '检测到 ' + outliers.points.length + ' 个异常点，建议核查对应原始记录。' : '当前数值字段未检出明显异常点。';
  return { title: spec.y + ' 的主要发现', text: '在 ' + numbers.length + ' 个有效数值中，' + spec.y + ' 的平均值约为 ' + mean.toFixed(2) + '，范围为 ' + min + ' 至 ' + max + '。' + trend + anomaly + missing };
}

export function buildAIContext(parsed, summary, spec, outliers) {
  const fieldStats = summary.fields.map(field => {
    const values = parsed.rows.map(row => row.cells[field.column]).filter(value => value !== '');
    const info = { name: field.name, type: field.type, missing: field.missing, unique: field.unique };
    if (field.type === 'number') {
      const numbers = values.map(numeric).filter(value => value !== null).sort((a, b) => a - b);
      if (numbers.length) {
        info.min = numbers[0];
        info.max = numbers[numbers.length - 1];
        info.mean = Number((numbers.reduce((a, b) => a + b, 0) / numbers.length).toFixed(4));
        info.median = Number(percentile(numbers, .5).toFixed(4));
      }
    } else if (field.type === 'text') {
      const counts = new Map();
      values.forEach(value => counts.set(value, (counts.get(value) || 0) + 1));
      info.topCategories = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, count]) => ({ name: name.slice(0, 80), count }));
    }
    return info;
  });
  const xIndex = parsed.headers.indexOf(spec.x), yIndex = parsed.headers.indexOf(spec.y);
  const pairs = parsed.rows.map(row => ({ x: row.cells[xIndex], y: numeric(row.cells[yIndex]) })).filter(pair => pair.x !== '' && pair.y !== null);
  const selected = { x: spec.x, y: spec.y, validPairs: pairs.length };
  if (summary.fields[xIndex]?.type === 'date' && pairs.length > 1) {
    const ordered = [...pairs].sort((a, b) => String(a.x).localeCompare(String(b.x)));
    selected.first = ordered[0]; selected.last = ordered[ordered.length - 1];
    selected.change = Number((selected.last.y - selected.first.y).toFixed(4));
  } else if (summary.fields[xIndex]?.type === 'text') {
    const groups = new Map();
    pairs.forEach(({ x, y }) => { if (!groups.has(x)) groups.set(x, []); groups.get(x).push(y); });
    selected.groups = [...groups].slice(0, 10).map(([name, values]) => ({ name: name.slice(0, 80), count: values.length, mean: Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(4)) }));
  } else if (summary.fields[xIndex]?.type === 'number' && pairs.length >= 3) {
    const points = pairs.map(pair => [numeric(pair.x), pair.y]).filter(pair => pair[0] !== null);
    if (points.length >= 3) {
      const mx = points.reduce((a, p) => a + p[0], 0) / points.length;
      const my = points.reduce((a, p) => a + p[1], 0) / points.length;
      const covariance = points.reduce((a, p) => a + (p[0] - mx) * (p[1] - my), 0);
      const sx = Math.sqrt(points.reduce((a, p) => a + (p[0] - mx) ** 2, 0));
      const sy = Math.sqrt(points.reduce((a, p) => a + (p[1] - my) ** 2, 0));
      if (sx && sy) selected.correlation = Number((covariance / (sx * sy)).toFixed(3));
    }
  }
  return {
    rowCount: summary.rowCount,
    missingCells: summary.missing,
    fields: fieldStats,
    selected,
    suggested: { type: spec.type, x: spec.x, y: spec.y, reason: spec.reason },
    outlierCount: outliers.points.length,
    outlierExamples: outliers.points.slice(0, 5),
    outlierMethod: outliers.method,
  };
}

export function chartData(parsed, spec, outliers, mark) {
  const xIndex = parsed.headers.indexOf(spec.x), yIndex = parsed.headers.indexOf(spec.y);
  const flagged = new Set(outliers.points.map(item => item.row));
  const rows = parsed.rows.filter(row => row.cells[xIndex] !== '');
  if (spec.type === 'scatter') {
    const points = rows.map(row => ({ x: numeric(row.cells[xIndex]), y: numeric(row.cells[yIndex]), row: row.index })).filter(p => p.x !== null && p.y !== null);
    return { datasets: [{ label: spec.y, data: points, pointBackgroundColor: points.map(p => mark && flagged.has(p.row) ? '#c66e42' : '#087f83'), pointRadius: points.map(p => mark && flagged.has(p.row) ? 6 : 4) }] };
  }
  if (spec.type === 'pie') {
    const groups = new Map();
    const values = rows.map(row => numeric(row.cells[yIndex])).filter(value => value !== null);
    const useSum = spec.x !== spec.y && values.length > 0 && values.every(value => value >= 0) && values.some(value => value > 0);
    for (const row of rows) {
      const key = row.cells[xIndex];
      if (!groups.has(key)) groups.set(key, { total: 0, flagged: false });
      const group = groups.get(key);
      const value = numeric(row.cells[yIndex]);
      if (!useSum || value !== null) group.total += useSum ? value : 1;
      if (flagged.has(row.index)) group.flagged = true;
    }
    const sorted = [...groups].filter(([, group]) => group.total > 0).sort((a, b) => b[1].total - a[1].total);
    const shown = sorted.slice(0, 9);
    if (sorted.length > 9) {
      shown.push(['其他（' + (sorted.length - 9) + ' 类）', {
        total: sorted.slice(9).reduce((sum, [, group]) => sum + group.total, 0),
        flagged: sorted.slice(9).some(([, group]) => group.flagged),
      }]);
    }
    const colors = ['#087f83', '#3e9fa1', '#75bfc0', '#9bd4d1', '#376f89', '#70a8b8', '#c7a56d', '#ddbd8a', '#b8cdd3', '#dce8eb'];
    return {
      labels: shown.map(([label]) => label),
      datasets: [{
        label: useSum ? spec.y + '（合计）' : '记录数',
        data: shown.map(([, group]) => group.total),
        backgroundColor: shown.map((_, i) => colors[i]),
        borderColor: shown.map(([, group]) => mark && group.flagged ? '#c66e42' : '#ffffff'),
        borderWidth: shown.map(([, group]) => mark && group.flagged ? 3 : 2),
        hoverOffset: 8,
      }],
      meta: { mode: useSum ? 'sum' : 'count', categories: sorted.length },
    };
  }
  if (spec.type === 'bar') {
    if (spec.x === spec.y && rows.some(row => numeric(row.cells[yIndex]) !== null)) {
      const valid = rows.map(row => ({ row: row.index, value: numeric(row.cells[yIndex]) })).filter(item => item.value !== null).slice(0, 40);
      return { labels: valid.map(item => '第 ' + item.row + ' 行'), datasets: [{ label: spec.y, data: valid.map(item => item.value), backgroundColor: valid.map(item => mark && flagged.has(item.row) ? '#c66e42' : '#087f83'), borderRadius: 5, maxBarThickness: 36 }] };
    }
    const groups = new Map();
    for (const row of rows) {
      const key = row.cells[xIndex], value = numeric(row.cells[yIndex]);
      if (!groups.has(key)) groups.set(key, { values: [], rows: [] });
      if (value !== null) groups.get(key).values.push(value);
      groups.get(key).rows.push(row.index);
    }
    const labels = [...groups.keys()].slice(0, 40);
    const counts = !rows.some(row => numeric(row.cells[yIndex]) !== null);
    return { labels, datasets: [{ label: counts ? '记录数' : spec.y + '（平均值）', data: labels.map(label => counts ? groups.get(label).rows.length : groups.get(label).values.length ? groups.get(label).values.reduce((a, b) => a + b, 0) / groups.get(label).values.length : null), backgroundColor: labels.map(label => mark && groups.get(label).rows.some(row => flagged.has(row)) ? '#c66e42' : '#087f83'), borderRadius: 5, maxBarThickness: 36 }] };
  }
  const points = rows.map(row => ({ x: row.cells[xIndex], y: numeric(row.cells[yIndex]), row: row.index })).filter(p => p.y !== null).sort((a, b) => String(a.x).localeCompare(String(b.x), undefined, { numeric: true }));
  return { labels: points.map(p => p.x), datasets: [{ label: spec.y, data: points.map(p => p.y), borderColor: '#087f83', backgroundColor: '#087f83', pointBackgroundColor: points.map(p => mark && flagged.has(p.row) ? '#c66e42' : '#087f83'), pointRadius: points.map(p => mark && flagged.has(p.row) ? 6 : 3), tension: .32, fill: false }] };
}
