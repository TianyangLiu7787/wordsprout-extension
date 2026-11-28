const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

function worker(stored = {}, fetchImpl = async () => ({ ok: true, status: 200, async json() { return { responseStatus: 200, responseData: { translatedText: '测试译文' } }; } })) {
  const values = structuredClone(stored), messages = [], storageListeners = [];
  let listener, menu, onMenu, onInstalled;
  let requestCount = 0;
  const context = { URL, AbortController, TextEncoder, setTimeout, clearTimeout, console,
    importScripts(file) { context[{ 'matcher.js': 'WordSproutMatcher', 'gpt-learning.js': 'WordSproutGPT', 'ai-providers.js': 'WordSproutAI', 'sync-client.js': 'WordSproutSync', 'sync-config.js': 'WordSproutSyncConfig' }[file]] = require('../' + file); },
    fetch(...args) { requestCount++; return fetchImpl(...args); },
    chrome: {
      runtime: { getURL: file => 'chrome-extension://test/' + file, onInstalled: { addListener(cb) { onInstalled = cb; } }, onStartup: { addListener() {} }, onMessage: { addListener(cb) { listener = cb; } } },
      sidePanel: { async setPanelBehavior() {}, async open() { messages.push('opened'); } },
      contextMenus: { update(_id, properties, cb) { menu = properties; cb(); }, create() {}, onClicked: { addListener(cb) { onMenu = cb; } } },
      permissions: { async contains() { return true; } },
      tabs: { async query() { return [{ id: 1 }]; }, async sendMessage(_id, msg, options) { messages.push({ ...msg, frameId: options?.frameId }); } },
      storage: {
        local: { async get(keys) { return Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map(key => [key, structuredClone(values[key])])); }, async setAccessLevel() {}, async set(update) { Object.assign(values, structuredClone(update)); for (const cb of storageListeners) cb(Object.fromEntries(Object.entries(update).map(([key, newValue]) => [key, { newValue }])), 'local'); } },
        session: { async set() {} }, onChanged: { addListener(cb) { storageListeners.push(cb); } }
      }
    }
  };
  context.globalThis = context;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8'), context);
  return { values, messages, get menu() { return menu; }, get requestCount() { return requestCount; },
    ready: () => onInstalled(), clickMenu: (info = {}, tab = {}) => onMenu({ menuItemId: 'wordsprout-lookup-selection', selectionText: 'test', ...info }, { id: 1, windowId: 1, ...tab }),
    send: (message, url = 'chrome-extension://test/sidepanel.html', extra = {}) => new Promise(resolve => listener(message, { url, tab: { windowId: 1 }, ...extra }, resolve)) };
}
const favorites = { develop: { text: 'develop', meaning: '发展', note: '已有笔记', savedAt: 123, aiResult: { contextMeaning: '已有释义' } } };

test('selection appearance inherits existing colors once and remains independent after restart', async () => {
  const w = worker({ favorites, highlightColor: '#8ab4ff', highlightOpacity: 35 });
  let state = (await w.send({ type: 'GET_CONTENT_STATE' })).data;
  assert.equal(state.pageHighlightColor, '#8ab4ff');
  assert.equal(state.pageHighlightOpacity, 35);
  assert.equal(w.values.highlightColor, '#8ab4ff');
  assert.equal(w.values.highlightOpacity, 35);
  w.values.highlightColor = '#ff6600';
  w.values.pageHighlightColor = '#ffeeaa';
  w.values.pageHighlightOpacity = 60;
  const restarted = worker(w.values);
  state = (await restarted.send({ type: 'GET_CONTENT_STATE' })).data;
  assert.equal(state.highlightColor, '#ff6600');
  assert.equal(state.highlightOpacity, 35);
  assert.equal(state.pageHighlightColor, '#ffeeaa');
  assert.equal(state.pageHighlightOpacity, 60);
  assert.deepEqual(state.favorites, favorites);
});

test('page marks are scoped by URL and position, deduplicated, deletable, and isolated from favorites and APIs', async () => {
  const w = worker({ workMode: 'highlight', favorites });
  await w.ready();
  assert.equal(w.menu.title, '用词芽高亮选中文字');
  await w.clickMenu({ frameId: 2, selectionText: 'selected text' });
  assert.ok(w.messages.some(m => m.type === 'ADD_SELECTED_PAGE_HIGHLIGHT' && m.text === 'selected text' && m.frameId === 2));
  const anchor = { startPath: [0, 0], endPath: [0, 0], startOffset: 0, endOffset: 4, text: 'same', prefix: '', suffix: ' text' };
  const source = 'https://example.com/article?id=1';
  const add = a => w.send({ type: 'ADD_PAGE_HIGHLIGHT', anchor: a, pageUrl: source }, source);
  const first = await add(anchor);
  assert.equal(first.ok, true);
  assert.equal((await add(anchor)).data.id, first.data.id);
  const second = await add({ ...anchor, startPath: [1, 0], endPath: [1, 0] });
  assert.notEqual(second.data.id, first.data.id);
  let records = await w.send({ type: 'GET_PAGE_HIGHLIGHTS', pageUrl: source + '#anchor' }, source);
  assert.equal(records.data.length, 2);
  assert.equal((await w.send({ type: 'GET_PAGE_HIGHLIGHTS' }, 'https://example.com/article?id=2')).data.length, 0);
  assert.equal((await w.send({ type: 'GET_PAGE_HIGHLIGHTS', pageUrl: source }, 'https://other.example/')).ok, false);
  assert.equal((await add({ ...anchor, text: 'a'.repeat(201) })).ok, false);
  await w.send({ type: 'DELETE_PAGE_HIGHLIGHT', id: first.data.id }, source);
  records = await w.send({ type: 'GET_PAGE_HIGHLIGHTS' }, source);
  assert.equal(records.data.length, 1);
  assert.equal(records.data[0].id, second.data.id);
  const frame = { frameId: 2, documentId: 'frame-document-one' };
  const framed = await w.send({ type: 'ADD_PAGE_HIGHLIGHT', anchor }, source, frame);
  assert.equal(framed.ok, true);
  assert.equal((await w.send({ type: 'GET_PAGE_HIGHLIGHTS' }, source, frame)).data.length, 1);
  assert.equal((await w.send({ type: 'GET_PAGE_HIGHLIGHTS' }, source, { frameId: 3, documentId: 'another-frame' })).data.length, 0);
  assert.equal((await w.send({ type: 'GET_PAGE_HIGHLIGHTS' }, source)).data.length, 1);
  assert.deepEqual(w.values.favorites, favorites);
  assert.equal(w.requestCount, 0);
  for (const mode of ['translate', 'silent']) {
    await w.send({ type: 'SET_WORK_MODE', workMode: mode });
    assert.equal((await add(anchor)).code, 'WORK_MODE_BLOCKED');
    assert.equal((await w.send({ type: 'DELETE_PAGE_HIGHLIGHT', id: second.data.id }, source)).code, 'WORK_MODE_BLOCKED');
  }
});

