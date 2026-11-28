const test = require("node:test");
const assert = require("node:assert/strict");

const values = {};
const sessionValues = {};
let listener;
let installedListener;
let startupListener;
let menuListener;
let menuProperties;
let menuCreationCount = 0;
let menuRemovalCount = 0;
let openedWindow;
let fetchCount = 0;
const requests = [];

global.importScripts = (file) => require(`../${file}`);
global.chrome = {
  runtime: {
    onInstalled: { addListener(callback) { installedListener = callback; } },
    onStartup: { addListener(callback) { startupListener = callback; } },
    onMessage: { addListener(callback) { listener = callback; } }
  },
  sidePanel: {
    setPanelBehavior: async () => {},
    async open({ windowId }) { openedWindow = windowId; }
  },
  contextMenus: {
    async removeAll() { menuRemovalCount++; menuProperties = undefined; },
    update(id, properties, callback) {
      const missing = !menuProperties || menuProperties.id !== id;
      if (!missing) Object.assign(menuProperties, properties);
      menuCallback(callback, missing ? { message: "Cannot find menu item" } : null);
    },
    create(properties, callback) {
      menuCreationCount++;
      menuProperties = properties;
      menuCallback(callback);
    },
    onClicked: { addListener(callback) { menuListener = callback; } }
  },
  storage: {
    local: {
      async get(key) {
        const keys = Array.isArray(key) ? key : [key];
        return Object.fromEntries(keys.map((name) => [name, values[name]]));
      },
      async setAccessLevel({ accessLevel }) { values.storageAccessLevel = accessLevel; },
      async set(update) { Object.assign(values, structuredClone(update)); }
    },
    session: {
      async set(update) { Object.assign(sessionValues, structuredClone(update)); }
    },
    onChanged: { addListener() {} }
  },
  permissions: { async contains() { return true; } }
};

function menuCallback(callback, error) {
  queueMicrotask(() => {
    if (error) chrome.runtime.lastError = error;
    try { callback?.(); }
    finally { delete chrome.runtime.lastError; }
  });
}

global.fetch = async (url) => {
  fetchCount++;
  requests.push(String(url));
  if (String(url).startsWith("chrome-extension://test/dictionary/")) {
    const letter = String(url).match(/\/([a-z])\.json$/)?.[1];
    return { ok: true, async json() { return require(`../dictionary/${letter}.json`); } };
  }
  if (String(url).includes("api.tatoeba.org")) {
    return { ok: true, async json() { return { data: [{
      id: 8580457, text: "Tom hid in the shed.", owner: "CK", license: "CC BY 2.0 FR",
      translations: [{ text: "汤姆躲在棚里。", lang: "cmn", script: "Hans", owner: "slo_oth", license: "CC BY 2.0 FR" }]
    }] }; } };
  }
  if (String(url).includes("dictionaryapi")) {
    return { ok: true, async json() { return [{ phonetic: "/dɪˈveləp/", phonetics: [{ audio: "https://example.com/voice.mp3" }], meanings: [{ partOfSpeech: "verb", definitions: [{ definition: "to grow", example: "Skills develop with practice." }, { definition: "to make", example: "They develop products." }] }] }]; } };
  }
  const query = new URL(url).searchParams.get("q");
  const translatedText = /^[\u3400-\u9fff]/.test(query) ? "Hello, world!"
    : query === "She is developing new skills." ? "她正在培养新技能。" : "发展；开发";
  return { ok: true, async json() { return { responseStatus: 200, responseData: { translatedText } }; } };
};
require("../background.js");

function send(message) {
  return new Promise((resolve) => listener(message, { tab: { windowId: 1 } }, resolve));
}

function sendFromPage(message, url) {
  return new Promise((resolve) => listener(message, { url, tab: { windowId: 1 } }, resolve));
}

function sendFromPanel(message) {
  const previous = chrome.runtime.getURL;
  chrome.runtime.getURL = (path) => `chrome-extension://test/${path}`;
  const result = new Promise((resolve) => listener(message, { url: "chrome-extension://test/sidepanel.html" }, resolve));
  chrome.runtime.getURL = previous;
  return result;
}

