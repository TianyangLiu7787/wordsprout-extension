"use strict";

importScripts("matcher.js");
importScripts("gpt-learning.js");
importScripts("ai-providers.js");
importScripts("sync-config.js");
importScripts("sync-client.js");
const matcher = globalThis.WordSproutMatcher;
const IS_ANDROID = /Android/i.test(globalThis.navigator?.userAgent || "");
const HAS_SIDEBAR = !IS_ANDROID && Boolean(chrome.sidePanel?.open);
function configureSidebar() {
  if (!HAS_SIDEBAR) return;
  try { chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true })?.catch(console.error); }
  catch (error) { console.error(error); }
}
const gpt = globalThis.WordSproutGPT;
const ai = globalThis.WordSproutAI;
const aiRequests = new Map();
const AI_SETTINGS_ACTIONS = new Set(["SET_WORK_MODE", "GET_AI_SETTINGS", "SAVE_AI_SETTINGS", "CLEAR_AI_KEY", "TEST_AI_CONNECTION", "GENERATE_AI_LEARNING"]);
const CONTENT_STATE_KEYS = ["autoPopupEnabled", "workMode", "favorites", "pausedSites", "disabledSelectionPages", "autoTranslateChinese", "fontSize", "uiTheme", "highlightColor", "highlightOpacity", "pageHighlightColor", "pageHighlightOpacity"];
// Snapshot the previously shared appearance once; subsequent edits are independent.
const pageAppearanceReady = chrome.storage.local.get(["highlightColor", "highlightOpacity", "pageHighlightColor", "pageHighlightOpacity"]).then(async stored => {
  const legacy = matcher.highlightAppearance(stored.highlightColor, stored.highlightOpacity);
  const patch = {};
  if (stored.pageHighlightColor === undefined) patch.pageHighlightColor = legacy.color;
  if (stored.pageHighlightOpacity === undefined) patch.pageHighlightOpacity = legacy.opacity;
  if (Object.keys(patch).length) await chrome.storage.local.set(patch);
});
const TRANSLATE_ACTIONS = new Set(["LOOKUP", "LOCAL_WORD_DETAILS", "WORD_DETAILS", "EXAMPLE_SENTENCES", "CACHE_TRANSLATION", "GENERATE_AI_RESULT", "GENERATE_AI_LEARNING", "TEST_AI_CONNECTION", "TOGGLE_FAVORITE", "ENRICH_FAVORITE", "SAVE_AI_RESULT"]);
let workMode = "silent"; // Fail closed until persisted state has loaded.
let workModeLoaded = false;
let modeEpoch = 0;
const activeModeRequests = new Set();
const workModeReady = chrome.storage.local.get("workMode").then(({ workMode: stored }) => {
  workMode = matcher.normalizeWorkMode(stored);
  workModeLoaded = true;
});

function modeError() {
  return Object.assign(new Error("当前为" + (workMode === "silent" ? "静默模式" : "仅高亮模式") + "，请切换到翻译模式后使用"), { code: "WORK_MODE_BLOCKED" });
}

function applyWorkMode(value) {
  const next = matcher.normalizeWorkMode(value);
  if (next === workMode) return;
  workMode = next;
  modeEpoch++;
  for (const controller of activeModeRequests) controller.abort();
  translationRequests.clear(); dictionaryRequests.clear(); exampleRequests.clear(); aiRequests.clear();
  ensureSelectionMenu().catch(console.error);
}

async function requireTranslationMode() {
  await workModeReady;
  const stored = await chrome.storage.local.get("workMode");
  applyWorkMode(stored.workMode);
  if (workMode !== "translate") throw modeError();
}

async function setWorkMode(value) {
  if (!["translate", "highlight", "silent"].includes(value)) throw new Error("无效的工作模式");
  await workModeReady;
  await chrome.storage.local.set({ workMode: value });
  applyWorkMode(value);
  return value;
}

// All external translation/AI calls pass this gate, including requests already
// in flight. A later mode change aborts them and invalidates their responses.
async function modeFetch(url, options = {}) {
  await requireTranslationMode();
  const epoch = modeEpoch;
  const controller = new AbortController();
  const abort = () => controller.abort();
  const cleanup = () => { activeModeRequests.delete(controller); options.signal?.removeEventListener("abort", abort); };
  if (options.signal?.aborted) controller.abort();
  options.signal?.addEventListener("abort", abort, { once: true });
  activeModeRequests.add(controller);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    if (epoch !== modeEpoch || workMode !== "translate") throw modeError();
    return { ok: response.ok, status: response.status, async json() {
      try {
        const data = await response.json();
        if (epoch !== modeEpoch || workMode !== "translate") throw modeError();
        return data;
      } finally { cleanup(); }
    } };
  } catch (error) { cleanup(); throw error; }
}
const CACHE_LIMIT = 200;
const SELECTION_MENU_ID = "wordsprout-lookup-selection";
let mutationQueue = Promise.resolve();
let cacheQueue = Promise.resolve();
let syncEngine;
const translationRequests = new Map();
const dictionaryRequests = new Map();
const localDictionary = new Map();
const exampleRequests = new Map();
const exampleCache = new Map();
let translationCooldownUntil = 0;
let menuInitialization;

// Local storage contains persistent API credentials. Content scripts receive only
// a whitelist of reading settings through messages from this trusted worker.
const storageAccessReady = chrome.storage.local.setAccessLevel
  ? chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" }).then(() => true).catch((error) => { console.error(error); return false; })
  : Promise.resolve(false);
chrome.storage.onChanged?.addListener((changes, area) => {
  if (area === "local" && changes.pageHighlights) {
    chrome.tabs?.query?.({})?.then(tabs => {
      for (const tab of tabs) if (tab.id != null) chrome.tabs.sendMessage(tab.id, { type: "PAGE_HIGHLIGHTS_CHANGED" }).catch(() => {});
    })?.catch(() => {});
  }
  if (area === "local" && changes.workMode) applyWorkMode(changes.workMode.newValue);
  if (area !== "local" || !CONTENT_STATE_KEYS.some((key) => changes[key])) return;
  const patch = Object.fromEntries(CONTENT_STATE_KEYS.filter((key) => changes[key]).map((key) => [key, changes[key].newValue]));
  if (changes.syncOwner?.oldValue && changes.syncOwner.oldValue !== changes.syncOwner.newValue) patch.resetReadingUI = true;
  chrome.tabs?.query?.({})?.then((tabs) => {
    for (const tab of tabs) if (tab.id != null) chrome.tabs.sendMessage(tab.id, { type: "CONTENT_STATE_PATCH", patch }).catch(() => {});
  })?.catch(() => {});
});

