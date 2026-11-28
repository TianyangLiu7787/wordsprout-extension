const test = require("node:test");
const assert = require("node:assert/strict");
const { translate } = require("../browser-translate.js");

test("on-device translation uses Edge's model and releases the session", async () => {
  let options;
  let destroyed = false;
  global.Translator = {
    async availability(value) { options = value; return "available"; },
    async create() { return { async translate() { return "季风的"; }, destroy() { destroyed = true; } }; }
  };
  try {
    assert.equal(await translate("monsoonal", "en|zh-CN"), "季风的");
    assert.deepEqual(options, { sourceLanguage: "en", targetLanguage: "zh" });
    assert.equal(destroyed, true);
  } finally { delete global.Translator; }
});

test("on-device translation quietly declines when the API is unavailable", async () => {
  assert.equal(await translate("monsoonal", "en|zh-CN"), "");
});
