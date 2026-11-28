const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const root = path.join(__dirname, "..");

function samplePdf() {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length 55 >>\nstream\nBT /F1 24 Tf 72 720 Td (WordSprout PDF example) Tj ET\nendstream"
  ];
  let data = "%PDF-1.4\n";
  const offsets = [0];
  for (const [index, body] of objects.entries()) {
    offsets.push(Buffer.byteLength(data));
    data += `${index + 1} 0 obj\n${body}\nendobj\n`;
  }
  const startXref = Buffer.byteLength(data);
  data += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) data += `${String(offset).padStart(10, "0")} 00000 n \n`;
  data += `trailer\n<< /Root 1 0 R /Size ${objects.length + 1} >>\nstartxref\n${startXref}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(data));
}

test("the bundled PDF.js parses selectable text without a network dependency", async () => {
  if (!Uint8Array.prototype.toHex) Uint8Array.prototype.toHex = function () { return Buffer.from(this).toString("hex"); };
  const library = pathToFileURL(path.join(root, "vendor/package/build/pdf.min.mjs")).href;
  const pdfjs = await import(library);
  assert.equal(typeof pdfjs.TextLayer, "function");
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(path.join(root, "vendor/package/build/pdf.worker.min.mjs")).href;
  const task = pdfjs.getDocument({ data: samplePdf(), useSystemFonts: true });
  const document = await task.promise;
  assert.equal(document.numPages, 1);
  const page = await document.getPage(1);
  const text = (await page.getTextContent()).items.map((item) => item.str).join(" ");
  assert.match(text, /WordSprout PDF example/);
  await task.destroy();
});

test("the reader and its bundled PDF resources are included in the extension", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
  const html = fs.readFileSync(path.join(root, "pdf-reader.html"), "utf8");
  for (const file of ["pdf-reader.html", "pdf-reader.css", "pdf-reader.mjs", "vendor/package/LICENSE",
    "vendor/package/build/pdf.min.mjs", "vendor/package/build/pdf.worker.min.mjs"]) {
    assert.ok(fs.existsSync(path.join(root, file)), file);
  }
  assert.match(html, /id="pdf-text-layer"/);
  assert.match(html, /src="content.js"/);
  assert.match(html, /<button id="reader-empty" type="button">/);
  assert.doesNotMatch(html, /id="choose-file"/);
  assert.match(manifest.content_security_policy.extension_pages, /wasm-unsafe-eval/);
});