test("the context menu opens the sidebar and queues the full selection", async () => {
  await installedListener();
  assert.equal(menuProperties.contexts[0], "selection");
  assert.deepEqual(menuProperties.documentUrlPatterns, ["<all_urls>"]);
  menuListener({ menuItemId: menuProperties.id, selectionText: "She is developing new skills.", pageUrl: "https://example.com/lesson?id=11107#answer" }, { windowId: 37, title: "口语练习" });
  assert.equal(openedWindow, 37);
  assert.equal(sessionValues.pendingLookup.text, "She is developing new skills.");
  assert.equal(sessionValues.pendingLookup.windowId, 37);
  assert.deepEqual(sessionValues.pendingLookup.sourcePage, { url: "https://example.com/lesson?id=11107#answer", title: "口语练习" });
});

test("startup repairs a missing or hidden selection menu without clearing existing menus", async () => {
  const before = menuCreationCount;
  menuProperties = undefined;
  await startupListener();
  assert.equal(menuCreationCount, before + 1);
  assert.equal(menuProperties.visible, true);
  assert.equal(menuProperties.enabled, true);
  menuProperties.visible = false;
  menuProperties.enabled = false;
  menuProperties.contexts = ["page"];
  await startupListener();
  assert.deepEqual(menuProperties.contexts, ["selection"]);
  assert.equal(menuProperties.visible, true);
  assert.equal(menuProperties.enabled, true);
  assert.equal(menuCreationCount, before + 1);
  assert.equal(menuRemovalCount, 0);
});

test("translation returns before word details and both results share the cache", async () => {
  const translation = await send({ type: "LOOKUP", text: "Develop" });
  assert.equal(translation.ok, true);
  assert.equal(translation.data.meaning, "发展；开发");
  assert.equal(translation.data.phonetic, undefined);
  assert.equal(fetchCount, 1);

  const details = await send({ type: "WORD_DETAILS", word: "develop" });
  assert.equal(details.ok, true);
  assert.equal(details.data.phonetic, "/dɪˈveləp/");
  assert.deepEqual(details.data.examples, ["Skills develop with practice.", "They develop products."]);
  assert.equal(details.data.dictionarySenses[0].partOfSpeech, "verb");
  assert.equal(details.data.dictionarySenses[0].definitions.length, 2);
  assert.deepEqual(details.data.audio, ["https://example.com/voice.mp3"]);
  assert.equal(values.lookupCache.develop.entry.meaning, "发展；开发");
  assert.equal(values.lookupCache.develop.entry.phonetic, "/dɪˈveləp/");
  const cached = await send({ type: "LOOKUP", text: "Develop" });
  assert.equal(cached.data.text, "Develop");
  await send({ type: "WORD_DETAILS", word: "develop" });
  assert.equal(fetchCount, 2);
});

test("parallel translation and dictionary requests merge without losing either result", async () => {
  await Promise.all([
    send({ type: "LOOKUP", text: "improve" }),
    send({ type: "WORD_DETAILS", word: "improve" })
  ]);
  assert.equal(values.lookupCache.improve.entry.meaning, "发展；开发");
  assert.equal(values.lookupCache.improve.entry.phonetic, "/dɪˈveləp/");
});

test("sentences translate and can be saved, edited and deleted", async () => {
  const text = "She is developing new skills.";
  const translation = await send({ type: "LOOKUP", text });
  assert.equal(translation.data.meaning, "她正在培养新技能。");
  assert.equal(requests.at(-1).includes("dictionaryapi"), false);
  const added = await send({ type: "TOGGLE_FAVORITE", entry: translation.data });
  assert.equal(added.data.saved, true);
  assert.equal(values.favorites[text.toLowerCase()].text, text);
  const edited = await send({ type: "UPDATE_MEANING", word: text, meaning: "她正在学习新技能。" });
  assert.equal(edited.data.meaning, "她正在学习新技能。");
  const removed = await send({ type: "DELETE_FAVORITES", words: [text] });
  assert.equal(removed.ok, true);
  assert.equal(Object.hasOwn(values.favorites, text.toLowerCase()), false);
});

test("Chinese input translates to English", async () => {
  const response = await send({ type: "LOOKUP", text: "你好，世界！" });
  assert.equal(response.data.meaning, "Hello, world!");
  assert.equal(new URL(requests.at(-1)).searchParams.get("langpair"), "zh-CN|en");
});

test("long Chinese sentences are split within the service's UTF-8 byte limit", async () => {
  const text = "你好，世界！".repeat(40);
  const before = requests.length;
  const response = await send({ type: "LOOKUP", text });
  assert.equal(response.ok, true);
  const translations = requests.slice(before);
  assert.ok(translations.length > 1);
  for (const request of translations) {
    const url = new URL(request);
    assert.ok(Buffer.byteLength(url.searchParams.get("q"), "utf8") <= 500);
    assert.equal(url.searchParams.get("langpair"), "zh-CN|en");
  }
});

