(function () {
  "use strict";
  function render(container, result, { detailed = false } = {}) {
    container.replaceChildren();
    if (!result) { container.hidden = true; return; }
    container.hidden = false;
    const doc = container.ownerDocument;
    function section(title, lines) {
      if (!lines.length) return;
      const block = doc.createElement("section");
      const heading = doc.createElement("h4");
      heading.textContent = title;
      block.append(heading);
      for (const line of lines) {
        const row = doc.createElement("p");
        row.textContent = line;
        block.append(row);
      }
      container.append(block);
    }
    section("语境释义", [result.contextMeaning, result.translation].filter(Boolean));
    if (result.sourceSentence) section("网页原句", [result.sourceSentence, result.sourceTranslation].filter(Boolean));
    section("AI 生成例句", (result.examples || []).map((item) => `${item.text} · ${item.translation}`));
    section("近义词", (result.synonyms || []).map((item) => `${item.word} · ${item.meaning}`));
    section("反义词", (result.antonyms || []).map((item) => `${item.word} · ${item.meaning}`));
    section("派生词", (result.derivatives || []).map((item) => `${item.word} (${item.partOfSpeech || "词性未标注"}) · ${item.meaning}`));
    const meta = doc.createElement("small");
    meta.className = "ai-meta";
    const shortModel = String(result.modelId || "").split("/").at(-1).split("-").slice(0, 2).join("-");
    meta.textContent = `${result.providerLabel || "AI"} · ${shortModel}`;
    container.append(meta);
    if (detailed) {
      const details = doc.createElement("details");
      const summary = doc.createElement("summary");
      summary.textContent = "生成信息";
      const info = doc.createElement("p");
      info.textContent = `${result.modelId || ""} · ${result.generatedAt ? new Date(result.generatedAt).toLocaleString() : "时间未知"}`;
      details.append(summary, info);
      container.append(details);
    }
  }
  globalThis.WordSproutAIView = { render };
  if (typeof module !== "undefined" && module.exports) module.exports = { render };
})();
