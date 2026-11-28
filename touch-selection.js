(function (root) {
  "use strict";
  const excluded = "input,textarea,select,button,[contenteditable]:not([contenteditable='false']),[data-wordsprout-root],script,style,pre,code";
  function isTouch(win) {
    return Boolean(win.matchMedia?.("(pointer: coarse)").matches || /Android/i.test(win.navigator?.userAgent || ""));
  }
  function snapshot(doc, win) {
    const selection = win.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return null;
    const range = selection.getRangeAt(0).cloneRange();
    for (const node of [range.startContainer, range.endContainer]) {
      const element = node.nodeType === 3 ? node.parentElement : node;
      if (!element || element.closest?.(excluded)) return null;
    }
    const text = range.toString().trim();
    if (!text || text.length > 500 || !doc.body.contains(range.commonAncestorContainer)) return null;
    return { text, range, rect: range.getBoundingClientRect() };
  }
  function watch(doc, win, callback) {
    let timer;
    const schedule = () => {
      if (!isTouch(win)) return;
      clearTimeout(timer);
      timer = setTimeout(() => callback(snapshot(doc, win)), 300);
    };
    doc.addEventListener("selectionchange", schedule);
    doc.addEventListener("pointerup", event => { if (event.pointerType === "touch") schedule(); });
    win.addEventListener("scroll", () => { clearTimeout(timer); callback(null); }, { capture: true, passive: true });
    return schedule;
  }
  function position(rect, win, size = 44) {
    const viewport = win.visualViewport;
    const left = viewport?.offsetLeft || 0, top = viewport?.offsetTop || 0;
    const width = viewport?.width || win.innerWidth, height = viewport?.height || win.innerHeight;
    return { left: Math.max(left + 8, Math.min(rect.right + 6, left + width - size - 8)),
      top: Math.max(top + 8, Math.min(rect.bottom + 10, top + height - size - 8)) };
  }
  const api = { isTouch, snapshot, watch, position };
  root.WordSproutTouch = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(globalThis);
