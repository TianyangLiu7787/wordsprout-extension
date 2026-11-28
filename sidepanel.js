"use strict";

const matcher = globalThis.WordSproutMatcher;
const DEFAULT_HIGHLIGHT = matcher.highlightAppearance();
// Stored values retain the original scale: new 100% equals the old 90%.
const FONT_SIZES = new Set([72, 81, 90, 99, 108]);
const state = {
  workMode: "silent",
  favorites: {}, pausedSites: {}, disabledSelectionPages: {}, autoTranslateChinese: false, showListNotes: false, fontSize: 90, uiTheme: "dark", selected: new Set(), selecting: false,
  activeWord: null, lookupEntry: null, search: "", locatedFavorite: null, settingsOpen: false, currentPageKey: "",
  noteDraftWord: null, noteDraft: "", noteDirty: false,
  highlightColor: DEFAULT_HIGHLIGHT.color, highlightOpacity: DEFAULT_HIGHLIGHT.opacity,
  pageHighlightColor: DEFAULT_HIGHLIGHT.color, pageHighlightOpacity: DEFAULT_HIGHLIGHT.opacity,
  pendingTranslation: false, pendingDetails: false,
  lookupError: "", corpusExamples: [], aiSettings: null, aiBusy: false
};
const $ = (selector) => document.querySelector(selector);
let toastTimer;
let lookupVersion = 0;
let pageContextVersion = 0;
let lastPendingId = "";
let highlightDraft = null;
let highlightSaveTimer;
let highlightWriteQueue = Promise.resolve();
let lastQueuedHighlightDraft = null;
let pageAppearanceDraft = null, pageAppearanceTimer, pageAppearanceWrites = Promise.resolve();
const windowIdPromise = chrome.windows?.getCurrent
  ? chrome.windows.getCurrent().then((win) => win.id).catch(() => null) : Promise.resolve(null);

const favoritesReady = chrome.storage.local.get(["workMode", "favorites", "pausedSites", "disabledSelectionPages", "autoTranslateChinese", "showListNotes", "fontSize", "uiTheme", "highlightColor", "highlightOpacity", "pageHighlightColor", "pageHighlightOpacity"]).then(({ workMode, favorites = {}, pausedSites = {}, disabledSelectionPages = {}, autoTranslateChinese = false, showListNotes = false, fontSize = 90, uiTheme = "dark", highlightColor, highlightOpacity, pageHighlightColor, pageHighlightOpacity }) => {
  state.workMode = matcher.normalizeWorkMode(workMode);
  state.favorites = favorites;
  state.pausedSites = pausedSites;
  state.disabledSelectionPages = disabledSelectionPages;
  state.autoTranslateChinese = Boolean(autoTranslateChinese);
  state.showListNotes = Boolean(showListNotes);
  $("#auto-chinese").checked = state.autoTranslateChinese;
  applyFontSize(fontSize);
  applyTheme(uiTheme);
  applyHighlightPreferences(highlightColor, highlightOpacity, !highlightDraft);
  applyPageAppearance(pageHighlightColor ?? highlightColor, pageHighlightOpacity ?? highlightOpacity);
  render();
});

(chrome.storage.session || chrome.storage.local).get("pendingLookup").then(({ pendingLookup }) => consumePending(pendingLookup));
(chrome.storage.session || chrome.storage.local).get("pendingFavorite").then(({ pendingFavorite }) => consumePendingFavorite(pendingFavorite));

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.syncOwner?.oldValue && changes.syncOwner.oldValue !== changes.syncOwner.newValue) {
    lookupVersion++;
    state.activeWord = state.lookupEntry = state.noteDraftWord = null;
    state.noteDraft = ""; state.noteDirty = false;
    state.selected.clear(); state.selecting = false;
  }
  if (area === "session" && changes.pendingLookup?.newValue) {
    consumePending(changes.pendingLookup.newValue);
    return;
  }
  if (area === "session" && changes.pendingFavorite?.newValue) {
    consumePendingFavorite(changes.pendingFavorite.newValue);
    return;
  }
  if (area !== "local") return;
  if (changes.workMode) applyWorkMode(changes.workMode.newValue);
  if (changes.favorites) {
    state.favorites = changes.favorites.newValue || {};
    if (state.activeWord === state.noteDraftWord && !state.noteDirty) {
      state.noteDraft = state.favorites[state.activeWord]?.note || "";
    }
    for (const key of state.selected) if (!Object.hasOwn(state.favorites, key)) state.selected.delete(key);
    if (state.activeWord && !Object.hasOwn(state.favorites, state.activeWord)
        && matcher.keyFor(state.lookupEntry?.text) !== state.activeWord) state.activeWord = null;
    render();
  }
  if (changes.pausedSites) {
    state.pausedSites = changes.pausedSites.newValue || {};
    renderPausedSites();
    renderPageSetting();
  }
  if (changes.disabledSelectionPages) {
    state.disabledSelectionPages = changes.disabledSelectionPages.newValue || {};
    renderPageSetting();
    renderDisabledPages();
  }
  if (changes.autoTranslateChinese) {
    state.autoTranslateChinese = Boolean(changes.autoTranslateChinese.newValue);
    $("#auto-chinese").checked = state.autoTranslateChinese;
  }
  if (changes.showListNotes) {
    state.showListNotes = Boolean(changes.showListNotes.newValue);
    $("#show-list-notes").checked = state.showListNotes;
    if (!state.settingsOpen && !state.activeWord) renderList();
  }
  if (changes.fontSize) applyFontSize(changes.fontSize.newValue);
  if (changes.uiTheme) applyTheme(changes.uiTheme.newValue);
  if (changes.highlightColor || changes.highlightOpacity) {
    applyHighlightPreferences(
      changes.highlightColor ? changes.highlightColor.newValue : state.highlightColor,
      changes.highlightOpacity ? changes.highlightOpacity.newValue : state.highlightOpacity,
      !highlightDraft
    );
  }
  if (changes.pageHighlightColor || changes.pageHighlightOpacity) {
    applyPageAppearance(changes.pageHighlightColor ? changes.pageHighlightColor.newValue : state.pageHighlightColor,
      changes.pageHighlightOpacity ? changes.pageHighlightOpacity.newValue : state.pageHighlightOpacity);
  }
});

function renderPageAppearance() {
  const a = matcher.highlightAppearance($("#page-highlight-color").value, $("#page-highlight-opacity").value);
  $("#page-highlight-opacity-value").textContent = a.opacity + "%";
  $("#page-highlight-preview").style.background = a.background;
  return a;
}

function applyPageAppearance(color, opacity) {
  const a = matcher.highlightAppearance(color, opacity);
  state.pageHighlightColor = a.color; state.pageHighlightOpacity = a.opacity;
  if (pageAppearanceDraft) return;
  $("#page-highlight-color").value = a.color;
  $("#page-highlight-opacity").value = String(a.opacity);
  renderPageAppearance();
}

function setPageAppearanceStatus(text) {
  $("#page-highlight-status").textContent = text;
  $("#page-highlight-status").hidden = !text;
}

