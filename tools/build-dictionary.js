// Build a compact, offline English-Chinese index from the MIT-licensed ECDICT CSV.
// Usage: node tools/build-dictionary.js ecdict-source.csv
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const source = process.argv[2];
if (!source) throw new Error("Pass the path to ecdict.csv");
const input = fs.readFileSync(source, "utf8");
const outputDir = path.join(__dirname, "..", "dictionary");
const entries = [];
let headers;

for (const columns of parseCsv(input)) {
  if (!headers) { headers = columns; continue; }
  const row = Object.fromEntries(headers.map((header, index) => [header, columns[index] || ""]));
  const word = row.word.toLowerCase();
  if (!/^[a-z]{2,40}$/.test(word) || !/[\u3400-\u9fff]/.test(row.translation)) continue;
  const rank = Math.min(positiveRank(row.bnc), positiveRank(row.frq));
  const score = Math.min(rank,
    row.oxford === "1" ? 5000 : Infinity,
    Number(row.collins) >= 4 ? 9000 : Infinity,
    /\b(?:zk|gk|cet4|cet6|ky|toefl|ielts|gre)\b/i.test(row.tag) ? 35000 : Infinity);
  if (!Number.isFinite(score)) continue;
  const senses = parseTranslation(row.translation);
  if (!senses.length) continue;
  entries.push({ word, score, data: {
    phonetic: row.phonetic.slice(0, 80),
    senses
  } });
}

entries.sort((a, b) => a.score - b.score || a.word.localeCompare(b.word));
const chosen = new Map(entries.slice(0, 50000).map(({ word, data }) => [word, data]));
// Short, manually reviewed additions for useful words absent from the ranked subset.
chosen.set("monsoonal", { phonetic: "", senses: [{ partOfSpeech: "a", meanings: ["季风的"] }] });
fs.mkdirSync(outputDir, { recursive: true });
for (const letter of "abcdefghijklmnopqrstuvwxyz") {
  const shard = Object.create(null);
  for (const [word, data] of chosen) if (word[0] === letter) shard[word] = data;
  fs.writeFileSync(path.join(outputDir, `${letter}.json`), JSON.stringify(shard));
}
console.log(`Wrote ${chosen.size} entries to ${outputDir}`);

function positiveRank(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : Infinity;
}

function parseTranslation(value) {
  const groups = [];
  for (const rawLine of value.split(/\\n|\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /^([a-z]{1,5})\.\s*(.*)$/i.exec(line);
    const partOfSpeech = match ? match[1].toLowerCase() : "其他";
    const body = match ? match[2] : line;
    const meanings = body.split(/[,，；;]/).map((item) => item.trim()).filter(Boolean).slice(0, 24);
    if (meanings.length) groups.push({ partOfSpeech, meanings });
  }
  return groups.slice(0, 10);
}

function* parseCsv(text) {
  let row = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (character === '"') {
      if (quoted && text[index + 1] === '"') { field += '"'; index++; }
      else quoted = !quoted;
    } else if (character === "," && !quoted) {
      row.push(field); field = "";
    } else if ((character === "\n" || character === "\r") && !quoted) {
      if (character === "\r" && text[index + 1] === "\n") index++;
      row.push(field); field = "";
      yield row;
      row = [];
    } else field += character;
  }
  if (field || row.length) { row.push(field); yield row; }
}
