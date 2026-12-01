const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const id = () => crypto.randomUUID();
const hash = (password, salt = crypto.randomBytes(16).toString('hex')) =>
  salt + ':' + crypto.scryptSync(password, salt, 64).toString('hex');
function verify(password, saved) {
  const [salt] = saved.split(':');
  const actual = Buffer.from(hash(password, salt).split(':')[1], 'hex');
  const expected = Buffer.from(saved.split(':')[1], 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}
const publicUser = user => ({ id: user.id, name: user.name, email: user.email, role: user.role, disabled: !!user.disabled, createdAt: user.createdAt });

function createStore(baseDir) {
  const folder = path.join(baseDir, 'data');
  const dbFile = path.join(folder, 'accounts.json');
  fs.mkdirSync(folder, { recursive: true });
  const filesDir = path.join(folder, 'datasets');
  fs.mkdirSync(filesDir, { recursive: true });
  let db;
  try { db = JSON.parse(fs.readFileSync(dbFile, 'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    db = { users: [], sessions: [], datasets: [] };
  }
  const save = () => {
    const temp = dbFile + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(db), { mode: 0o600 });
    fs.renameSync(temp, dbFile);
  };
  const sessions = () => { db.sessions = db.sessions.filter(s => s.expires > Date.now()); };
  return {
    register({ name, email, password }) {
      name = String(name || '').trim(); email = String(email || '').trim().toLowerCase();
      if (name.length < 2 || name.length > 40 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160 || typeof password !== 'string' || password.length < 8 || password.length > 128)
        throw Object.assign(new Error('请填写 2–40 字姓名、有效邮箱和至少 8 位密码。'), { status: 400 });
      if (db.users.some(u => u.email === email)) throw Object.assign(new Error('该邮箱已注册。'), { status: 409 });
      const user = { id: id(), name, email, passwordHash: hash(password), role: db.users.length ? 'student' : 'admin', disabled: false, createdAt: new Date().toISOString() };
      db.users.push(user); save(); return publicUser(user);
    },
    login(email, password) {
      const user = db.users.find(u => u.email === String(email || '').trim().toLowerCase());
      if (!user || !verify(String(password || ''), user.passwordHash) || user.disabled) throw Object.assign(new Error('邮箱或密码错误，或账号已停用。'), { status: 401 });
      sessions();
      const token = crypto.randomBytes(32).toString('hex');
      db.sessions.push({ digest: crypto.createHash('sha256').update(token).digest('hex'), userId: user.id, expires: Date.now() + 7 * 864e5 });
      save(); return { user: publicUser(user), token };
    },
    userFor(token) {
      if (!token) return null;
      const digest = crypto.createHash('sha256').update(token).digest('hex');
      const session = db.sessions.find(s => s.digest === digest && s.expires > Date.now());
      const user = db.users.find(u => u.id === session?.userId);
      return user && !user.disabled ? publicUser(user) : null;
    },
    logout(token) {
      const digest = crypto.createHash('sha256').update(token || '').digest('hex');
      db.sessions = db.sessions.filter(s => s.digest !== digest); save();
    },
    listUsers() { return db.users.map(publicUser); },
    setUser(id, patch, actorId) {
      const user = db.users.find(u => u.id === id);
      if (!user) throw Object.assign(new Error('用户不存在。'), { status: 404 });
      if (id === actorId) throw Object.assign(new Error('不能修改自己的权限或状态。'), { status: 400 });
      if (patch.role !== undefined && !['admin', 'student'].includes(patch.role)) throw Object.assign(new Error('角色无效。'), { status: 400 });
      if (patch.disabled !== undefined && typeof patch.disabled !== 'boolean') throw Object.assign(new Error('状态无效。'), { status: 400 });
      if (patch.role !== undefined) user.role = patch.role;
      if (patch.disabled !== undefined) { user.disabled = patch.disabled; if (user.disabled) db.sessions = db.sessions.filter(s => s.userId !== id); }
      save(); return publicUser(user);
    },
    addDataset(ownerId, data) {
      const name = String(data.name || '').trim();
      if (!name || name.length > 160 || !Array.isArray(data.fields) || data.fields.length > 100 || !Number.isInteger(data.rows) || data.rows < 1 || data.rows > 50000 || !Number.isInteger(data.missing) || data.missing < 0 || typeof data.csv !== 'string' || !data.csv.trim() || Buffer.byteLength(data.csv, 'utf8') > 10 * 1024 * 1024)
        throw Object.assign(new Error('记录信息无效。'), { status: 400 });
      const item = { id: id(), ownerId, name, rows: data.rows, missing: data.missing, fields: data.fields.map(f => String(f).slice(0, 100)), chartType: ['bar','line','scatter','pie'].includes(data.chartType) ? data.chartType : 'bar', createdAt: new Date().toISOString() };
      fs.writeFileSync(path.join(filesDir, item.id + '.csv'), data.csv, { mode: 0o600 });
      db.datasets.unshift(item); save(); return item;
    },
    listDatasets(user) { return db.datasets.filter(d => user.role === 'admin' || d.ownerId === user.id); },
    getDataset(id, user) {
      const item = db.datasets.find(d => d.id === id);
      if (!item || (user.role !== 'admin' && item.ownerId !== user.id)) throw Object.assign(new Error('记录不存在。'), { status: 404 });
      return { item, csv: fs.readFileSync(path.join(filesDir, item.id + '.csv'), 'utf8') };
    },
    deleteDataset(id, user) {
      const item = db.datasets.find(d => d.id === id);
      if (!item || (user.role !== 'admin' && item.ownerId !== user.id)) throw Object.assign(new Error('记录不存在。'), { status: 404 });
      db.datasets = db.datasets.filter(d => d.id !== id); save();
      fs.rmSync(path.join(filesDir, item.id + '.csv'), { force: true });
    },
    stats() { return { users: db.users.length, datasets: db.datasets.length, rows: db.datasets.reduce((sum, d) => sum + d.rows, 0) }; },
    hasUsers() { return db.users.length > 0; },
  };
}
module.exports = { createStore };