function savePageAppearance() {
  clearTimeout(pageAppearanceTimer);
  const draft = pageAppearanceDraft = renderPageAppearance();
  setPageAppearanceStatus("正在保存…");
  pageAppearanceWrites = pageAppearanceWrites.then(async () => {
    try {
      await chrome.storage.local.set({ pageHighlightColor: draft.color, pageHighlightOpacity: draft.opacity });
      if (pageAppearanceDraft === draft) {
        pageAppearanceDraft = null; applyPageAppearance(draft.color, draft.opacity); setPageAppearanceStatus("");
      }
    } catch (error) {
      if (pageAppearanceDraft === draft) {
        pageAppearanceDraft = null; applyPageAppearance(state.pageHighlightColor, state.pageHighlightOpacity);
        setPageAppearanceStatus("保存失败，请重试");
      }
    }
  });
  return pageAppearanceWrites;
}

for (const id of ["#page-highlight-color", "#page-highlight-opacity"]) {
  $(id).addEventListener("input", () => {
    pageAppearanceDraft = renderPageAppearance(); setPageAppearanceStatus("正在保存…");
    clearTimeout(pageAppearanceTimer); pageAppearanceTimer = setTimeout(savePageAppearance, 120);
  });
  $(id).addEventListener("change", savePageAppearance);
}
$("#reset-page-highlight").addEventListener("click", () => {
  $("#page-highlight-color").value = DEFAULT_HIGHLIGHT.color;
  $("#page-highlight-opacity").value = String(DEFAULT_HIGHLIGHT.opacity);
  return savePageAppearance();
});

function renderHighlightPreview() {
  const appearance = matcher.highlightAppearance($("#highlight-color").value, $("#highlight-opacity").value);
  $("#highlight-opacity-value").textContent = appearance.opacity + "%";
  $("#highlight-preview").style.background = appearance.background;
  $("#highlight-preview").style.boxShadow = "inset 0 -2px " + appearance.underline;
  return appearance;
}

function applyHighlightPreferences(color, opacity, updateControls = true) {
  const appearance = matcher.highlightAppearance(color, opacity);
  state.highlightColor = appearance.color;
  state.highlightOpacity = appearance.opacity;
  if (!updateControls) return;
  if ($("#highlight-color").value !== appearance.color) $("#highlight-color").value = appearance.color;
  if ($("#highlight-opacity").value !== String(appearance.opacity)) $("#highlight-opacity").value = String(appearance.opacity);
  renderHighlightPreview();
}

function setHighlightStatus(message) {
  $("#highlight-status").textContent = message;
  $("#highlight-status").hidden = !message;
}

function queueHighlightPreferences() {
  highlightDraft = renderHighlightPreview();
  setHighlightStatus("正在保存…");
  clearTimeout(highlightSaveTimer);
  highlightSaveTimer = setTimeout(() => {
    highlightSaveTimer = null;
    saveHighlightPreferences();
  }, 120);
}

function saveHighlightPreferences() {
  clearTimeout(highlightSaveTimer);
  highlightSaveTimer = null;
  const appearance = renderHighlightPreview();
  if (!highlightDraft && appearance.color === state.highlightColor && appearance.opacity === state.highlightOpacity) {
    setHighlightStatus("");
    return highlightWriteQueue;
  }
  if (!highlightDraft || appearance.color !== highlightDraft.color || appearance.opacity !== highlightDraft.opacity) {
    highlightDraft = appearance;
  }
  const draft = highlightDraft;
  if (lastQueuedHighlightDraft === draft) return highlightWriteQueue;
  lastQueuedHighlightDraft = draft;
  setHighlightStatus("正在保存…");
  // Serialize writes and keep a newer picker draft visible while an older
  // write completes. Storage notifications must not move the picker backwards.
  highlightWriteQueue = highlightWriteQueue.then(async () => {
    try {
      await chrome.storage.local.set({ highlightColor: draft.color, highlightOpacity: draft.opacity });
      if (highlightDraft === draft) {
        highlightDraft = null;
        applyHighlightPreferences(draft.color, draft.opacity);
        setHighlightStatus("");
      }
    } catch (error) {
      if (highlightDraft === draft) {
        highlightDraft = null;
        applyHighlightPreferences(state.highlightColor, state.highlightOpacity);
        setHighlightStatus("保存失败，请重试");
        toast(error.message || "无法保存高亮外观设置");
      }
    } finally {
      if (lastQueuedHighlightDraft === draft) lastQueuedHighlightDraft = null;
    }
  });
  return highlightWriteQueue;
}

for (const selector of ["#highlight-color", "#highlight-opacity"]) {
  $(selector).addEventListener("input", queueHighlightPreferences);
  $(selector).addEventListener("change", saveHighlightPreferences);
}
$("#reset-highlight").addEventListener("click", async () => {
  $("#highlight-color").value = DEFAULT_HIGHLIGHT.color;
  $("#highlight-opacity").value = String(DEFAULT_HIGHLIGHT.opacity);
  await saveHighlightPreferences();
});

chrome.tabs.onActivated?.addListener(() => {
  if (state.settingsOpen) refreshCurrentPageSetting();
});
chrome.tabs.onUpdated?.addListener(() => {
  if (state.settingsOpen) refreshCurrentPageSetting();
});

$("#auto-chinese").addEventListener("change", async (event) => {
  try { await chrome.storage.local.set({ autoTranslateChinese: event.target.checked }); }
  catch (error) { toast(error.message); event.target.checked = state.autoTranslateChinese; }
});

$("#show-list-notes").addEventListener("change", async (event) => {
  const checkbox = event.target;
  const showListNotes = checkbox.checked;
  checkbox.disabled = true;
  try {
    await chrome.storage.local.set({ showListNotes });
    state.showListNotes = showListNotes;
    renderList();
  } catch (error) {
    checkbox.checked = state.showListNotes;
    toast(error.message || "无法保存笔记显示设置");
  } finally { checkbox.disabled = false; }
});

function applyFontSize(value) {
  const size = Number(value);
  // Keep existing 90% installations at the same physical size; snap other
  // legacy choices to the nearest available step without rewriting storage.
  state.fontSize = FONT_SIZES.has(size) ? size : Number.isFinite(size) && size > 0
    ? [...FONT_SIZES].reduce((nearest, next) => Math.abs(next - size) < Math.abs(nearest - size) ? next : nearest) : 90;
  document.documentElement.style.setProperty("--font-scale", String(state.fontSize / 100));
  $("#font-size").value = String(state.fontSize);
}

function applyTheme(value) {
  state.uiTheme = value === "light" ? "light" : "dark";
  document.documentElement.dataset.theme = state.uiTheme;
  $("#ui-theme").value = state.uiTheme;
}

$("#ui-theme").addEventListener("change", async (event) => {
  const previous = state.uiTheme;
  applyTheme(event.target.value);
  try { await chrome.storage.local.set({ uiTheme: state.uiTheme }); }
  catch (error) { applyTheme(previous); toast(error.message || "无法保存界面模式"); }
});

$("#font-size").addEventListener("change", async (event) => {
  const previous = state.fontSize;
  applyFontSize(event.target.value);
  try { await chrome.storage.local.set({ fontSize: state.fontSize }); }
  catch (error) { applyFontSize(previous); toast(error.message); }
});