chrome.runtime.onInstalled.addListener(() => {
  configureSidebar();
  return ensureSelectionMenu().catch(console.error);
});
chrome.runtime.onStartup.addListener(() => ensureSelectionMenu().catch(console.error));

// Also set this after a service worker restart, so an updated extension keeps its toolbar behavior.
configureSidebar();
ensureSelectionMenu().catch(console.error);

async function ensureSelectionMenu() {
  if (IS_ANDROID || !chrome.contextMenus?.update || !chrome.contextMenus?.create) return;
  await workModeReady;
  if (menuInitialization) return menuInitialization;
  const properties = {
    title: workMode === "highlight" ? "用词芽高亮选中文字" : "用词芽翻译选中内容",
    contexts: ["selection"],
    enabled: workMode !== "silent",
    visible: workMode !== "silent",
    documentUrlPatterns: workMode === "highlight" ? ["http://*/*", "https://*/*"] : ["<all_urls>"]
  };
  // Update in place so a worker restart never removes the menu. Callback APIs
  // also work in Edge versions where these methods do not return promises.
  menuInitialization = new Promise((resolve, reject) => {
    chrome.contextMenus.update(SELECTION_MENU_ID, properties, () => {
      if (!chrome.runtime.lastError) return resolve();
      chrome.contextMenus.create({ id: SELECTION_MENU_ID, ...properties }, () => {
        const error = chrome.runtime.lastError;
        if (error) reject(new Error(error.message));
        else resolve();
      });
    });
  }).finally(() => { menuInitialization = null; });
  return menuInitialization;
}

chrome.contextMenus?.onClicked?.addListener(handleSelectionMenu);
chrome.action?.onClicked?.addListener(tab => {
  if (!HAS_SIDEBAR) openReadingUI(tab).catch(console.error);
});

