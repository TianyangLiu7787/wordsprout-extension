const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

test('Android starts without sidebar/context menus, reads saved vocabulary and opens selected text in the existing UI', async () => {
  const values = { workMode: 'translate', favorites: { develop: { text: 'develop', meaning: '发展' } } }, session = {};
  const messages = [], created = [], actionListeners = []; let listener;
  const storage = data => ({ async get(keys) { return Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map(key => [key, structuredClone(data[key])])); }, async set(patch) { Object.assign(data, structuredClone(patch)); }, async setAccessLevel() {} });
  const sandbox = { console, URL, TextEncoder, AbortController, AbortSignal, crypto, setTimeout, clearTimeout,
    navigator: { userAgent: 'Mozilla/5.0 Android EdgA' },
    chrome: { runtime: { getURL: file => 'chrome-extension://test/' + file,
      onMessage: { addListener(fn) { listener = fn; } }, onInstalled: { addListener() {} }, onStartup: { addListener() {} } },
      storage: { local: storage(values), session: storage(session), onChanged: { addListener() {} } },
      action: { onClicked: { addListener(fn) { actionListeners.push(fn); } } },
      tabs: { async query() { return []; }, async create(tab) { created.push(tab); }, async sendMessage(id, message) { messages.push(message); } }
    } };
  const context = vm.createContext(sandbox);
  sandbox.importScripts = name => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', name), 'utf8'), context);
  // Native Worker fetch requires the global receiver when supplied as a method.
  vm.runInContext(`globalThis.fetch = async function (url) {
    'use strict';
    if (this !== globalThis) throw new TypeError('Illegal invocation');
    if (!url.endsWith('/v1/auth/request-code')) throw new Error('Unexpected request');
    return { ok: false, status: 503, json: async () => ({ error: '邮箱登录尚未配置' }) };
  };`, context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../background.js'), 'utf8'), context);
  const send = (message, url = 'https://example.com/article') => new Promise(resolve => listener(message, { url, tab: { id: 7, windowId: 1, title: 'Article' } }, resolve));
  const state = await send({ type: 'GET_CONTENT_STATE' }); assert.equal(state.data.favorites.develop.meaning, '发展');
  assert.equal((await send({ type: 'OPEN_LOOKUP', text: 'develop' })).ok, true);
  assert.equal(session.pendingLookup.text, 'develop'); assert.equal(session.readingTabId, 7);
  assert.equal(created[0].url, 'chrome-extension://test/sidepanel.html');
  assert.equal((await send({ type: 'OPEN_FAVORITE', word: 'develop' })).ok, true);
  assert.equal(session.pendingFavorite.key, 'develop');
  assert.equal((await send({ type: 'SYNC_STATE' })).ok, false, 'a webpage cannot access account state');
  assert.equal((await send({ type: 'SYNC_STATE' }, 'chrome-extension://test/sidepanel.html')).ok, true);
  const mail = await send({ type: 'AUTH_CODE', email: 'test@example.com' }, 'chrome-extension://test/sidepanel.html');
  assert.equal(mail.ok, false);
  assert.equal(mail.error, '邮箱登录尚未配置');
  assert.equal(values.syncSession, undefined);
  assert.equal(actionListeners.length, 1);
});