async function getActivePageContext() {
  const windowId = await windowIdPromise;
  const query = windowId === null ? { active: true, currentWindow: true } : { active: true, windowId };
  let [tab] = await chrome.tabs.query(query);
  if (tab?.url === chrome.runtime.getURL("sidepanel.html")) {
    const { readingTabId } = await (chrome.storage.session || chrome.storage.local).get("readingTabId");
    if (readingTabId != null) tab = await chrome.tabs.get(readingTabId);
  }
  if (!Number.isInteger(tab?.id)) throw new Error("当前标签页不可用");
  const page = await chrome.tabs.sendMessage(tab.id, { type: "GET_PAGE_CONTEXT" }, { frameId: 0 });
  const key = matcher.pageKeyFor(page?.url);
  if (!key) throw new Error("此页面不支持自动划词设置");
  return key;
}

function renderPageSetting() {
  const key = state.currentPageKey;
  const checkbox = $("#page-auto-translate");
  const status = $("#page-auto-translate-status");
  if (!key) {
    checkbox.disabled = true;
    status.textContent = "当前网页不可用，请在普通网页刷新后重试。";
    status.hidden = false;
    return;
  }
  const pausedSite = Boolean(state.pausedSites[new URL(key).hostname]);
  checkbox.checked = !pausedSite && !Boolean(state.disabledSelectionPages[key]);
  checkbox.disabled = state.workMode !== "translate";
  status.textContent = state.disabledSelectionPages[key] && !pausedSite
    ? "此页面保留了旧版单页关闭设置。开启后会恢复本站所有页面的自动弹卡。" : "";
  status.hidden = !status.textContent;
}

function renderDisabledPages() {
  const keys = Object.keys(state.disabledSelectionPages).filter((key) => state.disabledSelectionPages[key]).sort();
  $("#disabled-pages-count").textContent = keys.length ? "(" + keys.length + ")" : "";
  const list = $("#disabled-pages-list");
  list.replaceChildren();
  if (!keys.length) {
    const empty = document.createElement("p");
    empty.textContent = "暂无关闭弹窗的网页。";
    list.append(empty);
    return;
  }
  for (const key of keys) {
    const row = document.createElement("div");
    row.className = "paused-site-row";
    const label = document.createElement("span");
    label.textContent = key.replace(/^https?:\/\//, "");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "恢复";
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        const disabledSelectionPages = { ...state.disabledSelectionPages };
        delete disabledSelectionPages[key];
        await chrome.storage.local.set({ disabledSelectionPages });
      } catch (error) { toast(error.message); button.disabled = false; }
    });
    row.append(label, button);
    list.append(row);
  }
}

async function refreshCurrentPageSetting() {
  const version = ++pageContextVersion;
  state.currentPageKey = "";
  $("#page-auto-translate").disabled = true;
  $("#page-auto-translate-status").hidden = true;
  try {
    const key = await getActivePageContext();
    if (version !== pageContextVersion || !state.settingsOpen) return;
    state.currentPageKey = key;
    renderPageSetting();
  } catch {
    if (version !== pageContextVersion || !state.settingsOpen) return;
    renderPageSetting();
  }
}

$("#page-auto-translate").addEventListener("change", async (event) => {
  const key = state.currentPageKey;
  if (!key) return;
  const checkbox = event.target;
  checkbox.disabled = true;
  try {
    if (await getActivePageContext() !== key) {
      refreshCurrentPageSetting();
      throw new Error("当前网页已切换，请重试");
    }
    const hostname = new URL(key).hostname;
    const pausedSites = { ...state.pausedSites };
    const disabledSelectionPages = { ...state.disabledSelectionPages };
    if (checkbox.checked) {
      delete pausedSites[hostname];
      for (const page of Object.keys(disabledSelectionPages)) {
        try { if (new URL(page).hostname === hostname) delete disabledSelectionPages[page]; } catch { /* Keep malformed legacy data untouched. */ }
      }
    } else pausedSites[hostname] = true;
    await chrome.storage.local.set({ pausedSites, disabledSelectionPages });
    state.pausedSites = pausedSites;
    state.disabledSelectionPages = disabledSelectionPages;
    renderPageSetting();
  } catch (error) {
    checkbox.checked = !Boolean(state.pausedSites[new URL(key).hostname]) && !Boolean(state.disabledSelectionPages[key]);
    toast(error.message);
    renderPageSetting();
  }
});

async function consumePending(pending) {
  if (!pending?.id || pending.id === lastPendingId) return;
  const currentWindowId = await windowIdPromise;
  if (currentWindowId !== null && pending.windowId !== undefined && pending.windowId !== currentWindowId) return;
  lastPendingId = pending.id;
  (chrome.storage.session || chrome.storage.local).remove("pendingLookup").catch(() => {});
  $("#lookup-input").value = pending.text || "";
  if (pending.tooLong) {
    toast("选中内容超过 500 字，请缩短后再翻译");
    return;
  }
  startLookup(pending.text || "", pending.sourcePage);
}

let lastPendingFavoriteId = "";
async function consumePendingFavorite(pending) {
  if (!pending?.id || pending.id === lastPendingFavoriteId) return;
  const currentWindowId = await windowIdPromise;
  if (currentWindowId !== null && pending.windowId !== undefined && pending.windowId !== currentWindowId) return;
  lastPendingFavoriteId = pending.id;
  (chrome.storage.session || chrome.storage.local).remove("pendingFavorite").catch(() => {});
  await favoritesReady;
  const key = matcher.keyFor(pending.key);
  if (!Object.hasOwn(state.favorites, key)) {
    toast("这条收藏已被删除");
    return;
  }
  lookupVersion++;
  state.activeWord = null;
  state.lookupEntry = null;
  state.settingsOpen = false;
  state.search = "";
  state.selecting = false;
  state.selected.clear();
  state.locatedFavorite = key;
  $("#search").value = "";
  render();
}

$("#search").addEventListener("input", (event) => {
  state.search = event.target.value.trim().toLowerCase();
  state.locatedFavorite = null;
  renderList();
});

$("#lookup-input").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    $("#lookup-form").requestSubmit();
  }
});

$("#lookup-form").addEventListener("submit", (event) => {
  event.preventDefault();
  startLookup($("#lookup-input").value);
});

$("#open-pdf-reader").addEventListener("click", async () => {
  try { await chrome.tabs.create({ url: chrome.runtime.getURL("pdf-reader.html") }); }
  catch (error) { toast(error.message || "无法打开 PDF 阅读器"); }
});

