import { findWordSprout } from './find-edge-extension.mjs';
// Optional live smoke check for the bundled PDF reader in a disposable Edge profile.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const edgePath = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const profile = await fs.mkdtemp(path.join(os.tmpdir(), "wordsprout-edge-smoke-"));
const browser = spawn(edgePath, [
  "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
  "--remote-debugging-port=0", `--user-data-dir=${profile}`,
  `--load-extension=${root}`, `--disable-extensions-except=${root}`, "about:blank"
], { windowsHide: true, stdio: "ignore" });

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(task, timeoutMs = 20000) {
  const end = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < end) {
    try { const result = await task(); if (result) return result; }
    catch (error) { lastError = error; }
    await pause(150);
  }
  throw lastError || new Error("Timed out waiting for Edge");
}

class Cdp {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.method === "Runtime.exceptionThrown") {
        console.error("Browser exception:", message.params.exceptionDetails.text,
          message.params.exceptionDetails.exception?.description || "");
      }
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(message.error.message));
      else pending.resolve(message.result);
    });
  }
  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
}

async function connect(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  return new Cdp(socket);
}

function samplePdf() {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length 65 >>\nstream\nBT /F1 24 Tf 72 720 Td (An experiment was performed.) Tj ET\nendstream"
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
  return Buffer.from(data);
}

let browserCdp;
let pageCdp;
try {
  const activePort = await waitFor(async () => fs.readFile(path.join(profile, "DevToolsActivePort"), "utf8"));
  const [port, browserPath] = activePort.trim().split(/\r?\n/);
  browserCdp = await connect(`ws://127.0.0.1:${port}${browserPath}`);
  const manifest = JSON.parse(await fs.readFile(path.join(root, 'manifest.json'), 'utf8'));
  const worker = await waitFor(() => findWordSprout(browserCdp.send.bind(browserCdp), manifest.version));
  const extensionId = new URL(worker.url).host;
  const target = await browserCdp.send("Target.createTarget", { url: `chrome-extension://${extensionId}/pdf-reader.html` });
  const pageSocket = await waitFor(async () => {
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    return targets.find((item) => item.id === target.targetId)?.webSocketDebuggerUrl;
  });
  pageCdp = await connect(pageSocket);
  await pageCdp.send("Runtime.enable");
  await pageCdp.send("Page.enable");
  await waitFor(async () => {
    const result = await pageCdp.send("Runtime.evaluate", { expression: "document.documentElement.dataset.wordsproutPdfReady === 'true'", returnByValue: true });
    return result.result.value;
  });
  const translatorApi = await pageCdp.send("Runtime.evaluate", {
    expression: "(async () => typeof Translator === 'undefined' ? 'unavailable' : await Translator.availability({sourceLanguage:'en',targetLanguage:'zh'}))()",
    awaitPromise: true, returnByValue: true
  });
  console.log(`Edge en→zh translation model: ${translatorApi.result.value}`);
  const base64 = samplePdf().toString("base64");
  const expression = `(() => { const bytes = Uint8Array.from(atob(${JSON.stringify(base64)}), c => c.charCodeAt(0)); const file = new File([bytes], 'sample.pdf', { type: 'application/pdf' }); const transfer = new DataTransfer(); transfer.items.add(file); const input = document.querySelector('#file-input'); input.files = transfer.files; input.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`;
  const injected = await pageCdp.send("Runtime.evaluate", { expression, returnByValue: true });
  if (injected.exceptionDetails) throw new Error(injected.exceptionDetails.exception?.description || "Failed to inject sample PDF");
  let renderedState;
  const rendered = await waitFor(async () => {
    const response = await pageCdp.send("Runtime.evaluate", {
      expression: "({status:document.querySelector('#reader-status').textContent,text:document.querySelector('#pdf-text-layer').textContent})",
      returnByValue: true
    });
    const value = response.result.value;
    renderedState = value;
    if (/失败|无法打开/.test(value.status)) throw new Error(value.status);
    return value.text.includes("experiment") ? value : null;
  }, 15000).catch((error) => { throw new Error(`PDF did not render: ${JSON.stringify(renderedState)}`, { cause: error }); });
  const select = `(() => { const span = [...document.querySelectorAll('#pdf-text-layer span')].find(x => x.textContent.includes('experiment')); const node = span.firstChild; const start = node.textContent.indexOf('experiment'); const range = document.createRange(); range.setStart(node,start); range.setEnd(node,start + 10); const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range); span.dispatchEvent(new MouseEvent('mouseup',{button:0,bubbles:true})); return selection.toString(); })()`;
  const selected = await pageCdp.send("Runtime.evaluate", { expression: select, returnByValue: true });
  if (selected.result.value !== "experiment") throw new Error("PDF text selection did not select experiment");
  const card = await waitFor(async () => {
    const response = await pageCdp.send("Runtime.evaluate", {
      expression: "document.querySelector('[data-wordsprout-root]')?.shadowRoot?.querySelector('.senses')?.textContent || ''",
      returnByValue: true
    });
    return response.result.value?.includes("实验") ? response.result.value : null;
  });
  console.log(`PDF rendered: ${rendered.status}`);
  console.log(`Card senses: ${card}`);
  if (process.argv.includes("--screenshot")) {
    const screenshot = await pageCdp.send("Page.captureScreenshot", { format: "png" });
    const output = path.join(root, "test-output", "pdf-reader-smoke.png");
    await fs.mkdir(path.dirname(output), { recursive: true });
    await fs.writeFile(output, Buffer.from(screenshot.data, "base64"));
    console.log(`Screenshot: ${output}`);
  }
} finally {
  await browserCdp?.send("Browser.close").catch(() => {});
  pageCdp?.socket.close();
  browserCdp?.socket.close();
  browser.kill();
  const target = path.resolve(profile);
  const tempRoot = path.resolve(os.tmpdir());
  if (target.startsWith(tempRoot + path.sep) && path.basename(target).startsWith("wordsprout-edge-smoke-")) {
    await fs.rm(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
  }
}
