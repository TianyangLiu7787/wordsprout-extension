const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const { SyncEngine } = require('../sync-client.js');

function fixture() {
  const sql = new DatabaseSync(':memory:');
  sql.exec(fs.readFileSync(require('node:path').join(__dirname, '../server/migrations/0001_sync.sql'), 'utf8'));
  function statement(query, args = []) {
    const all = () => sql.prepare(query).all(...args).map(row => ({ ...row }));
    return { bind: (...next) => statement(query, next), async first() { return all()[0] || null; }, async all() { return { results: all() }; }, async run() { sql.prepare(query).run(...args); return { success: true }; }, rows: all };
  }
  const env = { OTP_SECRET: 'test-only-otp-secret', RESEND_API_KEY: 'test-only-mail-key', MAIL_FROM: 'WordSprout <login@example.com>',
    DB: { prepare: statement, async batch(list) {
      sql.exec('BEGIN');
      try { const result = list.map(s => ({ results: s.rows(), success: true })); sql.exec('COMMIT'); return result; }
      catch (error) { sql.exec('ROLLBACK'); throw error; }
    } } };
  let worker;
  const request = async (path, data, token) => {
    worker ||= (await import('../server/src/worker.mjs')).default;
    return worker.fetch(new Request('https://sync.example.com' + path, { method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(data) }), env);
  };
  return { sql, env, request, async login(email) {
    let code;
    const previous = global.fetch;
    global.fetch = async (_url, options) => { code = JSON.parse(options.body).text.match(/\d{6}/)[0]; return new Response('{}', { status: 200 }); };
    try {
      const response = await request('/v1/auth/request-code', { email }); assert.equal(response.status, 200);
      const challenge = await response.json();
      const verified = await request('/v1/auth/verify', { email, code, challenge: challenge.challenge }); assert.equal(verified.status, 200);
      return { ...(await verified.json()), code, challenge: challenge.challenge };
    } finally { global.fetch = previous; }
  } };
}
const op = (id, meaning, baseRev = 0, deleted = false) => ({ kind: 'favorite', id, baseRev, deleted,
  opId: crypto.randomUUID(), data: deleted ? null : { text: id, word: id, meaning, note: '', highlightEnabled: true, savedAt: 1 } });

test('email OTP is hashed, expires, is single-use and bounds incorrect attempts', async () => {
  const f = fixture(); const auth = await f.login('student@qq.com');
  const stored = f.sql.prepare('SELECT * FROM login_codes').get();
  assert.notEqual(stored.code_hash, auth.code); assert.ok(stored.expires_at - stored.sent_at === 600000);
  assert.equal((await f.request('/v1/auth/verify', { email: auth.user.email, code: auth.code, challenge: auth.challenge })).status, 400);
  const other = await f.login('student@163.com');
  f.sql.prepare('UPDATE login_codes SET used_at=NULL,attempts=0 WHERE email=?').run(other.user.email);
  const wrong = other.code === '000000' ? '000001' : '000000';
  for (let i = 0; i < 5; i++) assert.equal((await f.request('/v1/auth/verify', { email: other.user.email, code: wrong, challenge: other.challenge })).status, 400);
  assert.equal((await f.request('/v1/auth/verify', { email: other.user.email, code: other.code, challenge: other.challenge })).status, 400);
  const expired = await f.login('student@gmail.com');
  f.sql.prepare('UPDATE login_codes SET used_at=NULL,expires_at=0 WHERE email=?').run(expired.user.email);
  assert.equal((await f.request('/v1/auth/verify', { email: expired.user.email, code: expired.code, challenge: expired.challenge })).status, 400);
});

test('concurrent verification consumes the code once, and repeat sends are limited', async () => {
  const f = fixture(), auth = await f.login('student@outlook.com');
  f.sql.prepare('UPDATE login_codes SET used_at=NULL,attempts=0').run();
  const data = { email: auth.user.email, code: auth.code, challenge: auth.challenge };
  const replies = await Promise.all([f.request('/v1/auth/verify', data), f.request('/v1/auth/verify', data)]);
  assert.deepEqual(replies.map(r => r.status).sort(), [200, 400]);
  assert.equal((await f.request('/v1/auth/request-code', { email: auth.user.email })).status, 429);
});

test('sync authenticates every request, isolates accounts, and persists tombstones with compare-and-set revisions', async () => {
  const f = fixture(), a = await f.login('a@qq.com'), b = await f.login('b@163.com');
  assert.equal((await f.request('/v1/sync', { cursor: 0, operations: [] })).status, 401);
  const first = op('develop', '发展');
  let reply = await (await f.request('/v1/sync', { cursor: 0, operations: [first], user_id: b.user.id }, a.token)).json();
  const revision = reply.results[0].current.rev; assert.equal(reply.results[0].accepted, true);
  const duplicate = await (await f.request('/v1/sync', { cursor: 0, operations: [first] }, a.token)).json();
  assert.equal(duplicate.results[0].current.rev, revision);
  const isolated = await (await f.request('/v1/sync', { cursor: 0, operations: [] }, b.token)).json(); assert.equal(isolated.changes.length, 0);
  reply = await (await f.request('/v1/sync', { cursor: revision, operations: [op('develop', '', revision, true)] }, a.token)).json();
  assert.equal(reply.results[0].current.deleted, true);
  const stale = await (await f.request('/v1/sync', { cursor: 0, operations: [op('develop', '旧设备编辑', revision)] }, a.token)).json();
  assert.equal(stale.results[0].accepted, false); assert.equal(stale.results[0].current.deleted, true);
  await f.request('/v1/auth/logout', {}, a.token);
  assert.equal((await f.request('/v1/sync', { cursor: 0, operations: [] }, a.token)).status, 401);
});