function startLookup(rawText, sourcePage = null) {
  if (state.workMode !== "translate") {
    const key = matcher.keyFor(rawText);
    if (!Object.hasOwn(state.favorites, key)) { toast("请在设置中切换到翻译模式后查词"); return; }
    lookupVersion++;
    state.activeWord = key;
    state.lookupEntry = null;
    state.settingsOpen = false;
    state.pendingTranslation = state.pendingDetails = false;
    state.lookupError = "";
    state.noteDraftWord = key;
    state.noteDraft = state.favorites[key].note || "";
    state.noteDirty = false;
    render();
    return;
  }
  const text = matcher.normalizeQuery(rawText);
  if (!text) {
    toast("请输入不超过 500 字的英文或中文内容");
    return;
  }
  const key = matcher.keyFor(text);
  state.settingsOpen = false;
  state.locatedFavorite = null;
  const version = ++lookupVersion;
  const saved = Object.hasOwn(state.favorites, key) ? state.favorites[key] : null;
  const needsTranslation = !saved?.meaning;
  const word = matcher.normalizeWord(text);
  state.activeWord = key;
  state.noteDraftWord = key;
  state.noteDraft = saved?.note || "";
  state.noteDirty = false;
  state.lookupEntry = saved ? null : { text, word: text, meaning: "", phonetic: "", definition: "", examples: [], localSenses: [], dictionarySenses: [], audio: [], direction: matcher.directionFor(text), sourcePage: matcher.normalizeSourcePage(sourcePage) };
  state.pendingTranslation = needsTranslation;
  state.pendingDetails = Boolean(word && !saved?.dictionarySenses?.length);
  state.lookupError = "";
  state.corpusExamples = [];
  closeEdit();
  render();

  if (needsTranslation) {
    lookupWithFallback(text).then((entry) => {
      if (version !== lookupVersion) return;
      state.lookupEntry = { ...state.lookupEntry, ...entry,
        sourcePage: state.lookupEntry?.sourcePage || null,
        phonetic: state.lookupEntry?.phonetic || entry.phonetic || "",
        definition: state.lookupEntry?.definition || entry.definition || "",
        examples: state.lookupEntry?.examples?.length ? state.lookupEntry.examples : entry.examples || [],
        localSenses: state.lookupEntry?.localSenses?.length ? state.lookupEntry.localSenses : entry.localSenses || [],
        localHeadword: state.lookupEntry?.localHeadword || entry.localHeadword || "",
        dictionarySenses: state.lookupEntry?.dictionarySenses?.length ? state.lookupEntry.dictionarySenses : entry.dictionarySenses || [],
        audio: state.lookupEntry?.audio?.length ? state.lookupEntry.audio : entry.audio || [] };
      state.pendingTranslation = false;
      state.lookupError = "";
      renderDetail();
      enrichIfSaved();
    }).catch((error) => {
      if (version !== lookupVersion) return;
      state.pendingTranslation = false;
      state.lookupError = error.message;
      renderDetail();
    });
  }

  if (word && !saved?.localSenses?.length) {
    send({ type: "LOCAL_WORD_DETAILS", word }).then((details) => {
      if (version !== lookupVersion || !details) return;
      state.lookupEntry = {
        ...(state.lookupEntry || { text, word: text }),
        phonetic: state.lookupEntry?.phonetic || details.phonetic,
        localSenses: details.localSenses || [], localHeadword: details.localHeadword || ""
      };
      renderDetail();
      enrichIfSaved();
    }).catch(() => {});
  }

  if (state.pendingDetails) {
    send({ type: "WORD_DETAILS", word }).then((details) => {
      if (version !== lookupVersion) return;
      state.lookupEntry = { ...(state.lookupEntry || { text, word: text }), ...details };
      state.pendingDetails = false;
      renderDetail();
      enrichIfSaved();
    }).catch(() => {
      if (version !== lookupVersion) return;
      state.pendingDetails = false;
      renderDetail();
    });
  }

  if (word) {
    send({ type: "EXAMPLE_SENTENCES", word }).then((examples) => {
      if (version !== lookupVersion) return;
      state.corpusExamples = Array.isArray(examples) ? examples : [];
      renderCorpusExamples();
    }).catch(() => {
      if (version !== lookupVersion) return;
      state.corpusExamples = [];
      renderCorpusExamples();
    });
  }
}

function enrichIfSaved() {
  const entry = getActiveEntry();
  if (entry && Object.hasOwn(state.favorites, state.activeWord)) {
    send({ type: "ENRICH_FAVORITE", entry }).catch(() => {});
  }
}

$("#select-toggle").addEventListener("click", () => {
  state.selecting = !state.selecting;
  state.selected.clear();
  renderList();
});

$("#select-all").addEventListener("click", () => {
  const visible = getVisibleKeys();
  if (visible.every((key) => state.selected.has(key))) {
    for (const key of visible) state.selected.delete(key);
  } else {
    for (const key of visible) state.selected.add(key);
  }
  renderList();
});

$("#delete").addEventListener("click", async () => {
  const keys = [...state.selected];
  if (!keys.length || !confirm(`删除选中的 ${keys.length} 条收藏？`)) return;
  try {
    await send({ type: "DELETE_FAVORITES", words: keys });
    state.selected.clear();
    state.selecting = false;
    renderList();
    toast(`已删除 ${keys.length} 条收藏`);
  } catch (error) { toast(error.message); }
});

$("#export").addEventListener("click", exportCsv);
$("#open-settings").addEventListener("click", () => {
  state.settingsOpen = true;
  render();
  refreshCurrentPageSetting();
});
$("#settings-back").addEventListener("click", () => {
  pageContextVersion++;
  state.settingsOpen = false;
  state.currentPageKey = "";
  render();
});
$("#back").addEventListener("click", () => {
  lookupVersion++;
  state.activeWord = null;
  state.lookupEntry = null;
  render();
});
$("#detail-speak").addEventListener("click", () => {
  const entry = getActiveEntry();
  if (entry) speak(entry.text || entry.word, entry.audio);
});
$("#detail-save").addEventListener("click", async () => {
  const key = state.activeWord;
  const entry = getActiveEntry();
  if (!key || !entry || Object.hasOwn(state.favorites, key)) return;
  const button = $("#detail-save");
  button.disabled = true;
  try {
    const result = await send({ type: "TOGGLE_FAVORITE", entry });
    if (result.saved) Object.defineProperty(state.favorites, key, { value: result.entry, enumerable: true, configurable: true, writable: true });
    toast(result.saved ? "已加入收藏夹" : "收藏失败，请重试");
    render();
  } catch (error) { toast(error.message); }
  finally { button.disabled = Object.hasOwn(state.favorites, key); }
});
$("#detail-delete").addEventListener("click", async () => {
  const key = state.activeWord;
  if (!key || !Object.hasOwn(state.favorites, key)) return;
  const display = state.favorites[key].text || state.favorites[key].word || key;
  if (!confirm(`确定删除“${display}”？`)) return;
  const button = $("#detail-delete");
  button.disabled = true;
  try {
    await send({ type: "DELETE_FAVORITES", words: [key] });
    delete state.favorites[key];
    state.selected.delete(key);
    if (state.locatedFavorite === key) state.locatedFavorite = null;
    state.activeWord = null;
    state.lookupEntry = null;
    state.noteDraftWord = null;
    state.noteDirty = false;
    lookupVersion++;
    render();
    toast(`已删除 ${display}`);
  } catch (error) { toast(error.message); }
  finally { button.disabled = false; }
});
const highlightSavingKeys = new Set();
$("#detail-highlight").addEventListener("change", async (event) => {
  const key = state.activeWord;
  if (!key || !Object.hasOwn(state.favorites, key) || highlightSavingKeys.has(key)) return;
  const enabled = event.target.checked;
  highlightSavingKeys.add(key);
  $("#detail-highlight").disabled = true;
  try {
    await send({ type: "UPDATE_FAVORITE_HIGHLIGHT", word: key, enabled });
    toast(enabled ? "已开启此收藏的网页高亮" : "已关闭高亮，收藏仍保留");
  } catch (error) { toast(error.message); }
  finally {
    highlightSavingKeys.delete(key);
    if (state.activeWord === key && !state.settingsOpen) renderDetail();
  }
});

