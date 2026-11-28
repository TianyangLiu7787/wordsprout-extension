const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

class Element {
  constructor() {
    this.events = {};
    this.children = [];
    this.hidden = false;
    this.textContent = "";
    this.value = "";
    this.className = "";
    this.style = {};
    this.classes = new Set();
    this.classList = { toggle: (name, enabled) => enabled ? this.classes.add(name) : this.classes.delete(name) };
  }
  addEventListener(name, callback) { this.events[name] = callback; }
  replaceChildren(...children) { this.children = children; }
  append(...children) { this.children.push(...children); }
  setAttribute() {}
  focus() {}
  requestSubmit() { this.events.submit?.({ preventDefault() {} }); }
  fire(name, event = {}) { return this.events[name]?.({ preventDefault() {}, ...event }); }
}

const ids = [...fs.readFileSync(path.join(__dirname, "..", "sidepanel.html"), "utf8").matchAll(/id="([a-z-]+)"/g)].map((match) => match[1]);
const elements = Object.fromEntries(ids.map((id) => [id, new Element()]));
let storageListener;
const favorites = {};
const pausedSites = {};
let disabledSelectionPages = {};
let autoTranslateChinese = false;
let showListNotes = true;
let fontSize = 100;
let uiTheme;
let workMode;
let highlightColor = "#8ab4ff";
let highlightOpacity = 60;
let pageHighlightColor, pageHighlightOpacity;
const highlightWriteGates = [];
const rootStyles = {};
const calls = [];
let releaseSlowDetails;
let createdTabUrl;
let failNextHighlight = false;
let failNextAppearance = false;
let activePageUrl = "https://example.com/article";
let tabActivatedListener;
let tabUpdatedListener;
const context = {
  WordSproutMatcher: require("../matcher.js"),
  WordSproutBrowserTranslate: { async translate() { return "受限短语"; } },
  document: {
    querySelector(selector) { return elements[selector.slice(1)]; },
    createElement() { return new Element(); },
    documentElement: { dataset: {}, style: { setProperty(name, value) { rootStyles[name] = value; } } },
    body: new Element()
  },
  chrome: {
    tabs: {
      async create({ url }) { createdTabUrl = url; return { id: 51 }; },
      async query() { return [{ id: 12 }]; },
      async sendMessage() { return { url: activePageUrl }; },
      onActivated: { addListener(callback) { tabActivatedListener = callback; } },
      onUpdated: { addListener(callback) { tabUpdatedListener = callback; } }
    },
    windows: { async getCurrent() { return { id: 37 }; } },
    storage: {
      local: {
        async get() { return { workMode, favorites, pausedSites, disabledSelectionPages, autoTranslateChinese, showListNotes, fontSize, uiTheme, highlightColor, highlightOpacity, pageHighlightColor, pageHighlightOpacity }; },
        async set(update) {
          if (failNextAppearance && (Object.hasOwn(update, "highlightColor") || Object.hasOwn(update, "pageHighlightColor"))) {
            failNextAppearance = false;
            throw new Error("模拟保存失败");
          }
          if (Object.hasOwn(update, "workMode")) workMode = update.workMode;
          if ((Object.hasOwn(update, "highlightColor") || Object.hasOwn(update, "highlightOpacity")) && highlightWriteGates.length) {
            await highlightWriteGates.shift();
          }
          if (Object.hasOwn(update, "autoTranslateChinese")) autoTranslateChinese = update.autoTranslateChinese;
          if (Object.hasOwn(update, "showListNotes")) showListNotes = update.showListNotes;
          if (Object.hasOwn(update, "fontSize")) fontSize = update.fontSize;
          if (Object.hasOwn(update, "uiTheme")) uiTheme = update.uiTheme;
          if (Object.hasOwn(update, "highlightColor")) highlightColor = update.highlightColor;
          if (Object.hasOwn(update, "highlightOpacity")) highlightOpacity = update.highlightOpacity;
          if (Object.hasOwn(update, "pageHighlightColor")) pageHighlightColor = update.pageHighlightColor;
          if (Object.hasOwn(update, "pageHighlightOpacity")) pageHighlightOpacity = update.pageHighlightOpacity;
          if (Object.hasOwn(update, "disabledSelectionPages")) disabledSelectionPages = update.disabledSelectionPages;
          if (Object.hasOwn(update, "pausedSites")) {
            for (const key of Object.keys(pausedSites)) delete pausedSites[key];
            Object.assign(pausedSites, update.pausedSites);
          }
          storageListener?.(Object.fromEntries(Object.entries(update).map(([key, value]) => [key, { newValue: value }])), "local");
        }
      },
      session: { async get() { return {}; }, async remove() {} },
      onChanged: { addListener(callback) { storageListener = callback; } }
    },
    runtime: {
      getURL(pathname) { return `chrome-extension://test/${pathname}`; },
      async sendMessage(message) {
        calls.push(message);
        if (message.type === "SET_WORK_MODE") {
          await context.chrome.storage.local.set({ workMode: message.workMode });
          return { ok: true, data: message.workMode };
        }
        if (message.type === "LOOKUP" && message.text === "A limited phrase.") return { ok: false, error: "在线翻译请求过多，请稍后重试", code: "TRANSLATION_RATE_LIMIT" };
        if (message.type === "CACHE_TRANSLATION") return { ok: true, data: null };
        if (message.type === "DELETE_FAVORITES") {
          for (const key of message.words) delete favorites[key];
          storageListener?.({ favorites: { newValue: { ...favorites } } }, "local");
          return { ok: true, data: true };
        }
        if (message.type === "LOOKUP") return { ok: true, data: { text: message.text, word: message.text, meaning: "她正在培养新技能。", direction: "en|zh-CN" } };
        if (message.type === "LOCAL_WORD_DETAILS") return { ok: true, data: message.word === "develop" ? { phonetic: "/dɪˈveləp/", localSenses: [{ partOfSpeech: "vt", meanings: ["发展", "开发"] }] } : null };
        if (message.type === "EXAMPLE_SENTENCES") return { ok: true, data: message.word === "develop"
          ? [{ id: 1, text: "They develop skills.", translation: "他们培养技能。", author: "Author", translationAuthor: "Translator", license: "CC BY 2.0 FR" }]
          : message.word === "carp" ? [
            { id: 2, text: "Fish like carp and trout live in fresh water.", translation: "鲤鱼和鳟鱼等鱼类生活在淡水中。" },
            { id: 3, text: "Fish such as carp and trout live in fresh water.", translation: "鲤鱼和鳟鱼等鱼类生活在淡水中。" },
            { id: 4, text: "Carp can live in rivers.", translation: "鲤鱼可以生活在河流中。" }
          ] : [] };
        if (message.type === "WORD_DETAILS") {
          if (message.word === "slow") return new Promise((resolve) => {
            releaseSlowDetails = () => resolve({ ok: true, data: { phonetic: "/sloʊ/", definition: "not fast", examples: [] } });
          });
          return { ok: true, data: { phonetic: "/dɪˈveləp/", definition: "to grow", examples: ["Skills develop with practice."], dictionarySenses: [{ partOfSpeech: "verb", definitions: [{ definition: "to grow", example: "Skills develop with practice." }] }], audio: [] } };
        }
        if (message.type === "TOGGLE_FAVORITE") return { ok: true, data: { saved: true, entry: { ...message.entry, savedAt: 1 } } };
        if (message.type === "ENRICH_FAVORITE") return { ok: true, data: null };
        if (message.type === "UPDATE_FAVORITE_HIGHLIGHT") {
          if (failNextHighlight) { failNextHighlight = false; return { ok: false, error: "保存失败" }; }
          favorites[message.word] = { ...favorites[message.word], highlightEnabled: message.enabled };
          storageListener?.({ favorites: { newValue: { ...favorites } } }, "local");
          return { ok: true, data: favorites[message.word] };
        }
        if (message.type === "UPDATE_NOTE") {
          favorites[message.word] = { ...favorites[message.word], note: message.note };
          storageListener?.({ favorites: { newValue: { ...favorites } } }, "local");
          return { ok: true, data: favorites[message.word] };
        }
        if (message.type === "RESUME_SITE") {
          delete pausedSites[message.hostname];
          storageListener?.({ pausedSites: { newValue: { ...pausedSites } } }, "local");
          return { ok: true, data: message.hostname };
        }
        throw new Error(`Unexpected message: ${message.type}`);
      }
    }
  },
  setTimeout,
  clearTimeout,
  URL,
  Blob,
  confirm: () => true,
  console
};
context.globalThis = context;
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "sidepanel.js"), "utf8"), context);
const flush = () => new Promise((resolve) => setImmediate(resolve));

