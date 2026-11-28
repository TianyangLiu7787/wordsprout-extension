const test = require("node:test");
const assert = require("node:assert/strict");
const ai = require("../ai-providers.js");

const payload = { contextMeaning: "在这里表示逐步形成", translation: "发展",
  examples: [{ text: "Skills develop with practice.", translation: "技能在练习中发展。" }],
  synonyms: [{ word: "grow", meaning: "成长" }], antonyms: [],
  derivatives: [{ word: "development", partOfSpeech: "n.", meaning: "发展" }] };

test("each provider uses its own approved endpoint and Claude has a separate adapter", async () => {
  assert.equal(ai.endpoint({ providerId: "siliconflow" }), "https://api.siliconflow.cn/v1/chat/completions");
  assert.equal(ai.endpoint({ providerId: "claude" }), "https://api.anthropic.com/v1/messages");
  assert.equal(ai.endpoint({ providerId: "custom", baseUrl: "https://example.org/v1" }), "https://example.org/v1/chat/completions");
  assert.throws(() => ai.baseUrl("http://localhost:8080/v1"), /HTTPS/);
  assert.throws(() => ai.baseUrl("https://user:password@example.org/v1"), /HTTPS/);
  assert.throws(() => ai.modelId("invalid model"), /Model ID/);
});

test("OpenAI-compatible responses normalize structured learning content without exposing the key", async () => {
  let request;
  const result = await ai.generate({ config: { providerId: "siliconflow", model: "deepseek-ai/DeepSeek-V4-Flash" },
    apiKey: "secret-value", text: "develop", sentence: "We develop skills.", meaning: "发展",
    fetchImpl: async (url, options) => { request = { url, options }; return { ok: true, async json() { return { choices: [{ message: { content: JSON.stringify(payload) } }] }; } }; } });
  assert.equal(request.url, "https://api.siliconflow.cn/v1/chat/completions");
  assert.equal(request.options.headers.Authorization, "Bearer secret-value");
  assert.ok(!request.options.body.includes("secret-value"));
  assert.equal(result.sourceSentence, "We develop skills.");
  assert.equal(result.examples[0].text, payload.examples[0].text);
  assert.equal(result.providerId, "siliconflow");
  assert.equal(result.modelId, "deepseek-ai/DeepSeek-V4-Flash");
});

test("Claude messages normalize into the same schema and quota errors remain readable", async () => {
  let request;
  const result = await ai.generate({ config: { providerId: "claude", model: "claude-haiku-4-5" },
    apiKey: "claude-key", text: "develop", fetchImpl: async (url, options) => {
      request = { url, options };
      return { ok: true, async json() { return { content: [{ type: "text", text: JSON.stringify(payload) }] }; } };
    } });
  assert.equal(request.options.headers["x-api-key"], "claude-key");
  assert.equal(request.options.headers.Authorization, undefined);
  assert.equal(result.contextMeaning, payload.contextMeaning);
  await assert.rejects(ai.generate({ config: { providerId: "claude", model: "claude-haiku-4-5" }, apiKey: "key", text: "develop",
    fetchImpl: async () => ({ ok: false, status: 429, async json() { return { error: { type: "insufficient_quota" } }; } }) }), /额度或余额不足/);
});