$("#detail-source").addEventListener("click", async () => {
  const entry = state.favorites[state.activeWord];
  const source = matcher.normalizeSourcePage(entry?.sourcePage);
  if (!source) { toast("这条收藏没有记录来源页面"); return; }
  try {
    const windowId = await windowIdPromise;
    await chrome.tabs.create({ url: source.url, ...(windowId === null ? {} : { windowId }) });
  } catch (error) { toast(error.message || "无法打开收藏来源页面"); }
});
$("#edit-meaning").addEventListener("click", () => {
  $("#meaning-input").value = getActiveEntry()?.meaning || "";
  $("#meaning-form").hidden = false;
  $("#edit-meaning").hidden = true;
  $("#meaning-input").focus();
});
$("#cancel-edit").addEventListener("click", closeEdit);
$("#meaning-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    await send({ type: "UPDATE_MEANING", word: state.activeWord, meaning: $("#meaning-input").value });
    closeEdit();
    toast("译文已保存");
  } catch (error) { toast(error.message); }
});
$("#save-note").addEventListener("click", async () => {
  if (!state.activeWord || !Object.hasOwn(state.favorites, state.activeWord)) return;
  const button = $("#save-note");
  const word = state.activeWord;
  const note = $("#note-input").value;
  button.disabled = true;
  try {
    await send({ type: "UPDATE_NOTE", word, note });
    if (state.noteDraftWord === word && state.noteDraft === note) state.noteDirty = false;
    toast("笔记已保存");
  } catch (error) { toast(error.message); }
  finally { button.disabled = false; }
});
$("#note-input").addEventListener("input", (event) => {
  state.noteDraftWord = state.activeWord;
  state.noteDraft = event.target.value;
  state.noteDirty = true;
});

function closeEdit() {
  $("#meaning-form").hidden = true;
  $("#edit-meaning").hidden = false;
}

function getVisibleKeys() {
  return Object.keys(state.favorites)
    .filter((key) => {
      const entry = state.favorites[key];
      return !state.search || key.includes(state.search)
        || (entry.text || entry.word || "").toLowerCase().includes(state.search)
        || (entry.meaning || "").toLowerCase().includes(state.search)
        || (entry.note || "").toLowerCase().includes(state.search);
    })
    .sort((a, b) => (state.favorites[b].savedAt || 0) - (state.favorites[a].savedAt || 0) || a.localeCompare(b));
}

function render() {
  renderWorkMode();
  const view = state.settingsOpen ? "settings" : state.activeWord ? "detail" : "list";
  $("#count").textContent = `${Object.keys(state.favorites).length} 条收藏`;
  $("#count").hidden = view !== "list";
  $("#open-settings").hidden = view !== "list";
  $("#page-title").textContent = view === "settings" ? "设置" : "我的收藏夹";
  $("#list-view").hidden = view !== "list";
  $("#settings-view").hidden = view !== "settings";
  $("#detail-view").hidden = view !== "detail";
  if (view === "detail") renderDetail();
  else if (view === "settings") {
    renderPausedSites();
    renderDisabledPages();
    renderPageSetting();
  }
  else renderList();
}

function renderList() {
  renderWorkMode();
  renderPausedSites();
  $("#show-list-notes").checked = state.showListNotes;
  const keys = getVisibleKeys();
  const list = $("#list");
  list.replaceChildren();
  $("#select-toggle").textContent = state.selecting ? "完成" : "多选";
  $("#select-all").hidden = !state.selecting || !keys.length;
  $("#select-all").textContent = keys.length && keys.every((key) => state.selected.has(key)) ? "取消全选" : "全选";
  $("#delete").disabled = !state.selected.size;
  $("#delete").textContent = state.selected.size ? `删除 (${state.selected.size})` : "删除";
  $("#export").disabled = !Object.keys(state.favorites).length;
  $("#selection-count").hidden = !state.selecting;
  $("#selection-count").textContent = `已选 ${state.selected.size} 条`;

  for (const key of keys) {
    const entry = state.favorites[key];
    const display = entry.text || entry.word || key;
    const row = document.createElement("div");
    row.className = `word-row${state.selected.has(key) ? " selected" : ""}${state.locatedFavorite === key ? " located" : ""}`;
    if (state.selecting) {
      const check = document.createElement("input");
      check.type = "checkbox";
      check.className = "row-check";
      check.checked = state.selected.has(key);
      check.setAttribute("aria-label", `选择 ${display}`);
      check.addEventListener("change", () => toggleSelected(key));
      row.append(check);
    }
    const open = document.createElement("button");
    open.type = "button";
    open.className = "row-open";
    const title = document.createElement("span");
    title.className = "row-word";
    title.textContent = display;
    const meaning = document.createElement("span");
    meaning.className = "row-meaning";
    meaning.textContent = entry.meaning || "点击补充译文";
    open.append(title, meaning);
    const savedNote = typeof entry.note === "string" ? entry.note.trim() : "";
    if (state.showListNotes && savedNote) {
      const note = document.createElement("span");
      note.className = "row-note";
      note.textContent = "笔记：" + savedNote;
      open.append(note);
    }
    open.addEventListener("click", () => {
      if (state.selecting) toggleSelected(key);
      else startLookup(display);
    });
    const speakButton = document.createElement("button");
    speakButton.type = "button";
    speakButton.className = "speak";
    speakButton.textContent = "♪";
    speakButton.title = `朗读 ${display}`;
    speakButton.setAttribute("aria-label", speakButton.title);
    speakButton.addEventListener("click", () => speak(display, entry.audio));
    row.append(open, speakButton);
    list.append(row);
    if (state.locatedFavorite === key) {
      setTimeout(() => {
        if (state.locatedFavorite !== key) return;
        row.scrollIntoView?.({ block: "center", behavior: "smooth" });
        open.focus({ preventScroll: true });
      }, 100);
    }
  }
  $("#empty").hidden = Boolean(keys.length);
  const any = Object.keys(state.favorites).length > 0;
  $("#empty-title").textContent = any ? "没有找到匹配的内容" : "还没有收藏内容";
  $("#empty-message").textContent = any ? "试试其他文字或译文。" : "划选网页文字、右键翻译，或在上方输入内容后收藏。";
}

function applyWorkMode(value) {
  state.workMode = matcher.normalizeWorkMode(value);
  lookupVersion++;
  state.pendingTranslation = state.pendingDetails = false;
  if (state.workMode !== "translate" && !Object.hasOwn(state.favorites, state.activeWord)) {
    state.activeWord = null;
    state.lookupEntry = null;
  }
  render();
}