test("global modes persist mutually exclusive choices and open existing favorites without any lookup", async () => {
  await flush();
  for (const mode of ["highlight", "silent"]) {
    elements["mode-" + mode].checked = true;
    await elements["mode-" + mode].fire("change", { target: elements["mode-" + mode] });
    assert.equal(workMode, mode);
    for (const name of ["translate", "highlight", "silent"]) assert.equal(elements["mode-" + name].checked, name === mode);
    assert.equal(elements["lookup-form"].hidden, true);
    assert.equal(elements["selection-translation-settings"].hidden, mode === "highlight");
    const before = calls.length;
    context.startLookup("An unsaved phrase.");
    assert.equal(calls.length, before);
    favorites.rugged = { text: "rugged", meaning: "崎岖的", note: "旧笔记", savedAt: 8 };
    storageListener({ favorites: { newValue: favorites } }, "local");
    context.startLookup("rugged");
    await flush();
    assert.equal(calls.length, before);
    assert.equal(elements["detail-word"].textContent, "rugged");
    assert.equal(elements["detail-meaning"].textContent, "崎岖的");
    assert.equal(elements["note-input"].value, "旧笔记");
    assert.equal(elements["detail-ai-generate"].hidden, true);
  }
  delete favorites.rugged;
  elements["mode-translate"].checked = true;
  await elements["mode-translate"].fire("change", { target: elements["mode-translate"] });
  assert.equal(elements["lookup-form"].hidden, false);
  assert.equal(elements["selection-translation-settings"].hidden, false);
});

