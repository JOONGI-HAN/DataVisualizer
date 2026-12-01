// One-process classroom server: static UI plus a same-origin AI proxy.
// Requires only Node.js; the release ZIP includes node.exe.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createStore } = require('./account-store.cjs');

const AI_URL = 'https://api.nuwaflux.com/v1/chat/completions';
const MAX_BODY = 64 * 1024;
const STATIC_FILES = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/dist/main.js', ['dist/main.js', 'text/javascript; charset=utf-8']],
  ['/dist/main.js.LICENSE.txt', ['dist/main.js.LICENSE.txt', 'text/plain; charset=utf-8']],
]);

function readKey(baseDir) {
  const envPath = path.join(baseDir, '.env');
  if (!fs.existsSync(envPath)) return '';
  const line = fs.readFileSync(envPath, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)
    .find(item => /^\s*(?:export\s+)?OPENROUTER_API_KEY\s*=/.test(item));
  if (!line) return '';
  const raw = line.slice(line.indexOf('=') + 1).trim();
  if (raw.startsWith('"') || raw.startsWith("'")) {
    const quote = raw[0];
    return raw.endsWith(quote) ? raw.slice(1, -1) : '';
  }
  return raw.split(/\s+#/, 1)[0].trim();
}

function send(res, status, body, type = 'application/json; charset=utf-8', headers = {}) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(body);
}

function createDemoServer({ baseDir = __dirname, fetcher = fetch } = {}) {
  const staticRoot = fs.existsSync(path.join(baseDir, 'index.html')) ? baseDir : path.join(baseDir, 'ui');
  const store = createStore(baseDir);
  return http.createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    if (req.method === 'GET' && STATIC_FILES.has(pathname)) {
      const [relative, type] = STATIC_FILES.get(pathname);
      try { send(res, 200, fs.readFileSync(path.join(staticRoot, relative)), type); }
      catch { send(res, 404, JSON.stringify({ error: '文件不存在' })); }
      return;
    }
    if (!pathname.startsWith('/api/')) {
      send(res, 404, JSON.stringify({ error: '接口不存在' }));
      return;
    }
    const origin = req.headers.origin;
    const expectedOrigins = ['http://127.0.0.1:', 'http://localhost:'].map(host => host + (req.socket.localPort || 8080));
    if (origin && !expectedOrigins.includes(origin)) {
      send(res, 403, JSON.stringify({ error: '来源不允许' }));
      return;
    }
    try {
      const cookie = /(?:^|;\s*)xst_session=([^;]+)/.exec(req.headers.cookie || '')?.[1] || '';
      const user = store.userFor(cookie);
      const datasetMatch = /^\/api\/datasets\/([a-f0-9-]+)$/.exec(pathname);
      if (req.method === 'GET' && pathname === '/api/bootstrap') return send(res, 200, JSON.stringify({ needsSetup: !store.hasUsers(), user }));
      if (req.method === 'GET' && pathname === '/api/me') {
        if (!user) return send(res, 401, JSON.stringify({ error: '请先登录。' }));
        return send(res, 200, JSON.stringify({ user }));
      }
      if (req.method === 'GET' && pathname === '/api/datasets') {
        if (!user) return send(res, 401, JSON.stringify({ error: '请先登录。' }));
        return send(res, 200, JSON.stringify({ datasets: store.listDatasets(user) }));
      }
      if (req.method === 'GET' && datasetMatch) {
        if (!user) return send(res, 401, JSON.stringify({ error: '请先登录。' }));
        const { item, csv } = store.getDataset(datasetMatch[1], user);
        return send(res, 200, JSON.stringify({ dataset: item, csv }));
      }
      if (req.method === 'GET' && pathname === '/api/admin') {
        if (user?.role !== 'admin') return send(res, 403, JSON.stringify({ error: '需要管理员权限。' }));
        return send(res, 200, JSON.stringify({ users: store.listUsers(), stats: store.stats() }));
      }
      if (!['POST', 'PATCH', 'DELETE'].includes(req.method)) return send(res, 404, JSON.stringify({ error: '接口不存在' }));
      if (!origin || !expectedOrigins.includes(origin)) return send(res, 403, JSON.stringify({ error: '请求来源无效。' }));
      if (req.method !== 'DELETE' && !req.headers['content-type']?.startsWith('application/json')) return send(res, 415, JSON.stringify({ error: '需要 JSON 请求' }));
      if (!user && !['/api/register', '/api/login'].includes(pathname)) return send(res, 401, JSON.stringify({ error: '请先登录。' }));
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > (pathname === '/api/datasets' ? 32 * 1024 * 1024 : MAX_BODY)) { send(res, 413, JSON.stringify({ error: '请求过大' })); return; }
        chunks.push(chunk);
      }
      const payload = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
      if (pathname === '/api/register' && req.method === 'POST') {
        const created = store.register(payload);
        return send(res, 201, JSON.stringify({ user: created }));
      }
      if (pathname === '/api/login' && req.method === 'POST') {
        const result = store.login(payload.email, payload.password);
        return send(res, 200, JSON.stringify({ user: result.user }), undefined, { 'Set-Cookie': `xst_session=${result.token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800` });
      }
      if (pathname === '/api/logout' && req.method === 'POST') {
        store.logout(cookie);
        return send(res, 200, JSON.stringify({ ok: true }), undefined, { 'Set-Cookie': 'xst_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' });
      }
      if (pathname === '/api/datasets' && req.method === 'POST') return send(res, 201, JSON.stringify({ dataset: store.addDataset(user.id, payload) }));
      if (datasetMatch && req.method === 'DELETE') {
        store.deleteDataset(datasetMatch[1], user);
        return send(res, 200, JSON.stringify({ ok: true }));
      }
      const userMatch = /^\/api\/admin\/users\/([a-f0-9-]+)$/.exec(pathname);
      if (userMatch && req.method === 'PATCH') {
        if (user.role !== 'admin') return send(res, 403, JSON.stringify({ error: '需要管理员权限。' }));
        return send(res, 200, JSON.stringify({ user: store.setUser(userMatch[1], payload, user.id) }));
      }
      if (req.method !== 'POST' || pathname !== '/api/chat') return send(res, 404, JSON.stringify({ error: '接口不存在' }));
      const apiKey = readKey(baseDir);
      if (!apiKey) return send(res, 503, JSON.stringify({ error: '.env 中缺少 OPENROUTER_API_KEY' }));
      if (!Array.isArray(payload.messages) || payload.messages.length !== 2) {
        send(res, 400, JSON.stringify({ error: '请求格式无效' }));
        return;
      }
      const upstream = await fetcher(AI_URL, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'gpt-5-mini', temperature: 0.2, messages: payload.messages }),
        signal: AbortSignal.timeout(28000),
      });
      send(res, upstream.status, await upstream.text());
    } catch (error) {
      send(res, error.status || (error instanceof SyntaxError ? 400 : 502), JSON.stringify({ error: error.status ? error.message : error instanceof SyntaxError ? 'JSON 格式无效' : '请求失败' }));
    }
  });
}

if (require.main === module) {
  const server = createDemoServer();
  server.listen(8080, '127.0.0.1', () => {
    console.log('析数台已启动：http://127.0.0.1:8080');
    if (!readKey(__dirname)) console.log('提示：.env 中尚未配置 OPENROUTER_API_KEY，AI 暂不可用。');
    if (process.argv.includes('--open')) {
      require('node:child_process').execFile('cmd.exe', ['/c', 'start', '', 'http://127.0.0.1:8080'], { windowsHide: true });
    }
  });
}

module.exports = { createDemoServer, readKey };