function renderWorkMode() {
  const translating = state.workMode === "translate";
  for (const mode of ["translate", "highlight", "silent"]) $("#mode-" + mode).checked = state.workMode === mode;
  $("#lookup-form").hidden = !translating;
  $("#global-mode-notice").hidden = translating;
  $("#global-mode-notice").textContent = state.workMode === "silent"
    ? "静默模式：网页弹卡、高亮及 API 请求已停止，可查看历史收藏。"
    : "仅高亮模式：选中文字后点击 🎨 或右键添加标记；点击标记可删除。";
  $("#selection-translation-settings").hidden = state.workMode === "highlight";
  $("#favorite-highlight-settings").hidden = !translating;
  $("#page-highlight-settings").hidden = state.workMode !== "highlight";
  $("#detail-ai-generate").hidden = !translating;
  $("#detail-ai-model").hidden = !translating;
  if (!translating) $("#detail-ai-fallback").hidden = true;
  $("#ai-test").disabled = !translating;
  $("#auto-chinese").disabled = !translating;
}

for (const mode of ["translate", "highlight", "silent"]) {
  $("#mode-" + mode).addEventListener("change", async (event) => {
    if (!event.target.checked) return;
    const previous = state.workMode;
    const status = $("#work-mode-status");
    for (const name of ["translate", "highlight", "silent"]) $("#mode-" + name).disabled = true;
    try {
      const savedMode = await send({ type: "SET_WORK_MODE", workMode: mode });
      applyWorkMode(savedMode);
      status.textContent = "工作模式已保存，所有已打开的网页立即生效。";
    } catch (error) { applyWorkMode(previous); status.textContent = error.message; }
    finally {
      status.hidden = false;
      for (const name of ["translate", "highlight", "silent"]) $("#mode-" + name).disabled = false;
    }
  });
}

function renderPausedSites() {
  const hosts = Object.keys(state.pausedSites).filter((host) => state.pausedSites[host]).sort();
  $("#paused-count").textContent = hosts.length ? `(${hosts.length})` : "";
  const list = $("#paused-sites-list");
  list.replaceChildren();
  if (!hosts.length) {
    const empty = document.createElement("p");
    empty.textContent = "暂无静默的网站。";
    list.append(empty);
    return;
  }
  for (const host of hosts) {
    const row = document.createElement("div");
    row.className = "paused-site-row";
    const label = document.createElement("span");
    label.textContent = host;
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "恢复";
    button.addEventListener("click", async () => {
      button.disabled = true;
      try { await send({ type: "RESUME_SITE", hostname: host }); }
      catch (error) { toast(error.message); button.disabled = false; }
    });
    row.append(label, button);
    list.append(row);
  }
}

function toggleSelected(key) {
  if (state.selected.has(key)) state.selected.delete(key);
  else state.selected.add(key);
  renderList();
}

function getActiveEntry() {
  const key = state.activeWord;
  if (!key) return null;
  const saved = Object.hasOwn(state.favorites, key) ? state.favorites[key] : null;
  const lookup = matcher.keyFor(state.lookupEntry?.text) === key ? state.lookupEntry : null;
  if (!saved && !lookup) return null;
  const base = saved || lookup;
  return {
    ...base,
    text: base.text || base.word || key,
    word: base.word || base.text || key,
    meaning: saved?.meaning || lookup?.meaning || "",
    phonetic: lookup?.phonetic || saved?.phonetic || "",
    definition: lookup?.definition || saved?.definition || "",
    examples: [...new Set([...(saved?.examples || []), ...(lookup?.examples || [])])].slice(0, 12),
    localSenses: lookup?.localSenses?.length ? lookup.localSenses : saved?.localSenses || [],
    localHeadword: lookup?.localHeadword || saved?.localHeadword || "",
    dictionarySenses: lookup?.dictionarySenses?.length ? lookup.dictionarySenses : saved?.dictionarySenses || [],
    audio: lookup?.audio?.length ? lookup.audio : saved?.audio || [],
    note: saved?.note || "",
    aiResult: saved?.aiResult || lookup?.aiResult || null,
    direction: base.direction || matcher.directionFor(base.text || key)
  };
}

function renderDetail() {
  if (!state.activeWord) return;
  const entry = getActiveEntry();
  if (!entry) { state.activeWord = null; render(); return; }
  const saved = Object.hasOwn(state.favorites, state.activeWord);
  const display = entry.text || entry.word;
  const isWord = Boolean(matcher.normalizeWord(display));
  const hasLocalSenses = isWord && matcher.groupSenses(entry.localSenses).length > 0;
  $("#detail-label").textContent = saved ? (isWord ? "收藏单词" : "收藏词句") : "翻译结果";
  $("#detail-word").textContent = display;
  $("#detail-word").classList.toggle("long-text", display.length > 25 || display.includes(" "));
  $("#detail-phonetic").textContent = entry.phonetic || "";
  $("#detail-phonetic").hidden = !entry.phonetic;
  renderAudioOptions(entry);
  $("#detail-meaning").textContent = entry.meaning || (state.pendingTranslation ? "正在翻译…" : "暂无译文，可收藏后编辑");
  globalThis.WordSproutAIView?.render($("#detail-ai-result"), entry.aiResult, { detailed: true });
  $("#detail-ai-section").hidden = !entry.aiResult && !state.aiSettings?.enabled;
  $("#detail-ai-generate").textContent = entry.aiResult ? "重新生成" : "生成 AI 内容";
  $("#detail-ai-generate").disabled = state.aiBusy || !state.aiSettings?.enabled;
  $("#translation-section").hidden = hasLocalSenses;
  $("#detail-definition").textContent = entry.definition || "";
  $("#detail-definition").hidden = !entry.definition || Boolean(entry.dictionarySenses?.length);
  const status = state.lookupError && !entry.meaning ? state.lookupError
    : state.pendingTranslation ? "正在翻译…"
    : state.pendingDetails ? "正在补充英英释义和发音…" : "";
  $("#detail-status").textContent = status;
  $("#detail-status").hidden = !status;
  $("#detail-save").textContent = saved ? "★ 已收藏" : "☆ 收藏内容";
  $("#detail-save").classList.toggle("saved", saved);
  $("#detail-save").disabled = saved || state.workMode !== "translate";
  $("#detail-delete").hidden = !saved;
  $("#detail-actions").hidden = !saved;
  $("#detail-highlight-setting").hidden = !saved;
  $("#detail-highlight").checked = entry.highlightEnabled !== false;
  $("#detail-highlight").disabled = !saved || highlightSavingKeys.has(state.activeWord);
  const source = matcher.normalizeSourcePage(state.favorites[state.activeWord]?.sourcePage);
  $("#detail-source").disabled = !source;
  $("#detail-source").title = source?.url || "这条收藏没有记录来源页面";
  $("#source-hint").hidden = !saved;
  $("#source-hint").textContent = source
    ? "收藏于：" + (source.title || new URL(source.url).hostname)
    : "未记录来源页面（旧收藏、手动查询或本地 PDF 可能没有网页来源）。";
  $("#source-hint").title = source?.url || "";
  if (!saved || hasLocalSenses) closeEdit();
  $("#edit-meaning").hidden = !saved || !$("#meaning-form").hidden;
  $("#note-input").disabled = !saved;
  $("#save-note").disabled = !saved;
  $("#note-hint").hidden = saved;
  if (state.noteDraftWord !== state.activeWord) {
    state.noteDraftWord = state.activeWord;
    state.noteDraft = entry.note || "";
    state.noteDirty = false;
  }
  $("#note-input").value = state.noteDraft;
  renderSenses(entry);
  showExamples(entry.examples || []);
  renderCorpusExamples();
}