test("manual sentence lookup displays the translation and can be saved", async () => {
  await flush();
  assert.equal(elements["show-list-notes"].checked, true);
  assert.equal(elements["highlight-color"].value, "#8ab4ff");
  assert.equal(elements["highlight-opacity-value"].textContent, "60%");
  elements["lookup-input"].value = "She is developing new skills.";
  elements["lookup-form"].fire("submit");
  await flush();
  assert.equal(elements["detail-word"].textContent, "She is developing new skills.");
  assert.equal(elements["detail-meaning"].textContent, "她正在培养新技能。");
  assert.equal(elements["translation-section"].hidden, false);
  assert.equal(elements["detail-save"].textContent, "☆ 收藏内容");
  assert.equal(elements["detail-delete"].hidden, true);
  assert.equal(elements["detail-highlight-setting"].hidden, true);
  elements["detail-save"].fire("click");
  await flush();
  assert.equal(elements["detail-save"].textContent, "★ 已收藏");
  assert.equal(elements["detail-delete"].hidden, false);
  assert.equal(elements.count.textContent, "1 条收藏");
  assert.equal(elements["detail-source"].disabled, true);
  assert.match(elements["source-hint"].textContent, /未记录来源/);
});

test("a saved context-menu lookup returns to its original page after later lookups", async () => {
  const sourcePage = { url: "https://www.idictation.cn/ielts/speak/part1?id=11107&sid=1#answer", title: "口语练习 Part 1" };
  storageListener({ pendingLookup: { newValue: { id: "source-first", text: "A phrase with a source.", sourcePage, windowId: 37 } } }, "session");
  await flush();
  assert.equal(elements["detail-actions"].hidden, true);
  await elements["detail-save"].fire("click");
  assert.equal(elements["detail-source"].disabled, false);
  assert.equal(elements["source-hint"].textContent, "收藏于：口语练习 Part 1");
  assert.equal(calls.filter((call) => call.type === "TOGGLE_FAVORITE").at(-1).entry.sourcePage.url, sourcePage.url);
  storageListener({ pendingLookup: { newValue: { id: "source-second", text: "A phrase with a source.", sourcePage: { url: "https://example.org/other" }, windowId: 37 } } }, "session");
  await flush();
  await elements["detail-source"].fire("click");
  assert.equal(createdTabUrl, sourcePage.url);
  assert.equal(elements["source-hint"].textContent, "收藏于：口语练习 Part 1");
  elements["lookup-input"].value = "A separate manual query.";
  elements["lookup-form"].fire("submit");
  await flush();
  await elements["detail-save"].fire("click");
  assert.equal(calls.filter((call) => call.type === "TOGGLE_FAVORITE").at(-1).entry.sourcePage, null);
  assert.equal(elements["detail-source"].disabled, true);
});