test('highlight context menu waits for a cold worker to load the persisted mode', async () => {
  const w = worker({ workMode: 'highlight' });
  await w.clickMenu({ frameId: 3, selectionText: 'cold selection' });
  assert.ok(w.messages.some(m => m.type === 'ADD_SELECTED_PAGE_HIGHLIGHT' && m.text === 'cold selection' && m.frameId === 3));
  assert.equal(w.requestCount, 0);
});

test('both restricted modes reject every lookup, AI and new-favorite entry without network access or data loss', async () => {
  const w = worker({ favorites });
  await w.ready();
  for (const mode of ['highlight', 'silent']) {
    assert.equal((await w.send({ type: 'SET_WORK_MODE', workMode: mode })).ok, true);
    assert.equal(w.values.workMode, mode);
    for (const type of ['LOOKUP', 'LOCAL_WORD_DETAILS', 'WORD_DETAILS', 'EXAMPLE_SENTENCES', 'GENERATE_AI_RESULT', 'GENERATE_AI_LEARNING', 'TEST_AI_CONNECTION', 'TOGGLE_FAVORITE', 'ENRICH_FAVORITE', 'SAVE_AI_RESULT', 'CACHE_TRANSLATION']) {
      const r = await w.send({ type, text: 'test', word: 'develop', entry: { text: 'new' } });
      assert.equal(r.ok, false, type);
      assert.equal(r.code, 'WORK_MODE_BLOCKED', type);
    }
    assert.equal(w.requestCount, 0);
    assert.deepEqual(w.values.favorites, favorites);
    await w.clickMenu();
    assert.equal(w.messages.includes('opened'), false);
    assert.equal(w.menu.enabled, mode === 'highlight');
    assert.equal((await w.send({ type: 'GET_AI_AVAILABILITY' })).data.enabled, false);
    assert.ok(w.messages.some(m => m.patch?.workMode === mode));
  }
  assert.equal((await w.send({ type: 'SET_WORK_MODE', workMode: 'unknown' })).ok, false);
  assert.equal((await w.send({ type: 'SET_WORK_MODE', workMode: 'translate' }, 'https://example.com')).ok, false);
  assert.equal((await w.send({ type: 'SET_WORK_MODE', workMode: 'translate' })).ok, true);
  assert.equal(w.requestCount, 0); // Switching back never starts a lookup itself.
  assert.equal((await w.send({ type: 'LOOKUP', text: 'An explicit new request.' })).ok, true);
  assert.equal(w.requestCount, 1);
});

test('a fresh worker restores the persisted mode and preserves the shared favorite library', async () => {
  for (const mode of ['translate', 'highlight', 'silent']) {
    const w = worker({ workMode: mode, favorites });
    await w.ready();
    assert.equal(w.menu.visible, mode !== 'silent');
    const r = await w.send({ type: 'GET_CONTENT_STATE' });
    assert.equal(r.data.workMode, mode);
    assert.deepEqual(r.data.favorites, favorites);
    assert.equal(w.requestCount, 0);
  }
});

test('mode changes abort pending dictionary and AI requests and discard late responses', async () => {
  for (const type of ['LOOKUP', 'WORD_DETAILS', 'GENERATE_AI_RESULT', 'TEST_AI_CONNECTION']) {
    let begin, release, signal;
    const started = new Promise(resolve => { begin = resolve; });
    const w = worker({ favorites, aiSettings: { enabled: true, defaultProvider: 'siliconflow' }, aiCredentials: { siliconflow: 'test-key' } }, async (_url, options) => {
      signal = options.signal;
      begin();
      return new Promise(resolve => { release = () => resolve({ ok: true, status: 200, async json() { return type === 'LOOKUP'
        ? { responseStatus: 200, responseData: { translatedText: '过期结果' } }
        : { choices: [{ message: { content: JSON.stringify({ contextMeaning: '过期 AI 结果' }) } }] }; } }); });
    });
    await w.ready();
    const pending = w.send({ type, text: 'An uncached sentence.', word: 'develop', providerId: 'siliconflow' });
    await started;
    await w.send({ type: 'SET_WORK_MODE', workMode: 'silent' });
    assert.equal(signal.aborted, true, type);
    // Even if an upstream implementation ignores abort, its response is stale.
    release();
    assert.equal((await pending).ok, false, type);
    assert.deepEqual(w.values.favorites, favorites);
    assert.equal(w.values.lookupCache, undefined);
  }
});