async function openReadingUI(tab, pendingKey, pendingValue) {
  const session = chrome.storage.session || chrome.storage.local;
  const patch = tab?.id != null ? { readingTabId: tab.id } : {};
  if (pendingKey) patch[pendingKey] = pendingValue;
  const saving = session.set(patch);
  if (HAS_SIDEBAR && tab?.windowId != null) {
    await Promise.all([saving, chrome.sidePanel.open({ windowId: tab.windowId })]);
    return;
  }
  await saving;
  const url = chrome.runtime.getURL("sidepanel.html");
  const tabs = await chrome.tabs.query({});
  const existing = tabs.find(item => item.url === url);
  if (existing) await chrome.tabs.update(existing.id, { active: true });
  else await chrome.tabs.create({ url });
}
function handleSelectionMenu(info, tab) {
  // A context-menu click can wake an idle worker before its storage read ends.
  if (!workModeLoaded) return workModeReady.then(() => handleSelectionMenu(info, tab));
  if (workMode === "highlight" && info.menuItemId === SELECTION_MENU_ID && tab?.id != null) {
    return requireHighlightMode().then(() => chrome.tabs.sendMessage(tab.id,
      { type: "ADD_SELECTED_PAGE_HIGHLIGHT", text: String(info.selectionText || "") }, { frameId: info.frameId ?? 0 }))
      .catch(() => chrome.tabs.sendMessage(tab.id, { type: "PAGE_HIGHLIGHT_NOTICE", text: "无法添加高亮，请刷新网页后重新选取" }, { frameId: info.frameId ?? 0 }).catch(() => {}));
  }
  if (workMode !== "translate") return;
  if (info.menuItemId !== SELECTION_MENU_ID || !tab?.windowId) return;
  const selectedText = String(info.selectionText || "").trim();
  const pendingLookup = {
    text: selectedText.slice(0, 500),
    tooLong: selectedText.length > 500,
    sourcePage: matcher.normalizeSourcePage({ url: info.pageUrl || tab.url || info.frameUrl, title: tab.title }),
    id: `${Date.now()}-${Math.random()}`,
    windowId: tab.windowId
  };
  // Both calls start in the menu-click gesture. The sidebar listens for the
  // session update even when it opens before the write finishes.
  const opening = chrome.sidePanel.open({ windowId: tab.windowId });
  const saving = chrome.storage.session.set({ pendingLookup });
  Promise.allSettled([saving, opening]).then((results) => {
    for (const result of results) if (result.status === "rejected") console.error(result.reason);
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type?.startsWith("SYNC_") || message?.type?.startsWith("AUTH_")) {
    if (sender.url !== chrome.runtime.getURL("sidepanel.html")) {
      sendResponse({ ok: false, error: "请在词芽设置中使用此功能" }); return false;
    }
    const syncActions = {
      SYNC_STATE: () => syncEngine.state(), SYNC_NOW: () => syncEngine.sync(),
      SYNC_AUTO: () => syncEngine.setAuto(message.enabled),
      SYNC_CONFLICTS: async () => { const { syncState } = await chrome.storage.local.get("syncState"); return syncState?.conflicts || []; },
      AUTH_CODE: () => syncEngine.requestCode(String(message.email || "")),
      AUTH_VERIFY: () => syncEngine.login(String(message.email || ""), String(message.code || "")),
      AUTH_LOGOUT: () => syncEngine.logout()
    };
    if (!Object.hasOwn(syncActions, message.type)) return false;
    Promise.resolve().then(syncActions[message.type]).then(data => sendResponse({ ok: true, data }))
      .catch(error => sendResponse({ ok: false, error: error.message || "同步失败" }));
    return true;
  }
  if (AI_SETTINGS_ACTIONS.has(message?.type) && sender.url !== chrome.runtime.getURL("sidepanel.html")) {
    sendResponse({ ok: false, error: "请在词芽设置中使用此功能" });
    return false;
  }
  if (message?.type === "OPEN_LOOKUP") {
    const text = matcher.normalizeQuery(message.text);
    if (!text || (!/^https?:\/\//.test(sender.url || "") && sender.url !== chrome.runtime.getURL("pdf-reader.html"))) {
      sendResponse({ ok: false, error: "请选择普通网页中的文字" }); return false;
    }
    requireTranslationMode().then(() => openReadingUI(sender.tab, "pendingLookup", {
      text, id: `${Date.now()}-${Math.random()}`, windowId: sender.tab?.windowId,
      sourcePage: matcher.normalizeSourcePage({ url: sender.url, title: sender.tab?.title })
    })).then(() => sendResponse({ ok: true, data: true }))
      .catch(error => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message?.type === "OPEN_FAVORITE" && !HAS_SIDEBAR) {
    openReadingUI(sender.tab, "pendingFavorite", { key: matcher.keyFor(message.word),
      id: `${Date.now()}-${Math.random()}`, windowId: sender.tab?.windowId })
      .then(() => sendResponse({ ok: true, data: true })).catch(error => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message?.type === "OPEN_PANEL" && !HAS_SIDEBAR) {
    openReadingUI(sender.tab).then(() => sendResponse({ ok: true, data: true }))
      .catch(error => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (message?.type === "OPEN_FAVORITE") {
    const key = matcher.keyFor(message.word);
    if (!sender.tab?.windowId || !key) {
      sendResponse({ ok: false, error: "无法定位这条收藏" });
      return false;
    }
    const pendingFavorite = {
      key, id: `${Date.now()}-${Math.random()}`, windowId: sender.tab.windowId
    };
    // Open while the click's user gesture is still active, then notify the panel.
    let opening;
    let saving;
    try {
      opening = chrome.sidePanel.open({ windowId: sender.tab.windowId });
      saving = chrome.storage.session.set({ pendingFavorite });
    } catch (error) {
      sendResponse({ ok: false, error: panelError(error) });
      return false;
    }
    Promise.all([opening, saving])
      .then(() => sendResponse({ ok: true, data: true }))
      .catch((error) => sendResponse({ ok: false, error: panelError(error) }));
    return true;
  }
  if (message?.type === "OPEN_PANEL") {
    // Keep the side-panel call in the click message handler's user gesture.
    if (!sender.tab?.windowId) {
      sendResponse({ ok: false, error: "无法确定当前窗口" });
      return false;
    }
    try {
      chrome.sidePanel.open({ windowId: sender.tab.windowId })
        .then(() => sendResponse({ ok: true, data: true }))
        .catch((error) => sendResponse({ ok: false, error: panelError(error) }));
    } catch (error) {
      sendResponse({ ok: false, error: panelError(error) });
    }
    return true;
  }
  const actions = {
    GET_PAGE_HIGHLIGHTS: () => getPageHighlights(message, sender),
    ADD_PAGE_HIGHLIGHT: () => enqueueMutation(() => addPageHighlight(message, sender)),
    DELETE_PAGE_HIGHLIGHT: () => enqueueMutation(() => deletePageHighlight(message, sender)),
    SET_WORK_MODE: () => enqueueMutation(() => setWorkMode(message.workMode)),
    GET_CONTENT_STATE: async () => { await pageAppearanceReady; return chrome.storage.local.get(CONTENT_STATE_KEYS); },
    GET_AI_AVAILABILITY: () => getAIAvailability(),
    GET_AI_SETTINGS: () => getAISettings(),
    SAVE_AI_SETTINGS: () => enqueueMutation(() => saveAISettings(message)),
    CLEAR_AI_KEY: () => enqueueMutation(() => clearAIKey(message.providerId)),
    TEST_AI_CONNECTION: () => testAIConnection(message.providerId),
    GENERATE_AI_RESULT: () => generateAIResult(message),
    SAVE_AI_RESULT: () => enqueueMutation(() => saveAIResult(message)),
    GENERATE_AI_LEARNING: () => generateAILearning(message.word, message.refresh === true),
    LOOKUP: () => lookup(message.text ?? message.word),
    CACHE_TRANSLATION: () => cacheTranslation(message.text, message.meaning),
    LOCAL_WORD_DETAILS: () => localWordDetails(message.word),
    WORD_DETAILS: () => wordDetails(message.word),
    EXAMPLE_SENTENCES: () => exampleSentences(message.word),
    TOGGLE_FAVORITE: () => enqueueMutation(() => toggleFavorite(message.entry, sender)),
    ENRICH_FAVORITE: () => enqueueMutation(() => enrichFavorite(message.entry)),
    DELETE_FAVORITES: () => enqueueMutation(() => deleteFavorites(message.words)),
    UPDATE_MEANING: () => enqueueMutation(() => updateMeaning(message.word, message.meaning)),
    UPDATE_NOTE: () => enqueueMutation(() => updateNote(message.word, message.note)),
    UPDATE_FAVORITE_HIGHLIGHT: () => enqueueMutation(() => updateFavoriteHighlight(message.word, message.enabled)),
    DISABLE_PAGE_SELECTION: () => enqueueMutation(() => disablePageSelection(sender)),
    PAUSE_SITE: () => enqueueMutation(() => pauseSite(sender)),
    RESUME_SITE: () => enqueueMutation(() => resumeSite(message.hostname))
  };
  const action = Object.hasOwn(actions, message?.type) ? actions[message.type] : null;
  if (!action) return false;
  Promise.resolve()
    .then(async () => {
      if (!TRANSLATE_ACTIONS.has(message.type)) return action();
      await requireTranslationMode();
      const epoch = modeEpoch;
      const data = await action();
      if (epoch !== modeEpoch || workMode !== "translate") throw modeError();
      return data;
    })
    .then((data) => sendResponse({ ok: true, data }))
    .catch((error) => sendResponse({ ok: false, error: error.message || "操作失败", code: error.code || "" }));
  return true;
});

async function requireHighlightMode() {
  await workModeReady;
  const stored = await chrome.storage.local.get("workMode");
  applyWorkMode(stored.workMode);
  if (workMode !== "highlight") throw Object.assign(new Error("请切换到仅高亮模式后标记选区"), { code: "WORK_MODE_BLOCKED" });
}

function highlightPageKey(message, sender) {
  const key = matcher.pageKeyFor(message.pageUrl || sender.url);
  const source = matcher.pageKeyFor(sender.url);
  if (!key || !source || new URL(key).origin !== new URL(source).origin) throw new Error("无法确定标记所属网页");
  return key;
}

function highlightScope(sender) {
  if (!sender.frameId) return "top";
  // Identical iframe URLs must never replay a mark in another frame/page.
  // If a frame is reloaded, its old record is skipped rather than guessed.
  if (!sender.documentId) throw new Error("无法准确定位此内嵌网页，请在独立标签页中打开后标记");
  return "document:" + sender.documentId;
}

async function getPageHighlights(message, sender) {
  await requireHighlightMode();
  const key = highlightPageKey(message, sender);
  const { pageHighlights = {} } = await chrome.storage.local.get("pageHighlights");
  const scope = highlightScope(sender);
  return Object.hasOwn(pageHighlights, key) && Array.isArray(pageHighlights[key]) ? pageHighlights[key].filter(item => item.scope === scope) : [];
}

function cleanAnchor(value) {
  const validPath = p => Array.isArray(p) && p.length > 0 && p.length <= 64 && p.every(i => Number.isInteger(i) && i >= 0 && i <= 1000000);
  const validOffset = n => Number.isInteger(n) && n >= 0 && n <= 10000000;
  if (!value || !validPath(value.startPath) || !validPath(value.endPath) || !validOffset(value.startOffset) || !validOffset(value.endOffset)
    || typeof value.text !== "string" || !value.text.trim() || value.text.length > 200
    || typeof value.prefix !== "string" || value.prefix.length > 64 || typeof value.suffix !== "string" || value.suffix.length > 64) throw new Error("无效的选区，请选择 1–200 个字符");
  return { startPath: [...value.startPath], endPath: [...value.endPath], startOffset: value.startOffset, endOffset: value.endOffset, text: value.text, prefix: value.prefix, suffix: value.suffix };
}

async function addPageHighlight(message, sender) {
  await requireHighlightMode();
  const key = highlightPageKey(message, sender), anchor = cleanAnchor(message.anchor), scope = highlightScope(sender);
  const { pageHighlights = {} } = await chrome.storage.local.get("pageHighlights");
  const list = Object.hasOwn(pageHighlights, key) && Array.isArray(pageHighlights[key]) ? pageHighlights[key] : [];
  const existing = list.find(item => item.scope === scope && JSON.stringify(item.anchor) === JSON.stringify(anchor));
  if (existing) return existing;
  if (list.length >= 200) throw new Error("当前网页已保存 200 处标记，请先删除部分标记");
  const record = { id: Date.now().toString(36) + "-" + Math.random().toString(36).slice(2), scope, anchor, createdAt: Date.now() };
  pageHighlights[key] = [...list, record];
  await requireHighlightMode();
  await chrome.storage.local.set({ pageHighlights });
  return record;
}

async function deletePageHighlight(message, sender) {
  await requireHighlightMode();
  const key = highlightPageKey(message, sender);
  const scope = highlightScope(sender);
  if (typeof message.id !== "string" || !/^[a-z0-9-]{1,80}$/i.test(message.id)) throw new Error("无效的高亮记录");
  const { pageHighlights = {} } = await chrome.storage.local.get("pageHighlights");
  const list = Object.hasOwn(pageHighlights, key) && Array.isArray(pageHighlights[key]) ? pageHighlights[key] : [];
  const remaining = list.filter(item => item.id !== message.id || item.scope !== scope);
  if (remaining.length) pageHighlights[key] = remaining;
  else delete pageHighlights[key];
  await requireHighlightMode();
  await chrome.storage.local.set({ pageHighlights });
  return true;
}

function panelError(error) {
  return /user gesture/i.test(error?.message || "")
    ? "请点击 Edge 工具栏上的词芽图标打开收藏夹"
    : error?.message || "无法打开侧边栏";
}

function enqueueMutation(task, skipSync = false) {
  const result = mutationQueue.then(async () => {
    const value = await task();
    if (!skipSync && syncEngine) await syncEngine.captureLocked();
    return value;
  });
  mutationQueue = result.catch(() => {});
  if (!skipSync) result.then(() => syncEngine?.changed()).catch(() => {});
  return result;
}

async function toggleFavorite(rawEntry, sender = {}) {
  await requireTranslationMode();
  const text = matcher.normalizeQuery(rawEntry?.text ?? rawEntry?.word);
  if (!text) throw new Error("请选择或输入不超过 500 字的英文或中文内容");
  const key = matcher.keyFor(text);
  const { favorites = {} } = await chrome.storage.local.get("favorites");
  if (Object.hasOwn(favorites, key)) {
    delete favorites[key];
    await chrome.storage.local.set({ favorites });
    return { saved: false };
  }
  const entry = {
    word: text,
    text,
    meaning: cleanText(rawEntry.meaning, 1500),
    phonetic: cleanText(rawEntry.phonetic, 80),
    definition: cleanText(rawEntry.definition, 300),
    localSenses: cleanLocalSenses(rawEntry.localSenses),
    localHeadword: matcher.normalizeWord(rawEntry.localHeadword),
    dictionarySenses: cleanDictionarySenses(rawEntry.dictionarySenses),
    audio: cleanAudio(rawEntry.audio),
    note: cleanText(rawEntry.note, 3000),
    highlightEnabled: true,
    direction: matcher.directionFor(text),
    examples: cleanExamples(rawEntry.examples),
    ...(rawEntry.aiResult ? { aiResult: normalizeAIResult(rawEntry.aiResult) } : {}),
    sourcePage: matcher.normalizeSourcePage(rawEntry.sourcePage)
      || matcher.normalizeSourcePage({ url: sender.url, title: sender.tab?.title }),
    savedAt: Date.now()
  };
  Object.defineProperty(favorites, key, { value: entry, enumerable: true, configurable: true, writable: true });
  await chrome.storage.local.set({ favorites });
  return { saved: true, entry };
}

async function deleteFavorites(words) {
  if (!Array.isArray(words)) throw new Error("无效的删除列表");
  const { favorites = {} } = await chrome.storage.local.get("favorites");
  for (const value of words) {
    if (typeof value === "string") delete favorites[matcher.keyFor(value)];
  }
  await chrome.storage.local.set({ favorites });
  return true;
}

async function enrichFavorite(rawEntry) {
  await requireTranslationMode();
  const text = matcher.normalizeQuery(rawEntry?.text ?? rawEntry?.word);
  if (!text) return null;
  const key = matcher.keyFor(text);
  const { favorites = {} } = await chrome.storage.local.get("favorites");
  if (!Object.hasOwn(favorites, key)) return null;
  const current = favorites[key];
  const updated = { ...current };
  if (!updated.meaning && rawEntry.meaning) updated.meaning = cleanText(rawEntry.meaning, 1500);
  if (!updated.phonetic && rawEntry.phonetic) updated.phonetic = cleanText(rawEntry.phonetic, 80);
  if (!updated.definition && rawEntry.definition) updated.definition = cleanText(rawEntry.definition, 300);
  if (!updated.localSenses?.length && rawEntry.localSenses?.length) updated.localSenses = cleanLocalSenses(rawEntry.localSenses);
  if (!updated.localHeadword && rawEntry.localHeadword) updated.localHeadword = matcher.normalizeWord(rawEntry.localHeadword);
  if (!updated.dictionarySenses?.length && rawEntry.dictionarySenses?.length) updated.dictionarySenses = cleanDictionarySenses(rawEntry.dictionarySenses);
  if (!updated.audio?.length && rawEntry.audio?.length) updated.audio = cleanAudio(rawEntry.audio);
  if (rawEntry.examples?.length) updated.examples = cleanExamples([...(updated.examples || []), ...rawEntry.examples]);
  if (JSON.stringify(updated) !== JSON.stringify(current)) {
    favorites[key] = updated;
    await chrome.storage.local.set({ favorites });
  }
  return updated;
}

async function updateMeaning(word, meaning) {
  const key = matcher.keyFor(word);
  const value = cleanText(meaning, 1500);
  if (!value) throw new Error("请输入译文");
  const { favorites = {} } = await chrome.storage.local.get("favorites");
  if (!Object.hasOwn(favorites, key)) throw new Error("单词未收藏");
  favorites[key] = { ...favorites[key], meaning: value };
  await chrome.storage.local.set({ favorites });
  return favorites[key];
}

async function updateNote(word, note) {
  const key = matcher.keyFor(word);
  const value = cleanText(note, 3000);
  const { favorites = {} } = await chrome.storage.local.get("favorites");
  if (!Object.hasOwn(favorites, key)) throw new Error("内容未收藏");
  favorites[key] = { ...favorites[key], note: value };
  await chrome.storage.local.set({ favorites });
  return favorites[key];
}

async function updateFavoriteHighlight(word, enabled) {
  if (typeof enabled !== "boolean") throw new Error("无效的高亮设置");
  const key = matcher.keyFor(word);
  const { favorites = {} } = await chrome.storage.local.get("favorites");
  if (!Object.hasOwn(favorites, key)) throw new Error("内容未收藏");
  favorites[key] = { ...favorites[key], highlightEnabled: enabled };
  await chrome.storage.local.set({ favorites });
  return favorites[key];
}

async function getAISettings() {
  const { aiSettings, aiCredentials = {}, aiModel } = await chrome.storage.local.get(["aiSettings", "aiCredentials", "aiModel"]);
  const settings = aiSettings || { enabled: false, defaultProvider: "siliconflow", providers: {}, fallback: null };
  return { enabled: Boolean(settings.enabled), defaultProvider: settings.defaultProvider || "siliconflow",
    providers: settings.providers || {}, fallback: settings.fallback || null,
    hasKeys: Object.fromEntries(Object.keys(ai.PRESETS).map((id) => [id, Boolean(aiCredentials[id])])),
    legacyOpenAIModel: aiModel || "" };
}

async function saveAISettings(message) {
  if (!(await storageAccessReady)) throw new Error("当前浏览器无法限制网页脚本读取本地密钥，已停止保存 API Key");
  const id = message.providerId;
  if (!Object.hasOwn(ai.PRESETS, id)) throw new Error("请选择 AI 服务商");
  const { aiSettings = {}, aiCredentials = {} } = await chrome.storage.local.get(["aiSettings", "aiCredentials"]);
  const providers = { ...(aiSettings.providers || {}) };
  const preset = ai.PRESETS[id];
  const model = ai.modelId(message.model || providers[id]?.model || preset.model);
  const baseUrl = ai.baseUrl(message.baseUrl || preset.baseUrl);
  // Provider-specific endpoints may be changed, but only to an HTTPS origin
  // explicitly granted by the user through the settings page.
  const origin = new URL(baseUrl).origin + "/*";
  if (!(await chrome.permissions.contains({ origins: [origin] }))) throw new Error("请先允许访问此 API 域名");
  providers[id] = { model, baseUrl };
  const next = { enabled: message.enabled === true, defaultProvider: message.defaultProvider || id,
    providers, fallback: null };
  if (!Object.hasOwn(ai.PRESETS, next.defaultProvider)) throw new Error("默认服务商无效");
  if (message.fallback?.providerId) {
    if (!Object.hasOwn(ai.PRESETS, message.fallback.providerId)) throw new Error("备用服务商无效");
    next.fallback = { providerId: message.fallback.providerId, model: ai.modelId(message.fallback.model) };
  }
  const apiKey = typeof message.apiKey === "string" ? message.apiKey.trim() : "";
  if (apiKey) {
    if (apiKey.length > 1000 || /[\r\n]/.test(apiKey)) throw new Error("API Key 格式无效");
    aiCredentials[id] = apiKey;
  }
  if (next.enabled && !aiCredentials[next.defaultProvider]) throw new Error("请先保存默认服务商的 API Key");
  if (next.fallback && !aiCredentials[next.fallback.providerId]) throw new Error("请先保存备用服务商的 API Key");
  await chrome.storage.local.set({ aiSettings: next, aiCredentials });
  return getAISettings();
}

async function clearAIKey(id) {
  if (!Object.hasOwn(ai.PRESETS, id)) throw new Error("服务商无效");
  const { aiCredentials = {} } = await chrome.storage.local.get("aiCredentials");
  delete aiCredentials[id];
  await chrome.storage.local.set({ aiCredentials });
  return getAISettings();
}

async function getAIAvailability() {
  await workModeReady;
  const { aiSettings = {}, aiCredentials = {} } = await chrome.storage.local.get(["aiSettings", "aiCredentials"]);
  const id = aiSettings.defaultProvider || "siliconflow";
  return { enabled: Boolean(workMode === "translate" && aiSettings.enabled && aiCredentials[id]), fallback: workMode === "translate" && Boolean(aiSettings.fallback) };
}

async function configuredAI(useFallback = false, override = null, requireEnabled = true) {
  const { aiSettings = {}, aiCredentials = {} } = await chrome.storage.local.get(["aiSettings", "aiCredentials"]);
  if (requireEnabled && !aiSettings.enabled) throw new Error("请先在设置中启用 AI 服务");
  const selected = override || (useFallback ? aiSettings.fallback : null);
  const id = selected?.providerId || aiSettings.defaultProvider || "siliconflow";
  if (!Object.hasOwn(ai.PRESETS, id)) throw new Error("AI 服务商设置无效");
  const saved = aiSettings.providers?.[id] || {};
  const config = { providerId: id, baseUrl: saved.baseUrl || ai.PRESETS[id].baseUrl,
    model: selected?.model || saved.model || ai.PRESETS[id].model };
  if (!aiCredentials[id]) throw new Error("请先保存该服务商的 API Key");
  const origin = new URL(ai.baseUrl(config.baseUrl)).origin + "/*";
  if (!(await chrome.permissions.contains({ origins: [origin] }))) throw new Error("尚未允许访问该 API 域名，请在设置中授权");
  return { config, apiKey: aiCredentials[id] };
}

async function testAIConnection(id) {
  const { config, apiKey } = await configuredAI(false, { providerId: id }, false);
  return ai.testConnection({ config, apiKey, fetchImpl: modeFetch });
}

async function generateAIResult(message) {
  const { config, apiKey } = await configuredAI(message.useFallback === true, message.override || null);
  return ai.generate({ config, apiKey, text: message.text, sentence: message.sentence, meaning: message.meaning, fetchImpl: modeFetch });
}

async function saveAIResult(message) {
  await requireTranslationMode();
  const key = matcher.keyFor(message.word);
  const { favorites = {} } = await chrome.storage.local.get("favorites");
  const current = Object.hasOwn(favorites, key) ? favorites[key] : null;
  if (!current || !Number.isFinite(message.savedAt) || current.savedAt !== message.savedAt) {
    throw new Error("收藏已删除或更换，AI 结果没有写入");
  }
  const aiResult = normalizeAIResult(message.aiResult);
  favorites[key] = { ...current, aiResult };
  await chrome.storage.local.set({ favorites });
  return aiResult;
}

function normalizeAIResult(value) {
  const clean = ai.cleanResult(value);
  if (!Object.hasOwn(ai.PRESETS, value?.providerId)) throw new Error("AI 结果的服务商无效");
  return { ...clean, sourceSentence: cleanText(value.sourceSentence, 500),
    providerId: value.providerId, providerLabel: ai.PRESETS[value.providerId].label,
    modelId: ai.modelId(value.modelId), generatedAt: Number.isFinite(value.generatedAt) ? value.generatedAt : Date.now(), version: 1 };
}

async function generateAILearning(word, refresh) {
  const key = matcher.keyFor(word);
  const { favorites = {} } = await chrome.storage.local.get("favorites");
  if (!Object.hasOwn(favorites, key)) throw new Error("请先收藏内容，再生成学习资料");
  const entry = favorites[key];
  const text = entry.text || entry.word || key;
  if (!/^[a-zA-Z][a-zA-Z'’ -]*$/.test(text) || text.length > 150) throw new Error("GPT 学习资料目前支持英文单词和短语");
  if (entry.aiLearning && !refresh) return entry.aiLearning;
  if (aiRequests.has(key)) return aiRequests.get(key);
  if (aiRequests.size) throw new Error("已有 GPT 生成任务，请等待完成后再试");
  const task = (async () => {
    const { config, apiKey } = await configuredAI();
    let generated;
    if (config.providerId === "openai" && config.baseUrl === ai.PRESETS.openai.baseUrl) {
      generated = await gpt.generate({ apiKey, model: config.model, entry, fetchImpl: modeFetch });
    } else {
      const output = await ai.request({ ...config, apiKey, system: gpt.instructions + "只输出 JSON 对象，不要使用 Markdown。",
        input: JSON.stringify({ text: cleanText(text, 150), meaning: cleanText(entry.meaning, 1500) }), maxTokens: 3500, fetchImpl: modeFetch });
      generated = gpt.cleanLearning(JSON.parse(output.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")));
    }
    const learning = { ...generated, providerId: config.providerId, model: config.model, generatedAt: Date.now(), version: 1 };
    // The network request must not block note edits or deletions. Re-read the
    // latest entry inside the serialized mutation queue before attaching results.
    await enqueueMutation(async () => {
      await requireTranslationMode();
      const { favorites: latest = {} } = await chrome.storage.local.get("favorites");
      const current = Object.hasOwn(latest, key) ? latest[key] : null;
      if (!current || current.savedAt !== entry.savedAt) throw new Error("收藏已删除或重新收藏，生成结果未保存");
      if (current.meaning !== entry.meaning) throw new Error("释义已更新，请按新释义重新生成");
      latest[key] = { ...current, aiLearning: learning };
      await chrome.storage.local.set({ favorites: latest });
    });
    return learning;
  })();
  aiRequests.set(key, task);
  try { return await task; }
  finally { if (aiRequests.get(key) === task) aiRequests.delete(key); }
}

async function pauseSite(sender) {
  const hostname = new URL(sender.tab?.url || sender.url || "").hostname.toLowerCase();
  if (!hostname) throw new Error("无法确定当前网站");
  const { pausedSites = {} } = await chrome.storage.local.get("pausedSites");
  Object.defineProperty(pausedSites, hostname, { value: true, enumerable: true, configurable: true, writable: true });
  await chrome.storage.local.set({ pausedSites });
  return hostname;
}

async function disablePageSelection(sender) {
  const key = matcher.pageKeyFor(sender.url || "");
  if (!key) throw new Error("无法确定当前网页");
  const { disabledSelectionPages = {} } = await chrome.storage.local.get("disabledSelectionPages");
  Object.defineProperty(disabledSelectionPages, key, { value: true, enumerable: true, configurable: true, writable: true });
  await chrome.storage.local.set({ disabledSelectionPages });
  return key;
}

async function resumeSite(rawHostname) {
  const hostname = String(rawHostname || "").toLowerCase();
  if (!/^[a-z0-9.-]+$/.test(hostname)) throw new Error("无效的网站域名");
  const { pausedSites = {} } = await chrome.storage.local.get("pausedSites");
  delete pausedSites[hostname];
  await chrome.storage.local.set({ pausedSites });
  return hostname;
}

function cleanText(value, maxLength) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function cleanExamples(value) {
  return Array.isArray(value)
    ? [...new Set(value.filter((item) => typeof item === "string").map((item) => item.trim()).filter(Boolean))].slice(0, 12).map((item) => item.slice(0, 500))
    : [];
}

function cleanLocalSenses(value) {
  return matcher.groupSenses(value).slice(0, 10).map((group) => ({
    partOfSpeech: cleanText(group.partOfSpeech, 20),
    meanings: Array.isArray(group.meanings) ? group.meanings.slice(0, 24).map((item) => cleanText(item, 150)).filter(Boolean) : []
  })).filter((group) => group.meanings.length);
}

function cleanDictionarySenses(value) {
  return Array.isArray(value) ? value.slice(0, 20).map((group) => ({
    partOfSpeech: cleanText(group.partOfSpeech, 30),
    definitions: Array.isArray(group.definitions) ? group.definitions.slice(0, 40).map((item) => ({
      definition: cleanText(item.definition, 300), example: cleanText(item.example, 500)
    })).filter((item) => item.definition) : []
  })).filter((group) => group.definitions.length) : [];
}

function cleanAudio(value) {
  return Array.isArray(value) ? [...new Set(value.filter((item) => typeof item === "string")
    .map((item) => item.startsWith("//") ? `https:${item}` : item)
    .filter((item) => /^https:\/\//.test(item)))].slice(0, 4) : [];
}

async function lookup(rawText) {
  const text = matcher.normalizeQuery(rawText);
  if (!text) throw new Error("请选择或输入不超过 500 字的英文或中文内容");
  const key = matcher.keyFor(text);
  const { lookupCache = {} } = await chrome.storage.local.get("lookupCache");
  const cached = Object.hasOwn(lookupCache, key) ? lookupCache[key]?.entry : null;
  const singleWord = matcher.normalizeWord(text);
  if (singleWord && !cached?.localSenses?.length) {
    const local = await localWordDetails(singleWord).catch(() => null);
    if (local?.localSenses?.length) {
      return mergeCache(key, {
        text, word: text, meaning: summarizeLocalSenses(local.localSenses),
        phonetic: local.phonetic, localSenses: local.localSenses, localHeadword: local.localHeadword,
        direction: matcher.directionFor(text)
      });
    }
  }
  if (cached?.meaning) return { ...cached, text, word: text };
  return reuse(translationRequests, key, async () => {
    const meaning = await translate(text);
    return mergeCache(key, { text, word: text, meaning, direction: matcher.directionFor(text) });
  });
}

function summarizeLocalSenses(groups) {
  return matcher.compactSenses(groups, 6).map(({ label, meaning }) =>
    `${label === "·" ? "" : `${label} `}${meaning}`).join("；");
}

async function cacheTranslation(rawText, rawMeaning) {
  await requireTranslationMode();
  const text = matcher.normalizeQuery(rawText);
  const meaning = cleanText(rawMeaning, 1500);
  if (!text || !meaning) throw new Error("无法缓存空译文");
  const direction = matcher.directionFor(text);
  const expected = direction === "en|zh-CN" ? /[\u3400-\u9fff]/ : /[A-Za-z]/;
  if (!expected.test(meaning)) throw new Error("无效的译文");
  return mergeCache(matcher.keyFor(text), { text, word: text, meaning, direction });
}

async function localWordDetails(rawWord) {
  const word = matcher.normalizeWord(rawWord);
  if (!word) return null;
  if (!chrome.runtime.getURL) return null;
  const letter = word[0];
  if (!localDictionary.has(letter)) {
    const request = fetch(chrome.runtime.getURL(`dictionary/${letter}.json`))
      .then((response) => {
        if (!response.ok) throw new Error("本地词典加载失败");
        return response.json();
      }).catch((error) => {
        localDictionary.delete(letter);
        throw error;
      });
    localDictionary.set(letter, request);
  }
  const shard = await localDictionary.get(letter);
  const headword = Object.hasOwn(shard, word) ? word
    : localBaseCandidates(word).find((candidate) => Object.hasOwn(shard, candidate));
  const entry = headword ? shard[headword] : null;
  // A headword's phonetic spelling should not be shown as the inflected form's pronunciation.
  const phonetic = headword === word ? cleanText(entry?.phonetic, 80) : "";
  return entry ? {
    phonetic: phonetic && !phonetic.startsWith("/") && !phonetic.startsWith("[") ? `/${phonetic}/` : phonetic,
    localSenses: cleanLocalSenses(entry.senses), localHeadword: headword
  } : null;
}

function localBaseCandidates(word) {
  const candidates = [];
  const add = (base) => {
    if (base !== word && matcher.formsFor(base).has(word) && !candidates.includes(base)) candidates.push(base);
  };
  if (word.endsWith("ies") || word.endsWith("ied")) add(`${word.slice(0, -3)}y`);
  if (word.endsWith("ing")) {
    const stem = word.slice(0, -3);
    add(stem);
    add(`${stem}e`);
    if (stem.at(-1) === stem.at(-2)) add(stem.slice(0, -1));
  }
  if (word.endsWith("ed")) {
    const stem = word.slice(0, -2);
    add(stem);
    add(word.slice(0, -1));
    if (stem.at(-1) === stem.at(-2)) add(stem.slice(0, -1));
  }
  if (word.endsWith("ment")) add(word.slice(0, -4));
  if (word.endsWith("ments")) add(word.slice(0, -5));
  for (const suffix of ["ers", "er", "s"]) if (word.endsWith(suffix)) add(word.slice(0, -suffix.length));
  return candidates;
}

async function wordDetails(rawWord) {
  const word = matcher.normalizeWord(rawWord);
  if (!word) throw new Error("音标和词典例句仅适用于单个英文单词");
  const { lookupCache = {} } = await chrome.storage.local.get("lookupCache");
  const cached = Object.hasOwn(lookupCache, word) ? lookupCache[word] : null;
  if (cached?.detailsFetched) {
    return {
      phonetic: cached.entry.phonetic || "",
      definition: cached.entry.definition || "",
      examples: cached.entry.examples || [],
      dictionarySenses: cached.entry.dictionarySenses || [],
      audio: cached.entry.audio || []
    };
  }
  return reuse(dictionaryRequests, word, async () => {
    const details = await fetchDictionary(word);
    await mergeCache(word, details, true);
    return details;
  });
}

async function exampleSentences(rawWord) {
  const word = matcher.normalizeWord(rawWord);
  if (!word) return [];
  if (exampleCache.has(word)) return exampleCache.get(word);
  return reuse(exampleRequests, word, async () => {
    const url = new URL("https://api.tatoeba.org/v1/sentences");
    url.searchParams.set("lang", "eng");
    url.searchParams.set("q", word);
    url.searchParams.set("trans:lang", "cmn");
    url.searchParams.set("showtrans:lang", "cmn");
    url.searchParams.set("sort", "words");
    url.searchParams.set("limit", "8");
    const data = await fetchJson(url.href);
    const results = matcher.dedupeBilingualExamples((Array.isArray(data.data) ? data.data : []).flatMap((item) => {
      const chinese = (item.translations || []).find((translation) => translation.lang === "cmn" && translation.script === "Hans")
        || (item.translations || []).find((translation) => translation.lang === "cmn");
      if (!chinese || !item.text || !chinese.text) return [];
      return [{
        text: cleanText(item.text, 500), translation: cleanText(chinese.text, 500),
        id: item.id, author: cleanText(item.owner, 80), license: cleanText(item.license, 50),
        translationAuthor: cleanText(chinese.owner, 80), translationLicense: cleanText(chinese.license, 50)
      }];
    }));
    exampleCache.set(word, results);
    if (exampleCache.size > 100) exampleCache.delete(exampleCache.keys().next().value);
    return results;
  });
}

function reuse(requests, key, task) {
  if (requests.has(key)) return requests.get(key);
  const request = task().finally(() => { if (requests.get(key) === request) requests.delete(key); });
  requests.set(key, request);
  return request;
}

function mergeCache(key, patch, detailsFetched = false) {
  const result = cacheQueue.then(async () => {
    await requireTranslationMode();
    const { lookupCache = {} } = await chrome.storage.local.get("lookupCache");
    const old = Object.hasOwn(lookupCache, key) ? lookupCache[key] : null;
    const entry = { ...(old?.entry || {}), ...patch };
    Object.defineProperty(lookupCache, key, {
      value: { entry, at: Date.now(), detailsFetched: Boolean(detailsFetched || old?.detailsFetched) },
      enumerable: true, configurable: true, writable: true
    });
    const keys = Object.keys(lookupCache);
    if (keys.length > CACHE_LIMIT) {
      keys.sort((a, b) => lookupCache[a].at - lookupCache[b].at);
      for (const expired of keys.slice(0, keys.length - CACHE_LIMIT)) delete lookupCache[expired];
    }
    await chrome.storage.local.set({ lookupCache });
    return entry;
  });
  cacheQueue = result.catch(() => {});
  return result;
}

async function fetchJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const response = await modeFetch(url, { signal: controller.signal });
    if (!response.ok) {
      const error = new Error(`HTTP ${response.status}`);
      error.status = response.status;
      throw error;
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchDictionary(word) {
  const data = await fetchJson(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`);
  if (!Array.isArray(data) || !data.length) throw new Error("词典中没有这个单词");
  const phonetic = cleanText(data.find((item) => item.phonetic)?.phonetic || data.flatMap((item) => item.phonetics || []).find((item) => item.text)?.text, 80);
  const meanings = data.flatMap((item) => item.meanings || []);
  const definitions = meanings.flatMap((item) => item.definitions || []);
  const phonetics = data.flatMap((item) => item.phonetics || []);
  return {
    phonetic,
    definition: cleanText(definitions.find((item) => item.definition)?.definition, 300),
    examples: cleanExamples(definitions.map((item) => item.example)),
    dictionarySenses: cleanDictionarySenses(meanings.map((item) => ({
      partOfSpeech: item.partOfSpeech,
      definitions: item.definitions || []
    }))),
    audio: cleanAudio(phonetics.map((item) => item.audio))
  };
}

async function translate(text) {
  const direction = matcher.directionFor(text);
  const chunks = splitForApi(text);
  const results = await Promise.all(chunks.map((chunk) => translateChunk(chunk, direction)));
  return cleanText(results.join(" "), 1500);
}

function splitForApi(text) {
  const encoder = new TextEncoder();
  const chunks = [];
  let remaining = text;
  while (encoder.encode(remaining).length > 500) {
    let bytes = 0;
    let cut = 0;
    for (const character of remaining) {
      const size = encoder.encode(character).length;
      if (bytes + size > 500) break;
      bytes += size;
      cut += character.length;
    }
    const prefix = remaining.slice(0, cut);
    const boundaries = [...prefix.matchAll(/[。！？.!?；;，,]\s*|\s+/g)];
    const boundary = boundaries.findLast((match) => match.index >= cut / 2);
    const split = boundary ? boundary.index + boundary[0].length : cut;
    chunks.push(remaining.slice(0, split).trim());
    remaining = remaining.slice(split).trimStart();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

async function translateChunk(text, direction) {
  if (Date.now() < translationCooldownUntil) throw translationRateLimitError();
  const url = new URL("https://api.mymemory.translated.net/get");
  url.searchParams.set("q", text);
  url.searchParams.set("langpair", direction);
  let data;
  try { data = await fetchJson(url.href); }
  catch (error) {
    if (error.status === 429) throw translationRateLimitError();
    throw error;
  }
  if (Number(data.responseStatus) === 429) throw translationRateLimitError();
  if (Number(data.responseStatus) !== 200) throw new Error("翻译服务暂时不可用");
  const result = cleanText(data.responseData?.translatedText, 1500);
  const expected = direction === "en|zh-CN" ? /[\u3400-\u9fff]/ : /[A-Za-z]/;
  if (!expected.test(result) || result.toLowerCase() === text.toLowerCase()) throw new Error("未取得有效译文，请稍后重试");
  return result;
}

function translationRateLimitError() {
  translationCooldownUntil = Date.now() + 60000;
  const error = new Error("在线翻译请求过多，请稍后重试");
  error.code = "TRANSLATION_RATE_LIMIT";
  return error;
}

// Sync credentials are handled only in the trusted service worker.
syncEngine = new WordSproutSync.SyncEngine({ storage: chrome.storage.local,
  apiUrl: WordSproutSyncConfig.apiUrl, fetcher: fetch.bind(globalThis), withLock: fn => enqueueMutation(fn, true), alarms: chrome.alarms });
chrome.alarms?.onAlarm?.addListener(alarm => {
  if (alarm.name === "wordsprout-sync") syncEngine.state().then(state => {
    if (state.user && state.auto) return syncEngine.sync();
  }).catch(() => {});
});
syncEngine.configureAlarm().then(() => syncEngine.state()).then(state => {
  if (state.user && state.auto && Date.now() - state.lastSync > 60000) return syncEngine.sync();
}).catch(() => {});
