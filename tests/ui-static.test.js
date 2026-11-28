const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
const panelHtml = fs.readFileSync(path.join(root, "sidepanel.html"), "utf8");
const panelJs = fs.readFileSync(path.join(root, "sidepanel.js"), "utf8");

test("manifest includes the menu permission and required files", () => {
  assert.ok(manifest.permissions.includes("contextMenus"));
  for (const file of [manifest.background.service_worker, manifest.side_panel.default_path, ...manifest.content_scripts[0].js, ...Object.values(manifest.icons)]) {
    assert.ok(fs.existsSync(path.join(root, file)), `${file} should exist`);
  }
});

test("store listing languages resolve through manifest messages", () => {
  assert.equal(manifest.default_locale, "zh_CN");
  for (const locale of ["zh_CN", "en"]) {
    const file = path.join(root, "_locales", locale, "messages.json");
    const messages = JSON.parse(fs.readFileSync(file, "utf8"));
    for (const field of [manifest.name, manifest.description, manifest.action.default_title]) {
      const key = /^__MSG_(.+)__$/.exec(field)?.[1];
      assert.ok(key, `${field} should reference a localized message`);
      assert.ok(messages[key]?.message, `${locale} should define ${key}`);
    }
  }
});

test("manual lookup and detail controls are present in the sidebar", () => {
  const ids = [...panelJs.matchAll(/\$\("#([a-z-]+)"\)/g)].map((match) => match[1]);
  for (const id of ids) assert.ok(panelHtml.includes(`id="${id}"`), `#${id} should exist`);
  assert.match(panelHtml, /id="lookup-form"/);
  assert.match(panelHtml, /id="detail-save"/);
  assert.match(panelHtml, /<textarea id="lookup-input"[^>]*maxlength="500"/);
  assert.match(panelHtml, /<script src="matcher.js" defer><\/script>/);
  assert.doesNotMatch(panelHtml, /class="pdf-entry"/);
  assert.match(panelHtml, /<div class="toolbar"[^>]*>[\s\S]*?id="open-pdf-reader"[\s\S]*?<\/div>/);
});

test("the bundled dictionary contains all shards and grouped Chinese senses", () => {
  for (const letter of "abcdefghijklmnopqrstuvwxyz") {
    const file = path.join(root, "dictionary", `${letter}.json`);
    assert.ok(fs.existsSync(file), `${letter}.json should exist`);
    assert.doesNotThrow(() => JSON.parse(fs.readFileSync(file, "utf8")));
  }
  const shed = JSON.parse(fs.readFileSync(path.join(root, "dictionary", "s.json"), "utf8")).shed;
  assert.ok(shed.senses.some((group) => group.partOfSpeech === "n"));
  assert.ok(shed.senses.some((group) => group.partOfSpeech === "vt"));
});