test("a context-menu request reaches the open sidebar", async () => {
  storageListener({ pendingLookup: { newValue: { id: "request-2", text: "Another useful phrase.", windowId: 37 } } }, "session");
  await flush();
  assert.equal(elements["lookup-input"].value, "Another useful phrase.");
  assert.equal(elements["detail-word"].textContent, "Another useful phrase.");
  assert.ok(calls.some((call) => call.type === "LOOKUP" && call.text === "Another useful phrase."));
});

test("word lookup accepts translation and dictionary details independently", async () => {
  elements["lookup-input"].value = "develop";
  elements["lookup-form"].fire("submit");
  await flush();
  assert.equal(elements["detail-word"].textContent, "develop");
  assert.equal(elements["detail-phonetic"].textContent, "/dɪˈveləp/");
  assert.equal(elements.examples.children[0].textContent, "Skills develop with practice.");
});

test("translation appears while dictionary details are still loading", async () => {
  elements["lookup-input"].value = "slow";
  elements["lookup-form"].fire("submit");
  await flush();
  assert.equal(elements["detail-meaning"].textContent, "她正在培养新技能。");
  assert.equal(elements["detail-phonetic"].textContent, "");
  releaseSlowDetails();
  await flush();
  assert.equal(elements["detail-phonetic"].textContent, "/sloʊ/");
  assert.equal(elements["examples-heading"].hidden, true);
  assert.equal(elements["corpus-heading"].hidden, true);
  assert.equal(elements["corpus-examples"].children.length, 0);
});

test("an overlong context-menu selection asks for a shorter excerpt", async () => {
  const before = calls.length;
  storageListener({ pendingLookup: { newValue: { id: "request-long", text: "a".repeat(500), tooLong: true, windowId: 37 } } }, "session");
  await flush();
  assert.equal(calls.length, before);
  assert.match(elements.toast.textContent, /超过 500 字/);
});

test("the sidebar shows grouped senses, bilingual examples and saved notes", async () => {
  elements["lookup-input"].value = "develop";
  elements["lookup-form"].fire("submit");
  await flush();
  assert.equal(elements["local-senses-section"].hidden, false);
  assert.equal(elements["translation-section"].hidden, true);
  assert.equal(elements["local-senses"].children[0].className, "sense-group local-sense-group");
  assert.equal(elements["local-senses"].children[0].children[0].textContent, "vt.");
  assert.equal(elements["local-senses"].children[0].children[1].textContent, "发展；开发");
  assert.equal(elements["local-senses"].children[0].children[1].children.length, 0);
  assert.equal(elements["dictionary-senses-section"].hidden, false);
  assert.equal(elements["corpus-examples"].children[0].children[1].textContent, "他们培养技能。");
  assert.equal(elements["examples-heading"].hidden, false);
  assert.equal(elements["corpus-heading"].hidden, false);
  await elements["detail-save"].fire("click");
  elements["note-input"].value = "区分 develop 和 improve";
  await elements["save-note"].fire("click");
  assert.equal(favorites.develop.note, "区分 develop 和 improve");
});

test("late dictionary updates do not erase a note draft", async () => {
  elements["lookup-input"].value = "develop";
  elements["lookup-form"].fire("submit");
  await flush();
  elements["note-input"].value = "尚未保存的笔记";
  elements["note-input"].fire("input", { target: elements["note-input"] });
  storageListener({ favorites: { newValue: { ...favorites } } }, "local");
  assert.equal(elements["note-input"].value, "尚未保存的笔记");
});

