(function (root) {
  "use strict";
  const NAME = "wordsprout-page-selection";
  const EXCLUDED = "input,textarea,select,button,script,style,noscript,[contenteditable]:not([contenteditable='false']),[data-wordsprout-root]";

  function pathFor(node, body) {
    const path = [];
    while (node && node !== body) {
      if (!node.parentNode || path.length >= 64) return null;
      path.unshift(Array.prototype.indexOf.call(node.parentNode.childNodes, node));
      node = node.parentNode;
    }
    return node === body ? path : null;
  }
  function resolvePath(path, body) {
    let node = body;
    for (const index of path) { node = node?.childNodes[index]; if (!node) return null; }
    return node;
  }
  function contextFor(range, doc) {
    const before = doc.createRange(), after = doc.createRange();
    before.selectNodeContents(doc.body); before.setEnd(range.startContainer, range.startOffset);
    after.selectNodeContents(doc.body); after.setStart(range.endContainer, range.endOffset);
    return { prefix: before.toString().slice(-64), suffix: after.toString().slice(0, 64) };
  }
  function capture(range, doc) {
    if (!range || range.collapsed || !doc.body) return null;
    const start = range.startContainer, end = range.endContainer;
    // Save actual text-node boundaries, never search for the selected string.
    if (start.nodeType !== 3 || end.nodeType !== 3 || !doc.body.contains(start) || !doc.body.contains(end)) return null;
    if (start.parentElement.closest(EXCLUDED) || end.parentElement.closest(EXCLUDED)) return null;
    const ancestor = range.commonAncestorContainer.nodeType === 3 ? start.parentElement : range.commonAncestorContainer;
    for (const element of ancestor.querySelectorAll?.(EXCLUDED) || []) {
      if (range.intersectsNode(element)) return null;
    }
    const text = range.toString();
    if (!text.trim() || text.length > 200) return null;
    const startPath = pathFor(start, doc.body), endPath = pathFor(end, doc.body);
    if (!startPath || !endPath) return null;
    return { startPath, endPath, startOffset: range.startOffset, endOffset: range.endOffset, text, ...contextFor(range, doc) };
  }
  function restore(anchor, doc) {
    try {
      const start = resolvePath(anchor.startPath, doc.body), end = resolvePath(anchor.endPath, doc.body);
      if (start?.nodeType !== 3 || end?.nodeType !== 3) return null;
      const range = doc.createRange();
      range.setStart(start, anchor.startOffset); range.setEnd(end, anchor.endOffset);
      const checked = capture(range, doc);
      return checked && checked.text === anchor.text && checked.prefix === anchor.prefix && checked.suffix === anchor.suffix ? range : null;
    } catch { return null; }
  }

  // Responsive layouts can change DOM paths. Imported marks may relocate only
  // when the selected quote and its context identify exactly one safe range.
  function restorePortable(anchor, doc, cache = {}) {
    const exact = restore(anchor, doc);
    if (exact) return exact;
    if (!cache.nodes) {
      const walker = doc.createTreeWalker(doc.body, 4), nodes = [];
      let text = "", node;
      while ((node = walker.nextNode())) {
        if (node.parentElement?.closest(EXCLUDED)) continue;
        nodes.push({ node, offset: text.length }); text += node.textContent;
      }
      cache.nodes = nodes; cache.text = text;
    }
    const { nodes, text } = cache;
    let index = -1, found = null;
    const prefix = anchor.prefix.slice(-32), suffix = anchor.suffix.slice(0, 32);
    while ((index = text.indexOf(anchor.text, index + 1)) !== -1) {
      const end = index + anchor.text.length;
      if (prefix && !text.slice(0, index).endsWith(prefix)) continue;
      if (suffix && !text.slice(end).startsWith(suffix)) continue;
      const startNode = nodes.find(item => index >= item.offset && index < item.offset + item.node.length);
      const endNode = nodes.find(item => end > item.offset && end <= item.offset + item.node.length);
      if (!startNode || !endNode) continue;
      const range = doc.createRange();
      range.setStart(startNode.node, index - startNode.offset); range.setEnd(endNode.node, end - endNode.offset);
      if (!capture(range, doc)) continue;
      if (found) return null;
      found = range;
    }
    return found;
  }

  function create({ doc = document, win = window, send, getMode, getAppearance, getTheme, pageKeyFor }) {
    let records = [], ranges = new Map(), pending = null, menuPending = null, selectedId = null, overlay;
    let lastPage = "", lastMode, generation = 0, host, shadow, style, observer, timer, busy = false;
    const pageKey = () => pageKeyFor(win.location.href);
    const supported = () => Boolean(win.CSS?.highlights && win.Highlight);
    const inUI = event => Boolean(host && event.composedPath().includes(host));
    const hide = () => { if (host) { host.hidden = true; host.style.setProperty("display", "none", "important"); } selectedId = null; };
    async function request(type, extra = {}) { return send({ type, pageUrl: win.location.href, ...extra }); }

    function ensureUI() {
      if (host) return;
      host = doc.createElement("div"); host.setAttribute("data-wordsprout-root", "page-selection");
      host.style.cssText = "all:initial!important;position:fixed!important;z-index:2147483647!important;display:none!important;";
      host.hidden = true;
      // An explicit display rule is needed because page CSS can override hidden.
      shadow = host.attachShadow({ mode: "open" });
      shadow.innerHTML = `<style>:host([hidden]){display:none!important}*{box-sizing:border-box}button{font:12px/1.4 -apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft YaHei',sans-serif;cursor:pointer;border:1px solid #DDE7DF;border-radius:6px;background:#FAFCFA;color:#315B4D;color-scheme:light;box-shadow:0 2px 10px #0001}button:hover{background:#F0F6F1}button:focus-visible{outline:2px solid #58a87c;outline-offset:2px}.add{width:24px;height:24px;padding:0;font-size:14px}@media(pointer:coarse){.add{width:44px;height:44px;font-size:20px}.remove{min-height:44px}}.remove{padding:6px 10px;white-space:nowrap;color:#000}.message{display:block;max-width:230px;padding:6px 10px;border-radius:6px;background:#303b36;color:#eef8f0;font:12px/1.5 sans-serif}[hidden]{display:none!important}</style><button class="add" type="button" aria-label="添加网页高亮" title="添加网页高亮">🎨</button><button class="remove" type="button">删除高亮</button><span class="message" role="status" hidden></span>`;
      host.addEventListener("pointerdown", event => event.preventDefault());
      shadow.querySelector(".add").addEventListener("click", () => add().catch(error => notify(error.message)));
      shadow.querySelector(".remove").addEventListener("click", () => remove().catch(error => notify(error.message)));
      doc.documentElement.append(host);
    }
    function position(rect, width, height) {
      if (root.WordSproutTouch?.isTouch(win)) {
        const point = root.WordSproutTouch.position(rect, win, Math.max(44, width));
        host.style.setProperty("left", point.left + "px", "important");
        host.style.setProperty("top", point.top + "px", "important"); return;
      }
      const left = Math.max(8, Math.min(rect.right, win.innerWidth - width - 8));
      const top = rect.bottom + 6 + height <= win.innerHeight - 8 ? rect.bottom + 6 : Math.max(8, rect.top - height - 6);
      host.style.setProperty("left", left + "px", "important");
      host.style.setProperty("top", top + "px", "important");
    }
    function show(kind, rect) {
      ensureUI(); host.dataset.theme = getTheme(); host.hidden = false; host.style.setProperty("display", "block", "important");
      for (const name of ["add", "remove", "message"]) shadow.querySelector("." + name).hidden = kind !== name;
      position(rect, kind === "add" ? 24 : 100, kind === "add" ? 24 : 32);
    }
    function notify(message) {
      if (getMode() !== "highlight") return;
      show("message", { top: 8, bottom: 8, right: 8 });
      shadow.querySelector(".message").textContent = message;
      clearTimeout(timer); timer = setTimeout(hide, 2500);
    }
    function paint() {
      win.CSS?.highlights?.delete(NAME);
      ranges.clear();
      if (getMode() !== "highlight" || lastPage !== pageKey()) return;
      const portableCache = {};
      for (const record of records) {
        const range = record.portable ? restorePortable(record.anchor, doc, portableCache) : restore(record.anchor, doc);
        if (range) ranges.set(record.id, range);
      }
      if (!supported()) {
        if (!overlay) {
          overlay = doc.createElement("div"); overlay.setAttribute("data-wordsprout-root", "range-overlay");
          overlay.style.cssText = "all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483639!important";
          overlay.attachShadow({ mode: "open" }); doc.documentElement.append(overlay);
        }
        overlay.shadowRoot.replaceChildren();
        for (const range of ranges.values()) for (const rect of range.getClientRects()) {
          if (!rect.width || rect.bottom < 0 || rect.top > win.innerHeight) continue;
          const mark = doc.createElement("span");
          mark.style.cssText = `position:absolute;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;background:${getAppearance().background};pointer-events:none;opacity:.6`;
          overlay.shadowRoot.append(mark);
        }
        return;
      }
      if (!style) {
        style = doc.createElement("style"); style.setAttribute("data-wordsprout-root", "page-selection-style");
        (doc.head || doc.documentElement).append(style);
      }
      style.textContent = `::highlight(${NAME}){background-color:${getAppearance().background};color:inherit}`;
      win.CSS.highlights.set(NAME, new win.Highlight(...ranges.values()));
    }
    async function load() {
      const key = pageKey(), version = ++generation;
      if (getMode() !== "highlight" || !key) return;
      try {
        const saved = await request("GET_PAGE_HIGHLIGHTS");
        if (version !== generation || getMode() !== "highlight" || key !== pageKey()) return;
        records = saved; lastPage = key; paint();
      } catch (error) { notify(error.message); }
    }
    function update() {
      const mode = getMode(), key = pageKey();
      if (mode !== "highlight" || !key) {
        generation++; lastMode = mode; lastPage = ""; pending = menuPending = null;
        hide(); clearTimeout(timer); observer?.disconnect(); win.CSS?.highlights?.delete(NAME); ranges.clear();
        style?.remove(); style = null;
        overlay?.remove(); overlay = null;
        return;
      }
      if (mode !== lastMode || key !== lastPage) {
        hide(); pending = menuPending = null; lastMode = mode; lastPage = key;
        win.CSS?.highlights?.delete(NAME); ranges.clear(); records = [];
        load();
      } else paint();
      if (host) host.dataset.theme = getTheme();
      if (!observer) observer = new win.MutationObserver(() => {
        if (pageKey() !== lastPage) update();
        else paint(); // Exact saved boundaries only; never look for another occurrence.
      });
      observer.observe(doc.body, { subtree: true, childList: true, characterData: true });
    }
    function captureSelection(showButton = true) {
      if (getMode() !== "highlight" || !pageKey()) return;
      if (lastPage !== pageKey()) update();
      const selection = win.getSelection();
      if (!selection?.rangeCount || selection.isCollapsed) { pending = null; hide(); return; }
      const range = selection.getRangeAt(0).cloneRange();
      const anchor = capture(range, doc);
      if (!anchor) { pending = null; hide(); return; }
      pending = { anchor, page: pageKey(), range };
      if (showButton) show("add", range.getBoundingClientRect());
    }
    async function add(expectedText) {
      if (getMode() !== "highlight") throw new Error("请切换到仅高亮模式后添加标记");
      if (busy) return;
      const target = expectedText ? menuPending : pending;
      if (!target || target.page !== pageKey() || !restore(target.anchor, doc) || (expectedText && target.anchor.text.trim() !== expectedText.trim())) {
        throw new Error("选区已失效，请重新选中文字后添加高亮");
      }
      busy = true;
      try {
        await request("ADD_PAGE_HIGHLIGHT", { anchor: target.anchor });
        if (getMode() === "highlight" && target.page === pageKey()) {
          pending = menuPending = null; hide(); win.getSelection()?.removeAllRanges(); await load();
        }
      } finally { busy = false; }
    }
    async function remove() {
      const id = selectedId, page = pageKey();
      if (!id || getMode() !== "highlight" || busy) return;
      busy = true;
      try {
        await request("DELETE_PAGE_HIGHLIGHT", { id });
        if (getMode() === "highlight" && page === pageKey()) { hide(); await load(); }
      } finally { busy = false; }
    }
    doc.addEventListener("mouseup", event => {
      if (getMode() !== "highlight" || event.button !== 0 || inUI(event)) return;
      setTimeout(() => { if (!selectedId && !win.getSelection()?.isCollapsed) captureSelection(); }, 0);
    });
    doc.addEventListener("keyup", event => {
      if (event.key === "Escape") { pending = null; hide(); }
      else if (getMode() === "highlight" && (event.key === "Shift" || event.key.startsWith("Arrow"))) captureSelection();
    });
    doc.addEventListener("selectionchange", () => {
      if (getMode() === "highlight" && win.getSelection()?.isCollapsed && !busy && !selectedId) { pending = null; hide(); }
    });
    root.WordSproutTouch?.watch(doc, win, target => {
      if (getMode() !== "highlight") return;
      if (target) captureSelection(); else { pending = null; hide(); }
    });
    doc.addEventListener("contextmenu", event => {
      if (getMode() === "highlight" && !inUI(event)) { captureSelection(false); menuPending = pending; }
    }, true);
    doc.addEventListener("pointerdown", event => {
      if (!inUI(event)) hide();
    }, true);
    doc.addEventListener("click", event => {
      if (getMode() !== "highlight" || inUI(event) || win.getSelection()?.toString()) return;
      for (const [id, range] of [...ranges].reverse()) {
        if ([...range.getClientRects()].some(r => r.width && event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom)) {
          event.preventDefault(); event.stopPropagation(); pending = null;
          show("remove", range.getBoundingClientRect()); selectedId = id;
          return;
        }
      }
    }, true);
    function reposition() {
      if (getMode() === "highlight" && !supported()) paint();
      if (getMode() !== "highlight" || !host || host.hidden) return;
      const range = selectedId ? ranges.get(selectedId) : pending?.range;
      if (!range) { hide(); return; }
      const rect = range.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > win.innerHeight || rect.right < 0 || rect.left > win.innerWidth) hide();
      else position(rect, selectedId ? 100 : 24, selectedId ? 32 : 24);
    }
    win.addEventListener("scroll", reposition, true); win.addEventListener("resize", reposition);
    win.navigation?.addEventListener("currententrychange", update);
    for (const event of ["pageshow", "popstate", "hashchange"]) win.addEventListener(event, update);
    return { update, load, notice: notify, async addFromMenu(text) {
      try { await add(text); return { ok: true }; }
      catch (error) { notify(error.message); return { ok: false, error: error.message }; }
    } };
  }
  const api = { capture, restore, restorePortable, create };
  root.WordSproutPageHighlights = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(globalThis);
