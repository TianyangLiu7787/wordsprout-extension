const test = require("node:test");
const assert = require("node:assert/strict");
const matcher = require("../matcher.js");
const { normalizeWord, normalizeQuery, keyFor, directionFor, buildIndex, findMatches } = matcher;

test("only one English word is accepted", () => {
  assert.equal(normalizeWord(" Develop "), "develop");
  assert.equal(normalizeWord("developing well"), "");
  assert.equal(normalizeWord("don't"), "");
});

test("phrases and sentences normalize while preserving display text", () => {
  assert.equal(normalizeQuery("  She  is\nlearning English.  "), "She is learning English.");
  assert.equal(keyFor("She IS learning English."), "she is learning english.");
  assert.equal(normalizeQuery("a".repeat(501)), "");
  assert.equal(directionFor("你好，世界！"), "zh-CN|en");
  assert.equal(directionFor("Develop new skills."), "en|zh-CN");
});

test("page selection settings distinguish pages and ignore ordinary anchors", () => {
  assert.equal(matcher.pageKeyFor("https://Example.com/article?edition=1#paragraph"), "https://example.com/article?edition=1");
  assert.equal(matcher.pageKeyFor("https://example.com/#/lesson/2"), "https://example.com/#/lesson/2");
  assert.equal(matcher.pageKeyFor("edge://settings"), "");
});

test("highlight colors and opacity normalize safely including fully transparent highlights", () => {
  const appearance = matcher.highlightAppearance("#FF6600", 35);
  assert.equal(appearance.color, "#ff6600");
  assert.equal(appearance.background, "rgba(255, 102, 0, 0.35)");
  const transparent = matcher.highlightAppearance("#ff6600", 0);
  assert.equal(transparent.background, "rgba(255, 102, 0, 0)");
  assert.ok(transparent.underline.endsWith(", 0)"));
  const defaults = matcher.highlightAppearance();
  assert.equal(defaults.color, "#d9f2b7");
  assert.equal(defaults.opacity, 100);
  assert.equal(matcher.highlightAppearance("red;display:none", null).color, defaults.color);
  assert.equal(matcher.highlightAppearance("#ff6600", NaN).opacity, 100);
  assert.equal(matcher.highlightAppearance("#ff6600", -5).opacity, 0);
  assert.equal(matcher.highlightAppearance("#ff6600", 150).opacity, 100);
});

test("saved words match whole tokens and common forms without case sensitivity", () => {
  const index = buildIndex(["develop"]);
  const text = "Develop developing development developed; redevelop developXYZ develop2 _develop.";
  assert.deepEqual(findMatches(text, index).map((item) => item.text), [
    "Develop", "developing", "development", "developed"
  ]);
});

test("spelling rules cover e, y and short doubled consonants", () => {
  const index = buildIndex(["make", "study", "run"]);
  const text = "making makes studied studies studying running runs runner";
  assert.deepEqual(findMatches(text, index).map((item) => item.text), [
    "making", "makes", "studied", "studies", "studying", "running", "runs", "runner"
  ]);
});

test("kidnap and longer doubling verbs match their forms as complete words", () => {
  const index = buildIndex(["kidnap", "prefer", "commit", "control", "develop", "visit", "admit", "refer", "stop"]);
  const matches = findMatches(
    "Kidnap kidnapped KIDNAPPING kidnapper kidnappers; preferred preferring committed committing controlled controlling; " +
    "unkidnapped kidnapped2 kidnappingly developped visitting.",
    index
  );
  assert.deepEqual(matches.map((match) => match.text), [
    "Kidnap", "kidnapped", "KIDNAPPING", "kidnapper", "kidnappers",
    "preferred", "preferring", "committed", "committing", "controlled", "controlling"
  ]);
  assert.ok(matches.slice(0, 5).every((match) => match.savedWord === "kidnap"));
  assert.deepEqual(findMatches("admitted referring stopped stoppers", index).map((match) => match.text),
    ["admitted", "referring", "stopped", "stoppers"]);
});