test("a saved entry can disable highlighting, reopen with it disabled and recover after a failed save", async () => {
  elements["lookup-input"].value = "develop";
  elements["lookup-form"].fire("submit");
  await flush();
  assert.equal(elements["detail-highlight-setting"].hidden, false);
  assert.equal(elements["detail-highlight"].checked, true);
  elements["note-input"].value = "未保存的笔记";
  elements["note-input"].fire("input", { target: elements["note-input"] });
  const count = elements.count.textContent;
  const toggle = elements["detail-highlight"];
  toggle.checked = false;
  await toggle.fire("change", { target: toggle });
  assert.equal(favorites.develop.highlightEnabled, false);
  assert.equal(elements.count.textContent, count);
  assert.equal(elements["note-input"].value, "未保存的笔记");
  assert.equal(favorites.develop.note, "区分 develop 和 improve");
  elements.back.fire("click");
  const row = elements.list.children.find((row) => row.children.some((child) => child.className === "row-open" && child.children[0].textContent === "develop"));
  assert.ok(row, "disabled entry remains in the home list");
  row.children.find((child) => child.className === "row-open").fire("click");
  await flush();
  assert.equal(toggle.checked, false);
  failNextHighlight = true;
  toggle.checked = true;
  await toggle.fire("change", { target: toggle });
  assert.equal(toggle.checked, false);
  assert.equal(toggle.disabled, false);
  toggle.checked = true;
  await toggle.fire("change", { target: toggle });
  assert.equal(favorites.develop.highlightEnabled, true);
});

test("the home notes switch keeps meanings and only expands entries with saved notes", async () => {
  elements.back.fire("click");
  Object.assign(favorites, {
    notepreview: { text: "notepreview", meaning: "带笔记的词义", note: "第一行\n第二行", savedAt: 900 },
    plainpreview: { text: "plainpreview", meaning: "没有笔记的词义", savedAt: 901 },
    blankpreview: { text: "blankpreview", meaning: "空白笔记的词义", note: " \n ", savedAt: 902 }
  });
  const updateFavorites = () => storageListener({ favorites: { newValue: { ...favorites } } }, "local");
  const partsFor = (word) => {
    for (const row of elements.list.children) {
      const open = row.children.find((child) => child.className === "row-open");
      if (open?.children[0].textContent === word) return open.children;
    }
    throw new Error("Missing row " + word);
  };
  const noteFor = (word) => partsFor(word).find((part) => part.className === "row-note");
  const changeSwitch = async (checked) => {
    elements["show-list-notes"].checked = checked;
    await elements["show-list-notes"].fire("change", { target: elements["show-list-notes"] });
  };
  updateFavorites();
  const rowCount = elements.list.children.length;
  const plainParts = partsFor("plainpreview").map((part) => [part.className, part.textContent]);
  assert.equal(noteFor("notepreview").textContent, "笔记：第一行\n第二行");
  assert.equal(noteFor("plainpreview"), undefined);
  assert.equal(noteFor("blankpreview"), undefined);
  await changeSwitch(false);
  assert.equal(showListNotes, false);
  assert.equal(noteFor("notepreview"), undefined);
  assert.equal(partsFor("notepreview")[1].textContent, "带笔记的词义");
  await changeSwitch(true);
  assert.equal(showListNotes, true);
  assert.equal(noteFor("notepreview").textContent, "笔记：第一行\n第二行");
  assert.deepEqual(partsFor("plainpreview").map((part) => [part.className, part.textContent]), plainParts);
  assert.equal(elements.list.children.length, rowCount);
  favorites.notepreview.note = "更新后的笔记";
  updateFavorites();
  assert.equal(noteFor("notepreview").textContent, "笔记：更新后的笔记");
  favorites.notepreview.note = " \n ";
  updateFavorites();
  assert.equal(noteFor("notepreview"), undefined);
  await context.chrome.storage.local.set({ showListNotes: false });
  assert.equal(elements["show-list-notes"].checked, false);
  assert.equal(elements.list.children.some((row) => row.children.some((child) =>
    child.children.some((part) => part.className === "row-note"))), false);
  delete favorites.notepreview;
  delete favorites.plainpreview;
  delete favorites.blankpreview;
  updateFavorites();
});