test("late details fill saved entries without overwriting edited translations", async () => {
  await send({ type: "TOGGLE_FAVORITE", entry: { text: "develop", meaning: "我修改的释义", examples: ["A saved page sentence."] } });
  await send({ type: "ENRICH_FAVORITE", entry: { text: "develop", meaning: "发展", phonetic: "/dɪˈveləp/", examples: ["Skills develop with practice."] } });
  assert.equal(values.favorites.develop.meaning, "我修改的释义");
  assert.equal(values.favorites.develop.phonetic, "/dɪˈveləp/");
  assert.deepEqual(values.favorites.develop.examples, ["A saved page sentence.", "Skills develop with practice."]);
});

test("favorites retain the original page through enrichment and reject non-web sources", async () => {
  const sourcePage = { url: "https://www.idictation.cn/ielts/speak/part1?id=11107&topicType=%E5%85%A8%E9%83%A8#answer", title: "  口语练习\nPart 1 " };
  const saved = await send({ type: "TOGGLE_FAVORITE", entry: { text: "origintrail", meaning: "来源测试", sourcePage } });
  assert.equal(saved.data.entry.sourcePage.url, sourcePage.url);
  assert.equal(saved.data.entry.sourcePage.title, "口语练习 Part 1");
  await send({ type: "ENRICH_FAVORITE", entry: { text: "origintrail", phonetic: "/test/", sourcePage: { url: "https://example.org/other" } } });
  assert.equal(values.favorites.origintrail.sourcePage.url, sourcePage.url);
  await sendFromPage({ type: "TOGGLE_FAVORITE", entry: { text: "originfallback" } }, "https://example.com/original?lesson=2#word");
  assert.equal(values.favorites.originfallback.sourcePage.url, "https://example.com/original?lesson=2#word");
  const invalid = await send({ type: "TOGGLE_FAVORITE", entry: { text: "invalidorigin", sourcePage: { url: "javascript:alert(1)" } } });
  assert.equal(invalid.data.entry.sourcePage, null);
});

test("per-favorite highlighting preserves notes and source through concurrent edits and enrichment", async () => {
  const saved = await send({ type: "TOGGLE_FAVORITE", entry: { text: "highlightsetting", meaning: "释义", note: "笔记", sourcePage: { url: "https://example.org/origin" } } });
  assert.equal(saved.data.entry.highlightEnabled, true);
  const original = structuredClone(values.favorites.highlightsetting);
  await Promise.all([
    send({ type: "UPDATE_FAVORITE_HIGHLIGHT", word: "HighlightSetting", enabled: false }),
    send({ type: "UPDATE_NOTE", word: "highlightsetting", note: "新笔记" }),
    send({ type: "ENRICH_FAVORITE", entry: { text: "highlightsetting", phonetic: "/test/", highlightEnabled: true } })
  ]);
  assert.equal(values.favorites.highlightsetting.highlightEnabled, false);
  assert.equal(values.favorites.highlightsetting.note, "新笔记");
  assert.equal(values.favorites.highlightsetting.meaning, original.meaning);
  assert.deepEqual(values.favorites.highlightsetting.sourcePage, original.sourcePage);
  assert.equal(values.favorites.highlightsetting.savedAt, original.savedAt);
  await send({ type: "UPDATE_FAVORITE_HIGHLIGHT", word: "highlightsetting", enabled: true });
  assert.equal(values.favorites.highlightsetting.highlightEnabled, true);
  assert.equal((await send({ type: "UPDATE_FAVORITE_HIGHLIGHT", word: "highlightsetting", enabled: "false" })).ok, false);
  assert.equal((await send({ type: "UPDATE_FAVORITE_HIGHLIGHT", word: "never-saved", enabled: false })).ok, false);
});

test("older partial cache entries still fetch missing dictionary details", async () => {
  values.lookupCache.legacy = { entry: { phonetic: "/old/" }, at: 1 };
  const before = fetchCount;
  const response = await send({ type: "WORD_DETAILS", word: "legacy" });
  assert.equal(response.ok, true);
  assert.equal(fetchCount, before + 1);
  assert.deepEqual(response.data.examples, ["Skills develop with practice.", "They develop products."]);
});

test("a word matching an Object property name is collectible", async () => {
  const result = await send({ type: "TOGGLE_FAVORITE", entry: { text: "constructor", meaning: "构造器" } });
  assert.equal(result.data.saved, true);
  assert.equal(values.favorites.constructor.meaning, "构造器");
});

