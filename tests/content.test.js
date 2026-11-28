const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

class FakeElement {
  constructor() {
    this.children = [];
    this.events = {};
    this.style = { setProperty(name, value) { this[name] = value; } };
    this.classList = { toggle() {} };
    this.textContent = "";
    this.hidden = false;
    this.dataset = {};
  }
  addEventListener(type, callback) { this.events[type] = callback; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  setAttribute() {}
  getBoundingClientRect() { return { height: 180 }; }
  attachShadow() {
    this.shadow = { elements: {}, querySelector: (selector) => {
      this.shadow.elements[selector] ||= new FakeElement();
      return this.shadow.elements[selector];
    } };
    return this.shadow;
  }
}

test("the selection card shows a base word's senses and explains an invalidated extension", async () => {
  const events = {};
  let cardHost;
  let selectedWord = "performed";
  let cachedTranslation;
  let savedSource;
  let openedFavorite;
  let pausedHostRequest = false;
  let storageListener;
  let pageListener;
  const parent = { closest() { return null; }, isContentEditable: false };
  const textNode = { nodeType: 3, parentElement: parent };
  const range = {
    commonAncestorContainer: textNode, startContainer: textNode, startOffset: 0,
    getBoundingClientRect() { return { left: 20, top: 30, bottom: 50, width: 60, height: 20 }; }
  };
  const chrome = {
    storage: {
      local: { async get() { return { favorites: {
        develop: { text: "develop", meaning: "发展" },
        "rescue and relief": { text: "Rescue and relief", meaning: "救援和救济" }
      }, pausedSites: {}, fontSize: 125 }; } },
      onChanged: { addListener(callback) { storageListener = callback; } }
    },
    runtime: {
      onMessage: { addListener(callback) { pageListener = callback; } },
      async sendMessage(message) {
      if (message.type === "GET_CONTENT_STATE") return { ok: true, data: await chrome.storage.local.get() };
      if (message.type === "GET_AI_AVAILABILITY") return { ok: true, data: { enabled: false, fallback: false } };
      if (message.type === "OPEN_FAVORITE") { openedFavorite = message.word; return { ok: true, data: true }; }
      if (message.type === "TOGGLE_FAVORITE") {
        savedSource = message.entry.sourcePage;
        return { ok: true, data: { saved: true, entry: message.entry } };
      }
      if (message.type === "PAUSE_SITE") {
        pausedHostRequest = true;
        return { ok: true, data: "example.com" };
      }
      if (message.type === "LOCAL_WORD_DETAILS" && message.word === "monsoonal") return { ok: true, data: null };
      if (message.type === "LOCAL_WORD_DETAILS") return { ok: true, data: {
        localHeadword: "perform", phonetic: "", localSenses: [
          { partOfSpeech: "vt", meanings: ["进行", "履行", "进行"] },
          { partOfSpeech: "vi", meanings: ["进行"] }
        ]
      } };
      if (message.type === "LOOKUP" && message.text === "monsoonal") return { ok: false, error: "在线翻译请求过多，请稍后重试", code: "TRANSLATION_RATE_LIMIT" };
      if (message.type === "LOOKUP") return { ok: true, data: { meaning: "vt. 进行；履行", localHeadword: "perform", localSenses: [{ partOfSpeech: "vt", meanings: ["进行", "履行"] }] } };
      if (message.type === "CACHE_TRANSLATION") { cachedTranslation = message; return { ok: true, data: null }; }
      if (message.type === "EXAMPLE_SENTENCES") return { ok: true, data: [{ id: 12, text: "The task was performed well.", translation: "任务完成得很好。", author: "A", translationAuthor: "B", license: "CC BY 2.0 FR" }] };
      if (message.type === "WORD_DETAILS") return { ok: true, data: { phonetic: "/pərˈfɔːrmd/", examples: [] } };
      return { ok: true, data: null };
      }
    }
  };
  const context = {
    WordSproutMatcher: require("../matcher.js"),
    WordSproutBrowserTranslate: { async translate() { return "季风的"; } }, chrome,
    Element: FakeElement,
    location: { href: "https://example.com/article", hostname: "example.com", ancestorOrigins: [] },
    document: {
      title: "Original article",
      body: new FakeElement(),
      documentElement: { append(node) { cardHost = node; } },
      addEventListener(type, callback) { events[type] = callback; },
      querySelectorAll() { return []; },
      createElement() { return new FakeElement(); }
    },
    window: {
      innerWidth: 1000, innerHeight: 700,
      getSelection() { return { isCollapsed: false, rangeCount: 1, toString() { return selectedWord; }, getRangeAt() { return range; } }; }
    },
    Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 },
    MutationObserver: class { observe() {} disconnect() {} },
    setTimeout, clearTimeout, URL, console
  };
  context.globalThis = context;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "content.js"), "utf8"), context);
  await new Promise((resolve) => setImmediate(resolve));
  events.mouseup({ button: 0, composedPath() { return []; } });
  await new Promise((resolve) => setTimeout(resolve, 10));
  const elements = cardHost.shadow.elements;
  assert.equal(cardHost.style["--font-scale"], "1.08");
  assert.equal(cardHost.dataset.theme, "dark");
  storageListener({ uiTheme: { newValue: "light" } }, "local");
  assert.equal(cardHost.dataset.theme, "light");
  storageListener({ uiTheme: { newValue: "dark" } }, "local");
  assert.equal(cardHost.dataset.theme, "dark");
  storageListener({ fontSize: { newValue: 70 } }, "local");
  assert.equal(cardHost.style["--font-scale"], "0.72");
  assert.equal(elements[".word"].textContent, "performed");
  assert.equal(elements[".senses"].children[0].children[0].textContent, "vt.");
  assert.equal(elements[".senses"].children[0].children[1].textContent, "进行；履行");
  assert.equal(elements[".senses"].children.length, 1);
  assert.match(elements[".note"].textContent, /原形 perform/);
  assert.equal(elements[".phonetic"].textContent, "/pərˈfɔːrmd/");
  assert.equal(elements[".example-zh"].textContent, "任务完成得很好。");
  assert.match(elements[".card-example"].title, /Tatoeba · A \/ B · CC BY 2.0 FR/);
  context.location.href = "https://example.com/next";
  await elements[".save"].events.click();
  assert.equal(savedSource.url, "https://example.com/article");
  assert.equal(savedSource.title, "Original article");
  context.location.href = "https://example.com/article";

  selectedWord = "monsoonal";
  events.mouseup({ button: 0, composedPath() { return []; } });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(elements[".meaning"].textContent, "季风的");
  assert.equal(elements[".card-example"].hidden, true);
  assert.equal(cachedTranslation.meaning, "季风的");

  const highlighted = new FakeElement();
  highlighted.textContent = "developing";
  highlighted.closest = () => highlighted;
  highlighted.getAttribute = () => "develop";
  let prevented = false;
  events.click({ target: highlighted, composedPath() { return []; }, preventDefault() { prevented = true; }, stopPropagation() {} });
  assert.equal(openedFavorite, undefined);
  selectedWord = "";
  events.click({ target: highlighted, composedPath() { return []; }, preventDefault() { prevented = true; }, stopPropagation() {} });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(prevented, true);
  assert.equal(openedFavorite, "develop");

  highlighted.textContent = "Rescue and relief";
  highlighted.getAttribute = () => "rescue and relief";
  events.click({ target: highlighted, composedPath() { return []; }, preventDefault() {}, stopPropagation() {} });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(openedFavorite, "rescue and relief");

  let reportedPage;
  pageListener({ type: "GET_PAGE_CONTEXT" }, {}, (result) => { reportedPage = result.url; });
  assert.equal(reportedPage, "https://example.com/article");
  await elements[".pause"].events.click();
  assert.equal(pausedHostRequest, true);
  storageListener({ pausedSites: { newValue: { "example.com": true } } }, "local");
  assert.equal(cardHost.style.display, "none");
  context.location.href = "https://example.com/next";
  selectedWord = "performed";
  events.mouseup({ button: 0, composedPath() { return []; } });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(cardHost.style.display, "none");
  selectedWord = "";
  highlighted.getAttribute = () => "develop";
  events.click({ target: highlighted, composedPath() { return []; }, preventDefault() {}, stopPropagation() {} });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(openedFavorite, "develop");
  storageListener({ pausedSites: { newValue: {} } }, "local");

  selectedWord = "monsoonal";
  chrome.runtime = undefined;
  events.mouseup({ button: 0, composedPath() { return []; } });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.match(elements[".status"].textContent, /刷新当前网页/);
  assert.doesNotMatch(elements[".status"].textContent, /sendMessage/);
});