function renderAudioOptions(entry) {
  const container = $("#audio-options");
  container.replaceChildren();
  const display = entry.text || entry.word;
  for (const [index, url] of (entry.audio || []).entries()) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = `词典发音 ${index + 1}`;
    button.addEventListener("click", () => new Audio(url).play().catch(() => speakWithBrowser(display)));
    container.append(button);
  }
  const browser = document.createElement("button");
  browser.type = "button";
  browser.textContent = "浏览器朗读";
  browser.addEventListener("click", () => speakWithBrowser(display));
  container.append(browser);
}

function renderSenses(entry) {
  const local = matcher.groupSenses(entry.localSenses);
  $("#local-senses-section").hidden = !local.length;
  const localContainer = $("#local-senses");
  localContainer.replaceChildren();
  if (local.length && entry.localHeadword && entry.localHeadword !== matcher.normalizeWord(entry.text)) {
    const origin = document.createElement("p");
    origin.className = "sense-origin";
    origin.textContent = `以下释义参考原形 ${entry.localHeadword}`;
    localContainer.append(origin);
  }
  for (const group of local) {
    const section = document.createElement("div");
    section.className = "sense-group local-sense-group";
    const pos = document.createElement("span");
    pos.className = "sense-pos";
    pos.textContent = matcher.partOfSpeechLabel(group.partOfSpeech);
    const meanings = document.createElement("p");
    meanings.className = "sense-inline";
    meanings.textContent = (group.meanings || []).join("；");
    section.append(pos, meanings);
    localContainer.append(section);
  }
  const dictionary = entry.dictionarySenses || [];
  $("#dictionary-senses-section").hidden = !dictionary.length;
  const dictionaryContainer = $("#dictionary-senses");
  dictionaryContainer.replaceChildren();
  for (const group of dictionary) {
    const section = document.createElement("div");
    section.className = "sense-group";
    const pos = document.createElement("span");
    pos.className = "sense-pos";
    pos.textContent = group.partOfSpeech || "其他";
    const list = document.createElement("ol");
    list.className = "sense-items";
    for (const definition of group.definitions || []) {
      const item = document.createElement("li");
      item.textContent = definition.definition;
      if (definition.example) {
        const example = document.createElement("span");
        example.className = "sense-example";
        example.textContent = definition.example;
        item.append(example);
      }
      list.append(item);
    }
    section.append(pos, list);
    dictionaryContainer.append(section);
  }
}

function showExamples(examples) {
  const container = $("#examples");
  container.replaceChildren();
  $("#examples-heading").hidden = !examples.length;
  $("#example-count").textContent = `${examples.length} 条`;
  for (const example of examples) {
    const item = document.createElement("div");
    item.className = "example";
    item.textContent = example;
    container.append(item);
  }
}

function renderCorpusExamples() {
  const isWord = Boolean(matcher.normalizeWord(getActiveEntry()?.text));
  const examples = matcher.dedupeBilingualExamples(state.corpusExamples);
  $("#corpus-heading").hidden = !isWord || !examples.length;
  const list = $("#corpus-examples");
  list.replaceChildren();
  if (!isWord) return;
  for (const example of examples) {
    const item = document.createElement("div");
    item.className = "example";
    const original = document.createElement("div");
    original.textContent = example.text;
    const translation = document.createElement("p");
    translation.className = "example-translation";
    translation.textContent = example.translation;
    const source = document.createElement("a");
    source.className = "example-source";
    source.href = `https://tatoeba.org/en/sentences/show/${example.id}`;
    source.target = "_blank";
    source.rel = "noopener noreferrer";
    const licenses = [...new Set([example.license, example.translationLicense].filter(Boolean))].join(" / ");
    source.textContent = `Tatoeba · ${example.author || "匿名"} / ${example.translationAuthor || "匿名"} · ${licenses || "开放许可"}`;
    item.append(original, translation, source);
    list.append(item);
  }
}