test("an exact saved word wins when forms overlap", () => {
  const index = buildIndex(["develop", "developing"]);
  assert.equal(index.get("developing"), "developing");
  for (const words of [["kidnap", "kidnapped"], ["kidnapped", "kidnap"]]) {
    const doubled = buildIndex(words);
    assert.equal(findMatches("kidnapped", doubled)[0].savedWord, "kidnapped");
    assert.equal(findMatches("kidnapping", doubled)[0].savedWord, "kidnap");
  }
});

test("saved phrases highlight as whole phrases and take priority over saved words", () => {
  const index = buildIndex(["rescue", "rescue and relief"]);
  const matches = findMatches("Rescue and relief efforts. RESCUE   AND RELIEF continued. Rescue and reliefs.", index);
  assert.deepEqual(matches.map(({ text, savedWord }) => [text, savedWord]), [
    ["Rescue and relief", "rescue and relief"],
    ["RESCUE   AND RELIEF", "rescue and relief"],
    ["Rescue", "rescue"]
  ]);
});

test("a longer saved phrase wins when saved phrases overlap", () => {
  const index = buildIndex(["rescue and relief", "rescue and relief efforts"]);
  assert.deepEqual(findMatches("Rescue and relief efforts continue.", index).map((item) => item.savedWord), [
    "rescue and relief efforts"
  ]);
});

test("repeated dictionary meanings collapse while their parts of speech remain visible", () => {
  const senses = [
    { partOfSpeech: "n", meanings: ["实验", "试验"] },
    { partOfSpeech: "vi", meanings: ["实验"] },
    { partOfSpeech: "n", meanings: ["实验", "[物] 试验"] },
    { partOfSpeech: "其他", meanings: ["[计] 实验"] }
  ];
  assert.deepEqual(matcher.groupSenses(senses), [
    { partOfSpeech: "n", meanings: ["实验", "试验"] },
    { partOfSpeech: "vi", meanings: ["实验"] }
  ]);
  assert.deepEqual(matcher.compactSenses(senses), [
    { label: "n./vi.", meaning: "实验" },
    { label: "n.", meaning: "试验" }
  ]);
});

test("compact meanings take a second sense from each part of speech before a third", () => {
  assert.deepEqual(matcher.compactSenses([
    { partOfSpeech: "n", meanings: ["实验", "试验", "实验仪器"] },
    { partOfSpeech: "vi", meanings: ["实验", "尝试"] }
  ]), [
    { label: "n./vi.", meaning: "实验" },
    { label: "n.", meaning: "试验" },
    { label: "vi.", meaning: "尝试" }
  ]);
});

test("card senses use standard part-of-speech labels and omit specialist leftovers", () => {
  assert.deepEqual(matcher.cardSenses([
    { partOfSpeech: "a", meanings: ["近赤道的", "赤道的"] },
    { partOfSpeech: "其他", meanings: ["[医] 中纬线的"] }
  ]), [{ label: "adj.", meaning: "近赤道的；赤道的" }]);
  assert.deepEqual(matcher.cardSenses([
    { partOfSpeech: "vt", meanings: ["进行", "履行"] },
    { partOfSpeech: "vi", meanings: ["进行"] }
  ]), [{ label: "vt.", meaning: "进行；履行" }]);
});

test("bilingual corpus examples collapse different English sentences with the same Chinese translation", () => {
  const examples = [
    { text: "Fish like carp and trout live in fresh water.", translation: "鲤鱼和鳟鱼等鱼类生活在淡水中。" },
    { text: "Fish such as carp and trout live in fresh water.", translation: "鲤鱼和鳟鱼等鱼类生活在淡水中！" },
    { text: "Carp live in rivers.", translation: "鲤鱼生活在河流中。" }
  ];
  assert.deepEqual(matcher.dedupeBilingualExamples(examples), [examples[0], examples[2]]);
});