test("saved highlights survive mute and appear during continuous reader updates", async () => {
  const events = {};
  const messages = [];
  let storageListener;
  let mutationListener;
  let observationOptions;
  let selection = "Develop";
  class DomNode {
    constructor(type, text = "") {
      this.nodeType = type;
      this.nodeValue = type === 3 ? text : null;
      this.children = [];
      this.attributes = {};
      this.namespaceURI = "http://www.w3.org/1999/xhtml";
      this.style = {};
    }
    get parentElement() { return this.parentNode; }
    get isConnected() { return this === body || Boolean(this.parentNode?.isConnected); }
    get textContent() { return this.nodeType === 3 ? this.nodeValue : this.children.map((child) => child.textContent).join(""); }
    set textContent(value) { this.children = []; this.append(new DomNode(3, value)); }
    append(...children) {
      for (const child of children) { child.parentNode = this; this.children.push(child); }
    }
    replaceWith(replacement) {
      const parent = this.parentNode;
      const nodes = replacement.nodeType === 11 ? replacement.children : [replacement];
      parent.children.splice(parent.children.indexOf(this), 1, ...nodes);
      for (const node of nodes) node.parentNode = parent;
    }
    setAttribute(name, value) { this.attributes[name] = value; }
    getAttribute(name) { return this.attributes[name]; }
    hasAttribute(name) { return Object.hasOwn(this.attributes, name); }
    closest(selector) {
      if (selector.includes("[data-wordsprout-highlight]") && this.hasAttribute("data-wordsprout-highlight")) return this;
      if (selector.includes("[data-wordsprout-root]") && this.hasAttribute("data-wordsprout-root")) return this;
      return this.parentElement?.closest(selector) || null;
    }
    matches() { return false; }
    normalize() {}
  }
  const body = new DomNode(1);
  body.append(new DomNode(3, "Develop and developing."));
  function descendants(node) { return node.children.flatMap((child) => [child, ...descendants(child)]); }
  const marks = () => descendants(body).filter((node) => node.hasAttribute("data-wordsprout-highlight"));
  const favorites = { develop: { text: "develop", meaning: "发展" }, rugged: { text: "rugged", meaning: "崎岖的" } };
  const context = {
    WordSproutMatcher: require("../matcher.js"),
    Element: DomNode,
    location: { href: "https://www.idictation.cn/ielts/speak/part1?id=11107", hostname: "www.idictation.cn", ancestorOrigins: [] },
    chrome: {
      storage: {
        local: { async get() { return { favorites, pausedSites: { "www.idictation.cn": true }, highlightColor: "#ffcc00", highlightOpacity: 40 }; } },
        onChanged: { addListener(callback) { storageListener = callback; } }
      },
      runtime: {
        onMessage: { addListener() {} },
        async sendMessage(message) { messages.push(message); return { ok: true, data: message.type === "GET_CONTENT_STATE" ? await context.chrome.storage.local.get() : true }; }
      }
    },
    document: {
      body, documentElement: new DomNode(1),
      addEventListener(type, callback) { events[type] = callback; },
      querySelectorAll: marks,
      createElement() { return new DomNode(1); },
      createTextNode(text) { return new DomNode(3, text); },
      createDocumentFragment() { return new DomNode(11); },
      createTreeWalker(root) {
        const texts = descendants(root).filter((node) => node.nodeType === 3);
        return { nextNode() { this.currentNode = texts.shift(); return Boolean(this.currentNode); } };
      }
    },
    window: { getSelection() { return { toString: () => selection }; } },
    Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 },
    NodeFilter: { SHOW_TEXT: 4 },
    MutationObserver: class {
      constructor(callback) { mutationListener = callback; }
      observe(_target, options) { observationOptions = options; }
      disconnect() {}
    },
    setTimeout, clearTimeout, URL, console
  };
  context.globalThis = context;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "content.js"), "utf8"), context);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(marks().map((mark) => mark.textContent), ["Develop", "developing"]);
  const originalMark = marks()[0];
  assert.match(originalMark.style.cssText, /rgba\(255, 204, 0, 0\.4\)/);
  storageListener({ highlightColor: { newValue: "#ff6600" }, highlightOpacity: { newValue: 0 } }, "local");
  assert.equal(marks()[0], originalMark);
  assert.match(originalMark.style.cssText, /background:rgba\(255, 102, 0, 0\)/);
  assert.doesNotMatch(originalMark.style.cssText, /(?:^|;)opacity:/);
  storageListener({ highlightOpacity: { newValue: 35 } }, "local");
  assert.match(originalMark.style.cssText, /rgba\(255, 102, 0, 0\.35\)/);
  events.mouseup({ button: 0, composedPath: () => [] });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(messages.filter((message) => message.type !== "GET_CONTENT_STATE").length, 0);
  selection = "";
  events.click({ target: marks()[0], composedPath: () => [], preventDefault() {}, stopPropagation() {} });
  assert.equal(messages.at(-1).type, "OPEN_FAVORITE");
  assert.equal(messages.at(-1).word, "develop");
  storageListener({
    pausedSites: { newValue: {} },
    disabledSelectionPages: { newValue: { "https://www.idictation.cn/ielts/speak/part1?id=11107": true } },
    favorites: { newValue: favorites }
  }, "local");
  assert.deepEqual(marks().map((mark) => mark.textContent), ["Develop", "developing"]);
  selection = "Develop";
  const before = messages.length;
  events.keyup({ key: "Shift" });
  events.mouseup({ button: 0, composedPath: () => [] });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(messages.length, before);

  // A busy reader keeps changing its timer. The newly loaded passage must
  // highlight before those unrelated updates stop.
  let now = 0, nextTimer = 1;
  const timers = new Map();
  context.setTimeout = (callback, delay) => {
    const id = nextTimer++;
    timers.set(id, { callback, at: now + delay });
    return id;
  };
  context.clearTimeout = (id) => timers.delete(id);
  function advance(ms) {
    const until = now + ms;
    while (true) {
      const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > until) break;
      timers.delete(next[0]); now = next[1].at;
      next[1].callback();
    }
    now = until;
  }
  const passage = new DomNode(1);
  passage.append(new DomNode(3, "A rugged landscape."));
  body.append(passage);
  mutationListener([{ type: "childList", target: passage }]);
  advance(80);
  mutationListener([{ type: "characterData", target: body.children[1] }]);
  advance(80);
  assert.equal(marks().filter((mark) => mark.textContent === "rugged").length, 1);
  assert.match(marks().find((mark) => mark.textContent === "rugged").style.cssText, /rgba\(255, 102, 0, 0\.35\)/);

  const editor = new DomNode(1);
  editor.isContentEditable = true;
  editor.append(new DomNode(3, "rugged"));
  body.append(editor);
  mutationListener([{ type: "childList", target: body }]);
  advance(160);
  assert.equal(marks().filter((mark) => mark.textContent === "rugged").length, 1);
  editor.isContentEditable = false;
  mutationListener([{ type: "attributes", target: editor, attributeName: "contenteditable" }]);
  advance(160);
  assert.equal(marks().filter((mark) => mark.textContent === "rugged").length, 2);
  assert.ok(observationOptions.attributeFilter.includes("contenteditable"));
  const mark = marks().find((mark) => mark.textContent === "rugged");
  mark.textContent = "unmatched";
  mutationListener([{ type: "childList", target: mark }]);
  advance(160);
  assert.equal(marks().some((mark) => mark.textContent === "unmatched"), false);
  storageListener({ favorites: { newValue: { ...favorites, develop: { ...favorites.develop, highlightEnabled: false } } } }, "local");
  assert.equal(marks().some((mark) => /develop/i.test(mark.textContent)), false);
  assert.equal(marks().some((mark) => mark.textContent === "rugged"), true);
  storageListener({ favorites: { newValue: { ...favorites, develop: { ...favorites.develop, highlightEnabled: true } } } }, "local");
  assert.deepEqual(marks().filter((mark) => /develop/i.test(mark.textContent)).map((mark) => mark.textContent), ["Develop", "developing"]);

  const originalText = body.textContent;
  storageListener({ workMode: { newValue: "highlight" } }, "local");
  assert.equal(marks().length, 0);
  const requestsBeforeModeChecks = messages.length;
  selection = "Develop";
  events.mouseup({ button: 0, composedPath: () => [] });
  events.keyup({ key: "Shift" });
  advance(200);
  assert.equal(messages.length, requestsBeforeModeChecks);
  storageListener({ workMode: { newValue: "silent" } }, "local");
  assert.equal(marks().length, 0);
  assert.equal(body.textContent, originalText);
  const inserted = new DomNode(1);
  inserted.append(new DomNode(3, "develops rugged"));
  body.append(inserted);
  mutationListener([{ type: "childList", target: inserted }]);
  advance(500);
  assert.equal(marks().length, 0);
  assert.equal(messages.length, requestsBeforeModeChecks);
  storageListener({ workMode: { newValue: "highlight" } }, "local");
  assert.equal(marks().length, 0);
  storageListener({ workMode: { newValue: "translate" } }, "local");
  assert.ok(marks().length > 0);
});