test("the card opens the side panel synchronously during its click message", async () => {
  openedWindow = null;
  const opening = send({ type: "OPEN_PANEL" });
  assert.equal(openedWindow, 1);
  assert.equal((await opening).ok, true);
});

test("clicking a highlighted form opens the saved headword's location", async () => {
  openedWindow = null;
  const opening = send({ type: "OPEN_FAVORITE", word: "develop" });
  assert.equal(openedWindow, 1);
  assert.equal((await opening).ok, true);
  assert.equal(sessionValues.pendingFavorite.key, "develop");
  assert.equal(sessionValues.pendingFavorite.windowId, 1);
  const phraseOpening = send({ type: "OPEN_FAVORITE", word: "Rescue and relief" });
  assert.equal((await phraseOpening).ok, true);
  assert.equal(sessionValues.pendingFavorite.key, "rescue and relief");
});

test("the compact local dictionary supplies grouped Chinese senses without translation request", async () => {
  chrome.runtime.getURL = (path) => `chrome-extension://test/${path}`;
  const before = requests.length;
  const result = await send({ type: "LOOKUP", text: "shed" });
  assert.equal(result.ok, true);
  assert.match(result.data.meaning, /车棚/);
  assert.equal(result.data.localSenses[1].partOfSpeech, "vt");
  assert.equal(requests.length, before + 1);
  assert.ok(requests.at(-1).startsWith("chrome-extension://test/dictionary/"));
  const beforeInflected = requests.length;
  const performed = await send({ type: "LOOKUP", text: "performed" });
  assert.equal(performed.ok, true);
  assert.equal(performed.data.localHeadword, "perform");
  assert.match(performed.data.meaning, /进行/);
  assert.equal(performed.data.phonetic, "");
  assert.equal(requests.length, beforeInflected + 1);
  assert.ok(requests.at(-1).endsWith("/p.json"));
  const monsoonal = await send({ type: "LOOKUP", text: "monsoonal" });
  assert.equal(monsoonal.data.meaning, "adj. 季风的");
  assert.equal(monsoonal.data.localSenses[0].partOfSpeech, "a");
  assert.ok(requests.at(-1).endsWith("/m.json"));
  delete chrome.runtime.getURL;
});

test("open corpus examples preserve Chinese translation and attribution", async () => {
  const response = await send({ type: "EXAMPLE_SENTENCES", word: "shed" });
  assert.equal(response.ok, true);
  assert.equal(response.data[0].translation, "汤姆躲在棚里。");
  assert.equal(response.data[0].author, "CK");
  assert.equal(response.data[0].license, "CC BY 2.0 FR");
});

test("notes save with favorites and a site can be paused and resumed", async () => {
  await send({ type: "TOGGLE_FAVORITE", entry: { text: "note", meaning: "笔记" } });
  const note = await send({ type: "UPDATE_NOTE", word: "note", note: "remember this sense" });
  assert.equal(note.data.note, "remember this sense");
  const paused = await new Promise((resolve) => listener(
    { type: "PAUSE_SITE" },
    { url: "https://embedded.example.net/frame", tab: { url: "https://www.example.com/article", windowId: 1 } },
    resolve
  ));
  assert.equal(paused.data, "www.example.com");
  assert.equal(values.pausedSites["www.example.com"], true);
  await send({ type: "RESUME_SITE", hostname: "www.example.com" });
  assert.equal(Object.hasOwn(values.pausedSites, "www.example.com"), false);
});

test("disabling selection cards for one page stores only that page", async () => {
  const response = await sendFromPage({ type: "DISABLE_PAGE_SELECTION" }, "https://www.example.com/article?edition=1#paragraph");
  assert.equal(response.data, "https://www.example.com/article?edition=1");
  assert.equal(values.disabledSelectionPages[response.data], true);
  assert.equal(values.pausedSites?.["www.example.com"], undefined);
});

test("rate-limited translation returns a clear code and accepts an on-device result", async () => {
  const originalFetch = global.fetch;
  global.fetch = async (url) => String(url).includes("api.mymemory.translated.net")
    ? { ok: false, status: 429 }
    : originalFetch(url);
  try {
    const blocked = await send({ type: "LOOKUP", text: "unlistedrareword" });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.code, "TRANSLATION_RATE_LIMIT");
    assert.match(blocked.error, /请求过多/);
    const saved = await send({ type: "CACHE_TRANSLATION", text: "unlistedrareword", meaning: "罕见词" });
    assert.equal(saved.ok, true);
    const cached = await send({ type: "LOOKUP", text: "unlistedrareword" });
    assert.equal(cached.data.meaning, "罕见词");
  } finally { global.fetch = originalFetch; }
});

