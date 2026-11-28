const encoder = new TextEncoder();
const DAY = 86400000;
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }
});
function fail(message, status = 400) { throw Object.assign(new Error(message), { status }); }
export function emailAddress(value) {
  const email = String(value || '').trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) fail('请输入有效的邮箱地址');
  return email;
}
const hex = data => [...new Uint8Array(data)].map(n => n.toString(16).padStart(2, '0')).join('');
async function digest(text) { return hex(await crypto.subtle.digest('SHA-256', encoder.encode(text))); }
async function codeHash(secret, email, challenge, code) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, encoder.encode(`${email}:${challenge}:${code}`)));
}
function equal(a, b) {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}
async function body(request) {
  if (!request.headers.get('Content-Type')?.startsWith('application/json')) fail('需要 JSON 请求', 415);
  if (Number(request.headers.get('Content-Length')) > 262144) fail('请求过大', 413);
  const reader = request.body?.getReader();
  if (!reader) fail('请求不能为空');
  const chunks = []; let size = 0;
  while (true) {
    const { done, value } = await reader.read(); if (done) break;
    size += value.byteLength;
    if (size > 262144) { await reader.cancel(); fail('请求过大', 413); }
    chunks.push(value);
  }
  const all = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { all.set(chunk, offset); offset += chunk.length; }
  try { const parsed = JSON.parse(new TextDecoder().decode(all)); if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) fail('无效的 JSON'); return parsed; } catch { fail('无效的 JSON'); }
}
async function rate(env, key, limit, duration, now) {
  const bucket = key + ':' + Math.floor(now / duration);
  const row = await env.DB.prepare(`INSERT INTO rate_limits(bucket,hits,expires_at) VALUES(?,1,?)
    ON CONFLICT(bucket) DO UPDATE SET hits=hits+1 WHERE hits < ? RETURNING hits`)
    .bind(bucket, now + duration, limit).first();
  if (!row) fail('操作过于频繁，请稍后再试', 429);
}
export function cleanItem(kind, input) {
  if (kind === 'favorite') {
    if (!input || typeof input !== 'object') fail('无效的收藏');
    const data = {};
    const strings = { text: 500, word: 500, meaning: 1500, note: 3000, phonetic: 80, definition: 300, localHeadword: 100, direction: 20 };
    for (const [key, max] of Object.entries(strings)) if (typeof input[key] === 'string') data[key] = input[key].slice(0, max);
    if (!data.text?.trim() && !data.word?.trim()) fail('收藏内容不能为空');
    data.highlightEnabled = input.highlightEnabled !== false;
    data.savedAt = Number.isSafeInteger(input.savedAt) ? input.savedAt : Date.now();
    const texts = (items, count, length) => Array.isArray(items) ? items.filter(x => typeof x === 'string').slice(0, count).map(x => x.slice(0, length)) : [];
    if (Array.isArray(input.examples)) data.examples = texts(input.examples, 12, 500);
    if (Array.isArray(input.audio)) data.audio = texts(input.audio, 4, 2048).filter(x => /^https:\/\//.test(x));
    if (Array.isArray(input.localSenses)) data.localSenses = input.localSenses.slice(0, 10).map(group => ({
      partOfSpeech: String(group?.partOfSpeech || '').slice(0, 20), meanings: texts(group?.meanings, 24, 150)
    }));
    if (Array.isArray(input.dictionarySenses)) data.dictionarySenses = input.dictionarySenses.slice(0, 20).map(group => ({
      partOfSpeech: String(group?.partOfSpeech || '').slice(0, 30), definitions: Array.isArray(group?.definitions)
        ? group.definitions.slice(0, 40).map(item => ({ definition: String(item?.definition || '').slice(0, 300), example: String(item?.example || '').slice(0, 500) })) : []
    }));
    if (input.sourcePage?.url) {
      const url = new URL(input.sourcePage.url);
      if (!['http:', 'https:'].includes(url.protocol) || url.href.length > 2048) fail('无效的来源网址');
      data.sourcePage = { url: url.href, title: String(input.sourcePage.title || '').slice(0, 500) };
    }
    // Provider credentials and AI configuration are deliberately excluded.
    if (encoder.encode(JSON.stringify(data)).byteLength > 128000) fail('收藏内容过长');
    return data;
  }
  if (kind === 'highlight') {
    const url = new URL(input?.pageUrl);
    if (!['http:', 'https:'].includes(url.protocol) || url.href.length > 2048) fail('无效的网页地址');
    url.hash = '';
    const record = input.record, anchor = record?.anchor;
    const validPath = p => Array.isArray(p) && p.length > 0 && p.length <= 64 && p.every(i => Number.isInteger(i) && i >= 0 && i <= 1000000);
    if (!/^[a-z0-9-]{1,80}$/i.test(record?.id || '') || record.scope !== 'top'
      || !validPath(anchor?.startPath) || !validPath(anchor?.endPath)
      || !Number.isInteger(anchor.startOffset) || anchor.startOffset < 0 || anchor.startOffset > 10000000
      || !Number.isInteger(anchor.endOffset) || anchor.endOffset < 0 || anchor.endOffset > 10000000
      || typeof anchor.text !== 'string' || !anchor.text.trim() || anchor.text.length > 200
      || typeof anchor.prefix !== 'string' || anchor.prefix.length > 64 || typeof anchor.suffix !== 'string' || anchor.suffix.length > 64) fail('无效的网页高亮');
    return { pageUrl: url.href, record: { id: record.id, scope: 'top', createdAt: Number(record.createdAt) || Date.now(),
      anchor: { startPath: anchor.startPath, endPath: anchor.endPath, startOffset: anchor.startOffset,
        endOffset: anchor.endOffset, text: anchor.text, prefix: anchor.prefix, suffix: anchor.suffix } } };
  }
  fail('无效的数据类型');
}
async function requestCode(request, env, data) {
  if (!env.RESEND_API_KEY || !env.MAIL_FROM || !env.OTP_SECRET) fail('邮箱登录尚未配置，请稍后再试；本地功能仍可使用', 503);
  const email = emailAddress(data.email), now = Date.now();
  const ip = await digest(request.headers.get('CF-Connecting-IP') || 'local');
  await rate(env, 'mail-ip:' + ip, 20, 3600000, now);
  await rate(env, 'mail-address:' + await digest(email), 5, 3600000, now);
  await rate(env, 'mail-global', Math.min(80, Math.max(1, Number(env.DAILY_EMAIL_LIMIT) || 80)), DAY, now);
  const challenge = crypto.randomUUID();
  const random = new Uint32Array(1); crypto.getRandomValues(random);
  const code = String(random[0] % 1000000).padStart(6, '0');
  const stored = await env.DB.prepare(`INSERT INTO login_codes(email,challenge,code_hash,expires_at,sent_at,attempts,used_at)
    VALUES(?,?,?,?,?,0,NULL) ON CONFLICT(email) DO UPDATE SET challenge=excluded.challenge,code_hash=excluded.code_hash,
    expires_at=excluded.expires_at,sent_at=excluded.sent_at,attempts=0,used_at=NULL
    WHERE sent_at <= ? RETURNING challenge`)
    .bind(email, challenge, await codeHash(env.OTP_SECRET, email, challenge, code), now + 600000, now, now - 60000).first();
  if (!stored) fail('请等待 60 秒后重新获取验证码', 429);
  let sent;
  try {
    sent = await fetch('https://api.resend.com/emails', { method: 'POST', signal: AbortSignal.timeout(15000),
      headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json', 'Idempotency-Key': challenge },
      body: JSON.stringify({ from: env.MAIL_FROM, to: [email], subject: '词芽登录验证码',
        text: `你的词芽登录验证码是 ${code}，10 分钟内有效。请勿将验证码提供给他人。如非本人操作，请忽略此邮件。` }) });
  } catch { fail('验证码暂时无法发送，请稍后重试', 502); }
  if (!sent.ok) {
    if (sent.status === 403 && /@resend\.dev(?:>|$)/i.test(env.MAIL_FROM.trim())) {
      const reason = await sent.json().catch(() => null);
      if (/only send testing emails to your own email address/i.test(reason?.message || '')) {
        fail('Resend 测试域名只向注册 Resend 的邮箱发送验证码，请使用该邮箱', 403);
      }
    }
    fail('验证码发送失败，请稍后重试', 502);
  }
  return json({ challenge, expiresIn: 600, retryAfter: 60 });
}
async function verifyCode(request, env, data) {
  if (!env.OTP_SECRET) fail('邮箱登录尚未配置', 503);
  const email = emailAddress(data.email), now = Date.now();
  if (!/^\d{6}$/.test(data.code) || !/^[a-f0-9-]{36}$/i.test(data.challenge || '')) fail('请输入六位验证码');
  await rate(env, 'verify-ip:' + await digest(request.headers.get('CF-Connecting-IP') || 'local'), 40, 600000, now);
  const row = await env.DB.prepare(`UPDATE login_codes SET attempts=attempts+1 WHERE email=? AND challenge=?
    AND used_at IS NULL AND expires_at>? AND attempts<5 RETURNING code_hash`)
    .bind(email, data.challenge, now).first();
  if (!row || !equal(row.code_hash, await codeHash(env.OTP_SECRET, email, data.challenge, data.code))) fail('验证码无效或已过期');
  const consumed = await env.DB.prepare(`UPDATE login_codes SET used_at=? WHERE email=? AND challenge=? AND used_at IS NULL RETURNING email`)
    .bind(now, email, data.challenge).first();
  if (!consumed) fail('验证码已使用');
  const user = await env.DB.prepare(`INSERT INTO users(id,email,created_at) VALUES(?,?,?) ON CONFLICT(email) DO UPDATE SET email=excluded.email RETURNING id,email`)
    .bind(crypto.randomUUID(), email, now).first();
  const bytes = new Uint8Array(32); crypto.getRandomValues(bytes);
  const token = btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  const expiresAt = now + 90 * DAY;
  await env.DB.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').bind(await digest(token), user.id, expiresAt).run();
  return json({ token, expiresAt, user: { id: user.id, email: user.email } });
}
async function session(request, env) {
  const token = request.headers.get('Authorization')?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
  if (!token) fail('请先登录', 401);
  const hash = await digest(token);
  const user = await env.DB.prepare(`SELECT users.id,users.email FROM sessions JOIN users ON users.id=sessions.user_id
    WHERE sessions.token_hash=? AND sessions.expires_at>?`).bind(hash, Date.now()).first();
  if (!user) fail('登录已过期，请重新登录', 401);
  return { user, hash };
}
const change = row => row ? { kind: row.kind, id: row.item_id, rev: row.seq,
  data: row.deleted ? null : JSON.parse(row.payload), deleted: Boolean(row.deleted) } : null;
async function sync(env, user, data) {
  if (!Number.isSafeInteger(data.cursor) || data.cursor < 0 || !Array.isArray(data.operations) || data.operations.length > 20) fail('无效的同步请求');
  await rate(env, 'sync:' + user.id, 100, 60000, Date.now());
  const results = [];
  for (const op of data.operations) {
    if (!op || !['favorite', 'highlight'].includes(op.kind) || typeof op.id !== 'string' || !op.id || op.id.length > 4096
      || !/^[a-z0-9-]{16,100}$/i.test(op.opId || '') || !Number.isSafeInteger(op.baseRev) || op.baseRev < 0 || typeof op.deleted !== 'boolean') fail('无效的同步记录');
    const payload = op.deleted ? null : cleanItem(op.kind, op.data);
    if (!op.deleted && op.kind === 'favorite' && op.id !== String(payload.text || payload.word).trim().toLowerCase().replace(/\s+/g, ' ')) fail('收藏标识不匹配');
    if (!op.deleted && op.kind === 'highlight' && op.id !== payload.pageUrl + '\n' + payload.record.id) fail('高亮标识不匹配');
    const batch = await env.DB.batch([
      env.DB.prepare(`INSERT INTO sync_changes(user_id,kind,item_id,payload,deleted,operation_id,created_at)
        SELECT ?,?,?,?,?,?,? WHERE COALESCE((SELECT MAX(seq) FROM sync_changes WHERE user_id=? AND kind=? AND item_id=?),0)=?
        ON CONFLICT(user_id,operation_id) DO NOTHING RETURNING seq`)
        .bind(user.id, op.kind, op.id, payload ? JSON.stringify(payload) : null, op.deleted ? 1 : 0, op.opId, Date.now(), user.id, op.kind, op.id, op.baseRev),
      env.DB.prepare('SELECT * FROM sync_changes WHERE user_id=? AND kind=? AND item_id=? ORDER BY seq DESC LIMIT 1').bind(user.id, op.kind, op.id),
      env.DB.prepare('SELECT seq FROM sync_changes WHERE user_id=? AND operation_id=?').bind(user.id, op.opId)
    ]);
    results.push({ opId: op.opId, accepted: batch[2].results.length > 0, current: change(batch[1].results[0]) });
  }
  const { results: rows } = await env.DB.prepare('SELECT * FROM sync_changes WHERE user_id=? AND seq>? ORDER BY seq LIMIT 101').bind(user.id, data.cursor).all();
  const hasMore = rows.length > 100; if (hasMore) rows.pop();
  return json({ results, changes: rows.map(change), cursor: rows.at(-1)?.seq ?? data.cursor, hasMore });
}
async function route(request, env) {
  const path = new URL(request.url).pathname;
  if (path === '/health' && request.method === 'GET') return json({ ok: true, emailConfigured: Boolean(env.RESEND_API_KEY && env.MAIL_FROM && env.OTP_SECRET) });
  if (request.method !== 'POST') fail('接口不存在', 404);
  const data = await body(request);
  if (path === '/v1/auth/request-code') return requestCode(request, env, data);
  if (path === '/v1/auth/verify') return verifyCode(request, env, data);
  const auth = await session(request, env);
  if (path === '/v1/auth/logout') { await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(auth.hash).run(); return json({ ok: true }); }
  if (path === '/v1/sync') return sync(env, auth.user, data);
  fail('接口不存在', 404);
}
export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    const allowed = !origin || /^(chrome|edge)-extension:\/\/[a-p]{32}$/.test(origin);
    if (!allowed) return json({ error: '不允许的请求来源' }, 403);
    const cors = origin ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin',
      'Access-Control-Allow-Methods': 'POST, GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization' } : {};
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    try {
      const response = await route(request, env);
      for (const [name, value] of Object.entries(cors)) response.headers.set(name, value);
      return response;
    } catch (error) {
      return json({ error: error.status ? error.message : '服务暂时不可用，请稍后重试' }, error.status || 500, cors);
    }
  },
  async scheduled(_event, env) {
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM sessions WHERE expires_at<?').bind(now),
      env.DB.prepare('DELETE FROM login_codes WHERE expires_at<?').bind(now - DAY),
      env.DB.prepare('DELETE FROM rate_limits WHERE expires_at<?').bind(now)
    ]);
  }
};