test("Chinese automatic lookup is optional and paused sites can be restored", async () => {
  assert.equal(elements["auto-chinese"].checked, false);
  elements["auto-chinese"].checked = true;
  await elements["auto-chinese"].fire("change", { target: elements["auto-chinese"] });
  assert.equal(autoTranslateChinese, true);
  elements["open-settings"].fire("click");
  await flush();
  pausedSites["example.com"] = true;
  storageListener({ pausedSites: { newValue: { ...pausedSites } } }, "local");
  assert.equal(elements["paused-count"].textContent, "(1)");
  assert.equal(elements["page-auto-translate"].checked, false);
  assert.equal(elements["page-auto-translate"].disabled, false);
  assert.equal(elements["page-auto-translate-status"].hidden, true);
  await elements["paused-sites-list"].children[0].children[1].fire("click");
  assert.equal(elements["paused-count"].textContent, "");
  assert.equal(elements["page-auto-translate"].checked, true);
  assert.equal(elements["page-auto-translate"].disabled, false);
  elements["settings-back"].fire("click");
});

test("the interface font size updates immediately and is saved", async () => {
  assert.equal(rootStyles["--font-scale"], "0.99");
  elements["font-size"].value = "72";
  await elements["font-size"].fire("change", { target: elements["font-size"] });
  assert.equal(fontSize, 72);
  assert.equal(rootStyles["--font-scale"], "0.72");
  elements["font-size"].value = "108";
  await elements["font-size"].fire("change", { target: elements["font-size"] });
  assert.equal(fontSize, 108);
  assert.equal(rootStyles["--font-scale"], "1.08");
  storageListener({ fontSize: { newValue: 150 } }, "local");
  assert.equal(elements["font-size"].value, "108");
  assert.equal(rootStyles["--font-scale"], "1.08");
  storageListener({ fontSize: { newValue: 90 } }, "local");
  assert.equal(elements["font-size"].value, "90");
  assert.equal(rootStyles["--font-scale"], "0.9");
  storageListener({ fontSize: { newValue: undefined } }, "local");
  assert.equal(elements["font-size"].value, "90");
  assert.equal(rootStyles["--font-scale"], "0.9");
});

test("the interface theme is saved and follows changes from another extension page", async () => {
  assert.equal(context.document.documentElement.dataset.theme, "dark");
  elements["ui-theme"].value = "light";
  await elements["ui-theme"].fire("change", { target: elements["ui-theme"] });
  assert.equal(uiTheme, "light");
  assert.equal(context.document.documentElement.dataset.theme, "light");
  storageListener({ uiTheme: { newValue: "dark" } }, "local");
  assert.equal(elements["ui-theme"].value, "dark");
  assert.equal(context.document.documentElement.dataset.theme, "dark");
});

test("highlight appearance previews, persists and resets color and opacity together", async () => {
  elements["highlight-color"].value = "#ff6600";
  elements["highlight-color"].fire("input");
  assert.equal(elements["highlight-preview"].style.background, "rgba(255, 102, 0, 0.6)");
  assert.equal(highlightColor, "#8ab4ff");
  await new Promise((resolve) => setTimeout(resolve, 180));
  assert.equal(highlightColor, "#ff6600");
  assert.equal(elements["highlight-status"].textContent, "");
  assert.equal(elements["highlight-status"].hidden, true);
  elements["highlight-opacity"].value = "35";
  elements["highlight-opacity"].fire("input");
  assert.equal(elements["highlight-opacity-value"].textContent, "35%");
  assert.equal(elements["highlight-preview"].style.background, "rgba(255, 102, 0, 0.35)");
  await new Promise((resolve) => setTimeout(resolve, 180));
  assert.equal(highlightOpacity, 35);
  elements["highlight-opacity"].value = "0";
  await elements["highlight-opacity"].fire("change");
  assert.equal(highlightOpacity, 0);
  assert.equal(elements["highlight-preview"].style.background, "rgba(255, 102, 0, 0)");
  storageListener({ highlightOpacity: { newValue: 80 } }, "local");
  assert.equal(elements["highlight-opacity"].value, "80");
  assert.equal(elements["highlight-color"].value, "#ff6600");
  await elements["reset-highlight"].fire("click");
  assert.equal(highlightColor, "#d9f2b7");
  assert.equal(highlightOpacity, 100);
  assert.equal(elements["highlight-opacity-value"].textContent, "100%");
});