function localStorage(values) {
  return { values, async get(keys) { return Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map(k => [k, structuredClone(values[k])])); },
    async set(patch) { Object.assign(values, structuredClone(patch)); } };
}
function device(f, auth, favorites = {}, pages = {}) {
  const store = localStorage({ syncSession: auth, syncOwner: auth.user.id, favorites, pageHighlights: pages });
  const engine = new SyncEngine({ storage: store, apiUrl: 'https://sync.example.com',
    fetcher: async (url, options) => f.request(new URL(url).pathname, JSON.parse(options.body), options.headers.Authorization?.slice(7)) });
  return { store, engine };
}

test('two devices merge first-login data, retain concurrent notes, sync deletion and page marks, and exclude API keys', async () => {
  const f = fixture(), auth = await f.login('learner@gmail.com');
  const a = device(f, auth, { develop: { text: 'develop', word: 'develop', meaning: '发展', note: '电脑笔记', savedAt: 1, apiKey: 'local-secret' } });
  const b = device(f, auth, { learn: { text: 'learn', word: 'learn', meaning: '学习', savedAt: 2 } });
  await a.engine.sync(); await b.engine.sync(); await a.engine.sync();
  assert.ok(a.store.values.favorites.learn); assert.ok(b.store.values.favorites.develop);
  assert.equal(b.store.values.favorites.develop.apiKey, undefined);
  a.store.values.favorites.develop.note = '电脑修改'; b.store.values.favorites.develop.note = '手机修改';
  await a.engine.capture(); await b.engine.capture();
  await a.engine.sync(); await b.engine.sync(); await a.engine.sync();
  assert.match(a.store.values.favorites.develop.note, /电脑修改/); assert.match(a.store.values.favorites.develop.note, /手机修改/);
  const anchor = { startPath: [0, 0], endPath: [0, 0], startOffset: 0, endOffset: 3, text: 'one', prefix: '', suffix: ' text' };
  a.store.values.pageHighlights['https://example.com/article'] = [{ id: 'mark-one', scope: 'top', anchor, createdAt: 1 }];
  await a.engine.sync(); await b.engine.sync();
  assert.equal(b.store.values.pageHighlights['https://example.com/article'][0].portable, true);
  delete a.store.values.favorites.develop; await a.engine.sync();
  b.store.values.favorites.develop.note = '离线旧修改'; await b.engine.capture(); await b.engine.sync();
  assert.equal(b.store.values.favorites.develop, undefined);
  delete b.store.values.pageHighlights['https://example.com/article']; await b.engine.sync(); await a.engine.sync();
  assert.equal(a.store.values.pageHighlights['https://example.com/article'], undefined);
});

test('offline writes survive restart, switching accounts archives data, and logout preserves local data', async () => {
  const f = fixture(), auth = await f.login('first@qq.com');
  const a = device(f, auth, { develop: { text: 'develop', word: 'develop', meaning: '发展', savedAt: 1 } });
  a.engine.fetcher = async () => { throw new Error('offline'); };
  await assert.rejects(a.engine.sync()); assert.equal(Object.keys(a.store.values.syncState.outbox).length, 1);
  const recovered = new SyncEngine({ storage: a.store, apiUrl: 'https://sync.example.com',
    fetcher: async (url, options) => f.request(new URL(url).pathname, JSON.parse(options.body), options.headers.Authorization?.slice(7)) });
  await recovered.sync(); assert.equal(Object.keys(a.store.values.syncState.outbox).length, 0);
  await recovered.logout(); assert.ok(a.store.values.favorites.develop);
  const second = await f.login('second@outlook.com');
  a.store.values.syncLoginChallenge = { email: second.user.email, challenge: second.challenge, expiresAt: Date.now() + 10000 };
  f.sql.prepare('UPDATE login_codes SET used_at=NULL WHERE email=?').run(second.user.email);
  await recovered.login(second.user.email, second.code); await recovered.running;
  assert.equal(a.store.values.favorites.develop, undefined);
  assert.ok(a.store.values.syncArchives[auth.user.id].favorites.develop);
  await recovered.logout();
});

