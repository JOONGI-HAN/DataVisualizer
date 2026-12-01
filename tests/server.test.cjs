const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { createDemoServer, readKey } = require('../server.cjs');

test('local server sends the .env key only to the upstream AI API', async () => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xst-test-'));
  fs.writeFileSync(path.join(baseDir, '.env'), 'OPENROUTER_API_KEY=test-only-key\n');
  const expectedKey = readKey(baseDir);
  assert.ok(expectedKey);
  let forwarded = false;
  const server = createDemoServer({
    baseDir,
    fetcher: async (url, options) => {
      forwarded = true;
      assert.equal(url, 'https://api.nuwaflux.com/v1/chat/completions');
      assert.equal(options.headers.Authorization, 'Bearer ' + expectedKey);
      assert.equal(JSON.parse(options.body).messages.length, 2);
      assert.equal(JSON.parse(options.body).model, 'gpt-5-mini');
      return { status: 200, text: async () => '{"choices":[{"message":{"content":"{}"}}]}' };
    },
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = 'http://127.0.0.1:' + server.address().port;
  try {
    const registration = await fetch(address + '/api/register', { method:'POST', headers:{ Origin:address, 'Content-Type':'application/json' }, body:JSON.stringify({ name:'管理员', email:'admin@test.local', password:'12345678' }) });
    assert.equal(registration.status, 201);
    const login = await fetch(address + '/api/login', { method:'POST', headers:{ Origin:address, 'Content-Type':'application/json' }, body:JSON.stringify({ email:'admin@test.local', password:'12345678' }) });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const response = await fetch(address + '/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: address, Cookie: cookie },
      body: JSON.stringify({ messages: [{ role: 'system', content: 'test' }, { role: 'user', content: '{}' }] }),
    });
    assert.equal(response.status, 200);
    assert.equal(forwarded, true);
    assert.equal((await response.json()).choices[0].message.content, '{}');
  } finally {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(baseDir, { recursive:true, force:true });
  }
});

test('records are private, admin can manage users, and data persists after restart', async () => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xst-users-'));
  let server = createDemoServer({ baseDir });
  const start = async () => { await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); return 'http://127.0.0.1:' + server.address().port; };
  let address = await start();
  const call = async (route, method = 'GET', payload, cookie = '') => {
    const response = await fetch(address + route, { method, headers: { ...(method !== 'GET' ? { Origin:address, 'Content-Type':'application/json' } : {}), ...(cookie ? { Cookie:cookie } : {}) }, body: payload === undefined ? undefined : JSON.stringify(payload) });
    return { status:response.status, data:await response.json(), cookie:response.headers.get('set-cookie')?.split(';')[0] };
  };
  try {
    assert.equal((await call('/api/bootstrap')).data.needsSetup, true);
    assert.equal((await call('/api/chat', 'POST', { messages:[] })).status, 401);
    assert.equal((await call('/api/register', 'POST', { name:'管理员', email:'admin@test.local', password:'12345678' })).data.user.role, 'admin');
    const admin = await call('/api/login', 'POST', { email:'admin@test.local', password:'12345678' });
    assert.equal((await call('/api/register', 'POST', { name:'学生甲', email:'student@test.local', password:'abcdefgh' })).data.user.role, 'student');
    const student = await call('/api/login', 'POST', { email:'student@test.local', password:'abcdefgh' });
    assert.equal((await call('/api/admin', 'GET', undefined, student.cookie)).status, 403);
    const saved = await call('/api/datasets', 'POST', { name:'实验.csv', csv:'组别,值\nA,2', fields:['组别','值'], rows:10, missing:1, chartType:'bar' }, student.cookie);
    assert.equal(saved.status, 201);
    assert.equal((await call('/api/datasets/' + saved.data.dataset.id, 'GET', undefined, admin.cookie)).data.csv, '组别,值\nA,2');
    await call('/api/register', 'POST', { name:'学生乙', email:'other@test.local', password:'abcdefgh' });
    const other = await call('/api/login', 'POST', { email:'other@test.local', password:'abcdefgh' });
    assert.equal((await call('/api/datasets', 'GET', undefined, other.cookie)).data.datasets.length, 0);
    assert.equal((await call('/api/datasets/' + saved.data.dataset.id, 'GET', undefined, other.cookie)).status, 404);
    assert.equal((await call('/api/datasets/' + saved.data.dataset.id, 'DELETE', undefined, other.cookie)).status, 404);
    assert.equal((await call('/api/datasets', 'GET', undefined, student.cookie)).data.datasets.length, 1);
    const userId = (await call('/api/admin', 'GET', undefined, admin.cookie)).data.users.find(u => u.role === 'student').id;
    assert.equal((await call('/api/admin/users/' + userId, 'PATCH', { disabled:true }, admin.cookie)).status, 200);
    assert.equal((await call('/api/me', 'GET', undefined, student.cookie)).status, 401);
    await new Promise(resolve => server.close(resolve));
    server = createDemoServer({ baseDir }); address = await start();
    assert.equal((await call('/api/admin', 'GET', undefined, admin.cookie)).data.stats.datasets, 1);
    assert.doesNotMatch(fs.readFileSync(path.join(baseDir, 'data', 'accounts.json'), 'utf8'), /12345678|abcdefgh/);
    assert.equal((await call('/api/datasets/' + saved.data.dataset.id, 'DELETE', undefined, admin.cookie)).status, 200);
  } finally {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(baseDir, { recursive:true, force:true });
  }
});