test("rapid picker edits keep the newer color visible while older saves complete", async () => {
  let releaseFirst, releaseSecond;
  highlightWriteGates.push(new Promise((resolve) => { releaseFirst = resolve; }));
  highlightWriteGates.push(new Promise((resolve) => { releaseSecond = resolve; }));
  elements["highlight-color"].value = "#ff0000";
  elements["highlight-color"].fire("input");
  const firstSave = elements["highlight-color"].fire("change");
  await flush();
  elements["highlight-color"].value = "#0000ff";
  elements["highlight-color"].fire("input");
  const secondSave = elements["highlight-color"].fire("change");
  releaseFirst();
  await firstSave;
  assert.equal(highlightColor, "#ff0000");
  assert.equal(elements["highlight-color"].value, "#0000ff");
  assert.equal(elements["highlight-preview"].style.background, "rgba(0, 0, 255, 1)");
  releaseSecond();
  await secondSave;
  assert.equal(highlightColor, "#0000ff");
  assert.equal(elements["highlight-color"].value, "#0000ff");
  await elements["reset-highlight"].fire("click");
});

test("settings open from the home icon and a new lookup leaves settings", async () => {
  elements.back.fire("click");
  assert.equal(elements["list-view"].hidden, false);
  elements["open-settings"].fire("click");
  assert.equal(elements["list-view"].hidden, true);
  assert.equal(elements["settings-view"].hidden, false);
  assert.equal(elements["page-title"].textContent, "设置");
  elements["settings-back"].fire("click");
  assert.equal(elements["list-view"].hidden, false);
  assert.equal(elements["settings-view"].hidden, true);
  elements["open-settings"].fire("click");
  storageListener({ pendingLookup: { newValue: { id: "request-from-settings", text: "learn", windowId: 37 } } }, "session");
  await flush();
  assert.equal(elements["settings-view"].hidden, true);
  assert.equal(elements["detail-view"].hidden, false);
});

test("the current site toggle mutes every page on that host and can restore it", async () => {
  elements.back.fire("click");
  elements["open-settings"].fire("click");
  await flush();
  assert.equal(elements["page-auto-translate"].disabled, false);
  assert.equal(elements["page-auto-translate"].checked, true);
  elements["page-auto-translate"].checked = false;
  await elements["page-auto-translate"].fire("change", { target: elements["page-auto-translate"] });
  assert.equal(pausedSites["example.com"], true);
  assert.equal(elements["paused-count"].textContent, "(1)");
  activePageUrl = "https://example.com/other";
  tabActivatedListener();
  await flush();
  assert.equal(elements["page-auto-translate"].checked, false);
  activePageUrl = "https://example.com/article";
  tabUpdatedListener();
  await flush();
  assert.equal(elements["page-auto-translate"].checked, false);
  elements["page-auto-translate"].checked = true;
  await elements["page-auto-translate"].fire("change", { target: elements["page-auto-translate"] });
  assert.equal(Object.hasOwn(pausedSites, "example.com"), false);
  assert.equal(elements["paused-count"].textContent, "");
  elements["settings-back"].fire("click");
});

test("a closed page can be restored from the settings list", async () => {
  elements["open-settings"].fire("click");
  await flush();
  disabledSelectionPages["https://example.com/article"] = true;
  storageListener({ disabledSelectionPages: { newValue: { ...disabledSelectionPages } } }, "local");
  assert.equal(elements["disabled-pages-list"].children.length, 1);
  await elements["disabled-pages-list"].children[0].children[1].fire("click");
  assert.equal(Object.hasOwn(disabledSelectionPages, "https://example.com/article"), false);
  assert.equal(elements["page-auto-translate"].checked, true);
  assert.equal(elements["disabled-pages-list"].children[0].textContent, "暂无关闭弹窗的网页。");
  elements["settings-back"].fire("click");
});

test("the PDF reader opens from the sidebar", async () => {
  await elements["open-pdf-reader"].fire("click");
  assert.equal(createdTabUrl, "chrome-extension://test/pdf-reader.html");
});

test("sidebar lookup uses on-device translation after online rate limiting", async () => {
  elements["lookup-input"].value = "A limited phrase.";
  elements["lookup-form"].fire("submit");
  await flush();
  assert.equal(elements["detail-meaning"].textContent, "受限短语");
  assert.equal(elements["translation-section"].hidden, false);
  assert.ok(calls.some((call) => call.type === "CACHE_TRANSLATION" && call.meaning === "受限短语"));
});