test("multiple provider credentials persist locally but never enter content settings or favorites", async () => {
  const first = await sendFromPanel({ type: "SAVE_AI_SETTINGS", providerId: "siliconflow", model: "deepseek-ai/DeepSeek-V4-Flash",
    baseUrl: "https://api.siliconflow.cn/v1", apiKey: "silicon-secret", enabled: true, defaultProvider: "siliconflow" });
  assert.equal(first.ok, true);
  const second = await sendFromPanel({ type: "SAVE_AI_SETTINGS", providerId: "openai", model: "gpt-4.1-mini",
    baseUrl: "https://api.openai.com/v1", apiKey: "openai-secret", enabled: true, defaultProvider: "siliconflow" });
  assert.equal(second.ok, true);
  assert.equal(values.aiCredentials.siliconflow, "silicon-secret");
  assert.equal(values.aiCredentials.openai, "openai-secret");
  assert.equal(values.storageAccessLevel, "TRUSTED_CONTEXTS");
  assert.equal((await sendFromPanel({ type: "GET_AI_SETTINGS" })).data.hasKeys.openai, true);
  assert.equal(JSON.stringify((await sendFromPanel({ type: "GET_AI_SETTINGS" })).data).includes("secret"), false);
  assert.equal(JSON.stringify((await send({ type: "GET_CONTENT_STATE" })).data).includes("secret"), false);
  assert.equal((await send({ type: "GET_AI_AVAILABILITY" })).data.enabled, true);
});

test("a generated result is included when a word is first saved, while older favorites remain valid", async () => {
  const result = { contextMeaning: "逐渐形成", translation: "发展", sourceTranslation: "我们发展技能。",
    examples: [{ text: "Skills develop.", translation: "技能会发展。" }], synonyms: [], antonyms: [], derivatives: [],
    sourceSentence: "We develop skills.", providerId: "siliconflow", modelId: "deepseek-ai/DeepSeek-V4-Flash", generatedAt: Date.now() };
  const saved = await send({ type: "TOGGLE_FAVORITE", entry: { text: "freshaiword", meaning: "发展", aiResult: result } });
  assert.equal(saved.ok, true);
  assert.equal(values.favorites.freshaiword.aiResult.sourceSentence, "We develop skills.");
  assert.equal(values.favorites.note.aiResult, undefined);
});

test("AI results attach only to the matching saved favorite and remain after changing models or deleting the key", async () => {
  const saved = await send({ type: "TOGGLE_FAVORITE", entry: { text: "contextual", meaning: "语境的" } });
  const savedAt = saved.data.entry.savedAt;
  const originalFetch = global.fetch;
  let calls = 0;
  global.fetch = async (url) => {
    if (!String(url).includes("api.siliconflow.cn")) return originalFetch(url);
    calls++;
    return { ok: true, async json() { return { choices: [{ message: { content: JSON.stringify({
      contextMeaning: "与上下文有关", translation: "语境的", examples: [{ text: "Contextual clues help.", translation: "语境线索有帮助。" }],
      synonyms: [{ word: "situational", meaning: "情境的" }], antonyms: [], derivatives: []
    }) } }] }; } };
  };
  try {
    const generated = await sendFromPanel({ type: "GENERATE_AI_RESULT", text: "contextual", sentence: "A contextual clue appeared." });
    assert.equal(generated.ok, true);
    assert.equal(calls, 1);
    const stale = await send({ type: "SAVE_AI_RESULT", word: "contextual", savedAt: savedAt - 1, aiResult: generated.data });
    assert.equal(stale.ok, false);
    const attached = await send({ type: "SAVE_AI_RESULT", word: "contextual", savedAt, aiResult: generated.data });
    assert.equal(attached.ok, true);
    assert.equal(values.favorites.contextual.aiResult.examples[0].text, "Contextual clues help.");
    await sendFromPanel({ type: "CLEAR_AI_KEY", providerId: "siliconflow" });
    assert.equal(values.aiCredentials.siliconflow, undefined);
    assert.equal(values.favorites.contextual.aiResult.contextMeaning, "与上下文有关");
    assert.equal(calls, 1);
    assert.equal(JSON.stringify(values.favorites.contextual).includes("silicon-secret"), false);
  } finally { global.fetch = originalFetch; }
});
