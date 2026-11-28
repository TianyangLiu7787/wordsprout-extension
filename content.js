(function () {
  "use strict";

  const matcher = globalThis.WordSproutMatcher;
  const touch = globalThis.WordSproutTouch;
  let autoPopupEnabled = true;
  // Same physical scale as the sidebar: displayed 100% is stored as 90.
  const FONT_SIZES = new Set([72, 81, 90, 99, 108]);
  const HIGHLIGHT = "data-wordsprout-highlight";
  const EXCLUDED = "script, style, noscript, input, textarea, select, button, code, pre, [data-wordsprout-root], [data-wordsprout-highlight]";
  const SELECTION_EXCLUDED = "script, style, noscript, input, textarea, select, button, code, pre, [data-wordsprout-root]";
  const CARD_CSS = `
    :host { all: initial; --font-scale: 1; color: #172d37; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; font-size: calc(14px * var(--font-scale)); line-height: 1.45; }
    *, *::before, *::after { box-sizing: border-box; }
    .card { width: min(300px, calc(100vw - 16px)); max-height: min(450px, calc(100vh - 16px)); overflow: auto; padding: 12px; border: 1px solid #e0e9e4; border-radius: 14px; background: #fff; box-shadow: 0 16px 48px rgba(14, 39, 43, .2); }
    .top { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }
    .word { margin: 0; overflow-wrap: anywhere; font-size: calc(23px * var(--font-scale)); font-weight: 720; line-height: 1.2; color: #173f37; }
    .word.long { display: -webkit-box; overflow: hidden; font-family: inherit; font-size: calc(15px * var(--font-scale)); line-height: 1.45; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }
    .pronunciation { display: flex; align-items: center; gap: 5px; min-height: 25px; margin-top: 2px; }
    .phonetic { margin: 0; color: #87928e; font-size: calc(12px * var(--font-scale)); }
    .icon-row { display: flex; gap: 4px; flex-shrink: 0; }
    button { cursor: pointer; font: inherit; }
    .icon { display: grid; place-items: center; width: 27px; height: 27px; border: 0; border-radius: 8px; color: #31584f; background: #edf4ef; font-size: 17px; }
    .speak { width: 25px; height: 25px; }
    .icon:hover, .icon:focus-visible { background: #dbece2; outline: none; }
    .meaning { margin: 8px 0 4px; font-size: calc(15px * var(--font-scale)); font-weight: 650; line-height: 1.55; color: #253c38; }
    .definition { margin: 0; color: #73817e; font-size: calc(12px * var(--font-scale)); line-height: 1.5; }
    .note { margin: 7px 0 0; color: #697e75; font-size: calc(12px * var(--font-scale)); }
    .senses { display: grid; gap: 4px; margin-top: 7px; }
    .sense { display: flex; gap: 7px; color: #315548; font-size: calc(13px * var(--font-scale)); line-height: 1.5; }
    .sense strong { flex: none; min-width: 36px; color: #16805b; font-style: italic; }
    .card-example { margin-top: 8px; padding: 8px 9px; border-radius: 9px; background: #f4f7f4; }
    .example-en { margin: 0; color: #344b42; font-size: calc(12px * var(--font-scale)); line-height: 1.55; }
    .example-zh { margin: 4px 0 0; color: #697d71; font-size: calc(11px * var(--font-scale)); line-height: 1.5; }
    .translate-example { margin: 5px 0 0; padding: 0; border: 0; background: none; color: #16805b; font-size: calc(11px * var(--font-scale)); font-weight: 650; }
    .user-note { margin: 8px 0 0; padding: 7px 8px; max-height: 80px; overflow: auto; border-radius: 9px; background: #f2f5ed; color: #485d50; font-size: calc(12px * var(--font-scale)); white-space: pre-wrap; }
    .actions { display: flex; gap: 6px; margin-top: 10px; }
    .save { flex: 1; min-height: 33px; border: 0; border-radius: 9px; background: #167755; color: #fff; font-weight: 650; }
    .save:hover, .save:focus-visible { background: #0c6245; outline: none; }
    .save.saved { background: #e8f3eb; color: #126448; }
    .save.saved:hover { background: #d9ebdf; }
    .panel { min-height: 33px; padding: 0 8px; border: 1px solid #d7e2dc; border-radius: 9px; background: #fff; color: #35584f; font-size: calc(12px * var(--font-scale)); }
    .ai-trigger, .ai-fallback { margin-top: 8px; padding: 6px 9px; border: 1px solid #b5d6c2; border-radius: 8px; background: #edf7ef; color: #186345; font-size: calc(12px * var(--font-scale)); }
    .ai-result { margin-top: 10px; padding-top: 8px; border-top: 1px solid #dce9df; color: #344b42; }
    .ai-result section { margin-top: 7px; }
    .ai-result h4 { margin: 0 0 3px; font-size: calc(12px * var(--font-scale)); color: #237250; }
    .ai-result p { margin: 3px 0; overflow-wrap: anywhere; font-size: calc(12px * var(--font-scale)); }
    .ai-meta { display: block; margin-top: 8px; color: #87968b; font-size: calc(10px * var(--font-scale)); }
    .status { margin: 7px 0 0; color: #b84b3d; font-size: calc(12px * var(--font-scale)); }
    :host([data-theme="dark"]) { color-scheme: dark; color: #e8e8e8; }
    :host([data-theme="dark"]) .card { background: #2b2b2b; border-color: #505050; box-shadow: 0 16px 48px rgba(0, 0, 0, .35); }
    :host([data-theme="dark"]) .word { color: #f1f1f1; }
    :host([data-theme="dark"]) .meaning,
    :host([data-theme="dark"]) .sense,
    :host([data-theme="dark"]) .example-en { color: #e0e6e1; }
    :host([data-theme="dark"]) .phonetic,
    :host([data-theme="dark"]) .definition,
    :host([data-theme="dark"]) .note,
    :host([data-theme="dark"]) .example-zh { color: #afbdb3; }
    :host([data-theme="dark"]) .sense strong,
    :host([data-theme="dark"]) .translate-example { color: #9fe0b5; }
    :host([data-theme="dark"]) .icon { background: #3d4b41; color: #d5ebdc; }
    :host([data-theme="dark"]) .icon:hover { background: #506456; }
    :host([data-theme="dark"]) .card-example,
    :host([data-theme="dark"]) .user-note { background: #383838; color: #d3ded5; }
    :host([data-theme="dark"]) .panel { background: #373737; border-color: #5c5c5c; color: #d4e8db; }
    :host([data-theme="dark"]) .ai-trigger, :host([data-theme="dark"]) .ai-fallback { background: #3b4e42; border-color: #5e7c69; color: #d4efda; }
    :host([data-theme="dark"]) .ai-result { border-color: #515c53; color: #d4d9d5; }
    :host([data-theme="dark"]) .ai-result h4 { color: #a9e3b9; }
    :host([data-theme="dark"]) .save.saved { background: #405448; color: #d4efda; }
    :host([data-theme="dark"]) .save.saved:hover { background: #4a6552; }
    :host([data-theme="dark"]) .status { color: #ff9a89; }
    [hidden] { display: none !important; }
  `;

  let favorites = {};
  let index = matcher.buildIndex([]);
  let siteSelectionMuted = false;
  let disabledSelectionPages = {};
  let autoTranslateChinese = false;
  let fontSize = 90;
  let uiTheme = "dark";
  let highlightAppearance = matcher.highlightAppearance();
  let pageHighlightAppearance = matcher.highlightAppearance();
  const topOrigin = location.ancestorOrigins?.[location.ancestorOrigins.length - 1];
  const hostname = (topOrigin ? new URL(topOrigin).hostname : location.hostname).toLowerCase();
  let host;
  let shadow;
  let current = null;
  let workMode = "silent";
  let modePatched = false;
  let requestId = 0;
  let observer;
  const pendingNodes = new Set();
  let scanTimer;
  let needsFullScan = false;
  const isPdfReader = location.protocol === "chrome-extension:" && location.pathname.endsWith("/pdf-reader.html");
  const pageMarks = globalThis.WordSproutPageHighlights?.create({ send,
    getMode: () => workMode, getAppearance: () => pageHighlightAppearance,
    getTheme: () => uiTheme, pageKeyFor: matcher.pageKeyFor });

  send({ type: "GET_CONTENT_STATE" }).then(({ autoPopupEnabled: popupEnabled = true, workMode: storedMode, favorites: stored = {}, pausedSites = {}, disabledSelectionPages: disabledPages = {}, autoTranslateChinese: autoChinese = false, fontSize: storedFontSize = 90, uiTheme: storedTheme = "dark", highlightColor, highlightOpacity, pageHighlightColor, pageHighlightOpacity }) => {
    if (!modePatched) workMode = matcher.normalizeWorkMode(storedMode);
    autoPopupEnabled = popupEnabled !== false;
    favorites = stored;
    index = buildHighlightIndex();
    siteSelectionMuted = Boolean(pausedSites[hostname]);
    disabledSelectionPages = disabledPages;
    autoTranslateChinese = Boolean(autoChinese);
    applyFontSize(storedFontSize);
    applyTheme(storedTheme);
    highlightAppearance = matcher.highlightAppearance(highlightColor, highlightOpacity);
    pageHighlightAppearance = matcher.highlightAppearance(pageHighlightColor, pageHighlightOpacity);
    refreshHighlights();
  }).catch(() => {});

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    applyContentChanges(changes);
  });

  function applyContentChanges(changes) {
    if (changes.resetReadingUI || (changes.syncOwner?.oldValue && changes.syncOwner.oldValue !== changes.syncOwner.newValue)) {
      hideCard(); if (touchHost) touchHost.hidden = true;
    }
    if (changes.autoPopupEnabled) autoPopupEnabled = changes.autoPopupEnabled.newValue !== false;
    if (changes.workMode) {
      modePatched = true;
      workMode = matcher.normalizeWorkMode(changes.workMode.newValue);
      if (workMode !== "translate") {
        if (touchHost) touchHost.hidden = true;
        hideCard();
        globalThis.speechSynthesis?.cancel();
      }
      refreshHighlights();
    }
    if (changes.favorites) {
      favorites = changes.favorites.newValue || {};
      index = buildHighlightIndex();
      refreshHighlights();
      if (current) renderCard();
    }
    if (changes.pausedSites) {
      siteSelectionMuted = Boolean(changes.pausedSites.newValue?.[hostname]);
      if (selectionDisabledHere()) hideCard();
    }
    if (changes.disabledSelectionPages) {
      disabledSelectionPages = changes.disabledSelectionPages.newValue || {};
      if (selectionDisabledHere()) hideCard();
    }
    if (changes.autoTranslateChinese) autoTranslateChinese = Boolean(changes.autoTranslateChinese.newValue);
    if (changes.fontSize) applyFontSize(changes.fontSize.newValue);
    if (changes.uiTheme) applyTheme(changes.uiTheme.newValue);
    if (changes.highlightColor || changes.highlightOpacity) {
      highlightAppearance = matcher.highlightAppearance(
        changes.highlightColor ? changes.highlightColor.newValue : highlightAppearance.color,
        changes.highlightOpacity ? changes.highlightOpacity.newValue : highlightAppearance.opacity
      );
      for (const mark of document.querySelectorAll("[" + HIGHLIGHT + "]")) styleHighlight(mark);
    }
    if (changes.pageHighlightColor || changes.pageHighlightOpacity) {
      pageHighlightAppearance = matcher.highlightAppearance(
        changes.pageHighlightColor ? changes.pageHighlightColor.newValue : pageHighlightAppearance.color,
        changes.pageHighlightOpacity ? changes.pageHighlightOpacity.newValue : pageHighlightAppearance.opacity);
    }
    pageMarks?.update();
  }

  function buildHighlightIndex() {
    return matcher.buildIndex(Object.keys(favorites).filter((key) => favorites[key]?.highlightEnabled !== false));
  }

  function applyFontSize(value) {
    const size = Number(value);
    fontSize = FONT_SIZES.has(size) ? size : Number.isFinite(size) && size > 0
      ? [...FONT_SIZES].reduce((nearest, next) => Math.abs(next - size) < Math.abs(nearest - size) ? next : nearest) : 90;
    host?.style.setProperty("--font-scale", String(fontSize / 100));
  }

  function applyTheme(value) {
    uiTheme = value === "light" ? "light" : "dark";
    if (host) host.dataset.theme = uiTheme;
  }

  function selectionDisabledHere() {
    const key = matcher.pageKeyFor(location.href);
    return workMode !== "translate" || siteSelectionMuted || Boolean(key && disabledSelectionPages[key]);
  }

  chrome.runtime.onMessage?.addListener((message, _sender, sendResponse) => {
    if (message?.type === "PAGE_HIGHLIGHTS_CHANGED") { pageMarks?.load(); return false; }
    if (message?.type === "PAGE_HIGHLIGHT_NOTICE") { pageMarks?.notice(message.text); return false; }
    if (message?.type === "ADD_SELECTED_PAGE_HIGHLIGHT") {
      if (!pageMarks) { sendResponse({ ok: false, error: "请刷新网页后重试" }); return false; }
      pageMarks.addFromMenu(message.text).then(sendResponse);
      return true;
    }
    if (message?.type === "CONTENT_STATE_PATCH") {
      applyContentChanges(Object.fromEntries(Object.entries(message.patch || {}).map(([key, newValue]) => [key, { newValue }])));
      return false;
    }
    if (message?.type !== "GET_PAGE_CONTEXT") return false;
    sendResponse({ url: location.href });
    return false;
  });

  // Recheck text when a cached page or a client-side route becomes active.
  for (const event of ["pageshow", "popstate", "hashchange"]) {
    window.addEventListener?.(event, () => scheduleHighlightScan(null, true));
  }
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) scheduleHighlightScan(null, true);
  });

  document.addEventListener("mouseup", (event) => {
    if (touch?.isTouch(window) || !autoPopupEnabled || selectionDisabledHere() || event.button !== 0) return;
    if (host && event.composedPath().includes(host)) return;
    setTimeout(() => openFromSelection(), 0);
  });

  document.addEventListener("keyup", (event) => {
    if (!autoPopupEnabled || selectionDisabledHere()) return;
    if (event.key === "Shift" || event.key.startsWith("Arrow")) openFromSelection();
  });

  document.addEventListener("click", (event) => {
    if (workMode !== "translate") return;
    if (host && event.composedPath().includes(host)) return;
    if (window.getSelection()?.toString().trim()) return;
    const target = event.target instanceof Element ? event.target.closest(`[${HIGHLIGHT}]`) : null;
    if (!target) return;
    const savedWord = matcher.keyFor(target.getAttribute(HIGHLIGHT));
    if (!savedWord || !Object.hasOwn(favorites, savedWord)) return;
    event.preventDefault();
    event.stopPropagation();
    send({ type: "OPEN_FAVORITE", word: savedWord }).catch((error) => {
      showCard(target.textContent.trim(), target.getBoundingClientRect(), savedWord);
      setStatus(error.message);
    });
  }, true);

  document.addEventListener("pointerdown", (event) => {
    if (host && !event.composedPath().includes(host)) hideCard();
  });

  function openFromSelection() {
    if (selectionDisabledHere()) return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount) return;
    const text = matcher.normalizeQuery(selection.toString());
    if (!text) return;
    if (!autoTranslateChinese && matcher.directionFor(text) === "zh-CN|en") return;
    const range = selection.getRangeAt(0);
    const ancestor = range.commonAncestorContainer;
    if (ancestor.nodeType === Node.ELEMENT_NODE && ancestor.closest?.(SELECTION_EXCLUDED)) return;
    if (ancestor.nodeType === Node.TEXT_NODE && ancestor.parentElement?.closest(SELECTION_EXCLUDED)) return;
    const startElement = range.startContainer.nodeType === Node.TEXT_NODE ? range.startContainer.parentElement : range.startContainer;
    if (startElement?.isContentEditable) return;
    if (isPdfReader && !startElement?.closest?.(".textLayer")) return;
    const rect = range.getBoundingClientRect();
    if (!rect.width && !rect.height) return;
    const key = matcher.keyFor(text);
    showCard(text, rect, index.get(key) || key, extractContextSentence(range));
  }

  let touchHost, touchTarget;
  touch?.watch(document, window, target => {
    touchTarget = workMode === "translate" ? target : null;
    if (!touchTarget) { if (touchHost) touchHost.hidden = true; return; }
    if (!touchHost) {
      touchHost = document.createElement("div");
      touchHost.setAttribute("data-wordsprout-root", "touch-query");
      touchHost.style.cssText = "all:initial!important;position:fixed!important;z-index:2147483647!important";
      const ui = touchHost.attachShadow({ mode: "open" });
      ui.innerHTML = '<style>:host([hidden]){display:none!important}button{width:44px;height:44px;border:1px solid #c8ddcb;border-radius:12px;background:#f3f8f3;color:#216b50;font:700 17px sans-serif;box-shadow:0 3px 12px #0002;touch-action:manipulation}</style><button type="button" aria-label="用词芽查询选中文字">译</button>';
      touchHost.addEventListener("pointerdown", event => event.preventDefault());
      ui.querySelector("button").addEventListener("click", async () => {
        const selected = touchTarget;
        if (!selected || workMode !== "translate") return;
        touchHost.hidden = true;
        try { await send({ type: "OPEN_LOOKUP", text: selected.text }); }
        catch (error) { ui.querySelector("button").title = error.message; touchHost.hidden = false; }
      });
      document.documentElement.append(touchHost);
    }
    const point = touch.position(target.rect, window);
    touchHost.style.setProperty("left", point.left + "px", "important");
    touchHost.style.setProperty("top", point.top + "px", "important");
    touchHost.hidden = false;
  });

  function extractContextSentence(range) {
    const element = range.startContainer.nodeType === Node.TEXT_NODE
      ? range.startContainer.parentElement
      : range.startContainer;
    const block = element?.closest?.("p, li, blockquote, td, dd, figcaption, div");
    if (!block || block.closest("[data-wordsprout-root]")) return "";
    const text = block.textContent || "";
    if (text.length > 2000) return "";
    const before = document.createRange();
    before.selectNodeContents(block);
    try { before.setEnd(range.startContainer, range.startOffset); }
    catch { return ""; }
    const offset = before.toString().length;
    const previous = [...text.slice(0, offset).matchAll(/[.!?。！？\n]/g)].at(-1);
    const start = previous ? previous.index + 1 : 0;
    const next = /[.!?。！？\n]/.exec(text.slice(offset));
    const end = next ? offset + next.index + 1 : text.length;
    const sentence = text.slice(start, end).replace(/\s+/g, " ").trim();
    return sentence.length >= 12 && sentence.length <= 300 ? sentence : "";
  }

  function ensureCard() {
    if (host) return;
    host = document.createElement("div");
    host.setAttribute("data-wordsprout-root", "");
    host.dataset.theme = uiTheme;
    host.style.cssText = "position:fixed!important;z-index:2147483647!important;display:none!important;max-width:calc(100vw - 16px)!important;";
    applyFontSize(fontSize);
    shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `<style>${CARD_CSS}</style>
      <section class="card" role="dialog" aria-label="翻译卡片">
        <div class="top"><h2 class="word"></h2>
        <div class="icon-row"><button class="icon pause" type="button" title="关闭此网站的自动划词弹卡" aria-label="关闭此网站的自动划词弹卡">Ⅱ</button><button class="icon close" type="button" title="关闭" aria-label="关闭">×</button></div></div>
        <div class="pronunciation"><p class="phonetic"></p><button class="icon speak" type="button" title="播放读音" aria-label="播放读音">♪</button></div>
        <p class="meaning"></p><div class="senses" hidden></div><p class="definition"></p>
        <div class="card-example" hidden><p class="example-en"></p><p class="example-zh" hidden></p><button class="translate-example" type="button" hidden>翻译本页句子</button></div>
        <p class="note" hidden></p><div class="user-note" hidden></div>
        <button class="ai-trigger" type="button" hidden>AI 语境翻译与例句</button><button class="ai-fallback" type="button" hidden>使用备用模型重试</button><div class="ai-result" hidden></div>
        <div class="actions"><button class="save" type="button"></button><button class="panel" type="button">收藏夹 ↗</button></div>
        <p class="status" role="status" hidden></p>
      </section>`;
    shadow.querySelector(".close").addEventListener("click", hideCard);
    shadow.querySelector(".speak").addEventListener("click", () => {
      const audio = current?.entry?.audio?.length ? current.entry.audio : favorites[current?.favoriteKey]?.audio;
      speak(current?.word, audio);
    });
    shadow.querySelector(".pause").addEventListener("click", async () => {
      try {
        const pausedHost = await send({ type: "PAUSE_SITE" });
        if (pausedHost === hostname) siteSelectionMuted = true;
        hideCard();
      } catch (error) { setStatus(error.message); }
    });
    shadow.querySelector(".save").addEventListener("click", toggleCurrent);
    shadow.querySelector(".ai-trigger").addEventListener("click", () => generateCardAI(false));
    shadow.querySelector(".ai-fallback").addEventListener("click", () => generateCardAI(true));
    shadow.querySelector(".translate-example").addEventListener("click", async () => {
      const card = current;
      if (!card?.contextExample) return;
      const button = shadow.querySelector(".translate-example");
      button.disabled = true;
      try {
        const result = await lookupWithFallback(card.contextExample);
        if (current !== card) return;
        card.contextTranslation = result.meaning || "";
        renderCard();
      } catch (error) { if (current === card) setStatus(error.message); }
      finally { button.disabled = false; }
    });
    shadow.querySelector(".panel").addEventListener("click", async () => {
      try {
        await send({ type: "OPEN_PANEL" });
      } catch (error) {
        setStatus(error.message);
      }
    });
    document.documentElement.append(host);
  }

  function showCard(word, rect, favoriteKey, contextExample = "") {
    if (workMode !== "translate") return;
    ensureCard();
    const singleWord = matcher.normalizeWord(word);
    current = {
      word, favoriteKey, contextExample,
      sourcePage: matcher.normalizeSourcePage({ url: location.href, title: document.title }),
      entry: { text: word, word, meaning: "", phonetic: "", definition: "", examples: [], localSenses: [], dictionarySenses: [], audio: [] },
      corpusExample: null, contextTranslation: "", aiResult: favorites[favoriteKey]?.aiResult || null,
      aiEnabled: false, aiFallback: false, aiLoading: false, aiError: "", savedAt: favorites[favoriteKey]?.savedAt || null,
      loadingTranslation: true, loadingDetails: Boolean(singleWord), error: ""
    };
    host.style.setProperty("display", "block", "important");
    positionCard(rect);
    renderCard();
    send({ type: "GET_AI_AVAILABILITY" }).then((availability) => {
      if (current?.word !== word) return;
      current.aiEnabled = availability.enabled;
      current.aiFallback = availability.fallback;
      renderCard();
    }).catch(() => {});
    const id = ++requestId;
    if (singleWord) {
      send({ type: "LOCAL_WORD_DETAILS", word: singleWord }).then((details) => {
        if (id !== requestId || !current || !details) return;
        current.entry = { ...current.entry, phonetic: current.entry.phonetic || details.phonetic,
          localSenses: details.localSenses || [], localHeadword: details.localHeadword || "" };
        renderCard();
        positionCard(rect);
        enrichCurrentFavorite();
      }).catch(() => {});
    }
    lookupWithFallback(word).then((entry) => {
      if (id !== requestId || !current) return;
      current.entry = {
        ...current.entry, ...entry,
        phonetic: current.entry.phonetic || entry.phonetic || "",
        definition: current.entry.definition || entry.definition || "",
        examples: current.entry.examples.length ? current.entry.examples : entry.examples || [],
        localSenses: current.entry.localSenses.length ? current.entry.localSenses : entry.localSenses || [],
        localHeadword: current.entry.localHeadword || entry.localHeadword || ""
      };
      current.loadingTranslation = false;
      current.error = "";
      renderCard();
      positionCard(rect);
      enrichCurrentFavorite();
    }).catch((error) => {
      if (id !== requestId || !current) return;
      current.loadingTranslation = false;
      current.error = error.message;
      renderCard();
    });
    if (singleWord) {
      send({ type: "EXAMPLE_SENTENCES", word: singleWord }).then((examples) => {
        if (id !== requestId || !current || !Array.isArray(examples)) return;
        const exact = new RegExp(`(^|[^A-Za-z])${singleWord}([^A-Za-z]|$)`, "i");
        current.corpusExample = examples.find((example) => example.text?.length <= 180 && exact.test(example.text)) || null;
        renderCard();
        positionCard(rect);
      }).catch(() => {});
      send({ type: "WORD_DETAILS", word: singleWord }).then((details) => {
        if (id !== requestId || !current) return;
        current.entry = { ...current.entry, ...details };
        current.loadingDetails = false;
        renderCard();
        positionCard(rect);
        enrichCurrentFavorite();
      }).catch(() => {
        if (id !== requestId || !current) return;
        current.loadingDetails = false;
        renderCard();
      });
    }
  }

  function enrichCurrentFavorite() {
    if (!current || current.favoriteKey !== matcher.keyFor(current.word)) return;
    send({ type: "ENRICH_FAVORITE", entry: current.entry }).catch(() => {});
  }

  function positionCard(rect) {
    if (!host) return;
    const width = Math.min(340, window.innerWidth - 16);
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    const height = host.getBoundingClientRect().height || 210;
    const below = rect.bottom + 9;
    const top = below + height <= window.innerHeight - 8
      ? below
      : Math.max(8, rect.top - height - 9);
    host.style.setProperty("left", `${left}px`, "important");
    host.style.setProperty("top", `${top}px`, "important");
  }

  function hideCard() {
    if (host) host.style.setProperty("display", "none", "important");
    current = null;
    requestId++;
  }

  function renderCard() {
    if (!current || !shadow) return;
    const saved = Object.hasOwn(favorites, current.favoriteKey) ? favorites[current.favoriteKey] : null;
    const entry = current.entry || saved;
    shadow.querySelector(".word").textContent = current.word;
    shadow.querySelector(".word").title = current.word;
    shadow.querySelector(".word").classList.toggle("long", current.word.length > 25 || current.word.includes(" "));
    shadow.querySelector(".phonetic").textContent = entry?.phonetic || saved?.phonetic || "";
    const localSenses = entry?.localSenses?.length ? entry.localSenses : saved?.localSenses || [];
    const meaning = shadow.querySelector(".meaning");
    meaning.hidden = Boolean(localSenses.length);
    meaning.textContent = entry?.meaning || saved?.meaning || (current.loadingTranslation ? "正在翻译…" : "暂无译文");
    const senses = shadow.querySelector(".senses");
    senses.replaceChildren();
    senses.hidden = !localSenses.length;
    for (const item of matcher.cardSenses(localSenses)) {
      const row = document.createElement("div");
      row.className = "sense";
      const pos = document.createElement("strong");
      pos.textContent = item.label;
      const translation = document.createElement("span");
      translation.textContent = item.meaning;
      row.append(pos, translation);
      senses.append(row);
    }
    const definition = shadow.querySelector(".definition");
    definition.hidden = Boolean(localSenses.length);
    definition.textContent = entry?.definition || saved?.definition || "";
    const pageExample = current.contextExample?.length <= 180 ? current.contextExample : "";
    const example = current.contextTranslation ? { text: pageExample, translation: current.contextTranslation, fromPage: true }
      : current.corpusExample || (pageExample ? { text: pageExample, fromPage: true } : null);
    const exampleBox = shadow.querySelector(".card-example");
    exampleBox.hidden = !example;
    shadow.querySelector(".example-en").textContent = example?.text || "";
    const exampleZh = shadow.querySelector(".example-zh");
    exampleZh.hidden = !example?.translation;
    exampleZh.textContent = example?.translation || "";
    shadow.querySelector(".translate-example").hidden = !example?.fromPage || Boolean(current.contextTranslation);
    exampleBox.title = example?.id
      ? `Tatoeba · ${example.author || "匿名"} / ${example.translationAuthor || "匿名"} · ${[example.license, example.translationLicense].filter(Boolean).join(" / ")}`
      : "";
    const note = shadow.querySelector(".note");
    const labels = [];
    if (saved && current.favoriteKey !== matcher.keyFor(current.word)) labels.push(`已按 ${current.favoriteKey} 收藏`);
    const localHeadword = entry?.localHeadword || saved?.localHeadword;
    if (localHeadword && localHeadword !== matcher.normalizeWord(current.word)) labels.push(`释义参考原形 ${localHeadword}`);
    note.hidden = !labels.length;
    note.textContent = labels.join(" · ");
    const userNote = shadow.querySelector(".user-note");
    userNote.hidden = !saved?.note;
    userNote.textContent = saved?.note ? `笔记：${saved.note}` : "";
    const aiResult = current.aiResult || saved?.aiResult;
    globalThis.WordSproutAIView?.render(shadow.querySelector(".ai-result"), aiResult);
    const aiButton = shadow.querySelector(".ai-trigger");
    aiButton.hidden = !current.aiEnabled;
    aiButton.disabled = current.aiLoading;
    aiButton.textContent = current.aiLoading ? "AI 正在生成…" : aiResult ? "重新生成 AI 内容" : "AI 语境翻译与例句";
    const save = shadow.querySelector(".save");
    save.textContent = saved ? "★ 已收藏 · 点击取消" : "☆ 收藏内容";
    save.classList.toggle("saved", Boolean(saved));
    save.disabled = (current.loadingTranslation && !saved && !entry?.definition && !localSenses.length);
    setStatus(current.aiError || (current.error && !entry?.meaning && !localSenses.length ? current.error
      : current.loadingTranslation && !localSenses.length ? "正在翻译…"
      : current.loadingDetails ? "正在补充音标和例句…" : ""));
  }

  async function toggleCurrent() {
    if (workMode !== "translate") return;
    if (!current || !matcher.normalizeQuery(current.word)
        || (current.loadingTranslation && !current.entry?.definition && !current.entry?.localSenses?.length
          && !Object.hasOwn(favorites, current.favoriteKey))) return;
    const key = current.favoriteKey;
    const saved = Object.hasOwn(favorites, key) ? favorites[key] : null;
    const entry = saved || { ...current.entry, text: current.word, word: current.word, sourcePage: current.sourcePage,
      ...(current.aiResult ? { aiResult: current.aiResult } : {}) };
    if (!saved && current.contextExample && current.contextExample.toLowerCase() !== current.word.toLowerCase()) {
      entry.examples = [current.contextExample, ...(entry.examples || []).filter((example) => example !== current.contextExample)];
    }
    try {
      shadow.querySelector(".save").disabled = true;
      const card = current;
      const result = await send({ type: "TOGGLE_FAVORITE", entry });
      if (!result.saved && current === card && matcher.keyFor(current.word) !== key) {
        current.favoriteKey = matcher.keyFor(current.word);
        renderCard();
      }
      if (result.saved) {
        card.savedAt = result.entry.savedAt;
        if (card.aiResult && !result.entry.aiResult) send({ type: "SAVE_AI_RESULT", word: card.word, savedAt: card.savedAt, aiResult: card.aiResult }).catch(() => {});
        enrichCurrentFavorite();
      }
      setStatus("");
    } catch (error) {
      setStatus(error.message);
      renderCard();
    }
  }

  async function generateCardAI(useFallback) {
    if (workMode !== "translate") return;
    const card = current;
    if (!card || card.aiLoading) return;
    if (useFallback && !confirm("备用模型可能产生费用，确定要调用吗？")) return;
    card.aiLoading = true;
    card.aiError = "";
    shadow.querySelector(".ai-fallback").hidden = true;
    renderCard();
    try {
      const result = await send({ type: "GENERATE_AI_RESULT", text: card.word, sentence: card.contextExample,
        meaning: card.entry?.meaning, useFallback });
      if (workMode !== "translate") return;
      if (current !== card && card.aiResult) return;
      if (card.aiResult && !confirm("新的 AI 结果已生成，是否覆盖当前结果？")) return;
      const savedAt = card.savedAt || favorites[card.favoriteKey]?.savedAt;
      if (savedAt) await send({ type: "SAVE_AI_RESULT", word: card.word, savedAt, aiResult: result });
      card.aiResult = result;
      card.aiError = "";
    } catch (error) {
      if (current === card) {
        card.aiError = error.message;
        shadow.querySelector(".ai-fallback").hidden = !card.aiFallback || useFallback;
      }
    } finally {
      card.aiLoading = false;
      if (current === card) renderCard();
    }
  }

  function setStatus(value) {
    if (!shadow) return;
    const status = shadow.querySelector(".status");
    status.textContent = value;
    status.hidden = !value;
  }

  function speak(word, audioUrls = []) {
    if (!word) return;
    if (audioUrls?.length) {
      new Audio(audioUrls[0]).play().catch(() => speakWithBrowser(word));
      return;
    }
    speakWithBrowser(word);
  }

  function speakWithBrowser(word) {
    if (!globalThis.speechSynthesis) return;
    speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(word);
    utterance.lang = matcher.directionFor(word) === "zh-CN|en" ? "zh-CN" : "en-US";
    utterance.rate = 0.85;
    speechSynthesis.speak(utterance);
  }

  async function send(message) {
    if (!globalThis.chrome?.runtime?.sendMessage) throw new Error("词芽已更新，请刷新当前网页后重试");
    let response;
    try { response = await chrome.runtime.sendMessage(message); }
    catch (error) {
      if (/extension context invalidated|receiving end does not exist/i.test(error?.message || "")) {
        throw new Error("词芽已更新，请刷新当前网页后重试");
      }
      throw error;
    }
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
      if (error.code !== "TRANSLATION_RATE_LIMIT" || workMode !== "translate") throw error;
      const meaning = await globalThis.WordSproutBrowserTranslate?.translate(text, matcher.directionFor(text));
      if (!meaning) throw error;
      send({ type: "CACHE_TRANSLATION", text, meaning }).catch(() => {});
      return { text, word: text, meaning, direction: matcher.directionFor(text) };
    }
  }

  function canHighlight(node) {
    const parent = node.parentElement;
    return Boolean(parent && parent.namespaceURI === "http://www.w3.org/1999/xhtml" && !parent.isContentEditable && !parent.closest(EXCLUDED) && node.nodeValue?.trim());
  }

  function highlightTextNode(node) {
    if (!canHighlight(node)) return;
    const value = node.nodeValue;
    const matches = matcher.findMatches(value, index);
    if (!matches.length) return;
    const fragment = document.createDocumentFragment();
    let offset = 0;
    for (const match of matches) {
      if (match.start > offset) fragment.append(document.createTextNode(value.slice(offset, match.start)));
      const mark = document.createElement("span");
      mark.setAttribute(HIGHLIGHT, match.savedWord);
      mark.setAttribute("title", `已收藏：${match.savedWord}`);
      styleHighlight(mark);
      mark.textContent = match.text;
      fragment.append(mark);
      offset = match.end;
    }
    if (offset < value.length) fragment.append(document.createTextNode(value.slice(offset)));
    node.replaceWith(fragment);
  }

  function styleHighlight(mark) {
    mark.style.cssText = "background:" + highlightAppearance.background
      + "!important;color:inherit!important;border-radius:3px!important;box-shadow:inset 0 -2px "
      + highlightAppearance.underline + "!important;cursor:pointer!important;";
  }

  function highlightTree(root) {
    if (workMode !== "translate" || !index.size || !root) return;
    if (root.nodeType === Node.TEXT_NODE) {
      highlightTextNode(root);
      return;
    }
    if (root.nodeType !== Node.ELEMENT_NODE || root.closest?.("[data-wordsprout-root]") || root.matches?.(EXCLUDED)) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) highlightTextNode(node);
  }

  function observe() {
    if (workMode !== "translate") return;
    if (!observer) {
      observer = new MutationObserver((mutations) => {
        for (const mutation of mutations) {
          const element = mutation.target.nodeType === Node.TEXT_NODE
            ? mutation.target.parentElement : mutation.target;
          if (element?.closest?.("[data-wordsprout-root]")) continue;
          if (mutation.type === "attributes") scheduleHighlightScan(null, true);
          else scheduleHighlightScan(mutation.target);
        }
      });
    }
    observer.observe(document.documentElement, {
      subtree: true, childList: true, characterData: true,
      attributes: true, attributeFilter: ["aria-hidden", "contenteditable", "hidden"]
    });
  }

  function scheduleHighlightScan(node, full = false) {
    if (isPdfReader || workMode !== "translate") return;
    if (node) pendingNodes.add(node);
    needsFullScan ||= full;
    // Keep the first deadline: continuously updating pages must not postpone
    // highlighting forever by resetting a trailing debounce.
    if (!scanTimer) scanTimer = setTimeout(scanPending, 160);
  }

  function scanPending() {
    scanTimer = null;
    if (workMode !== "translate") { pendingNodes.clear(); return; }
    if (needsFullScan) { refreshHighlights(); return; }
    observer?.disconnect();
    const nodes = [...pendingNodes];
    pendingNodes.clear();
    try {
      for (const node of nodes) {
        if (!node.isConnected) continue;
        const mark = node.nodeType === Node.TEXT_NODE
          ? (node.parentElement?.hasAttribute(HIGHLIGHT) ? node.parentElement : null)
          : (node.hasAttribute?.(HIGHLIGHT) ? node : null);
        if (mark) {
          const text = document.createTextNode(mark.textContent);
          mark.replaceWith(text);
          highlightTextNode(text);
        } else highlightTree(node);
      }
    } finally { observe(); }
  }

  function refreshHighlights() {
    clearTimeout(scanTimer);
    scanTimer = null;
    needsFullScan = false;
    pendingNodes.clear();
    observer?.disconnect();
    const restoredParents = new Set();
    for (const mark of document.querySelectorAll(`[${HIGHLIGHT}]`)) {
      restoredParents.add(mark.parentNode);
      mark.replaceWith(document.createTextNode(mark.textContent));
    }
    for (const parent of restoredParents) parent?.normalize?.();
    if (!isPdfReader && workMode === "translate") {
      try { highlightTree(document.body); }
      finally { observe(); }
    }
    pageMarks?.update();
  }
})();