test('edits made during an in-flight sync remain queued and reach the other device', async () => {
  const f = fixture(), auth = await f.login('concurrent@qq.com');
  const a = device(f, auth, { develop: { text: 'develop', word: 'develop', meaning: '发展', note: 'original', savedAt: 1 } });
  await a.engine.sync();
  a.store.values.favorites.develop.note = 'before request'; await a.engine.capture();
  const normal = a.engine.fetcher; let release, started;
  const ready = new Promise(resolve => { started = resolve; });
  a.engine.fetcher = async (...args) => {
    a.engine.fetcher = normal; started(); await new Promise(resolve => { release = resolve; }); return normal(...args);
  };
  const running = a.engine.sync(); await ready;
  a.store.values.favorites.develop.note = 'edited during request'; await a.engine.capture(); release(); await running;
  assert.equal(a.store.values.favorites.develop.note, 'edited during request');
  const b = device(f, auth); await b.engine.sync();
  assert.equal(b.store.values.favorites.develop.note, 'edited during request');
});

test('automatic sync can be disabled without blocking manual sync, and settings never enter cloud records', async () => {
  const f = fixture(), auth = await f.login('manual@163.com');
  const a = device(f, auth, { learn: { text: 'learn', word: 'learn', meaning: '学习', savedAt: 1 } });
  Object.assign(a.store.values, { workMode: 'silent', aiCredentials: { private: 'device-only-key' } });
  await a.engine.setAuto(false); await a.engine.changed();
  assert.equal(a.engine.timer, null);
  await a.engine.sync();
  const records = f.sql.prepare('SELECT payload FROM sync_changes').all();
  assert.ok(records.length); assert.doesNotMatch(JSON.stringify(records), /device-only-key|workMode|aiCredentials/);
  f.sql.prepare('UPDATE sessions SET expires_at=0').run();
  assert.equal((await f.request('/v1/sync', { cursor: 0, operations: [] }, auth.token)).status, 401);
});

test('unconfigured delivery fails closed, and ordinary websites cannot call account endpoints', async () => {
  const f = fixture(); delete f.env.RESEND_API_KEY;
  assert.equal((await f.request('/v1/auth/request-code', { email: 'student@qq.com' })).status, 503);
  assert.equal(f.sql.prepare('SELECT COUNT(*) AS total FROM login_codes').get().total, 0);
  const worker = (await import('../server/src/worker.mjs')).default;
  const response = await worker.fetch(new Request('https://sync.example.com/v1/auth/request-code', {
    method: 'POST', headers: { Origin: 'https://unrelated.example', 'Content-Type': 'application/json' }, body: '{}' }), f.env);
  assert.equal(response.status, 403);
});

test('Resend sandbox rejection explains the recipient limit without exposing the registered email', async () => {
  const f = fixture();
  f.env.MAIL_FROM = 'WordSprout <onboarding@resend.dev>';
  const originalFetch = global.fetch;
  global.fetch = async () => Response.json({ name: 'validation_error',
    message: 'You can only send testing emails to your own email address (owner@example.com).' }, { status: 403 });
  try {
    const response = await f.request('/v1/auth/request-code', { email: 'tester@example.com' });
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: 'Resend 测试域名只向注册 Resend 的邮箱发送验证码，请使用该邮箱' });
  } finally {
    global.fetch = originalFetch;
  }
});

test('first import preserves an unassociated local favorite even when the account has an older tombstone', async () => {
  const f = fixture(), auth = await f.login('import@qq.com');
  const a = device(f, auth, { learn: { text: 'learn', word: 'learn', meaning: '学习', savedAt: 1 } });
  await a.engine.sync(); delete a.store.values.favorites.learn; await a.engine.sync();
  const fresh = device(f, auth, { learn: { text: 'learn', word: 'learn', meaning: '本机保留的释义', note: '原有笔记', savedAt: 2 } });
  await fresh.engine.sync();
  assert.equal(fresh.store.values.favorites.learn.note, '原有笔记');
  await a.engine.sync(); assert.equal(a.store.values.favorites.learn.meaning, '本机保留的释义');
});

test('switching accounts during an asynchronous snapshot cannot upload the new account data with the old token', async () => {
  const f = fixture(), authA = await f.login('switch-a@qq.com'), authB = await f.login('switch-b@qq.com');
  const a = device(f, authA, { learn: { text: 'learn', word: 'learn', meaning: '学习', savedAt: 1 } });
  await a.engine.sync();
  let release, started; const ready = new Promise(resolve => { started = resolve; });
  const get = a.store.get.bind(a.store); let block = true;
  a.store.get = async keys => {
    if (keys === 'syncState' && block) { block = false; started(); await new Promise(resolve => { release = resolve; }); }
    return get(keys);
  };
  const oldRun = a.engine.sync(); await ready;
  a.engine.epoch++;
  Object.assign(a.store.values, { syncSession: authB, syncOwner: authB.user.id, syncState: a.engine.empty(authB.user.id),
    favorites: { secret: { text: 'secret', word: 'secret', meaning: 'B 的私人笔记', savedAt: 2 } } });
  await a.engine.capture(); release(); await oldRun;
  const rows = f.sql.prepare('SELECT payload FROM sync_changes WHERE user_id=?').all(authA.user.id);
  assert.doesNotMatch(JSON.stringify(rows), /B 的私人笔记|secret/);
  await a.engine.sync();
  const b = device(f, authB); await b.engine.sync(); assert.ok(b.store.values.favorites.secret);
});