test("a highlighted word request locates its saved row even when search hides it", async () => {
  favorites.develop = { text: "develop", word: "develop", meaning: "发展", savedAt: 2 };
  storageListener({ favorites: { newValue: { ...favorites } } }, "local");
  elements.search.value = "no-match";
  elements.search.fire("input", { target: elements.search });
  storageListener({ pendingFavorite: { newValue: { id: "favorite-1", key: "develop", windowId: 37 } } }, "session");
  await flush();
  assert.equal(elements["list-view"].hidden, false);
  assert.equal(elements.search.value, "");
  assert.ok(elements.list.children.some((row) => row.className.includes("located")
    && row.children.some((child) => child.className === "row-open" && child.children[0].textContent === "develop")));
});

test("bilingual examples with the same Chinese translation appear only once", async () => {
  elements["lookup-input"].value = "carp";
  elements["lookup-form"].fire("submit");
  await flush();
  assert.equal(elements["corpus-examples"].children.length, 2);
  assert.equal(elements["corpus-examples"].children[0].children[0].textContent, "Fish like carp and trout live in fresh water.");
  assert.equal(elements["corpus-examples"].children[1].children[1].textContent, "鲤鱼可以生活在河流中。");
});

test("a saved word can be deleted from its detail view", async () => {
  elements.back.fire("click");
  const row = elements.list.children.find((item) => item.children.some((child) => child.className === "row-open"
    && child.children[0].textContent === "develop"));
  assert.equal(row.children.some((child) => child.className === "row-delete"), false);
  row.children.find((child) => child.className === "row-open").fire("click");
  await flush();
  assert.equal(elements["detail-delete"].hidden, false);
  await elements["detail-delete"].fire("click");
  assert.equal(Object.hasOwn(favorites, "develop"), false);
  assert.equal(elements["list-view"].hidden, false);
  assert.ok(!elements.list.children.some((item) => item.children.some((child) => child.className === "row-open"
    && child.children[0].textContent === "develop")));
});


test("selection and favorite appearance controls save and reset independently by mode", async () => {
  assert.equal(elements["page-highlight-color"].value, "#8ab4ff");
  const oldFavoriteColor = highlightColor, oldFavoriteOpacity = highlightOpacity;
  elements["page-highlight-color"].value = "#ffeeaa";
  elements["page-highlight-opacity"].value = "45";
  await elements["page-highlight-color"].fire("change");
  assert.equal(pageHighlightColor, "#ffeeaa");
  assert.equal(pageHighlightOpacity, 45);
  assert.equal(elements["page-highlight-status"].hidden, true);
  assert.equal(elements["page-highlight-status"].textContent, "");
  assert.equal(highlightColor, oldFavoriteColor);
  assert.equal(highlightOpacity, oldFavoriteOpacity);
  elements["highlight-color"].value = "#227799";
  await elements["highlight-color"].fire("change");
  assert.equal(highlightColor, "#227799");
  assert.equal(pageHighlightColor, "#ffeeaa");
  context.applyWorkMode("highlight");
  assert.equal(elements["page-highlight-settings"].hidden, false);
  assert.equal(elements["favorite-highlight-settings"].hidden, true);
  await elements["reset-page-highlight"].fire("click");
  assert.equal(pageHighlightColor, "#d9f2b7");
  assert.equal(highlightColor, "#227799");
  context.applyWorkMode("translate");
  assert.equal(elements["page-highlight-settings"].hidden, true);
  assert.equal(elements["favorite-highlight-settings"].hidden, false);
  context.applyWorkMode("silent");
  assert.equal(elements["page-highlight-settings"].hidden, true);
  assert.equal(elements["favorite-highlight-settings"].hidden, true);
  context.applyWorkMode("translate");
  for (const [control, status] of [["highlight-color", "highlight-status"], ["page-highlight-color", "page-highlight-status"]]) {
    const previous = elements[control].value;
    failNextAppearance = true;
    elements[control].value = "#556677";
    await elements[control].fire("change");
    assert.equal(elements[control].value, previous);
    assert.equal(elements[status].hidden, false);
    assert.equal(elements[status].textContent, "保存失败，请重试");
    elements[control].value = "#667788";
    await elements[control].fire("change");
    assert.equal(elements[status].hidden, true);
    assert.equal(elements[status].textContent, "");
  }
});