function exportCsv() {
  const keys = Object.keys(state.favorites).sort((a, b) => a.localeCompare(b));
  if (!keys.length) return;
  const quote = (value) => {
    const safe = String(value ?? "").replace(/^[=+\-@\t\r]/, (prefix) => `'${prefix}`);
    return `"${safe.replaceAll('"', '""')}"`;
  };
  const rows = [["原文", "译文", "音标", "例句", "笔记", "收藏时间", "来源网页", "来源标题"]];
  for (const key of keys) {
    const entry = state.favorites[key];
    rows.push([entry.text || entry.word || key, entry.meaning || "", entry.phonetic || "", (entry.examples || []).join(" | "), entry.note || "", entry.savedAt ? new Date(entry.savedAt).toLocaleString("zh-CN") : "", entry.sourcePage?.url || "", entry.sourcePage?.title || ""]);
  }
  const csv = "\uFEFF" + rows.map((row) => row.map(quote).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `词芽收藏夹-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  toast(`已导出 ${keys.length} 条收藏`);
}

function speak(text, audioUrls = []) {
  if (!text) return;
  if (audioUrls?.length) {
    new Audio(audioUrls[0]).play().catch(() => speakWithBrowser(text));
    return;
  }
  speakWithBrowser(text);
}

function speakWithBrowser(text) {
  if (!globalThis.speechSynthesis) return;
  speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = matcher.directionFor(text) === "zh-CN|en" ? "zh-CN" : "en-US";
  utterance.rate = 0.85;
  speechSynthesis.speak(utterance);
}

function toast(message) {
  const element = $("#toast");
  element.textContent = message;
  element.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { element.hidden = true; }, 2800);
}

async function send(message) {
  if (state.workMode !== "translate" && ["LOOKUP", "LOCAL_WORD_DETAILS", "WORD_DETAILS", "EXAMPLE_SENTENCES", "CACHE_TRANSLATION", "GENERATE_AI_RESULT", "GENERATE_AI_LEARNING", "TEST_AI_CONNECTION", "TOGGLE_FAVORITE", "ENRICH_FAVORITE", "SAVE_AI_RESULT"].includes(message.type)) {
    throw Object.assign(new Error("请切换到翻译模式后使用此功能"), { code: "WORK_MODE_BLOCKED" });
  }
  const response = await chrome.runtime.sendMessage(message);
  if (!response?.ok) {
    const error = new Error(response?.error || "操作失败");
    error.code = response?.code;
    throw error;
  }
  return response.data;
}

async function lookupWithFallback(text) {
  try { return await send({ type: "LOOKUP", text }); }
  catch (error) {
    if (error.code !== "TRANSLATION_RATE_LIMIT" || state.workMode !== "translate") throw error;
    const meaning = await globalThis.WordSproutBrowserTranslate?.translate(text, matcher.directionFor(text));
    if (!meaning) throw error;
    send({ type: "CACHE_TRANSLATION", text, meaning }).catch(() => {});
    return { text, word: text, meaning, direction: matcher.directionFor(text) };
  }
}

const aiCatalog = globalThis.WordSproutAI?.PRESETS || {};
if ($("#ai-provider") && Object.keys(aiCatalog).length) {
  const makeOption = (id, label) => {
    const option = document.createElement("option");
    option.value = id;
    option.textContent = label;
    return option;
  };
  for (const [id, preset] of Object.entries(aiCatalog)) {
    $("#ai-provider").append(makeOption(id, preset.label));
    $("#ai-fallback-provider").append(makeOption(id, preset.label));
  }
  $("#ai-fallback-provider").prepend(makeOption("", "不使用备用模型"));
  $("#ai-provider").addEventListener("change", showSelectedAIProvider);
  $("#ai-fallback-provider").addEventListener("change", () => {
    const id = $("#ai-fallback-provider").value;
    $("#ai-fallback-model").value = id ? state.aiSettings?.providers?.[id]?.model || aiCatalog[id]?.model || "" : "";
  });
  $("#ai-save-settings").addEventListener("click", saveAISettingsFromUI);
  $("#ai-test").addEventListener("click", async () => {
    const id = $("#ai-provider").value;
    setAISettingsStatus("正在测试连接…");
    try { await send({ type: "TEST_AI_CONNECTION", providerId: id }); setAISettingsStatus("连接成功。测试请求可能产生少量费用。"); }
    catch (error) { setAISettingsStatus(error.message); }
  });
  $("#ai-clear-key").addEventListener("click", async () => {
    const id = $("#ai-provider").value;
    if (!confirm(`删除 ${aiCatalog[id].label} 的本地 API Key？`)) return;
    try { state.aiSettings = await send({ type: "CLEAR_AI_KEY", providerId: id }); showSelectedAIProvider(); renderAIModelChoices(); setAISettingsStatus("密钥已删除，已保存的 AI 内容仍可查看。"); }
    catch (error) { setAISettingsStatus(error.message); }
  });
  $("#detail-ai-generate").addEventListener("click", () => generateDetailAI(false));
  $("#detail-ai-fallback").addEventListener("click", () => generateDetailAI(true));
  send({ type: "GET_AI_SETTINGS" }).then((settings) => {
    state.aiSettings = settings;
    $("#ai-enabled").checked = settings.enabled;
    $("#ai-provider").value = settings.defaultProvider;
    $("#ai-fallback-provider").value = settings.fallback?.providerId || "";
    $("#ai-fallback-model").value = settings.fallback?.model || "";
    showSelectedAIProvider();
    renderAIModelChoices();
    if (state.activeWord) renderDetail();
  }).catch((error) => setAISettingsStatus(error.message));
}

function setAISettingsStatus(value) { $("#ai-settings-status").textContent = value; }

function showSelectedAIProvider() {
  const id = $("#ai-provider").value;
  const saved = state.aiSettings?.providers?.[id] || {};
  $("#ai-model").value = saved.model || (id === "openai" ? state.aiSettings?.legacyOpenAIModel : "") || aiCatalog[id]?.model || "";
  $("#ai-base-url").value = saved.baseUrl || aiCatalog[id]?.baseUrl || "";
  $("#ai-key").value = "";
  $("#ai-key").placeholder = state.aiSettings?.hasKeys?.[id] ? "已保存密钥；留空则保持不变" : "输入 API Key";
  setAISettingsStatus("");
}

async function saveAISettingsFromUI() {
  const id = $("#ai-provider").value;
  const button = $("#ai-save-settings");
  try {
    const baseUrl = globalThis.WordSproutAI.baseUrl($("#ai-base-url").value);
    const origin = new URL(baseUrl).origin + "/*";
    // This request is made directly in the button click, while its user gesture
    // is active. Custom hosts are granted only when the user chooses them.
    if (!(await chrome.permissions.request({ origins: [origin] }))) throw new Error("未允许访问该 API 域名");
    button.disabled = true;
    state.aiSettings = await send({ type: "SAVE_AI_SETTINGS", providerId: id,
      model: $("#ai-model").value, baseUrl, apiKey: $("#ai-key").value,
      enabled: $("#ai-enabled").checked, defaultProvider: id,
      fallback: $("#ai-fallback-provider").value ? {
        providerId: $("#ai-fallback-provider").value, model: $("#ai-fallback-model").value
      } : null });
    showSelectedAIProvider();
    renderAIModelChoices();
    if (state.activeWord) renderDetail();
    setAISettingsStatus("API设置已保存");
  } catch (error) { setAISettingsStatus(error.message); }
  finally { button.disabled = false; }
}

function renderAIModelChoices() {
  const select = $("#detail-ai-model");
  if (!select) return;
  const previous = select.value;
  select.replaceChildren();
  const settings = state.aiSettings;
  if (!settings) return;
  const ids = Object.keys(settings.hasKeys || {}).filter((id) => settings.hasKeys[id]);
  for (const id of ids) {
    const option = document.createElement("option");
    option.value = id;
    option.textContent = `${aiCatalog[id].label} · ${settings.providers?.[id]?.model || aiCatalog[id].model}`;
    select.append(option);
  }
  select.value = ids.includes(previous) ? previous : settings.defaultProvider;
}

async function generateDetailAI(useFallback) {
  if (state.workMode !== "translate") return;
  const key = state.activeWord;
  const entry = getActiveEntry();
  if (!key || !entry || state.aiBusy) return;
  if (useFallback && !confirm("备用模型可能产生费用，确定要调用吗？")) return;
  const selectedProvider = $("#detail-ai-model").value;
  const override = !useFallback && selectedProvider && selectedProvider !== state.aiSettings?.defaultProvider
    ? { providerId: selectedProvider, model: state.aiSettings.providers?.[selectedProvider]?.model || aiCatalog[selectedProvider]?.model } : null;
  state.aiBusy = true;
  $("#detail-ai-fallback").hidden = true;
  $("#detail-ai-status").textContent = "正在生成 AI 内容…";
  renderDetail();
  try {
    const result = await send({ type: "GENERATE_AI_RESULT", text: entry.text, meaning: entry.meaning,
      sentence: entry.aiResult?.sourceSentence || "", useFallback, override });
    if (state.workMode !== "translate") return;
    if (state.activeWord !== key && entry.aiResult) return;
    if (entry.aiResult && !confirm("新的 AI 内容已生成，是否覆盖原结果？")) {
      $("#detail-ai-status").textContent = "已保留原结果。";
      return;
    }
    const saved = state.favorites[key];
    if (saved) await send({ type: "SAVE_AI_RESULT", word: key, savedAt: saved.savedAt, aiResult: result });
    else if (state.lookupEntry && matcher.keyFor(state.lookupEntry.text) === key) state.lookupEntry.aiResult = result;
    if (state.activeWord === key) {
      $("#detail-ai-status").textContent = "AI 内容已保存。";
      renderDetail();
    }
  } catch (error) {
    if (state.activeWord === key) {
      $("#detail-ai-status").textContent = error.message;
      $("#detail-ai-fallback").hidden = useFallback || !state.aiSettings?.fallback;
    }
  } finally {
    state.aiBusy = false;
    if (state.activeWord === key) $("#detail-ai-generate").disabled = false;
  }
}

const autoPopupToggle = $("#auto-popup-enabled");
chrome.storage.local.get("autoPopupEnabled").then(values => { autoPopupToggle.checked = values.autoPopupEnabled !== false; });
autoPopupToggle.addEventListener("change", () => chrome.storage.local.set({ autoPopupEnabled: autoPopupToggle.checked }).catch(error => toast(error.message)));
